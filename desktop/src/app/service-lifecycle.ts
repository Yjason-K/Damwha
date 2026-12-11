import type { ApiEnv, DatabaseMode, LoadedConfig } from "../config/config";
import { CAUSES } from "../diagnostics/causes";
import type { KnownTree } from "../process/orphans";
import type { ProcessHandle } from "../process/handle";
import { captureDescendants as captureWorkerDescendants } from "../services/worker-shutdown";
import type { LaunchContext, ServiceId, ServiceStatus, StopOutcome } from "../services/types";
import type { ShellStatus } from "../windows/shell-window";
import { failureDetail } from "../windows/status-view";
import type { GuardOutcome } from "./data-guard";
import type { QuitReapTarget } from "./reap-on-quit";
import { afterIo, createIoTracker } from "./restore-flow";
import { mayAutoRetry } from "./retry-policy";
import { maySpawnServices } from "./spawn-guard";
import { gateUp } from "./window-flow";

/**
 * 서비스 수명주기 — 기동 세대·감독자·재시도·정지 (이슈 #177 4a단계).
 *
 * main.ts에 있던 start/startOnce/startServices/reportFailure/scheduleRetry/cancelRetry/activeWindow, 자손 스냅샷,
 * 정지 경로, 그리고 감독자를 세우는 **순서와 대입**이 여기 있다. 그 안의 잎(설정 읽기, 번들 경로, 고아 회수, 데이터
 * 가드 대화상자, 스펙 조립과 createSupervisor)은 main.ts의 host 함수다 — 옛 `await` 하나에 비동기 host 하나가
 * 대응하고, 그 사이의 조립은 동기 host로 나눠 옛 코드와 순서·마이크로태스크 경계가 같다.
 *
 * electron을 값으로 import하지 않는다.
 */

/** 실패 후 자동 재시도 간격. 세 번째부터는 사람이 손 쓸 문제라 늘리지 않는다. */
export const RETRY_DELAYS_MS = [3_000, 8_000, 20_000];
export const STOP_GRACE_MS = 5_000;

export type LaunchCtx = Omit<LaunchContext, "signal">;

/** 감독자에서 이 모듈이 쓰는 면. 실제 타입은 ReturnType<typeof createSupervisor>. */
export interface LifecycleSupervisor {
  statuses(): ServiceStatus[];
  start(): Promise<void>;
  retry(): Promise<void>;
  stopAll(opts: { graceMs: number; onGraceExpired?: () => Promise<boolean> }): Promise<StopOutcome>;
  runtimeOf(id: ServiceId): { result: { handle: ProcessHandle | null } | null } | undefined;
}

