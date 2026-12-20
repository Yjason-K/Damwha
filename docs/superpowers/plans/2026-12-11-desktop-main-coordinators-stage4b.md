# desktop main.ts 코디네이터 분리 4b단계 — 상태 표시·준비도·상태 창 액션·화면 주소 구현 계획

**Goal:** `main.ts`에 남은 4단계 상태(`apiFileSync`, `lastStatusLine`, `modelReadiness`·`readModelReadiness`·`readinessTimer`, `restartingServices`·`actionNotice`, `vite`·`viteApiBase`, `uiMigrating`·`uiMigration`)를 electron 없는 팩토리 다섯이 소유하게 하고, 그 전이를 Vitest로 고정한다. 4b가 끝나면 스펙 §4 표의 4단계 상태가 `main.ts`에 하나도 남지 않는다.

**Architecture:** 4a와 같은 틀 — `create<Name>(deps)`가 상태를 클로저에 숨기고 조회·명령만 내준다. electron 잎(`app.getPath`, `fetch`, `launchVite`, `setInterval`)은 `main.ts`가 deps로 넘긴다. 함수 본문은 옛 코드를 그대로 옮기고, 동작·로그 문구·`await` 경계를 바꾸지 않는다.

**Tech Stack:** TypeScript, Electron 44, Vitest (`pnpm desktop test`), `tsc -p tsconfig.lint.json` (`pnpm desktop lint`).

**Spec:** [`docs/superpowers/specs/2026-12-10-desktop-main-coordinators-design.md`](../specs/2026-12-10-desktop-main-coordinators-design.md) §4, §5, §7 4단계, §8, §9, §10

