# desktop main.ts 코디네이터 분리 2단계 — 종료 구현 계획

**Goal:** `main.ts`의 `quitting`·`pendingRestore`·`restoreCommitted`를 `app/quit-coordinator.ts`가 소유하게 하고, `before-quit` 핸들러 본문의 전이를 Vitest로 고정한다.

**Architecture:** electron을 import하지 않는 팩토리 `createQuitCoordinator(deps)`가 세 상태를 클로저에 숨기고, `before-quit` 본문(`flows.quit` 판정 → `preventDefault` → 감지 일시 중단 → `runQuitFlow` → `catch`·`finally` 복구)을 그대로 옮긴다. `runQuitFlow`는 코디네이터가 직접 부른다(이미 순수 모듈). `main.ts`는 잎(대화상자·렌더러 호출·`app.quit`·`app.relaunch`·저널 쓰기)과 `beginQuit`의 정리 목록을 deps로 넘기고, `app.on("before-quit", (e) => quitCoordinator.onBeforeQuit(() => e.preventDefault()))` 한 줄만 남긴다. 동작·로그 문구·마이크로태스크 경계는 바꾸지 않는다.

**Tech Stack:** TypeScript, Electron 44, Vitest (`pnpm desktop test`), `tsc -p tsconfig.lint.json` (`pnpm desktop lint`).

**Spec:** [`docs/superpowers/specs/2026-12-10-desktop-main-coordinators-design.md`](../specs/2026-12-10-desktop-main-coordinators-design.md) §5 공통 규칙, §6 종료 순서, §7 2단계

