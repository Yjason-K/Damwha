# desktop main.ts 코디네이터 분리 3단계 — 업데이트·메뉴 배선 구현 계획

**Goal:** `main.ts`의 `updateFlow`·`updateScheduler`·`menuHandlers`를 각자의 배선 모듈이 소유하게 하고, 그 전이(만들기 전 무동작, 부착 전달, 종료 정리, 메뉴 다시 그리기)를 Vitest로 고정한다.

**Architecture:** 두 상태 묶음은 서로를 읽지 않으므로 파일을 둘로 나눈다(스펙 §10 "책임이 더 큰 쪽" — 업데이트와 메뉴는 책임이 따로다). `update/update-wiring.ts`의 `createUpdateWiring(deps)`가 플로우·스케줄러를 소유하고, `windows/menu-wiring.ts`의 `createMenuWiring(deps)`가 메뉴 핸들러와 다시 그리기를 소유한다. 둘 다 electron을 import하지 않는다 — 플로우·스케줄러 생성, `installMenu`, 메뉴 상태 조회는 `main.ts`가 deps로 넘긴다. 생성 시점(`whenReady` 안)·로그 문구·마이크로태스크 경계는 바꾸지 않는다.

**Tech Stack:** TypeScript, Electron 44, Vitest (`pnpm desktop test`), `tsc -p tsconfig.lint.json` (`pnpm desktop lint`).

**Spec:** [`docs/superpowers/specs/2026-12-10-desktop-main-coordinators-design.md`](../specs/2026-12-10-desktop-main-coordinators-design.md) §5 공통 규칙, §7 3단계, §10