브랜치: `refactor/issue-177-stage4b-status-actions` (dev `bb172ac0`에서 — 4a PR #184 병합 직후). 줄 번호는 `bb172ac0`의 `desktop/src/main.ts`(1764줄) 기준.

## 소유자 판정 (스펙 §4·§10)

스펙 §4는 이 상태들의 소유자를 `app/service-lifecycle`로 적었다. §10이 이 계획에 맡긴 것은 상태 창 액션(`restartingServices`·`actionNotice`)뿐이므로, 나머지 넷을 따로 두는 것은 **스펙 §4에서 벗어나는 판정**이다(계획 리뷰 반영). 4a의 `service-lifecycle.ts`는 이미 기동·재시도·정지만으로 크다. 아래 다섯은 서로의 상태를 읽지 않고, 수명주기의 상태도 조회로만 읽으므로 **책임마다 파일 하나**로 나눈다(3단계가 업데이트·메뉴를 둘로 나눈 것과 같은 판단).

| 상태 | 새 소유자 | 왜 따로인가 |
|---|---|---|
| `lastStatusLine`, `apiFileSync` | `app/status-feed.ts` (`renderStatus`·`feedApiFile`) | 감독자 상태 → 로그·상태 창·api.json·준비 화면으로 보내는 한 흐름. 정지 경로는 `removeApiFile()`만 부른다 |
| `modelReadiness`, `readModelReadiness`, `readinessTimer` | `app/readiness-watch.ts` (`refreshReadiness`) | 2초 주기 psql 조회. 감독자를 세울 때 리더가 바뀌고, `beginQuit`이 끈다 |
| `restartingServices`, `actionNotice` | `windows/status-actions.ts` (`handleServicesAction`·`restartFromStatusWindow`·`trackRestart`·`onAskFailed`) | 상태 창 버튼의 결과 줄. 상태 창 곁에 둔다 |
| `vite`, `viteApiBase` | `windows/renderer-target.ts` (`rendererTarget`) | 화면 주소 판정과 dev Vite 재기동. 정지 경로는 `takeVite()`로 가져간다 |
| `uiMigrating`, `uiMigration` | `app/ui-origin-migration.ts`에 `createUiMigrationOnce` 추가 | 실행당 한 번. 그 이전의 판단 모듈 곁에 둔다 |

`main.ts`에 남는 조회 helper(`currentApiOrigin`, `currentApiTarget`, `allowedOrigins`, `shellStatusOf`, `servicesViewNow`, `currentDatabaseMode`, `debugCommand`, `restoreAllowedNow`, `announceRestartNotice`, `stopOwnWorker`)는 상태를 갖지 않고 코디네이터 조회만 읽는다 — 스펙 §4 끝 문단이 허용한 형태다.

## Global Constraints

- 새 모듈은 electron을 값으로 import하지 않는다. 값으로 import해도 되는 것은 electron 없는 모듈뿐: `windows/status-view`(`NO_SERVICES_YET`·`SERVICE_LABELS`), `process/readiness`(`waitForReady`·`READY_TIMEOUT_MS`·`READY_INTERVAL_MS`), `diagnostics/stderr`(`lastMeaningfulLine`), `dev/vite-origin`(`VITE_ORIGIN`), `services/model-readiness`(타입·`parseModelReadiness`).
- 상태는 클로저 안. 내보내는 것은 조회와 명령뿐.
- 문구를 바꾸지 않는다: `상태 ${line}`, `저장소 폴더를 확인하지 못해 개발 서버를 띄울 수 없어요.`, `Vite를 띄우지 못했어요: …`, `요청을 처리하지 못했어요 — …`, `다시 시작 · ${라벨} — 진행 중이에요.`, `다시 시작 · ${라벨} — 끝났어요. 위 상태 줄을 확인해 주세요.`, `NO_SERVICES_YET`.
- 옮긴 주석은 함께 옮긴다. `main.ts` 함수 이름을 가리키면 새 이름으로.
- `await` 경계: `rendererTarget`은 본문 전체(packaged 분기의 `await migrate()`, `await vite.stop()`, `await waitForReady`)를 모듈의 async 함수 하나로 옮기고 `main.ts`는 `(apiBase) => renderer.target(apiBase)`(async 아님)로 넘긴다 — 감싸는 async 함수를 두면 `return` 한 번에 마이크로태스크가 는다. `handleServicesAction`·`trackRestart`·`refreshReadiness`도 본문째 옮긴다. `renderStatus`는 동기 그대로다.
- **콜백으로만 배선한다**(계획 리뷰 Important 1). 수명주기 host(`main.ts:341`)·종료 cleanup(`:257`)·상태 창 deps(`:989`)는 새 const보다 먼저 만들어진다 — 그 안에서 `readiness`·`statusFeed`·`statusActions`·`renderer`·`uiOriginMigration`은 화살표 본문에서만 읽고, deps 객체를 만드는 순간에는 읽지 않는다(TDZ).
- 생성 시점: 준비도 타이머는 옛 모듈 최상위 `setInterval` 자리(`main.ts:1193`, 모듈 평가 때)에서 팩토리를 불러 시작한다. `apiFileSync`는 옛 코드처럼 첫 `render` 때 만든다(app ready 뒤라 userData가 정해져 있다).
- `tests/`는 `src/`와 같은 트리. 커밋 메시지는 한국어.

## Review Focus

1. 준비 화면 갱신 — 상태 창으로 먼저 보내고(메인 창이 없어도), api.json을 먹인 뒤, 지금 세대의 창이 있고 렌더러가 붙지 않았을 때만 셸을 다시 그린다. → `status-feed` `sends to the status window before checking the main window`.
2. 종료 뒤 psql — `isQuitting()`이 참이거나 상태 창이 닫혀 있으면 리더를 부르지 않는다. `dispose()`가 주기를 끈다. → `readiness-watch` `does not read while quitting or closed` / `dispose cancels the timer`.
3. 재시작 버튼 — 실패해도 진행 표시가 꺼지고, 오류는 던지지 않고 결과 줄과 로그로 바뀌며, 끝에 한 번 다시 그린다. → `status-actions` `a failed restart clears progress and reports`.
4. dev Vite 재기동 — 살아 있고 API 기준이 같으면 재사용, 기준이 바뀌거나 죽었으면 옛것을 `STOP_GRACE_MS`로 내리고 새로 띄운다. `takeVite()` 뒤 다음 호출은 새로 띄운다. → `renderer-target` 테스트 넷.
5. UI 이전 — 실행당 한 번, 거부해도 화면은 뜬다(거부를 삼킨다), 도는 동안만 `migrating()`이 참. → `createUiMigrationOnce` 테스트.

---

### Task 1: `app/status-feed.ts`

**Files:** Create `desktop/src/app/status-feed.ts`, Test `desktop/tests/app/status-feed.test.ts`

**Interfaces:**

```ts
export interface ApiFileSyncLike {
  update(status: ServiceStatus | undefined, launch: ApiLaunchInfo | null): Promise<void>;
  removeNow(): Promise<void>;
}
export function createStatusFeed<W>(deps: {
  log(line: string): void;
  toStatusWindow(statuses: ServiceStatus[]): void;   // statusWindow.onStatus
  apiLaunch(): ApiLaunchInfo | null;                 // 감독자 런타임의 api origin·instance
  makeApiFile(): ApiFileSyncLike;                    // 첫 render 때 한 번
  shellTarget(): W | null;                           // lifecycle.activeWindow(lifecycle.generation())
  mayRender(target: W): boolean;                     // mayRenderShell(mainWindow.attached(), target)
  showShell(target: W): Promise<void>;               // showShell(target, shellStatusOf())
}): { render(statuses: ServiceStatus[]): void; removeApiFile(): Promise<void> | undefined };
```

- [ ] **Step 1: 실패하는 테스트** — `logs a status line only when it changes`(같은 배열 두 번 → `상태 api=running/ok` 한 줄, `owned:false`면 `(외부)`), `sends to the status window before checking the main window`(호출 순서 `toStatusWindow` → `update` → `shellTarget`; `shellTarget`이 null이어도 앞의 둘은 불림), `creates the api file sync once`(render 두 번 → `makeApiFile` 1회), `passes null launch without an origin`, `does not redraw when the renderer is attached`(`mayRender` false → `showShell` 안 불림), `swallows a shell rejection`, `removeApiFile is undefined before the first render and swallows rejection after`.
- [ ] **Step 2:** `pnpm desktop test tests/app/status-feed.test.ts` → 모듈 없음으로 FAIL.
- [ ] **Step 3: 구현** — 옛 `renderStatus`·`feedApiFile`(`main.ts:604-617`, `:1403-1418`) 본문과 주석을 옮긴다.
- [ ] **Step 4:** 같은 명령 → PASS.

### Task 2: `app/readiness-watch.ts`

**Files:** Create `desktop/src/app/readiness-watch.ts`, Test `desktop/tests/app/readiness-watch.test.ts`

**Interfaces:**

```ts
export const READINESS_REFRESH_MS = 2_000;
export function createReadinessWatch(deps: {
  isQuitting(): boolean;
  isOpen(): boolean;                                  // statusWindow.isOpen()
  refresh(): void;                                    // statusWindow.refresh()
  every(fn: () => void, ms: number): { cancel(): void }; // setInterval + unref, clearInterval
}): {
  setReader(reader: (() => Promise<unknown>) | null): void; // null이면 entries를 []로
  reader(): (() => Promise<unknown>) | null;
  entries(): readonly ReadinessEntry[];
  refresh(): Promise<void>;
  dispose(): void;
};
```

- [ ] **Step 1: 실패하는 테스트** — `starts one timer at READINESS_REFRESH_MS`(팩토리 호출 때 `every(_, 2000)` 1회, 그 fn이 `refresh`를 돈다), `does not read while quitting or closed`(각각 리더 미호출), `does not read without a reader`, `keeps the entries when the reader rejects`, `redraws only when the value changes`(같은 값 두 번 → `deps.refresh` 1회), `setReader(null) clears the entries`, `dispose cancels the timer`.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3: 구현** — `refreshReadiness`(`main.ts:1160-1194`) 본문·주석, `modelReadiness`·`readModelReadiness` 선언 주석(`:548-554`)을 옮긴다. `parseModelReadiness`로 해석한다.
- [ ] **Step 4:** PASS.

### Task 3: `windows/status-actions.ts`

**Files:** Create `desktop/src/windows/status-actions.ts`, Test `desktop/tests/windows/status-actions.test.ts`

**Interfaces:**

```ts
export function createStatusActions(deps: {
  supervisor(): { restartService(id: ServiceId): Promise<void> } | null;
  refresh(): void;                       // statusWindow.refresh()
  log(line: string): void;
  describe(e: unknown): string;          // main.ts의 reasonOf
}): {
  handle(action: ServicesAction): Promise<void>; // 던지지 않는다
  askFailed(reason: string): void;               // 상태 창 onAskFailed
  restarting(): ServiceId[];
  notice(): string | null;
};
```

- [ ] **Step 1: 실패하는 테스트** — `without a supervisor says NO_SERVICES_YET`(notice, `refresh` 1회), `shows progress while restarting`(run 도중 `restarting()`이 `["worker"]`, notice `다시 시작 · 작업 처리기 — 진행 중이에요.`, 그때 refresh 1회), `reports the end of a restart`(끝나면 `restarting()` 빈 배열, notice `… — 끝났어요. 위 상태 줄을 확인해 주세요.`, refresh 총 2회), `a failed restart clears progress and reports`(reject → `restarting()` 빈 배열, notice·log `요청을 처리하지 못했어요 — boom`, `handle`은 resolve, refresh 총 2회 — 진행 표시 1·끝 1), `askFailed sets the notice, logs and redraws`.
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3: 구현** — `handleServicesAction`·`restartFromStatusWindow`·`trackRestart`(`:1523-1566`)와 상태 창 `onAskFailed` 본문(`:1012-1018`), 선언 주석(`:555-558`)을 옮긴다.
- [ ] **Step 4:** PASS.

### Task 4: `windows/renderer-target.ts`

**Files:** Create `desktop/src/windows/renderer-target.ts`, Test `desktop/tests/windows/renderer-target.test.ts`

**Interfaces:**

```ts
export function createRendererTarget(deps: {
  packaged: boolean;
  appOrigin: string;                                   // APP_ORIGIN
  migrateUi(): Promise<unknown>;                       // uiOriginMigration.run()
  repoRoot(): string | null;                           // lifecycle.repoRoot()
  launchVite(cwd: string, apiBaseUrl: string): ProcessHandle;
  probe(): Promise<ProbeResult>;                       // fetch(VITE_ORIGIN) — main.ts에 남는 잎
  stopGraceMs: number;                                 // STOP_GRACE_MS
}): {
  target(apiBase: string): Promise<{ url: string } | { error: string }>;
  takeVite(): ProcessHandle | null;                    // vite·viteApiBase를 비운다
};
```

- [ ] **Step 1: 실패하는 테스트** (가짜 `ProcessHandle`, `probe`는 즉시 `"ready"`) — `packaged waits for the migration and serves the app origin`(`damwha://app/`, Vite 미기동), `dev without a repo root says so`(문구 그대로), `launches Vite once and reuses it`(같은 base 두 번 → `launchVite` 1회, `{url: VITE_ORIGIN}`), `relaunches when the API base changes`(옛것 `stop(STOP_GRACE_MS)` 후 새 cwd·`${base}/api`), `waits for the old Vite to stop before relaunching`(제어하는 프라미스로 `stop`을 붙잡아 두는 동안 `launchVite` 미호출, 풀린 뒤 호출), `relaunches a dead Vite`, `reports the last stderr line when Vite never comes up`(`isAlive` false → `Vite를 띄우지 못했어요: <마지막 줄>`), `takeVite hands over and clears`(가져간 뒤 다음 `target`이 새로 띄운다).
- [ ] **Step 2:** FAIL 확인.
- [ ] **Step 3: 구현** — `rendererTarget`(`:1196-1233`) 본문·주석과 `vite`·`viteApiBase` 선언 주석(`:187-193`)을 옮긴다. `waitForReady`는 모듈이 직접 import한다. `probe` 잎은 옛 `fetch(VITE_ORIGIN, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })`·`< 500`·catch 본문을 `main.ts`에 **그대로** 둔다(계획 리뷰 Minor 2 — 테스트는 그 잎을 부르지 않는다). 4a host의 `takeVite`(`:537-542`) 본문을 `takeVite()`로.
- [ ] **Step 4:** PASS.

### Task 5: `createUiMigrationOnce`

**Files:** Modify `desktop/src/app/ui-origin-migration.ts`, Test `desktop/tests/app/ui-origin-migration.test.ts`

**Interfaces:**

```ts
export function createUiMigrationOnce(start: (setMigrating: (on: boolean) => void) => Promise<unknown>): {
  run(): Promise<unknown>;   // 첫 호출만 start, 이후 같은 프라미스. 거부는 삼킨다
  migrating(): boolean;
};
```

- [ ] **Step 1: 실패하는 테스트** — `starts once and returns the same promise`, `migrating follows the setter`, `swallows a rejection`.
- [ ] **Step 2:** FAIL 확인. **Step 3:** 옛 `migrateUiOriginOnce`의 `??=`·`.catch(() => undefined)`와 선언 주석(`:629-646`)을 옮긴다. **Step 4:** PASS.
- [ ] **Step 5: 커밋 (Task 1~5)** — `refactor(desktop): 상태 표시·준비도·상태 창 액션·화면 주소 모듈을 더한다 (#177)`.

### Task 6: `main.ts` 배선

**Files:** Modify `desktop/src/main.ts`

- [ ] **Step 1:** 선언과 함수를 지운다: `vite`·`viteApiBase`·`lastStatusLine`(`:187-194`), `modelReadiness`·`readModelReadiness`·`restartingServices`·`actionNotice`(`:547-558`), `apiFileSync`·`feedApiFile`(`:599-617`), `uiMigrating`·`uiMigration`·`migrateUiOriginOnce`(`:629-646`), `READINESS_REFRESH_MS`·`refreshReadiness`·`readinessTimer`(`:1159-1194`), `rendererTarget`(`:1196-1233`), `renderStatus`(`:1394-1418`), `handleServicesAction`·`restartFromStatusWindow`·`trackRestart`(`:1523-1566`).
- [ ] **Step 2:** 만든다 — 옛 자리에서: `const uiOriginMigration = createUiMigrationOnce((setMigrating) => runUiOriginMigration({...}))`(옛 `migrateUiOriginOnce` 자리), `const statusFeed = createStatusFeed<BrowserWindow>({...})`(옛 `renderStatus` 자리 근처 — 화살표 안에서만 다른 const를 읽는다), `const statusActions = createStatusActions({...})`, `const readiness = createReadinessWatch({...})`(옛 `readinessTimer` 자리, `every`는 `setInterval`+`unref`), `const renderer = createRendererTarget({...})`(옛 `rendererTarget` 자리).
- [ ] **Step 3:** 읽는 곳을 바꾼다 — host `assembleParts`의 리더 대입 → `readiness.setReader(...)`, `buildSupervisor`의 `onStatus: renderStatus` → `(s) => statusFeed.render(s)`, `readModelReadiness` 조건부 → `readiness.reader()`, host `removeApiFile` → `statusFeed.removeApiFile()`, host `takeVite` → `renderer.takeVite()`, 종료 cleanup `clearInterval(readinessTimer)` → `readiness.dispose()`, 상태 창 `onAction`·`onAskFailed` → `statusActions`, `servicesViewNow`의 `modelReadiness`·`restarting`·`actionNotice` → 조회, `reattachWindow`의 `rendererTarget(origin)` → `renderer.target(origin)`, 앱 프로토콜 `migrating` → `uiOriginMigration.migrating()`. `buildSupervisor`의 리더는 `const reader = readiness.reader();`로 한 번 읽어 `...(reader === null ? {} : { readModelReadiness: reader })` — 옛 코드처럼 같은 리더 함수를 감독자에 넘긴다(계획 리뷰 Important 2).
- [ ] **Step 4:** `pnpm desktop lint`, `pnpm desktop exec tsc --noEmit -p . --noUnusedLocals`(main.ts 줄 0), `pnpm desktop test`, `pnpm -r run typecheck` → 모두 통과.
- [ ] **Step 5:** 문구 보존 — `git diff -U0 HEAD -- desktop/src/main.ts`의 `-` 줄 한글 리터럴이 `main.ts`나 새 모듈 다섯에 모두 있다.
- [ ] **Step 6:** §4 대조 — `main.ts`에 4단계 상태 이름(`vite`, `viteApiBase`, `apiFileSync`, `modelReadiness`, `readModelReadiness`, `readinessTimer`, `lastStatusLine`, `restartingServices`, `actionNotice`, `uiMigrating`, `uiMigration`)의 `let`·`const` 선언이 없다.
- [ ] **Step 7: 커밋** — `refactor(desktop): main.ts의 남은 4단계 상태를 모듈로 옮긴다 (#177)`.

### Task 7: 문서·패키지 검증·결과 보고

- [ ] **Step 1:** `desktop/CLAUDE.md` 구조 표 — `main.ts` 줄에서 "나머지 앱 상태는 아직 여기 있다" 문구를 지운다(스펙 §9). `app/`·`windows/` 줄에 새 모듈을 적는다.
- [ ] **Step 2:** `rm -rf desktop/out && pnpm desktop:build` → `Bundle hygiene: all checks passed.`
- [ ] **Step 3:** dev 앱 수동 확인(스펙 §8, 계획 리뷰 Important 4) — 기동, 상태 창 열기·서비스 다시 시작(진행 표시·결과 줄), 창 닫기·다시 열기, 메뉴 "다시 시도", ⌘Q 확정·종료 순서. 사용자 요청이 있을 때 PR 뒤에 하고 PR 본문에 결과를 적는다.
- [ ] **Step 4:** 결과 보고 `docs/superpowers/reports/2026-12-11-desktop-main-coordinators-results.md` — 스펙·계획(1~4b) 링크, PR #181~#184와 이 PR, 검증 명령과 결과, 수동 확인 결과, §2 완료 조건별 판정, §4 표 대조, `main.ts` 줄 수(시작 2069 → 끝)와 남은 코드의 성격(§8).
- [ ] **Step 5: 커밋** — `docs: desktop main.ts 코디네이터 분리 결과를 남긴다 (#177)`.