브랜치: `refactor/issue-177-stage2-quit-coordinator` (dev `cd96d91b`에서 — 1단계 PR #181 병합 직후). 줄 번호는 `cd96d91b`의 `desktop/src/main.ts` 기준.

## Global Constraints

- 새 모듈은 electron을 값으로도 타입으로도 import하지 않는다.
- 상태는 팩토리 클로저 안. 조회(`isQuitting`)와 명령(`onBeforeQuit`·`requestRestore`)만 내보낸다.
- §6 종료 순서와 로그 문구(`종료하는 중에 종료를 다시 눌렀어요 — …`, `창을 닫는 중에 종료를 눌렀어요 — …`, `되돌리기: 예약했다 — 스냅샷 …`, `종료 중 예외 — …`)를 바꾸지 않는다. 대화상자 문구(`되돌리기를 예약하지 못했어요`)는 잎이라 `main.ts`에 남는다.
- 옛 핸들러에 없던 `await`·`.then`을 더하지 않는다 — 1단계 PR 리뷰에서 지적된 것과 같은 종류의 마이크로태스크 차이를 만들지 않는다. `runQuitFlow`에 넘기는 잎은 옛 코드와 같은 함수(또는 같은 동기 본문)여야 한다.
- 옮긴 주석은 함께 옮긴다.
- `knownWorkerDescendants`·`captureWorkerDescendants`·`readinessTimer`·`updateScheduler`·`cancelRetry`는 `main.ts`에 그대로 두고 deps로 받는다(스펙 §7 2단계).
- `tests/`는 `src/`와 같은 트리: `tests/app/quit-coordinator.test.ts`. 커밋 메시지는 한국어.

## Review Focus

1. 확인에서 "취소" — `isQuitting()`이 거짓으로 남고, 예약한 되돌리기가 지워지고, 감지가 재개되며, 다음 ⌘Q가 다시 흐름을 돈다. → `cancel keeps the app alive and clears the pending restore`.
2. 흐름 도중 ⌘Q — `preventDefault`는 부르되 새 흐름을 시작하지 않고 로그만 남긴다(도는 흐름이 창 닫기면 다른 문구). → `press during a running flow is ignored and logged`.
3. 저널 쓰기 실패 — 종료하지 않고(`quit` 안 불림), 예약이 지워지고, 오류 알림 잎이 불린다. → `commit failure does not quit`.
4. `beginQuit` 뒤 `stopServices` 거부 — `quit`이 불리고 `isQuitting()`이 참. 두 번 불릴 수 있다(현행) — "정확히 한 번"을 단언하지 않는다. → `a rejection after beginQuit still quits`.
5. 감지 일시 중단이 확인 대화상자보다 먼저, `isQuitting()`은 `beginQuit` 정리 전에 이미 참. → `suspends detection before asking` / `beginQuit raises quitting before cleanup`.

---

### Task 1: `createQuitCoordinator` 모듈과 테스트

**Files:**
- Create: `desktop/src/app/quit-coordinator.ts`
- Test: `desktop/tests/app/quit-coordinator.test.ts`

**Interfaces:**
- Consumes: `./quit-flow`의 `runQuitFlow`, `type FlowLatch`, `type QuitFlowDeps`.
- Produces:

```ts
/** runQuitFlow에 그대로 넘기는 잎 — 코디네이터가 소유하는 beginQuit·commit·quit은 빠진다. */
export type QuitLeaves = Omit<QuitFlowDeps, "beginQuit" | "commit" | "quit">;

export interface QuitCoordinatorDeps extends QuitLeaves {
  flows: Pick<FlowLatch, "quit" | "running">;
  /** before-quit 진입 때 동기로 (detectionControl.suspend("quit")). */
  suspendDetection(): void;
  /** 흐름이 종료 없이 끝났을 때 (detectionControl.resume("quit")). */
  resumeDetection(): void;
  /** 되돌릴 수 없는 지점의 정리 목록. isQuitting()이 이미 참인 뒤 불린다. */
  cleanup(): void;
  /** 되돌리기 저널을 쓴다. 던지면 예약 실패. */
  writeRestoreJournal(snapshot: string): void;
  /** 예약 실패 대화상자 (기다리지 않는다). */
  showRestoreError(e: unknown): void;
  relaunch(): void;
  /** app.quit(). */
  appQuit(): void;
}

export interface QuitCoordinator {
  /** before-quit 한 번. preventDefault는 막아야 할 때만 동기로 부른다. */
  onBeforeQuit(preventDefault: () => void): void;
  isQuitting(): boolean;
  /** 메뉴의 되돌리기. 부른 쪽이 이어서 app.quit()을 부른다. */
  requestRestore(snapshot: string): void;
}

export function createQuitCoordinator(deps: QuitCoordinatorDeps): QuitCoordinator;
```

- [ ] **Step 1: 실패하는 테스트를 쓴다.** 진짜 `createFlowLatch()`와 가짜 잎으로. `appQuit`은 실제 Electron처럼 `before-quit`을 다시 내지 않는다(테스트가 필요하면 직접 `onBeforeQuit`을 다시 부른다). 흐름 완료는 `await vi.waitFor(...)` 또는 `flush`(setTimeout 0 몇 번)로 기다린다.
  - `idle quit runs the flow and quits` — 녹음·분석 없음 → `confirm` 안 불림, `cleanup`·`stopServices`·`appQuit` 각 1회, `isQuitting()` 참, `relaunch` 안 불림.
  - `let-it-quit passes without preventDefault` — 첫 종료가 `appQuit`까지 간 뒤 다시 `onBeforeQuit` → `preventDefault` 안 불림, `cleanup` 여전히 1회.
  - `suspends detection before asking` — 분석 중, `confirm`이 부르는 순간 `suspendDetection`이 이미 1회.
  - `cancel keeps the app alive and clears the pending restore` — `requestRestore("s1")` 뒤 분석 중 + `confirm` 거짓 → `isQuitting()` 거짓, `cleanup`·`appQuit`·`writeRestoreJournal` 0회, `resumeDetection` 1회. 이어서 다시 `onBeforeQuit`, `confirm` 참 → `writeRestoreJournal` 0회(예약이 지워졌다), `appQuit` 1회.
  - `press during a running flow is ignored and logged` — `confirm`을 열린 프라미스로 막아 둔 채 두 번째 `onBeforeQuit` → 두 번째 `preventDefault` 불림, `log`에 `종료하는 중에 종료를 다시 눌렀어요 — 진행 중인 마무리를 기다립니다.`, `confirm` 1회. 창 닫기 흐름(`flows.forWindow().press()`)이 도는 중이면 `창을 닫는 중에 종료를 눌렀어요 — 창 닫기가 끝난 뒤 다시 종료해 주세요.`이고 흐름을 시작하지 않는다(`inFlight` 0회).
  - `restore commits the journal and relaunches` — `requestRestore("s1")` → 종료 → `writeRestoreJournal("s1")`, `log`에 `되돌리기: 예약했다 — 스냅샷 s1`, `relaunch`가 `appQuit` 앞에 1회.
  - `commit failure does not quit` — `writeRestoreJournal`이 던짐 → `showRestoreError` 1회(그 오류로), `appQuit`·`cleanup` 0회, `isQuitting()` 거짓, `resumeDetection` 1회. 다시 종료하면 저널을 다시 쓰지 않고 종료한다.
  - `beginQuit raises quitting before cleanup` — `cleanup` 안에서 `isQuitting()`을 읽으면 참.
  - `a rejection after beginQuit still quits` — `stopServices` 거부 → `appQuit` ≥1회, `log`에 `종료 중 예외 — ` 접두 줄, `isQuitting()` 참, `resumeDetection` 0회.
  - `isQuitting is false before any quit` — 생성 직후 거짓.

- [ ] **Step 2: 실패를 본다.** Run: `pnpm --filter damwha-desktop exec vitest run tests/app/quit-coordinator.test.ts` — Expected: FAIL (모듈 없음).

- [ ] **Step 3: 구현한다.** `main.ts:2006-2130`의 `before-quit` 본문을 옮긴다. `quitNow`는 `flows.quit.allow(); deps.appQuit();`. `commit`은 옛 코드처럼 **진입 시점의** `pendingRestore === null`로 `undefined`/함수를 고른다. `commit` 본문: `const sid = pendingRestore!.snapshot; try { deps.writeRestoreJournal(sid); restoreCommitted = true; deps.log(...) } catch (e) { pendingRestore = null; deps.showRestoreError(e); throw e; }`. `beginQuit`: `quitting = true; deps.cleanup();`. `quit`: `if (restoreCommitted) deps.relaunch(); quitNow();`. 잎은 `deps.inFlight` 등을 **그대로** 넘긴다(감싸지 않는다). `.catch`·`.finally` 체인은 옛 코드 그대로.

- [ ] **Step 4: 통과를 본다.** 같은 명령 — Expected: PASS.

- [ ] **Step 5: 커밋.** `refactor(desktop): 종료 상태를 소유하는 quit-coordinator를 더한다 (#177)`

### Task 2: `main.ts` 배선

**Files:** Modify `desktop/src/main.ts`

**Interfaces:** Consumes Task 1의 `createQuitCoordinator`.

- [ ] **Step 1:** `let quitting`, `pendingRestore`, `restoreCommitted` 선언을 지운다. `const flows = createFlowLatch();`(`:217`) 바로 아래에 `const quitCoordinator = createQuitCoordinator({...})`를 만든다. 뒤에 정의되는 `const`(`detectionControl`·`systemAudio`·`detectWindow`·`pillWindow`·`readinessTimer`)는 화살표로 감싸 TDZ를 피한다. 함수 선언(`confirmQuit`·`captureWorkerDescendants`·`stopServices`·`showQuitNotice`·`appendSupervisorLog`)은 그대로 넘긴다. `inFlight`·`showQuitting`·`stopRecording`·`flushNotes`는 옛 화살표 본문 그대로. `cleanup`은 옛 `beginQuit`에서 `quitting = true;`를 뺀 본문(주석 포함). `writeRestoreJournal(sid)`는 `pgLayout` + `writeJournalAtomic(…chooseRestoreId…)`, `showRestoreError(e)`는 옛 대화상자 두 줄.
- [ ] **Step 2:** `quitting`을 읽던 자리(`:435`, `:573`, `:825`, `:993`, `:1057`, `:1681`, `:1853`, `:1896`, `:1973`)를 `quitCoordinator.isQuitting()`으로. 메뉴의 `pendingRestore = { snapshot: sid };`(`:1942`)를 `quitCoordinator.requestRestore(sid);`로.
- [ ] **Step 3:** `app.on("before-quit", …)` 본문을 `(event) => quitCoordinator.onBeforeQuit(() => event.preventDefault())`로. 핸들러 위의 주석 두 줄은 남긴다.
- [ ] **Step 4:** 검증. `pnpm desktop lint` → 오류 0. `pnpm desktop test` → 전부 통과. `pnpm -r run typecheck` → 통과. 로그 문자열 보존: `git diff dev -- src/main.ts | /usr/bin/grep '^-.*"'`의 리터럴이 새 모듈이나 `main.ts`에 그대로 있는지 본다.
- [ ] **Step 5: 커밋.** `refactor(desktop): main.ts의 종료 상태를 quit-coordinator로 옮긴다 (#177)`

### Task 3: 문서

- [ ] `desktop/CLAUDE.md` 구조 표: `main.ts` 줄에 종료 상태도 옮겼다고 적고, `app/` 줄에 `quit-coordinator`(종료 진행·되돌리기 예약 상태)를 더한다.
- [ ] 커밋: `docs(desktop): 구조 표에 quit-coordinator를 적는다 (#177)`

## 검증 (스펙 §8)

- `pnpm desktop lint` · `pnpm desktop test` · `pnpm -r run typecheck`.
- packaged 빌드는 1·4단계에만 요구된다 — 이 단계는 하지 않는다.
- dev 앱 수동: 유휴 ⌘Q, 녹음 중 ⌘Q 취소 → 다시 ⌘Q 확정, 창 닫기·다시 열기.
- 마지막에 Codex 리뷰.