export interface LifecycleHost<W, S extends LifecycleSupervisor, P, A> {
  // 창·종료
  currentWindow(): W | null;
  isDestroyed(w: W): boolean;
  isQuitting(): boolean;
  showShell(w: W, status: ShellStatus): Promise<void>;
  /** main의 shellStatusOf — 이 모듈의 조회를 읽는다. */
  shellStatus(): ShellStatus;
  logPath(id: ServiceId | "supervisor"): string;
  log(line: string): void;
  packaged: boolean;
  // startServices의 잎
  reattach(mine: number): Promise<void>;
  announceRestart(mine: number, notice: string): void;
  reloadConfig(): { notice: string | null; isNew: boolean };
  refreshStatusWindow(): void;
  // 감독자를 세우는 잎 (본문은 옛 createSupervisorFor 그대로)
  /** removeLegacyToken + loadConfig + warning·notes 로그. */
  readConfig(): LoadedConfig;
  resolveRepo(cfg: LoadedConfig): string | null;
  /** searchDirs·번들 경로·prepareUserDataForPython. */
  prepareLaunch(cfg: LoadedConfig): P;
  freePort(): Promise<number>;
  /** launchEnv와 LaunchContext. */
  launchContext(cfg: LoadedConfig, repoRoot: string | null, port: number, prep: P): { ctx: LaunchCtx; baseline: ApiEnv };
  /** 스트림이 열리기 전의 로그 회전. */
  rotateLogs(): void;
  knownTrees(ctx: LaunchCtx): KnownTree[];
  reapBeforeStart(runId: string, trees: KnownTree[]): Promise<unknown>;
  /** 데이터 가드와 보류 대화상자 (true = 기동을 잇는다). */
  passDataGuard(mine: number, external: boolean): Promise<boolean>;
  /** readiness 리더(4b 상태)·postgres 스펙·마이그레이션 게이트. */
  assembleParts(cfg: LoadedConfig, ctx: LaunchCtx, repoRoot: string | null): A;
  /** buildSpecs + createSupervisor. */
  buildSupervisor(parts: A, ctx: LaunchCtx, trees: KnownTree[]): S;
  /** 데이터 가드 한 번의 본문. guardIo 등록은 이 모듈이 한다. */
  runDataGuard(external: boolean, journal: "advance" | "refuse", signal: AbortSignal): Promise<GuardOutcome>;
  // 정지의 잎
  removeApiFile(): Promise<void> | undefined;
  /** vite·viteApiBase를 비우고 옛 Vite를 준다 (4b에서 이 모듈로 들어온다). */
  takeVite(): ProcessHandle | null;
  askGraceExpired(): Promise<boolean>;
  /** stopThenReap(stop, quitReapDeps(target, log)). */
  stopAndReap(stop: () => Promise<StopOutcome>, target: QuitReapTarget | null): Promise<StopOutcome>;
  descendants(pid: number): Promise<Set<number>>;
}

export interface ServiceLifecycle<W, S> {
  /** 동시 호출을 직렬화한다. 메뉴 재시도와 자동 재시도가 겹칠 수 있다. */
  start(): Promise<void>;
  cancelRetry(): void;
  /** 메뉴 "다시 시도" — 횟수를 되돌리고 걸린 타이머를 지운다. */
  resetRetries(): void;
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
  guard(external: boolean, journal: "advance" | "refuse", signal: AbortSignal): Promise<GuardOutcome>;
  stopServices(): Promise<StopOutcome>;
}

