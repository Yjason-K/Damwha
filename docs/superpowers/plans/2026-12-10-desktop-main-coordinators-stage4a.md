# desktop main.ts 코디네이터 분리 4a단계 — 서비스 수명주기(기동·재시도·감독자·정지) 구현 계획

**Goal:** `main.ts`의 기동 세대·감독자·재시도·정지 상태를 `app/service-lifecycle.ts`가 소유하게 하고, 그 전이(재시도 관문, `manual` 실패 보존, 세대 교체, 종료 중 재시도 차단, 기동 거부 롤백, 자손 스냅샷)를 Vitest로 고정한다.

**Architecture:** electron을 값으로 import하지 않는 제네릭 팩토리 `createServiceLifecycle<W, S>(host)`가 상태를 클로저에 숨긴다. 옮기는 것은 **제어 흐름과 상태 전이**다 — `start`·`startOnce`·`startServices`·`reportFailure`·`scheduleRetry`·`cancelRetry`·`activeWindow`·`captureWorkerDescendants`·`stopServices`·`stopServicesNow`, 그리고 `createSupervisorFor`의 순서와 대입. `createSupervisorFor` 안의 잎(설정 읽기, 저장소 판정, LaunchContext 조립, 고아 회수, 데이터 가드 대화상자, 스펙 조립·`createSupervisor`)은 `main.ts`의 host 함수로 남고, 본문은 옛 코드를 그대로 옮긴다. 동작·로그 문구·순서는 바꾸지 않는다.

**Tech Stack:** TypeScript, Electron 44, Vitest (`pnpm desktop test`), `tsc -p tsconfig.lint.json` (`pnpm desktop lint`).

**Spec:** [`docs/superpowers/specs/2026-12-10-desktop-main-coordinators-design.md`](../specs/2026-12-10-desktop-main-coordinators-design.md) §4, §5, §7 4단계 ("크기: 한 PR 1,000줄 diff를 넘으면 4a·4b로 나눈다")