브랜치: `refactor/issue-177-stage3-update-menu` (dev `ebfb21d3`에서 — 2단계 PR #182 병합 직후). 줄 번호는 `ebfb21d3`의 `desktop/src/main.ts` 기준.

## Global Constraints

- 새 모듈은 electron을 값으로 import하지 않는다. 타입은 electron 없는 모듈(`update/update-flow`·`update/scheduler`·`windows/menu-template`·`i18n/locale`)에서만.
- 상태는 팩토리 클로저 안. 필드를 노출하지 않는다.
- 로그 문구(`자동 업데이트 확인 중 예외 — …`, `업데이트 확인 중 예외 — …`)를 바꾸지 않는다.
- 옛 코드에 없던 `await`·`.then`을 더하지 않는다. `void x?.check().catch(...)` 모양 그대로.
- 생성 시점은 그대로 `whenReady` 안(업데이트 상태 저장소가 `app.getPath("userData")`를 쓴다). 만들기 전의 호출은 옛 `?.`처럼 무동작이다.
- 스케줄러 정리는 여전히 `beginQuit`(2단계의 `cleanup`)에서 — `before-quit` 진입이 아니다.
- `tests/`는 `src/`와 같은 트리. 커밋 메시지는 한국어.

## Review Focus

1. 만들기 전에 렌더러가 붙거나 종료가 시작되는 경우 — `onAttached`·`dispose`·수동 확인이 던지지 않고 무동작. → `calls before init are no-ops`.
2. 자동·수동 확인이 거부하는 경우 — 각자의 로그 문구로 남고 거부가 밖으로 새지 않는다. → `auto check rejection is logged` / `manual check rejection is logged`.
3. 핸들러를 넣기 전에 다시 그리기가 불리는 경우(가드의 `finally`·감지 저장소 `onChange`는 `whenReady`보다 먼저 올 수 있다) — 설치하지 않는다. → `refresh before handlers is a no-op`.
4. 다시 그릴 때마다 상태를 **그때** 읽는다(되돌리기 허용 여부가 가드 뒤에 바뀐다). → `refresh reads state live`.
5. 종료 정리 뒤의 부착 — 스케줄러가 스스로 막는다(`scheduler.ts`의 `disposed`). 배선은 그대로 전달만 한다. → `dispose and onAttached forward to the scheduler`.

---

### Task 1: `createUpdateWiring`

**Files:** Create `desktop/src/update/update-wiring.ts`, Test `desktop/tests/update/update-wiring.test.ts`

**Interfaces:**

```ts
export interface UpdateWiringDeps {
  /** whenReady 안에서 한 번. 플로우가 스케줄러보다 먼저 만들어진다. */
  createFlow(): UpdateFlow;
  createScheduler(run: () => void): UpdateScheduler;
  log(line: string): void;
}
export interface UpdateWiring {
  init(): void;
  onAttached(): void;
  dispose(): void;
  manualCheck(): void;
}
export function createUpdateWiring(deps: UpdateWiringDeps): UpdateWiring;
```

- [ ] 테스트: `calls before init are no-ops`(`onAttached`·`dispose`·`manualCheck`가 던지지 않고 생성 함수도 부르지 않음), `init creates the flow before the scheduler`, `scheduler run triggers an auto check`, `auto check rejection is logged`(`자동 업데이트 확인 중 예외 — boom`), `manual check rejection is logged`(`업데이트 확인 중 예외 — boom`), `dispose and onAttached forward to the scheduler`.
- [ ] RED 확인 → 구현(옛 `main.ts:1907-1941`·`:1983-1987`의 본문) → GREEN.
- [ ] 커밋: `refactor(desktop): 업데이트 플로우·스케줄러를 소유하는 update-wiring을 더한다 (#177)`

### Task 2: `createMenuWiring`

**Files:** Create `desktop/src/windows/menu-wiring.ts`, Test `desktop/tests/windows/menu-wiring.test.ts`

**Interfaces:**

```ts
export interface MenuState { restoreEnabled: boolean; language?: UiLanguage; meetingDetection?: boolean }
export interface MenuWiringDeps {
  /** installMenu. */
  install(handlers: MenuHandlers, state: MenuState): void;
  /** 다시 그릴 때마다 부른다. */
  state(): MenuState;
}
export interface MenuWiring {
  setHandlers(handlers: MenuHandlers): void;
  refresh(): void;
}
export function createMenuWiring(deps: MenuWiringDeps): MenuWiring;
```

- [ ] 테스트: `refresh before handlers is a no-op`(`install`·`state` 0회), `refresh installs with the handlers`, `refresh reads state live`(두 번 부르면 두 번째는 바뀐 상태로). `setHandlers`는 그리지 않는다 — 옛 코드는 대입 뒤 `refreshMenu()`를 따로 불렀다.
- [ ] RED → 구현(옛 `refreshMenu`) → GREEN.
- [ ] 커밋: `refactor(desktop): 메뉴 핸들러와 다시 그리기를 소유하는 menu-wiring을 더한다 (#177)`

### Task 3: `main.ts` 배선과 문서

- [ ] `let updateFlow`·`let updateScheduler`·`let menuHandlers`를 지우고, 그 자리에 `const updates = createUpdateWiring({...})`, `const menu = createMenuWiring({...})`. 생성 함수 본문은 옛 `whenReady` 안의 코드(`updateState`·`updateParent`·`showUpdateBox`는 `createFlow` 안으로). `menu.state`는 옛 `refreshMenu`의 객체. 뒤에 정의되는 `languageBridge`·`detectionStore`는 화살표 안에서만 읽는다.
- [ ] `whenReady` 안: `updateFlow = …; updateScheduler = …;` 자리에 `updates.init();`. `menuHandlers = {…}`는 `menu.setHandlers({…})`, `onCheckForUpdates`는 `() => updates.manualCheck()`.
- [ ] `refreshMenu()` 호출 6곳은 `menu.refresh()`, `refreshMenu` 함수를 지운다. `updateScheduler?.onAttached()` → `updates.onAttached()`, 종료 정리의 `updateScheduler?.dispose()` → `updates.dispose()`.
- [ ] 안 쓰게 된 import를 지운다(`createUpdateFlow`·`createUpdateScheduler`·타입 등은 생성 함수에서 쓰면 남는다).
- [ ] `desktop/CLAUDE.md` 구조 표와 "새 버전 알림" 절의 `updateAttached` 언급이 맞는지 본다. 구조 표에 두 모듈을 적는다.
- [ ] 검증: `pnpm desktop lint`, `pnpm desktop test`, `pnpm -r run typecheck`, 지운 리터럴 보존 확인.
- [ ] 커밋 둘: `refactor(desktop): main.ts의 업데이트·메뉴 상태를 배선 모듈로 옮긴다 (#177)`, `docs(desktop): 구조 표에 update-wiring·menu-wiring을 적는다 (#177)`

## 검증 (스펙 §8)

- `pnpm desktop lint` · `pnpm desktop test` · `pnpm -r run typecheck`.
- dev 앱 수동: 메뉴 "업데이트 확인…"(dev에서는 조회 후 대화상자), 회의 감지 토글이 체크 표시를 바꿈, 서비스 › 서비스 상태 열기, 창 닫기·다시 열기, ⌘Q.
- 마지막에 Codex 리뷰.