function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function createServiceLifecycle<W, S extends LifecycleSupervisor, P, A>(
  host: LifecycleHost<W, S, P, A>,
): ServiceLifecycle<W, S> {
  let retryCount = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * start()가 겹치면 한 호출이 다른 호출의 자식을 죽이고도 이전 호출이 계속 전역 상태를
   * 갱신한다. 세대 번호로 최신 호출만 전역 상태와 창을 건드리게 한다.
   */
  let generation = 0;
  let starting: Promise<void> | null = null;
  /** 넷을 쥔 감독자. 실행당 하나다 — 아래 startServices의 주석에 이유가 있다. */
  let supervisor: S | null = null;
  /**
   * 감독자가 쥔 LaunchContext와, 그 env를 만든 config.json의 값(baseline). 재시도가 파일을 다시
   * 읽어 ctx.env에 얹을 때 "파일에서 온 값"과 "prepare()가 옮긴 값"을 가르는 기준이 baseline이다
   * (config.ts의 refreshEnv).
   */
  let launchCtx: { ctx: LaunchCtx; baseline: ApiEnv; mode: DatabaseMode } | null = null;
  /**
   * 종료 회수(B층, app/reap-on-quit.ts)가 볼 이번 실행의 run-id와 트리. createSupervisorFor가 트리를 계산하는 자리 —
   * 어떤 자식보다 먼저 — 에서 채우고 **지우지 않는다.** launchCtx·supervisor와 수명을 같이하지 않는 것이 요점이다:
   * B층은 핸들도 감독자 상태도 보지 않아야 A층이 놓친 것을 찾는다. 재시도가 다시 채우면 최신 것이 이긴다(run-id는
   * 실행 내내 같고, 자식을 띄우는 자기 트리도 같다). null이면 — 감독자를 세우기 전에 종료했으면 —
   * 이번 실행의 자식이 있을 수 없어 B층을 건너뛴다.
   */
  let quitReapTarget: QuitReapTarget | null = null;
  /**
   * "이 값은 앱을 다시 켜야 바뀌어요" 안내. 재적용기가 매번 다시 계산하므로 어긋남이 풀리면
   * 저절로 null이 된다. 화면이 이것을 말하지 않으면 사용자는 자기 수정이 왜 안 먹는지 알 길이
   * 없고, 그 침묵이 재리뷰 §4-1의 절반이었다.
   */
  let restartNotice: string | null = null;
  /** config.json이 말했지만 앱이 쓰지 않은 값의 경고(loadConfig의 warning). 화면과 상태 창의 안내 줄에 남긴다. */
  let configWarning: string | null = null;
  /** 이번 실행이 쓰는 저장소 체크아웃. dev만 갖는다 — resolveRepoRoot가 정하고 Vite 기동도 이것을 쓴다. */
  let repoRoot: string | null = null;
  /**
   * 종료 전에 찍어 둔 worker 자손 pid. `undefined`와 빈 Set은 **다른 뜻**이다 —
   * worker-shutdown.ts의 knownDescendants 주석에 있다.
   *
   * 이 변수가 있는 이유(이월 결함 N2): supervisor가 먼저 죽으면 그 `--once` 자식과 그것이
   * 띄운 `mlx_lm.server`는 pid 1로 재부모화되어 **그 뒤 어떤 ppid BFS에도 보이지 않는다.**
   * stopWorkerProcess는 진입해서야 자손을 찍으므로 그 경우 빈 집합만 보고 "깨끗함"을
   * 보고했다. 살아 있을 때 찍어 두는 일은 모듈 밖에서만 할 수 있어서 이 자리에 있다.
   */
  let knownWorkerDescendants: ReadonlySet<number> | undefined;
  /** 데이터 가드의 파일 I/O. stopServices가 기다린다 (Phase 6b-2 스펙 §5.2). */
  const guardIo = createIoTracker();
  /** 감독자 없이 던진 마지막 기동 실패. 창 재열기가 manual 실패를 자동 재시도하지 않게 한다 (§5.2 "가드 실패의 상태"). */
  let lastStartFailure: unknown = null;
  /**
   * config.json으로 정해진 DB 모드. `launchCtx`는 감독자를 만든 **뒤**에야 대입되므로(currentDatabaseMode) 가드 직후의
   * 메뉴 판정에는 쓸 수 없다 — 모드를 모르면 되돌리기를 막는다(계획 검증 [3]).
   */
  let knownDbMode: "embedded" | "external" | null = null;

  function cancelRetry(): void {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  /**
   * 이 세대가 아직 화면을 건드리고 자식을 띄워도 되는가. 아니면 null이고, 부른 쪽은 물러난다.
   * 예전에는 `mine !== generation || win === null`만 보는 검사가 네 군데 흩어져 있었다.
   *
   * 판정은 spawn-guard.ts에 있다 — electron 전역을 **읽는 일**만 여기 남는다. 같은 규칙을 두 벌
   * 적으면(여기 하나, 스폰 직전에 하나) 한쪽만 고치는 사고가 나므로 그 술어는 하나다. 세 조건의
   * 근거는 그 모듈의 주석에 있다.
   */
  function activeWindow(mine: number): W | null {
    const current = host.currentWindow();
    const may = maySpawnServices({
      quitting: host.isQuitting(),
      generation,
      mine,
      hasWindow: current !== null && !host.isDestroyed(current),
    });
    return may ? current : null;
  }

  function scheduleRetry(): number | undefined {
    // 종료 중에는 걸지 않는다. before-quit이 cancelRetry()를 돌린 **뒤에** 기동 중이던
    // startOnce가 깨어나 여기 닿을 수 있고, 그러면 종료가 방금 치운 타이머가 되살아나
    // 아무도 치우지 않는다. 화면 문구의 "N초 뒤 재시도"도 거짓말이 된다.
    if (host.isQuitting()) return undefined;
    const delay = RETRY_DELAYS_MS[Math.min(retryCount, RETRY_DELAYS_MS.length - 1)];
    retryCount += 1;
    cancelRetry();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void start();
    }, delay);
    return Math.round(delay / 1000);
  }

  /** 동시 호출을 직렬화한다. 메뉴 재시도와 자동 재시도가 겹칠 수 있다. */
  function start(): Promise<void> {
    const run = (starting ?? Promise.resolve()).then(() => startOnce());
    starting = run.catch(() => undefined);
    return run;
  }

  /**
   * 실패를 화면과 재시도로 바꾼다. startOnce와 activate가 **같은** 안전망을 쓴다 — Task 12는
   * 이것을 startOnce에만 뒀고, activate의 loadURL 거부는 supervisor.log 한 줄로 끝나 창이
   * 영구히 빈 흰 화면으로 남았다 (리뷰 Important-3).
   */
  async function reportFailure(mine: number, what: string, e: unknown): Promise<void> {
    host.log(`${what} — ${reasonOf(e)}`);
    const target = activeWindow(mine);
    if (target === null) return;
    // null이 아니라 지금 감독자의 상태를 본다 — 이미 manual로 선 서비스가 있는데도 그 사실을
    // 못 보고 auto로 읽으면(예: showShell 자체가 거부한 경우) 사람 손이 필요한 실패에 타이머를
    // 다시 건다 (Task 12 fix round 1).
    const seconds = mayAutoRetry(supervisor?.statuses() ?? null, e) ? scheduleRetry() : undefined;
    await host
      .showShell(target, {
        state: "failed",
        detail: failureDetail(what, reasonOf(e)),
        retryInSeconds: seconds,
        logPath: host.logPath("supervisor"),
      })
      .catch(() => undefined);
  }

  /**
   * startOnce는 startServices를 감싸기만 한다. 이 wrapper가 있는 이유는 그 안쪽이 **스스로**
   * 던지는 예외에 실패 경로가 없었다는 것이다 — 던질 수 있는 지점이 전부
   * `showStatus({state:"starting"})` 뒤라, 예외 하나가 앱을 "준비 중" 화면에 영원히
   * 세웠다. 상태 갱신도, 재시도도, 로그도 없다. 이 Phase가 이미 두 번 값을 치른 조용한
   * 정지와 같은 모양이고, 이번 문은 사용자가 직접 고치는 파일(`config.json`)에서 열린다.
   */
  async function startOnce(): Promise<void> {
    const w = host.currentWindow();
    if (w === null || host.isDestroyed(w)) return;
    generation += 1;
    const mine = generation;
    try {
      await startServices(mine);
      lastStartFailure = null;
    } catch (e) {
      lastStartFailure = supervisor === null ? e : null;
      await reportFailure(mine, "앱을 시작하지 못했어요", e);
    }
  }

  async function startServices(mine: number): Promise<void> {
    const opening = activeWindow(mine);
    if (opening === null) return;
    await host.showShell(opening, { state: "starting" });

    const existing = supervisor;
    // 담화 화면이 붙은 뒤에도 사용자에게 닿아야 하는 안내. 아래 reattach 다음에 쓴다.
    let announce: string | null = null;
    if (existing === null) {
      if (!(await createSupervisorFor(mine))) return;
    } else {
      // 재시도 전에 config.json을 다시 읽는다. 실패 화면이 "값을 고치면 다시 시도합니다"라고
      // 적는데 ctx.env가 감독자 생성 시점에 얼어붙으면 그 문장이 거짓이 된다 (완료 기준 P2-C8).
      // 실행 중에 바꿀 수 없는 키는 바꾸지 않고 안내를 돌려준다 — shellStatusOf가 그것을 화면에
      // 얹는다.
      const reloaded = host.reloadConfig();
      restartNotice = reloaded.notice;
      // 상태 창이 떠 있으면 거기에도 싣는다. 대화상자(아래 announce)는 그대로 둔다 — 상태 창은 열려
      // 있지 않을 수 있다.
      host.refreshStatusWindow();
      if (reloaded.isNew && reloaded.notice !== null) announce = reloaded.notice;
      // 이미 감독자가 있으면 **다시 만들지 않는다.** 두 번째 감독자를 세우면 첫 감독자가 쥔
      // 자식들의 유일한 참조가 사라져 아무도 그들을 내리지 못하고, 넷이 두 벌 뜬다 (P2-C4).
      // 재시도는 감독자 자신의 입구를 쓴다 — prepare()를 건너뛰고 아직 못 뜬 것부터 잇는다
      // (supervisor.ts의 retry 주석).
      await existing.retry();
    }

    // openWindowFlow와 같은 술어다(window-flow.ts의 gateUp) — 둘이 갈리면 한쪽은 재시도로, 다른
    // 쪽은 붙이기로 간다.
    if (!gateUp(supervisor?.statuses() ?? null)) {
      const target = activeWindow(mine);
      if (target === null) return;
      // 사람 손이 필요한 실패면 타이머를 걸지 않는다 — 마이그레이션이 20초마다 재실행되고 백업이 쌓인다 (Phase 3 스펙 §6.7).
      const mayRetry = mayAutoRetry(supervisor?.statuses() ?? null);
      // 이전(auto) 실패가 걸어 둔 타이머가 있으면 지운다 — 그 타이머가 그대로 남으면, 지금은
      // manual로 선 게이트인데도 이전 타이머가 한 번 더 깨어나 재시도를 걸고 마이그레이션
      // 게이트를 다시 돌려 백업을 하나 더 쌓는다 (Task 12 fix round 1).
      if (!mayRetry) cancelRetry();
      const retryInSeconds = mayRetry ? scheduleRetry() : undefined;
      await host.showShell(target, { ...host.shellStatus(), retryInSeconds });
      return;
    }
    retryCount = 0;
    // origin은 감독자의 런타임에서 읽는다. Phase 1의 전역 apiOrigin은 이제 쓰지 않는다.
    await host.reattach(mine);
    // 여기까지 왔다는 것은 담화 화면이 붙었다는 뜻이고, 그 뒤로 shellStatusOf의 안내 줄은
    // **어떤 화면에도 닿지 않는다** — renderStatus는 붙은 창을 다시 그리지 않는다
    // (mayRenderShell, shell-latch.ts). 그런데 embed는 게이트가 아니라서 "API는 running,
    // embed만 failed"가 설계상 정상이고(스펙 §6.7), 그 상태에서 사용자가 고치는 값이 바로
    // EMBED_SERVICE_PORT다 — 안내가 가장 필요한 조합이 정확히 안내가 사라지는 조합이었다
    // (재재리뷰 §3-2). 사용자가 "다시 시도"를 눌러 직접 물은 질문이므로 답은 화면에 있어야
    // 한다: 네이티브 대화상자로 띄운다 (스펙 §6.11). 새 안내일 때만 띄우므로 재시도를
    // 거듭해도 모달이 쌓이지 않는다 (config-reload.ts의 isNew).
    if (announce !== null) host.announceRestart(mine, announce);
  }

  /**
   * 감독자를 세운다. 세울 수 없는 이유(설정 오류)를 화면에 적었으면 false를 돌려주고,
   * 부른 쪽은 물러난다. 던지는 실패(저장소 부재)는 startOnce의 catch가 받는다.
   */
  async function createSupervisorFor(mine: number): Promise<boolean> {
    const cfg = host.readConfig();
    configWarning = cfg.warning ?? null;

    const requested = Number(cfg.env.PORT);
    /**
     * `choosePort`는 1~65535의 정수가 아니면 **던진다.** `config.json`은 사용자가 직접
     * 고치는 파일이고 PORT는 API의 zod가 아니라 데스크톱 main이 먼저 먹는 값이라,
     * `{"PORT": 70000}` 한 줄이 기동을 예외로 끝냈다. 어댑터가 못 쓸 값을 3000으로 되돌리긴
     * 하지만, 그 상태로 조용히 기동하지 않고 화면에 원인을 적는다 — 사용자가 지정하지 않은
     * 포트에 말없이 붙는 것은 보이지 않는 오동작이다. 파일을 고치면 다음 재시도가 읽는다.
     */
    if (!(Number.isInteger(requested) && requested >= 1 && requested <= 65535)) {
      const target = activeWindow(mine);
      if (target === null) return false;
      const seconds = scheduleRetry();
      await host.showShell(target, {
        state: "failed",
        detail: [
          cfg.warning,
          `config.json의 PORT 값 ${JSON.stringify(cfg.env.PORT)}은(는) 1~65535의 정수가 아니에요. 값을 고치면 다시 시도합니다.`,
        ]
          .filter((s): s is string => typeof s === "string" && s.length > 0)
          .join(" / "),
        retryInSeconds: seconds,
        logPath: host.logPath("supervisor"),
      });
      return false;
    }

    // packaged는 항상 null이다 — 저장소를 묻지도 읽지도 않는다. dev만 못 찾으면 여기서 멈춘다 (스펙 §6.3).
    const resolved = host.resolveRepo(cfg);
    if (!host.packaged && resolved === null) throw new Error(CAUSES.repoRootMissing.text);
    repoRoot = resolved;

    const prep = host.prepareLaunch(cfg);
    // LLM 서버의 주소는 앱이 빈 포트로 정한다. worker는 그 포트에 서버가 이미 있으면 **재사용만** 하고
    // 소유하지 않는다(llm_server.py) — 고정 포트(개발 .env의 8000)를 쓰면 사람이 손으로 띄운 서버를 앱의
    // worker가 그대로 쓰게 되고, 그 서버의 모델도 수명도 앱이 모른다. 실제 bind는 job 직전이라 그 사이 다른
    // 프로세스가 포트를 가져갈 수 있고, 그때는 LLM 서버 기동 실패로 드러난다.
    const { ctx, baseline } = host.launchContext(cfg, resolved, await host.freePort(), prep);
    // 스트림이 열린 뒤 옮기면 열린 핸들이 옮겨진 파일을 계속 가리킨다 — 띄우기 전에 돌린다.
    host.rotateLogs();

    // 이전 실행이 남긴 고아를 **어떤 서비스보다 먼저** 내린다 (Phase 4 스펙 §6.5) — 뒤에 하면 새로 띄운 것과
    // 잠시 공존하고, 고아 worker와 새 worker가 같은 job을 집는다. 트리는 dev·packaged 두 벌이다(하나의 userData를
    // 두 빌드가 함께 쓴다) — ctx.bins는 이번 실행의 한 벌뿐이다. 스캔이 실패하면 manual 실패로 던지고
    // (app/reap-on-start.ts) startOnce의 catch가 원인과 "다시 시도"를 그린다. 감독자가 아직 없으므로 아무것도
    // 뜨지 않고, 메뉴의 "다시 시도"는 이 자리부터 다시 돈다.
    const trees = host.knownTrees(ctx);
    quitReapTarget = { runId: ctx.runId, trees };
    await host.reapBeforeStart(ctx.runId, trees);

    const mode = cfg.databaseMode;
    // 데이터 가드 (Phase 6b-2 스펙 §5.2) — 감독자가 postgres를 launch하기 전에 반드시 통과한다. 고아를 내린 뒤라
    // 스토리지에 쓰는 앱 소유 프로세스가 없다(reapBeforeStart가 생존자를 거부한다).
    // knownDbMode를 가드 **전에** 채운다 — 가드 안의 메뉴 다시 그리기가 외부 모드를 알아야 한다.
    knownDbMode = mode.kind;
    if (!(await host.passDataGuard(mine, mode.kind === "external"))) return false;
    // 가드를 기다리는 동안 종료(stopServices)나 새 기동이 끼었으면 감독자를 세우지 않는다.
    if (host.isQuitting() || mine !== generation) return false;
    const parts = host.assembleParts(cfg, ctx, resolved);

    // 자식을 띄우기 전에 한 번 더 본다. 여기까지 오는 길에는 await가 있고(준비 화면, 빈 포트 조회 —
    // 예전에는 상한 없는 폴더 선택 대화상자도 있었다), 그 사이에 ⌘Q가 들어오면 stopAll()은
    // supervisor를 null로 스냅숏해 아무것도 정리하지 않고 끝난다. 그 **뒤에** 이 컨티뉴에이션이
    // postmaster와 detached 자식 둘을 띄우면 아무도 정리하지 않는 프로세스가 된다.
    // 감독자가 선 뒤로는 감독자 자신의 stopping/pending이 같은 일을 하므로, 구멍은 정확히
    // supervisor가 아직 null인 이 구간 하나다 — Phase 1의 runStart에 있던 검사와 같다
    // (리뷰 Important-2).
    if (activeWindow(mine) === null) return false;

    const created = host.buildSupervisor(parts, ctx, trees);
    // start()가 끝나기 전에 대입해야 한다 — onStatus가 그 사이에 여러 번 발화하고, shellStatusOf()는
    // supervisor에서 상태를 읽는다. 대입이 뒤면 기동 화면에 서비스 줄이 한 줄도 안 뜬다.
    supervisor = created;
    launchCtx = { ctx, baseline, mode: cfg.databaseMode };

    try {
      await created.start();
    } catch (e) {
      // 거부된 기동이 감독자를 남기면 이후 모든 재시도가 retry() 분기로 가 prepare()를 **영영**
      // 건너뛴다. 그러면 EMBED_SERVICE_URL이 채워지지 않고 embedSpec의 클로저 url이 ""로 남아
      // readiness가 180초 뒤 failed로 떨어진다. Task 5가 rt.result로 같은 모양의 사고를 냈다
      // (리뷰 Minor-2). 버려도 고아가 되는 자식은 없다 — start()가 거부할 수 있는 지점은
      // prepare() 하나이고(bringOnce는 자기 예외를 전부 상태로 바꾼다) 그것은 어떤 launch보다
      // 먼저 돈다.
      if (supervisor === created) supervisor = null;
      if (launchCtx?.ctx === ctx) launchCtx = null;
      throw e;
    }
    return true;
  }

  /** 앱이 소유한 worker supervisor의 핸들. 없으면(외부 채택·미기동) undefined다. */
  function ownWorkerHandle() {
    return supervisor?.runtimeOf("worker")?.result?.handle ?? undefined;
  }

  /**
   * supervisor가 아직 살아 있는 지금 자손을 찍어 둔다. 판정(살아 있을 때만 찍는다, 실패가
   * 이전 성공을 덮지 않는다)은 services/worker-shutdown.ts에 있다 — 여기 두면 어떤 테스트도 부를 수 없다.
   */
  async function captureDescendants(): Promise<void> {
    const handle = ownWorkerHandle();
    knownWorkerDescendants = await captureWorkerDescendants(knownWorkerDescendants, {
      pid: () => handle?.pid,
      alive: () => handle?.alive() ?? false,
      descendants: host.descendants,
      log: host.log,
    });
  }

  /**
   * 앱 종료의 서비스 정지. 감독자 역순 종료(A층) 뒤에 핸들과 무관한 종료 회수(B층)를 붙이고, dev의 Vite를 나란히 내린다
   * (Phase 4 스펙 §6.5 "종료 절차"). A층 → B층의 순서·던진 경로·판정 합치기는 app/reap-on-quit.ts의 stopThenReap에 있다.
   *
   * **quit-flow.ts가 아니라 여기다.** runQuitFlow는 이 함수를 부를 뿐이고, 이 함수 자체가 거부하면 quit-coordinator의
   * `.catch`가 quitNow()로 간다 — B층이 runQuitFlow 안에 있으면 그 경로에서 건너뛰어진다. B층이 합친 결과는
   * runQuitFlow의 "남은 것" 판정(`!out.stopped` → leftoverNotice)으로 그대로 간다.
   *
   * Vite는 감독자가 모르는 자식이라 여기서 직접 내린다. B층의 대상(번들 python)이 아니므로 A층·B층 사슬 **밖에서**
   * 나란히 돌고, 합치기는 사슬이 끝난 뒤에 한다 — B층이 A층의 남은 pid를 다시 보고 사유를 고칠 때 Vite의 줄이
   * 섞이지 않게. 유예 안에 안 끝난 Vite도 결과에 실어 보낸다 — P2-C4가 세는 "앱이 만든 프로세스"에는 그 node도
   * 들어간다.
   *
   * 둘이 **모두 끝난 뒤에** 반환한다(allSettled). Promise.all이면 Vite가 먼저 거부하는 순간 반환해, stopAll이 worker의
   * 정중한 정지(유예 90초) 한가운데인데 runQuitFlow가 앱을 끝내 버린다. 거부는 그 뒤에 그대로 던진다 — 감독자 쪽 거부를
   * 먼저 본다.
   */
  async function stopServicesNow(): Promise<StopOutcome> {
    // 서비스를 내리기 전에 지운다 — 내려가는 동안 CLI가 죽어 가는 API에 붙지 않게.
    await host.removeApiFile();
    const v = host.takeVite();
    const sup = supervisor;
    const [viteSettled, supSettled] = await Promise.allSettled([
      (async (): Promise<number[]> => {
        if (v === null) return [];
        await v.stop(STOP_GRACE_MS);
        return v.alive() && v.pid !== undefined ? [v.pid] : [];
      })(),
      host.stopAndReap(
        () =>
          sup === null
            ? Promise.resolve<StopOutcome>({ stopped: true, leaked: [] })
            : sup.stopAll({ graceMs: STOP_GRACE_MS, onGraceExpired: host.askGraceExpired }),
        quitReapTarget,
      ),
    ]);
    if (supSettled.status === "rejected") throw supSettled.reason;
    if (viteSettled.status === "rejected") throw viteSettled.reason;
    const out = supSettled.value;
    const viteLeaked = viteSettled.value;
    if (viteLeaked.length === 0) return out;
    return {
      stopped: false,
      leaked: [...out.leaked, ...viteLeaked],
      detail: [out.detail, "개발 서버(Vite)가 유예 안에 끝나지 않았어요."]
        .filter((line): line is string => line !== undefined)
        .join("\n"),
    };
  }

  return {
    start,
    cancelRetry,
    resetRetries: () => {
      retryCount = 0;
      cancelRetry();
    },
    reportFailure,
    activeWindow,
    generation: () => generation,
    supervisor: () => supervisor,
    lastStartFailure: () => lastStartFailure,
    launchContext: () => launchCtx,
    knownDbMode: () => knownDbMode,
    configWarning: () => configWarning,
    restartNotice: () => restartNotice,
    repoRoot: () => repoRoot,
    knownDescendants: () => knownWorkerDescendants,
    captureDescendants,
    /** 데이터 가드 한 번 (스펙 §5.2). 파일 I/O 전체를 guardIo에 등록한다 — 보류 대화상자는 밖에서 띄운다. */
    guard: (external, journal, signal) => guardIo.track(host.runDataGuard(external, journal, signal)),
    /** 감독자가 없어도 가드의 /bin/cp가 돌고 있을 수 있다 — 끝나기 전에 앱이 나가면 .partial·staging에 계속 쓴다 (스펙 §5.2). */
    stopServices: () => afterIo(guardIo, stopServicesNow),
  };
}