브랜치: `refactor/issue-177-stage4-service-lifecycle` (dev `5fbcdc21`에서 — 3단계 PR #183 병합 직후). 줄 번호는 `5fbcdc21`의 `desktop/src/main.ts`(2069줄) 기준.

## 4a와 4b의 경계

4단계 전체를 한 PR에 담으면 `main.ts`에서 약 900줄이 빠지고 같은 양이 새 모듈로 들어가 diff가 1,000줄을 크게 넘는다. 스펙 §7의 분할을 따른다.

| 상태 | 4a (이 계획) | 4b |
|---|---|---|
| `generation`, `starting`, `supervisor`, `retryCount`, `retryTimer`, `lastStartFailure`, `launchCtx`, `quitReapTarget`, `knownDbMode`, `configWarning`, `restartNotice`, `repoRoot`, `knownWorkerDescendants`, `guardIo` | 옮긴다 | — |
| `vite`, `viteApiBase` | `main.ts`에 남고 정지 경로가 host `takeVite()`로 가져간다 | `rendererTarget`과 함께 옮긴다 |
| `apiFileSync` | `main.ts`에 남고 정지 경로가 host `removeApiFile()`을 부른다 | `renderStatus`·`feedApiFile`과 함께 |
| `modelReadiness`, `readModelReadiness`, `readinessTimer` | `main.ts`에 남고, 감독자를 세울 때 host `prepareReadiness(mode)`가 채운다 | 옮긴다 |
| `lastStatusLine`, `restartingServices`, `actionNotice`, `uiMigrating`, `uiMigration` | `main.ts` | 옮긴다 |

4a가 끝나도 남은 4b 상태는 4a 모듈의 조회만 읽는다 — 거꾸로 4a 모듈은 4b 상태를 host 함수로만 만진다.

## Global Constraints

- 새 모듈은 electron을 값으로 import하지 않는다(타입 import는 기존 모듈들처럼 허용). 값으로 import하는 것은 이미 테스트가 부르는 electron 없는 모듈뿐: `app/spawn-guard`(`maySpawnServices`), `app/window-flow`(`gateUp`), `app/retry-policy`(`mayAutoRetry`), `app/restore-flow`(`afterIo`·`createIoTracker`), `app/reap-on-quit`(`stopThenReap`·`quitReapDeps`), `services/worker-shutdown`(`captureDescendants`), `windows/status-view`(`failureDetail`), `diagnostics/causes`(`CAUSES`).
- 상태는 클로저 안. 내보내는 것은 조회와 명령뿐.
- 로그·화면 문구(`앱을 시작하지 못했어요`, `config.json의 PORT 값 … 다시 시도합니다.`, `개발 서버(Vite)가 유예 안에 끝나지 않았어요.` 등)를 바꾸지 않는다.
- 옮긴 주석은 함께 옮긴다. `main.ts` 함수 이름을 가리키면 새 이름으로.
- 옛 코드의 `await` 경계와 순서를 **그대로** 지킨다(계획 리뷰 Important 3·Minor 1 반영). host 함수는 옛 `await` 하나에 비동기 host 하나로 대응하고, 그 사이의 조립은 동기 host로 나눈다: `prepareLaunch(cfg)`(동기 — searchDirs·번들 경로·prepareUserDataForPython) → `await freePort()` → `launchContext(cfg, resolved, port, prep)`(동기 — launchEnv·ctx) → `rotateLogs()`(동기) → `knownTrees` → `quitReapTarget` 대입 → `await reapBeforeStart`. 데이터 가드 뒤에는 `assembleParts(cfg, ctx, resolved)`(동기 — readiness 리더 대입, postgres 스펙, 마이그레이션 게이트)를 옛 자리(검사 **앞**)에서 부르고, `activeWindow(mine)` 검사 **뒤에** `buildSupervisor(parts, ctx, trees)`(동기 — `buildSpecs`+`createSupervisor`)를 부른다. 옛 코드와 순서·마이크로태스크가 같다. 판정으로 남길 편차는 없다.
- `tests/`는 `src/`와 같은 트리: `tests/app/service-lifecycle.test.ts`. 커밋 메시지는 한국어.

## Review Focus

1. `manual` 실패(가드 거부·고아 스캔 실패)가 감독자 없이 던져졌을 때 — `lastStartFailure()`가 그 오류를 들고, 재시도 타이머가 걸리지 않는다. 다음 성공이 그것을 지운다. → `a failure before the supervisor exists is kept`.
2. `auto` 실패의 재시도 — 창이 살아 있고·종료 중이 아니고·세대가 같고·`mayAutoRetry`가 참일 때만 `RETRY_DELAYS_MS`(3·8·20초, 셋째부터 20초)로 걸린다. 감독자 상태에 `manual`로 선 서비스가 있으면 걸지 않는다. → `retry delays follow RETRY_DELAYS_MS` / `no retry when a service stands manual`.
3. 종료 중 — `scheduleRetry`가 타이머를 되살리지 않는다(`isQuitting()` 참이면 `undefined`). → `no retry while quitting`.
4. 세대 교체 — 옛 세대의 `activeWindow(mine)`은 null이고, 옛 세대의 기동은 감독자를 세우지 않는다. → `a newer start supersedes the older one`.
5. 감독자 `start()` 거부 — 방금 세운 감독자와 launchCtx를 되돌려, 다음 재시도가 `retry()`가 아니라 새 감독자를 만든다. 자손 스냅샷은 실패가 이전 성공을 덮지 않는다(그 판정은 `captureDescendants`가 하고, 배선은 결과를 그대로 대입한다). → `a rejected supervisor start is rolled back` / `descendant snapshots keep the last success`.

---

### Task 1: `createServiceLifecycle` 모듈과 테스트

**Files:** Create `desktop/src/app/service-lifecycle.ts`, Test `desktop/tests/app/service-lifecycle.test.ts`

**Interfaces (초안 — 구현에서 이름이 바뀌면 판정으로 남긴다):**

```ts
/** 감독자에서 이 모듈이 쓰는 면. 실제 타입은 ReturnType<typeof createSupervisor>. */
export interface LifecycleSupervisor {
  statuses(): ServiceStatus[];
  start(): Promise<void>;
  retry(): Promise<void>;
  stopAll(opts: { graceMs: number; onGraceExpired?: () => Promise<boolean> }): Promise<StopOutcome>;
  runtimeOf(id: ServiceId): { result?: { handle?: ProcessHandle | null } } | undefined;
}

export interface LifecycleHost<W, S extends LifecycleSupervisor, C> {
  // 창·종료
  currentWindow(): W | null;
  isDestroyed(w: W): boolean;
  isQuitting(): boolean;
  showShell(w: W, status: ShellStatus): Promise<void>;
  shellStatus(): ShellStatus;           // main의 shellStatusOf — 이 모듈의 조회를 읽는다
  logPath(id: ServiceId | "supervisor"): string;
  log(line: string): void;
  packaged: boolean;
  // startServices의 잎
  reattach(mine: number): Promise<void>;
  announceRestart(mine: number, notice: string): void;
  reloadConfig(): { notice: string | null; isNew: boolean };
  refreshStatusWindow(): void;
  // createSupervisorFor의 잎 (본문은 옛 코드 그대로)
  readConfig(): Cfg;                    // removeLegacyToken + loadConfig + warning/notes 로그
  resolveRepo(cfg: Cfg): string | null;
  prepareLaunch(cfg: Cfg): P;           // 동기: searchDirs·번들 경로·prepareUserDataForPython
  freePort(): Promise<number>;
  launchContext(cfg: Cfg, repoRoot: string | null, port: number, prep: P): { ctx: LaunchCtx; baseline: ApiEnv };
  rotateLogs(): void;
  knownTrees(ctx: LaunchCtx): KnownTree[];
  reapBeforeStart(runId: string, trees: KnownTree[]): Promise<void>;
  passDataGuard(mine: number, external: boolean): Promise<boolean>;  // 대화상자·releaseHold·app.quit
  assembleParts(cfg: Cfg, ctx: LaunchCtx, repoRoot: string | null): A;  // 동기: readiness 리더(4b 상태)·postgres 스펙·마이그레이션 게이트
  buildSupervisor(parts: A, ctx: LaunchCtx, trees: KnownTree[]): S;     // 동기: buildSpecs + createSupervisor
  runDataGuard(external: boolean, journal: "advance" | "refuse", signal: AbortSignal): Promise<GuardOutcome>;
  // 정지의 잎
  removeApiFile(): Promise<void> | undefined;
  takeVite(): ProcessHandle | null;     // vite·viteApiBase를 비우고 옛 값을 준다
  askGraceExpired(): Promise<boolean>;
  /** stopThenReap(stop, quitReapDeps(target, log)) — 실제 ps·신호를 테스트에서 떼어 낸다 (계획 리뷰 Important 4). */
  stopAndReap(stop: () => Promise<StopOutcome>, target: QuitReapTarget | null): Promise<StopOutcome>;
  descendants(pid: number): Promise<ReadonlySet<number>>;
}

export interface ServiceLifecycle<W, S, C> {
  start(): Promise<void>;
  cancelRetry(): void;
  resetRetries(): void;                 // 메뉴 "다시 시도": retryCount = 0 → cancelRetry
  reportFailure(mine: number, what: string, e: unknown): Promise<void>;
  activeWindow(mine: number): W | null;
  generation(): number;
  supervisor(): S | null;
  lastStartFailure(): unknown;
  launchContext(): { ctx: LaunchCtx; baseline: ApiEnv; mode: DatabaseMode } | null;
  knownDbMode(): "embedded" | "external" | null;
  configWarning(): string | null;
  restartNotice(): string | null;
  repoRoot(): string | null;
  knownDescendants(): ReadonlySet<number> | undefined;
  captureDescendants(): Promise<void>;
  guard(external: boolean, journal: "advance" | "refuse", signal: AbortSignal): Promise<GuardOutcome>;  // guardIo.track
  stopServices(): Promise<StopOutcome>;
}
```

`Cfg`는 `ReturnType<typeof loadConfig>`(타입 import, `config/config.ts`는 electron 없음) — PORT·`databaseMode`를 모듈이 읽는다. `P`·`A`는 host만 아는 불투명 타입(제네릭). `LaunchCtx`는 `Omit<LaunchContext, "signal">`. `runtimeOf(...).result`는 null일 수 있다(`supervisor.ts:184`). 포트 검사(`Number.isInteger(requested) && 1..65535`)와 그 실패 화면은 모듈 안에 둔다 — 판단이라서다.

- [ ] **Step 1: 실패하는 테스트.** 가짜 host(창 하나, `isQuitting` 토글, `showShell` 기록, `buildSupervisor`가 돌려주는 가짜 감독자 — `statuses`·`start`·`retry`·`stopAll`을 조절)와 `vi.useFakeTimers()`.
  - `start creates the supervisor once and retries through it` — 첫 `start()`는 `buildSupervisor` 1회·`sup.start` 1회, 게이트가 서면 `reattach(mine)`. 두 번째 `start()`는 `reloadConfig`·`refreshStatusWindow`·`sup.retry` — `buildSupervisor`는 여전히 1회.
  - `concurrent starts are serialized` — 첫 `start()`가 `sup.start`에서 막혀 있는 동안 두 번째 `start()`는 `startOnce`에 들어가지 않는다(`showShell` 호출 수로 본다).
  - `quitting during the data guard stops before the supervisor` — `passDataGuard`가 기다리는 동안 `isQuitting()`이 참이 되면 `assembleParts`·`buildSupervisor` 0회(옛 `quitting || mine !== generation` 검사). 창이 파괴돼도 `buildSupervisor` 0회(`activeWindow` 검사).
  - `an older generation no longer owns the window` — 첫 `start()`가 끝난 뒤 두 번째 `start()`가 세대를 올리면 `activeWindow(첫 세대)`는 null, `reportFailure(첫 세대, …)`는 화면을 그리지 않는다. (직렬화 때문에 두 기동이 겹치지는 않는다 — 계획 리뷰 Important 1.)
  - `launch steps run in the old order` — host 호출 순서가 `readConfig → resolveRepo → prepareLaunch → freePort → launchContext → rotateLogs → knownTrees → reapBeforeStart → passDataGuard → assembleParts → buildSupervisor → start`.
  - `retry delays follow RETRY_DELAYS_MS` — 게이트가 `auto` 실패로 내려가 있으면 `showShell`에 `retryInSeconds` 3, 다음 8, 다음 20, 다음 20. 타이머를 진행하면 `start`가 다시 돈다.
  - `no retry when a service stands manual` — 감독자 상태에 `manual` 실패가 있으면 `retryInSeconds` 없음, 이전 타이머도 지운다.
  - `no retry while quitting` — `isQuitting()` 참이면 `reportFailure`가 타이머를 걸지 않는다(그리고 `activeWindow`가 null이라 화면도 안 그린다).
  - `a failure before the supervisor exists is kept` — `reapBeforeStart`가 던지면 `lastStartFailure()`가 그 오류, `log`에 `앱을 시작하지 못했어요 — …`. 그 오류가 `manual`(`ServiceFailure(…, "manual")`)이면 재시도 없음. 다음 성공한 `start()` 뒤 `lastStartFailure()`는 null.
  - `an invalid PORT shows the cause and schedules a retry` — `readConfig`가 PORT `70000`을 주면 `buildSupervisor` 0회, 화면 `detail`에 `config.json의 PORT 값 70000은(는) 1~65535의 정수가 아니에요. 값을 고치면 다시 시도합니다.`, `retryInSeconds` 3.
  - `a rejected supervisor start is rolled back` — `sup.start` 거부 → `supervisor()`·`launchContext()` null, 다음 `start()`가 `buildSupervisor`를 다시 부른다.
  - `state is filled in order` — `knownDbMode()`가 `passDataGuard` 호출 시점에 이미 채워져 있고, `supervisor()`가 `sup.start` 호출 시점에 이미 그 감독자다(onStatus가 그 사이에 읽는다).
  - `descendant snapshots keep the last success` — 감독자 worker 핸들이 살아 있을 때 `captureDescendants()` → `knownDescendants()`가 그 집합, 핸들이 죽은 뒤 다시 → 그대로.
  - `stopServices waits for guard io and stops vite and the supervisor` — 진행 중인 `guard()`가 끝난 뒤에야 `stopAndReap`이 불리고, `removeApiFile`이 `takeVite`보다 먼저, Vite가 유예 뒤에도 살아 있으면 결과가 `stopped:false`이고 `detail`에 `개발 서버(Vite)가 유예 안에 끝나지 않았어요.`. `stopAndReap`에 넘긴 `stop`이 `stopAll({ graceMs: 5000, onGraceExpired })`을 부르고, 대상은 `knownTrees` 뒤에 대입한 `{ runId, trees }`.
  - `stopServices waits for both and prefers the supervisor error` — Vite 정지와 `stopAndReap`이 둘 다 거부하면 둘 다 끝난 뒤 감독자 쪽 오류로 거부한다. 감독자가 없으면 `stop`은 `{stopped:true, leaked:[]}`.
- [ ] **Step 2: RED 확인.** `pnpm --filter damwha-desktop exec vitest run tests/app/service-lifecycle.test.ts` → 모듈 없음.
- [ ] **Step 3: 구현.** 옛 함수 본문을 옮기고 전역 읽기·쓰기를 클로저 변수와 host로 바꾼다. 상수 `RETRY_DELAYS_MS`·`STOP_GRACE_MS`도 옮긴다(`STOP_GRACE_MS`는 `main.ts`의 `rendererTarget`도 쓰므로 export하고 `main.ts`가 import한다).
- [ ] **Step 4: GREEN.** 같은 명령 → 통과. `pnpm desktop lint`.
- [ ] **Step 5: 커밋.** `refactor(desktop): 기동·재시도·감독자·정지 상태를 소유하는 service-lifecycle을 더한다 (#177)`

### Task 2: `main.ts` 배선

- [ ] 4a 상태 선언과 옮긴 함수를 지운다. `const lifecycle = createServiceLifecycle<BrowserWindow, Supervisor, LoadedConfig>({...})`를 `quitCoordinator` 아래에 만든다. 뒤에 정의되는 `const`(`statusWindow`·`languageBridge`·`migrationWatch`·`reloadConfig` 등)는 화살표 안에서만 읽는다.
- [ ] host 함수 본문: `readConfig`·`resolveRepo`·`launchContext`·`knownTrees`·`reapBeforeStart`·`prepareReadiness`·`buildSupervisor`는 옛 `createSupervisorFor`의 해당 줄을 그대로. `passDataGuard`는 옛 함수 그대로(내부의 `guardOnce`는 `lifecycle.guard`, `activeWindow`는 `lifecycle.activeWindow`). `runDataGuard`는 옛 `guardOnce`에서 `guardIo.track`을 뺀 본문(`layout`·`binaries`는 `pgLayout(app.getPath("userData"))`·`pgBinaries(bundleDir("postgres"))`로 다시 만든다 — 경로 계산뿐이다). `buildSupervisor` 안의 `preLaunch`는 `lifecycle.guard(false, "refuse", signal)`.
- [ ] 계획 리뷰 Minor 3의 자리도 빠짐없이: `stopOwnWorker`의 `knownWorkerDescendants`(`:846`), `shellStatusOf`·`servicesViewNow`의 `restartNotice`·`configWarning`(`:1304`·`:1318`), 첫 기동과 메뉴의 `start()`(`:1967`·`:2016`).
- [ ] 남는 읽기를 조회로: `supervisor` → `lifecycle.supervisor()`(`currentApiOrigin`·`feedApiFile`·`currentApiTarget`·`migrateUiOriginOnce`·`statusWindow.statuses`·`listExternalWorkers`·`restartFromStatusWindow`·`activate`), `generation` → `lifecycle.generation()`(`renderStatus`·`activate`), `activeWindow` → `lifecycle.activeWindow`, `lastStartFailure`·`launchCtx`·`knownDbMode`·`configWarning`·`restartNotice`·`repoRoot`·`knownWorkerDescendants` → 각 조회. 메뉴 `onRetry`의 `retryCount = 0; cancelRetry();` → `lifecycle.resetRetries()`. 종료 정리의 `cancelRetry()` → `lifecycle.cancelRetry()`. `captureDescendants: captureWorkerDescendants` → `() => lifecycle.captureDescendants()`, `stopServices` → `() => lifecycle.stopServices()`.
- [ ] 검증: `pnpm desktop lint`, `pnpm desktop test`, `pnpm -r run typecheck`, 지운 리터럴 보존. `/usr/bin/grep`으로 4a 상태 이름이 `main.ts`에 선언·대입으로 남지 않았는지.
- [ ] 커밋: `refactor(desktop): main.ts의 기동·재시도·감독자·정지 상태를 service-lifecycle로 옮긴다 (#177)`

### Task 3: 문서·빌드

- [ ] `desktop/CLAUDE.md` 구조 표: `main.ts` 줄과 `app/` 줄에 `service-lifecycle`.
- [ ] 스펙 §8: 4단계는 packaged 빌드를 요구한다 — `pnpm desktop:build`(+ `check-bundle`). 빌드 전 `desktop/out`을 통째로 지운다.
- [ ] 커밋: `docs(desktop): 구조 표에 service-lifecycle을 적는다 (#177)`

## 검증 (스펙 §8)

- `pnpm desktop lint` · `pnpm desktop test` · `pnpm -r run typecheck` · `pnpm desktop:build`.
- dev 앱 수동: 첫 기동, 서비스 › 다시 시도, 상태 창 "서비스 다시 시작", 창 닫기·다시 열기, 녹음 중 ⌘Q 취소·확정, 유휴 ⌘Q.
- 계획을 Codex에 먼저 보이고, 구현 뒤 다시 Codex 리뷰.
