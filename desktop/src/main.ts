import { app, BrowserWindow, dialog, nativeTheme, powerMonitor, protocol, screen, session, shell } from "electron";
import { execFile } from "child_process";
import * as fs from "fs";
import * as net from "net";
import * as path from "path";
import { promisify } from "util";
import { launchEnv, loadConfig, pycachePrefix, type ApiEnv, type DatabaseMode } from "./config/config";
import { createConfigReloader } from "./config/config-reload";
import {
  PROBE_TIMEOUT_MS,
  READY_INTERVAL_MS,
  READY_TIMEOUT_MS,
  waitForReady,
} from "./process/readiness";
import type { ProcessHandle } from "./process/handle";
import { launchVite } from "./dev/vite-process";
import { lastMeaningfulLine } from "./diagnostics/stderr";
import {
  createDetectBrowserWindow,
  createPillBrowserWindow,
  createServicesWindow,
  showStatus,
  type ShellStatus,
} from "./windows/shell-window";
import { windowBackground } from "./windows/window-background";
import { createMainWindowController } from "./windows/main-window-controller";
import { ServiceFailure } from "./services/failure";
import { CAUSES } from "./diagnostics/causes";
import {
  failureDetail,
  NO_SERVICES_YET,
  SERVICE_LABELS,
  servicesView,
  shellStatusFrom,
  type ServicesAction,
} from "./windows/status-view";
import { createStatusWindow, mayAutoOpen } from "./windows/status-window";
import { createDetectWindow } from "./windows/detect-window";
import { createPillWindow } from "./windows/pill-window";
import { applyNavigationBoundary, applyPermissionBoundary } from "./windows/permissions";
import { mayRenderShell } from "./windows/shell-latch";
import { removeLegacyToken } from "./app/legacy-token-cleanup";
import { maySpawnServices } from "./app/spawn-guard";
import { decideMenuRetry, gateUp, openWindowFlow } from "./app/window-flow";
import {
  createFlowLatch,
  graceExpiryPrompt,
  HANDSHAKE_TIMEOUT_MS,
  NOTE_FLUSH_TIMEOUT_MS,
  runCloseFlow,
  runQuitFlow,
  type QuitNotice,
} from "./app/quit-flow";
import { captureDescendants, stopWorkerProcess } from "./services/worker-shutdown";
import {
  flushNotesIn as flushNotesInRenderer,
  isRecordingIn as isRecordingInRenderer,
  stopRecordingIn as stopRecordingInRenderer,
  type RendererTarget,
} from "./windows/recording-bridge";
import { decideRendererGone, rendererGoneChoice, rendererGoneDialogOptions } from "./windows/renderer-recovery";
import { isRendererAlive, runUntilGone, type LiveRenderer } from "./windows/renderer-call";
import { describeChildGone, describeFailLoad, installMainErrorLogging } from "./diagnostics/main-errors";
import { createDetectionControl, createRendererCalls, createWatchLoop, setTimer } from "./app/detection-host";
import { makeDetectionStateStore } from "./app/detection-state";
import { createMeetingDetection, DETECTION_TARGETS } from "./app/meeting-detection";
import { t } from "./i18n/dictionary";
import { installMenu, type MenuHandlers } from "./windows/menu";
import { makeUiLanguageStore } from "./config/ui-language-store";
import { pickUiLanguage } from "./i18n/locale";
import { createLanguageBridge } from "./windows/language-bridge";
import { withUiLanguage } from "./windows/renderer-url";
import {
  afterIo,
  confirmRestoreDialog,
  createIoTracker,
  holdDialog,
  parsePauseStep,
  RELEASES_PAGE_URL,
  restoreMenuEnabled,
} from "./app/restore-flow";
import { releaseHold, runDataGuard, type GuardOutcome } from "./app/data-guard";
import { makeClone } from "./process/clone";
import { restorableSnapshots } from "./services/postgres/snapshot";
import { chooseRestoreId, readJournal, writeJournalAtomic } from "./services/postgres/restore-journal";
import { buildIdOf, parseBuildInfo, readGeneration } from "./services/postgres/generation";
import { checkForUpdate } from "./update/release-check";
import { makeUpdateStateStore } from "./update/update-state";
import { currentDialogOptions, failedDialogOptions, newerChoice, newerDialogOptions } from "./update/dialogs";
import { createUpdateFlow, type UpdateFlow } from "./update/update-flow";
import { createUpdateScheduler, type UpdateScheduler } from "./update/scheduler";
import { createModalTracker } from "./update/modal-tracker";
import { createSupervisor } from "./services/supervisor";
import { verifyOwnListener as checkOwnListener } from "./process/own-listener";
import { descendantPids, listenerPids, psArgs } from "./process/process-tree";
import { knownTrees, newRunId, reapOwnOnceChildren, type KnownTree } from "./process/orphans";
import { reapBeforeStart, systemReapDeps } from "./app/reap-on-start";
import { quitReapDeps, stopThenReap, type QuitReapTarget } from "./app/reap-on-quit";
import { buildSpecs } from "./services/specs";
import { hasOnceChild, listExternalWorkers as scanExternalWorkers } from "./services/worker-discovery";
import { probeEmbedContract } from "./services/embed-probe";
import { searchDirs } from "./process/executables";
import { createMigrationCheckWatch } from "./services/api";
import { createApiFileSync } from "./services/api-file";
import { resolveRepoRoot } from "./config/repo-root";
import { diarizationModelDir, ffmpegBinaries, pythonBinaries } from "./process/runtime-paths";
import { rotateIfNeeded } from "./diagnostics/logs";
import { freePort } from "./process/ports";
import { mayAutoRetry } from "./app/retry-policy";
import { devMigrationRunner, packagedMigrationRunner } from "./services/postgres/migration-runner";
import { runMigrationGate } from "./services/postgres/migration-gate";
import { DB_NAME, DB_SUPERUSER, PG_MAJOR, pgBinaries, pgLayout, pgToolEnv, type PgBinaries, type PgLayout } from "./services/postgres/layout";
import { MODEL_READINESS_KEY, parseModelReadiness, type ReadinessEntry } from "./services/model-readiness";
import { psInfo, spawnPostmaster, stopOrphanPostmaster } from "./services/postgres/handle";
import { embeddedPostgresSpec, externalPostgresSpec, PG_FAST_GRACE_MS, PG_IMMEDIATE_GRACE_MS, PG_TOOL_DEADLINES } from "./services/postgres/service";
import { describeToolFailure, runTool, toolOk } from "./process/tool-runner";
import { micWatchHelperPath, startMicWatch } from "./process/mic-watch";
import { startSystemAudio, systemAudioHelperPath } from "./process/system-audio";
import {
  createSystemAudioProtocol,
  maySystemAudioCaller,
  stopOnRendererReset,
  SYSTEM_AUDIO_PRIVILEGES,
  SYSTEM_AUDIO_SCHEME,
} from "./windows/system-audio-protocol";
import { VITE_ORIGIN } from "./dev/vite-origin";
import { APP_ORIGIN, APP_SCHEME } from "./windows/origin";
import { createAppProtocol, type ApiTarget } from "./windows/app-protocol";
import { migrationWindowDeps } from "./windows/migration-window";
import { runUiOriginMigration } from "./app/ui-origin-migration";
import type {
  LaunchContext,
  LaunchResult,
  ServiceId,
  ServiceStatus,
  StopOutcome,
  StopPlan,
} from "./services/types";

const execFileAsync = promisify(execFile);

/**
 * 이 **실행**의 식별자 (Phase 4 스펙 §6.5). 번들 python 자식의 argv `--run-id=`에 실려, 앱이 ps만으로
 * "이번 실행의 것"과 "이전 실행이 남긴 고아"를 가른다. 실행마다 새 값이고 실행 안에서는 고정이다 —
 * 재시도가 감독자를 다시 만들어도 같은 앱 프로세스의 자식은 같은 표식을 단다. config.json과 무관하다.
 * 모양은 판독기가 읽는 모양과 한 자리에서 정한다 (process/orphans.ts의 newRunId).
 */
const RUN_ID = newRunId();

/**
 * userData는 productName이 아니라 package.json의 name에서 나오므로, dev와 packaged가
 * 같은 경로를 쓰게 이름을 고정한다 (스펙 §6.3). 고정하지 않으면 dev는
 * ~/Library/Application Support/damwha-desktop/를, packaged는 .../Damwha/를 써서
 * config.json·storage/·logs/가 갈라진다. getPath('userData')를 처음 읽기 전에 불러야
 * 하므로 모듈 최상단에 둔다 — requestSingleInstanceLock의 잠금도 이 경로를 쓴다.
 */
app.setName("Damwha");

/** 실패 후 자동 재시도 간격. 세 번째부터는 사람이 손 쓸 문제라 늘리지 않는다. */
const RETRY_DELAYS_MS = [3_000, 8_000, 20_000];
const STOP_GRACE_MS = 5_000;
/**
 * worker만의 유예. stage boundary는 31분 오디오의 STT 한가운데면 분 단위가 될 수 있고,
 * 그 경계에 닿아야 `requeue_for_shutdown`이 돌아 `attempts`가 되돌아간다 (완료 기준 P2-C5).
 * 5초를 주면 사실상 매번 유예를 넘겨 사람에게 강제 종료를 묻게 되고, 그 질문에 "예"는
 * 정확히 P2-C5가 금지하는 결과를 만든다.
 */
const WORKER_GRACE_MS = 90_000;
/**
 * 렌더러에 "녹음 중인가"를 묻는 왕복의 상한. 사람이 아니라 렌더러를 기다리는 시간이라
 * 짧다 — 훅은 동기 불리언 하나를 돌려준다. 값보다 **상한이 있다는 사실**이 요구사항이다.
 */
const RENDERER_ASK_TIMEOUT_MS = 3_000;
/**
 * "종료 중" 화면을 기다리는 상한. 잎은 `win.loadFile(shell/status.html)`이고 그 프라미스는
 * **렌더러가 커밋해야** 끝난다 — 봉쇄된 렌더러 하나가 ⌘Q를 영영 못 끝나게 만드는 자리였다.
 * 침묵을 줄이려고 거는 화면이지 종료의 전제가 아니므로, 안 뜨면 로그만 남기고 지나간다.
 */
const QUIT_SCREEN_TIMEOUT_MS = 5_000;

/**
 * 메인 창과 담화 화면 부착 상태 — current·attached·updateTarget의 뜻과 규칙은
 * windows/main-window-controller.ts에 있다 (이슈 #177 1단계).
 */
const mainWindow = createMainWindowController<BrowserWindow>({
  create: createWindow,
  onClosed: (w, cb) => w.on("closed", cb),
  showStatus,
});
/** dev에서만 쓰인다. packaged는 API 자신의 origin을 로드하므로 Vite가 없다. */
let vite: ProcessHandle | null = null;
/**
 * 마지막으로 Vite에 준 API base. VITE_API_BASE_URL은 Vite 기동 시점에 고정되므로,
 * 포트 폴백으로 API origin이 바뀌면 이 값과 비교해 Vite를 재기동할지 정한다.
 */
let viteApiBase: string | null = null;
/** 이번 실행이 쓰는 저장소 체크아웃. dev만 갖는다 — resolveRepoRoot가 정하고 Vite 기동도 이것을 쓴다. */
let repoRoot: string | null = null;
let lastStatusLine = "";
let retryCount = 0;
let retryTimer: NodeJS.Timeout | null = null;
let quitting = false;
/**
 * 새 버전 알림 (Phase 6b-1 스펙 §4.4). 둘 다 단일 인스턴스 분기 안(whenReady)에서 한 번 만든다.
 * 붙은 창(updateTarget)은 mainWindow가 든다.
 * - modals: 다른 앱 모달(ask·재시작 안내). 자동 알림이 그 위에 겹치지 않게 한다.
 */
let updateFlow: UpdateFlow | null = null;
let updateScheduler: UpdateScheduler | null = null;
const modals = createModalTracker();
/**
 * ⌘Q의 흐름과 ⌘W의 흐름이 **공유하는** 래치 한 벌. 둘은 같은 창·같은 녹음을 상대하므로 도는
 * 흐름은 언제나 0개 아니면 1개다 — 판정과 수명은 quit-flow.ts의 createFlowLatch에 있다.
 * 여기(모듈 전역)에 **한 번** 만든다. 핸들러나 openWindow 안에서 만들면 각자 따로 된 `running`을
 * 들어 두 흐름이 다시 서로를 모르게 되고, 어떤 테스트도 그것을 볼 수 없다.
 */
const flows = createFlowLatch();
/**
 * start()가 겹치면 한 호출이 다른 호출의 자식을 죽이고도 이전 호출이 계속 전역 상태를
 * 갱신한다. 세대 번호로 최신 호출만 전역 상태와 창을 건드리게 한다.
 */
let generation = 0;
let starting: Promise<void> | null = null;
/** 넷을 쥔 감독자. 실행당 하나다 — 아래 startServices의 주석에 이유가 있다. */
let supervisor: ReturnType<typeof createSupervisor> | null = null;
/**
 * 감독자가 쥔 LaunchContext와, 그 env를 만든 config.json의 값(baseline). 재시도가 파일을 다시
 * 읽어 ctx.env에 얹을 때 "파일에서 온 값"과 "prepare()가 옮긴 값"을 가르는 기준이 baseline이다
 * (config.ts의 refreshEnv).
 */
let launchCtx: { ctx: Omit<LaunchContext, "signal">; baseline: ApiEnv; mode: DatabaseMode } | null = null;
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
/**
 * 상태 창이 그리는 `app_setting.model_readiness`의 마지막 스냅숏 (스펙 §6.9). 감독자의 준비 유예가 쓰는
 * 것과 **같은 리더·같은 해석**이다 — 화면이 두 번째 경로로 읽으면 "화면에는 받는 중인데 감독자는 실패로
 * 적었다"가 생긴다. 창이 떠 있는 동안에만 새로 읽는다(refreshReadiness).
 */
let modelReadiness: readonly ReadinessEntry[] = [];
/** 그 행을 읽는 방법. createSupervisorFor가 채운다. 외부 DB 모드에서는 null이다(그 모드는 이 행이 없다). */
let readModelReadiness: (() => Promise<unknown>) | null = null;
/** 지금 "서비스 다시 시작"이 도는 중인 서비스. 버튼이 죽은 것처럼 보이지 않게 화면이 진행을 보인다. */
const restartingServices = new Set<ServiceId>();
/** 상태 창에서 방금 누른 것의 결과 한 줄. 다음 동작이 덮는다. */
let actionNotice: string | null = null;

/** 데이터 가드의 파일 I/O. stopServices가 기다린다 (Phase 6b-2 스펙 §5.2). */
const guardIo = createIoTracker();
/** 감독자 없이 던진 마지막 기동 실패. 창 재열기가 manual 실패를 자동 재시도하지 않게 한다 (§5.2 "가드 실패의 상태"). */
let lastStartFailure: unknown = null;
/** 메뉴에서 고른 되돌리기. before-quit의 commit이 저널을 쓰고, quit이 relaunch한다 (§6.2·§7.2). */
let pendingRestore: { snapshot: string } | null = null;
let restoreCommitted = false;
let menuHandlers: MenuHandlers | null = null;
/**
 * config.json으로 정해진 DB 모드. `launchCtx`는 감독자를 만든 **뒤**에야 대입되므로(currentDatabaseMode) 가드 직후의
 * 메뉴 판정에는 쓸 수 없다 — 모드를 모르면 되돌리기를 막는다(계획 검증 [3]).
 */
let knownDbMode: "embedded" | "external" | null = null;

function currentBuildId(): string | null {
  if (!app.isPackaged) return null;
  try {
    const info = parseBuildInfo(fs.readFileSync(path.join(process.resourcesPath, "build-info.json"), "utf8"));
    return info === null ? null : buildIdOf(info);
  } catch {
    return null;
  }
}

const localTime = (iso: string) => new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" });

function restoreAllowedNow(): boolean {
  if (knownDbMode === null) return false;
  const layout = pgLayout(app.getPath("userData"));
  return restoreMenuEnabled({
    external: knownDbMode === "external",
    restorable: restorableSnapshots(layout.snapshots, PG_MAJOR),
    journalPresent: readJournal(layout.restoreJournal).kind !== "none",
  });
}

function refreshMenu(): void {
  if (menuHandlers === null) return;
  installMenu(menuHandlers, {
    restoreEnabled: restoreAllowedNow(),
    language: languageBridge.current(),
    meetingDetection: detectionStore.enabled(),
  });
}

/** 앱이 정한 API origin. 감독자의 런타임에서 읽는다 — 전역 변수를 따로 두면 갈린다. */
function currentApiOrigin(): string | null {
  return supervisor?.runtimeOf("api")?.result?.origin ?? null;
}

/**
 * CLI가 앱의 API를 찾는 api.json (spec 2026-10-20 §2.5). 언제 쓰고 지울지의 판단은 services/api-file.ts에 있고
 * 여기는 상태를 먹이기만 한다. app이 준비된 뒤에 만들어야 userData가 정해져 있다.
 */
let apiFileSync: ReturnType<typeof createApiFileSync> | null = null;
function feedApiFile(statuses: ServiceStatus[]): void {
  const result = supervisor?.runtimeOf("api")?.result;
  const launch =
    result?.origin !== undefined && result.instance !== undefined
      ? { origin: result.origin, instance: result.instance }
      : null;
  apiFileSync ??= createApiFileSync({
    dir: app.getPath("userData"),
    pid: process.pid,
    version: app.getVersion(),
    log: appendSupervisorLog,
  });
  void apiFileSync.update(statuses.find((s) => s.id === "api"), launch).catch(() => undefined);
}

/**
 * 화면이 부를 API (이슈 122, `damwha://app/__api`). api가 running이고 런타임 결과에 origin·instance가 있을 때만.
 */
function currentApiTarget(): ApiTarget | null {
  const status = supervisor?.statuses().find((s) => s.id === "api");
  const result = supervisor?.runtimeOf("api")?.result;
  if (status?.process !== "running" || result?.origin === undefined || result.instance === undefined) return null;
  return { base: `${result.origin}/api`, instance: result.instance };
}

/** 옛 origin의 화면 설정을 옮기는 동안만 `__migrate`를 연다. */
let uiMigrating = false;
/** 이번 실행에서 한 번만 — 첫 화면 로드 전에 끝까지 기다린다(실패해도 화면은 띄운다). */
let uiMigration: Promise<unknown> | null = null;
function migrateUiOriginOnce(): Promise<unknown> {
  uiMigration ??= runUiOriginMigration({
    ...migrationWindowDeps({ userData: app.getPath("userData"), setMigrating: (on) => (uiMigrating = on) }),
    api: () => {
      const result = supervisor?.runtimeOf("api")?.result;
      return currentApiTarget() === null || result?.origin === undefined || result.instance === undefined
        ? null
        : { origin: result.origin, instance: result.instance };
    },
    log: appendSupervisorLog,
    timeoutMs: 5_000,
  }).catch(() => undefined);
  return uiMigration;
}

function allowedOrigins(): string[] {
  // packaged 화면은 API 포트와 무관한 damwha://app에서 뜬다 (이슈 122).
  if (app.isPackaged) return [APP_ORIGIN];
  const list: string[] = [];
  const origin = currentApiOrigin();
  if (origin !== null) list.push(origin);
  if (!app.isPackaged) list.push(VITE_ORIGIN);
  return list;
}

function logPathOf(id: ServiceId | "supervisor"): string {
  return path.join(app.getPath("userData"), "logs", `${id}.log`);
}

/** 감독자 자신의 판단 기록. 자식의 stdout이 아니라 앱이 무엇을 왜 했는지가 여기 남는다. */
function appendSupervisorLog(line: string): void {
  try {
    const file = logPathOf("supervisor");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // 앱은 몇 주씩 떠 있다 — 기동 때만 돌리면 끝없이 자란다 (이슈 107 DCS-9). 줄이 드물어 stat 한 번은 싸다.
    rotateIfNeeded(file);
    fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // 로그를 못 쓰는 것은 앱이 죽을 이유가 아니다 (Phase 1의 makeSink와 같은 규칙).
  }
}

function createWindow(): BrowserWindow {
  const created = new BrowserWindow({
    width: 1280,
    height: 860,
    // fe AppShell의 min-w-[1260px]와 맞춘다 — 더 줄이면 창 안에 가로 스크롤이 생긴다.
    minWidth: 1260,
    title: "담화",
    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  applyNavigationBoundary(created, allowedOrigins);
  stopOnRendererReset(created.webContents, () => systemAudio.stopAll());
  // ⌘R 뒤의 새 문서는 새 __damwha_desktop을 갖는다 — 다시 붙여야 화면 언어 다리가 새 문서에 닿는다.
  // 첫 로드는 reattachWindow가 붙인다(그때는 아직 updateTarget이 서기 전이라 여기서는 건너뛴다).
  // 셸 화면(file://)으로 돌아간 창은 showShell이 updateTarget을 null로 내리므로 붙지 않는다.
  created.webContents.on("did-finish-load", () => {
    if (mainWindow.updateTarget() === created && !created.isDestroyed()) {
      languageBridge.attach(created);
      detection.reevaluate();
    }
  });
  // 화면 로드 실패·멈춤은 사용자에게 흰 화면·바람개비로만 보인다 — 로그에 남긴다 (이슈 107 DCS-7).
  // 멈춤에는 자동으로 손대지 않는다: 긴 동기 작업이 끝나면 돌아오고, 다시 불러오면 그 작업을 잃는다.
  created.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    const line = describeFailLoad({ errorCode, errorDescription, validatedURL, isMainFrame });
    if (line !== null) appendSupervisorLog(line);
  });
  created.on("unresponsive", () => appendSupervisorLog("창이 응답하지 않아요 (unresponsive)."));
  created.on("responsive", () => appendSupervisorLog("창이 다시 응답해요 (responsive)."));
  // 렌더러가 죽으면 창이 검은 화면으로 남는다 (#145). 판단은 windows/renderer-recovery.ts에 있다.
  let prompting = false;
  created.webContents.on("render-process-gone", (_event, details) => {
    const action = decideRendererGone({
      reason: details.reason,
      quitting,
      destroyed: created.isDestroyed(),
      prompting,
    });
    appendSupervisorLog(
      `창의 렌더러가 종료됐어요 (${details.reason}, exitCode ${details.exitCode})${action === "prompt" ? " — 다시 불러오기를 묻습니다." : "."}`,
    );
    if (action !== "prompt") return;
    prompting = true;
    void ask(rendererGoneDialogOptions(), created)
      .then(({ response }) => {
        if (rendererGoneChoice(response) === "reload" && !created.isDestroyed()) created.webContents.reload();
      })
      .catch((e: unknown) => appendSupervisorLog(`다시 불러오기를 묻지 못했어요 — ${reasonOf(e)}`))
      .finally(() => {
        prompting = false;
      });
  });
  return created;
}

/**
 * 창을 만들고 전역과 'closed'를 잇는다. whenReady와 activate가 같은 세 줄을 각각 갖고 있었고,
 * 한쪽만 고치는 사고가 정확히 리뷰 Important-3이었다. 창 생성은 이 한 자리뿐이다.
 */
function openWindow(): BrowserWindow {
  const created = mainWindow.open();

  // 창 닫기 ≠ 종료. 다만 창을 닫으면 렌더러가 죽어 녹음이 끊기므로, 녹음 중에만 ⌘Q와 같은
  // 확인과 같은 핸드셰이크를 건다 (스펙 §6.10). 분석 중에는 아무것도 하지 않는다 — 창을
  // 닫아도 분석은 계속되고, 그것이 이 Phase의 목적이다 (완료 기준 P2-C12).
  //
  // preventDefault는 **동기로** 불러야 하는데 "녹음 중인가"는 렌더러에 물어야 해서
  // 비동기다. 그래서 첫 close는 무조건 막고, 래치를 올린 채 판정한 뒤 다시 닫는다 —
  // 녹음 중이 아니면 그 왕복이 몇 밀리초라 사람 눈에는 그냥 닫힌 것과 같다.
  //
  // 래치는 **진입에서** 올린다. 완료 시점에만 올리면 핸드셰이크(HANDSHAKE_TIMEOUT_MS) 동안 창이
  // 정상 상호작용 상태라, 그때 ⌘W나 빨간 버튼을 다시 누르면 두 번째 흐름이 시작된다 —
  // 렌더러는 아직 중지 중이라 isRecording()이 또 true를 돌려주므로 **사용자가 같은
  // 질문을 두 번 받는다.** 더 나쁜 꼬리도 있다: 먼저 끝난 쪽이 창을 파괴하면 나중 쪽의
  // close()는 파괴된 BrowserWindow 호출이라 TypeError를 던지고, 그 예외는 아래 catch를
  // 타는데 catch가 **다시** 닫으므로 catch 자체가 던져 main 프로세스의 unhandled
  // rejection이 된다.
  //
  // "우리가 부른 close()"(closed)는 이 창의 사실이라 창마다 한 벌이고, "도는 흐름"(running)은
  // 종료 흐름과 공유한다 — 둘 다 flows.forWindow()가 든다. 판정은 decideCloseEvent에 있다.
  const latch = flows.forWindow();
  created.on("close", (event) => {
    const gate = latch.press();
    // 종료 경로가 닫는 창과 우리가 방금 닫기로 한 창은 건드리지 않는다. quitFlow가 이미
    // 확인도 핸드셰이크도 했고, 여기서 또 물으면 사용자가 같은 질문을 두 번 받는다.
    if (gate === "let-it-close") return;
    event.preventDefault();
    if (gate === "ignore") {
      // 흐름이 도는 중의 ⌘W. 막고 무시한다 — 통과시키면 창이 파괴돼 녹음의 꼬리를 잃고,
      // 새 흐름을 시작하면 같은 질문을 두 번 받는다. 그 흐름이 종료여도 같다(재리뷰 4의 N3).
      appendSupervisorLog(
        flows.running() === "quit"
          ? "종료를 마무리하는 중에 창 닫기를 눌렀어요 — 진행 중인 마무리를 기다립니다."
          : "창을 닫는 중에 닫기를 다시 눌렀어요 — 진행 중인 마무리를 기다립니다.",
      );
      return;
    }
    const closeNow = () => {
      latch.allow();
      // 그 사이 창이 이미 파괴됐으면 여기서 멈춘다 (겹친 흐름, 앱 종료, 크래시).
      if (created.isDestroyed()) return;
      created.close();
    };
    // 확인·핸드셰이크 중에 카드 시작이 끼어들면 안 된다. 닫은 뒤에도 앱은 살아 있으므로 어느 쪽으로 끝나든 푼다.
    detectionControl.suspend("close");
    void runCloseFlow({
      isRecording: () => isRecordingIn(created),
      confirm: async (message) => {
        const { response } = await ask(
          {
            type: "question",
            buttons: ["닫기", "취소"],
            defaultId: 1,
            cancelId: 1,
            message: "창을 닫을까요?",
            detail: message,
          },
          created,
        );
        return response === 0;
      },
      stopRecording: () => stopRecordingIn(created),
      handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
      flushNotes: () => flushNotesIn(created),
      noteFlushTimeoutMs: NOTE_FLUSH_TIMEOUT_MS,
      log: appendSupervisorLog,
      close: closeNow,
    }).catch((e: unknown) => {
      // 여기서 삼키면 창이 영영 안 닫힌다 — preventDefault를 이미 불렀기 때문이다.
      // 핸드셰이크 실패가 종료를 막지 않는 것과 같은 규칙을 창에도 적용한다: 닫는다.
      // API는 살아 있으므로 sweeper가 90초 뒤 봉인한다. 반대 선택(창을 열어 둔다)도
      // 방어 가능해 한 번 올렸고, **한 번 실패한 모달 뒤에 사용자를 가두는 것보다 종료
      // 경로와의 일관성이 낫다**는 판정을 받았다. 다시 뒤집지 않는다.
      appendSupervisorLog(`창을 닫는 중 예외 — ${reasonOf(e)}`);
      closeNow();
    }).finally(() => {
      // **조건 없이** 내린다. "취소"면 다음 ⌘W가 다시 물어야 하고, 창을 실제로 닫았으면 이제
      // ⌘Q가 먹어야 한다 — running은 종료 흐름과 공유라, 닫힌 창이 그것을 쥔 채 사라지면
      // 앱을 영영 끌 수 없다. (예전의 `if (!closed) closing = false`를 옮기면 그 결함이다.)
      latch.settle();
      detectionControl.resume("close");
    });
  });
  return created;
}

/**
 * 준비 화면을 띄운다. showStatus를 직접 부르지 않는 이유는 이 한 줄 때문이다 — 창이 다시
 * 셸 화면을 보고 있다는 사실을 renderStatus가 알아야, 그 뒤의 상태 변화가 화면에 닿는다.
 */
function showShell(target: BrowserWindow, status: ShellStatus): Promise<void> {
  return mainWindow.showShell(target, status);
}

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
function activeWindow(mine: number): BrowserWindow | null {
  const current = mainWindow.current();
  const may = maySpawnServices({
    quitting,
    generation,
    mine,
    hasWindow: current !== null && !current.isDestroyed(),
  });
  return may ? current : null;
}

/** 앱이 소유한 worker supervisor의 핸들. 없으면(외부 채택·미기동) undefined다. */
function ownWorkerHandle() {
  return supervisor?.runtimeOf("worker")?.result?.handle ?? undefined;
}

/**
 * supervisor가 아직 살아 있는 지금 자손을 찍어 둔다. 판정(살아 있을 때만 찍는다, 실패가
 * 이전 성공을 덮지 않는다)은 services/worker-shutdown.ts에 있다 — 여기 두면 어떤 테스트도 부를 수 없다.
 */
async function captureWorkerDescendants(): Promise<void> {
  const handle = ownWorkerHandle();
  knownWorkerDescendants = await captureDescendants(knownWorkerDescendants, {
    pid: () => handle?.pid,
    alive: () => handle?.alive() ?? false,
    descendants: descendantPids,
    log: appendSupervisorLog,
  });
}

/**
 * 분석 중인가 — 앱이 소유한 worker에 `--once` 자식이 있는가. 새 API 엔드포인트를 만들지
 * 않는다. 외부 worker가 하는 일은 우리가 소유하지 않으므로 판정 대상이 아니다 (스펙 §6.9).
 *
 * 판정 자체는 services/worker-discovery.ts의 hasOnceChild에 있다. 여기 남는 것은 ps 왕복뿐이다.
 */
async function isAnalysing(): Promise<boolean> {
  const pid = ownWorkerHandle()?.pid;
  if (pid === undefined) return false;
  try {
    const tree = await descendantPids(pid);
    if (tree.size === 0) return false;
    const { stdout } = await execFileAsync("/bin/ps", ["-axo", "pid,command"], { timeout: 2_000 });
    return hasOnceChild(stdout, tree);
  } catch {
    // 판정 도구가 실패하면 "아니오"로 본다. 확인을 못 띄우는 것이 종료를 막는 것보다 낫다.
    return false;
  }
}

/**
 * 창 하나를 렌더러 왕복의 대상으로 — 판단은 windows/recording-bridge.ts에 있다(여기 두면 테스트가 부를 수 없다).
 *
 * `isCrashed()`가 렌더러 사망을 본다 (#145). 죽은 렌더러의 executeJavaScript는 거부도 해결도 하지 않아, 이것이
 * 없으면 묻기가 "녹음 중"으로 닫혀 확인창이 뜨고 메모·핸드셰이크가 상한(5초·90초)을 끝까지 쓴다. 새로고침으로
 * 렌더러가 다시 뜨면 거짓으로 돌아온다. `isDestroyed()`가 먼저 걸러 파괴된 webContents에는 닿지 않는다.
 */
function rendererOf(target: BrowserWindow): RendererTarget {
  return {
    isDestroyed: () => target.isDestroyed(),
    isGone: () => target.webContents.isCrashed(),
    run: (js) => target.webContents.executeJavaScript(js),
  };
}

/** 녹음 중인가. 전역 창(`mainWindow.current()`)이 아니라 창을 받는다 — 창 닫기 경로는 닫히려는 **그 창**에 물어야 한다. */
function isRecordingIn(target: BrowserWindow): Promise<boolean> {
  return isRecordingInRenderer(rendererOf(target), {
    timeoutMs: RENDERER_ASK_TIMEOUT_MS,
    onTimeout: () =>
      appendSupervisorLog(
        `렌더러가 ${RENDERER_ASK_TIMEOUT_MS}ms 안에 "녹음 중인가"에 답하지 않았어요 — 녹음 중으로 보고 진행합니다.`,
      ),
  });
}

function stopRecordingIn(target: BrowserWindow): Promise<{ stopped: boolean; reason?: string }> {
  return stopRecordingInRenderer(rendererOf(target));
}

function flushNotesIn(target: BrowserWindow): Promise<void> {
  return flushNotesInRenderer(rendererOf(target));
}

/**
 * 대화상자를 띄운다. 창이 있으면 그 창에 붙인다.
 *
 * 창이 없을 때 **띄우기는 한다** — announceRestartNotice가 같은 상황에서 띄우지 않는 것과
 * 반대인데, 둘의 성격이 다르기 때문이다(재리뷰 3 §5-2). 그쪽은 앱이 스스로 꺼내는 안내라
 * 방금 창을 닫은 사람 앞에 부모 없는 모달로 뜨면 안 되지만, 여기 셋은 **사용자가 방금 한
 * 행동(⌘Q·메뉴)에 대한 직접적인 응답**이다. 창을 닫고 Dock에서 ⌘Q를 누르는 것은 평범한
 * 경로이고, 그때 아무것도 묻지 않으면 녹음·분석 확인이 통째로 사라진다.
 */
function ask(
  options: Electron.MessageBoxOptions,
  parent: BrowserWindow | null = mainWindow.current(),
): Promise<Electron.MessageBoxReturnValue> {
  const target = parent !== null && !parent.isDestroyed() ? parent : null;
  return modals.track(target === null ? dialog.showMessageBox(options) : dialog.showMessageBox(target, options));
}

/** 종료 확인. 문구(무엇이 진행 중이고 무엇을 약속하는가)는 decideQuit이 만든다. */
async function confirmQuit(message: string): Promise<boolean> {
  const { response } = await ask({
    type: "question",
    buttons: ["종료", "취소"],
    defaultId: 1,
    cancelId: 1,
    message: "담화를 종료할까요?",
    detail: message,
  });
  return response === 0;
}

/**
 * 유예 초과. **이 앱에서 이 질문을 띄우는 곳은 여기 하나뿐이다** — 어댑터가 또 띄우면
 * 사용자가 같은 질문을 두 번 받는다. 어댑터(stopOwnWorker)는 이 콜백을 그대로 전달만 한다.
 */
async function askGraceExpired(): Promise<boolean> {
  // 지금 `--once` 자식이 있으면 정상적으로 마무리 중이라는 뜻이다. 두 경우를 한 문구로
  // 합치면 진행이 잘 되고 있는 사람에게 "응답하지 않습니다"라고 말하게 된다.
  const prompt = graceExpiryPrompt(await isAnalysing());
  const { response } = await ask({
    type: "question",
    buttons: ["계속 기다리기", "지금 강제 종료"],
    defaultId: 0,
    cancelId: 0,
    message: prompt.message,
    detail: prompt.detail,
  });
  return response === 1;
}

/** 정리하지 못한 것을 보인다. 문구는 quit-flow.ts의 leftoverNotice가 만든다. */
async function showQuitNotice(notice: QuitNotice): Promise<void> {
  await ask({
    type: "warning",
    buttons: ["확인"],
    message: notice.message,
    detail: notice.detail,
  });
}

/**
 * 앱이 소유한 worker의 종료 절차 (스펙 §6.9). 판정은 전부 services/worker-shutdown.ts에 있다.
 */
function stopOwnWorker(result: LaunchResult, plan: StopPlan): Promise<StopOutcome> {
  const handle = result.handle;
  if (handle === null) return Promise.resolve({ stopped: true, leaked: [] });
  return stopWorkerProcess(handle, {
    graceMs: Math.max(plan.graceMs, WORKER_GRACE_MS),
    pollMs: 200,
    signal: (pid, sig) => {
      try {
        process.kill(pid, sig);
      } catch (e) {
        // 이미 죽었으면 ESRCH — 정상이라 적지 않는다. 그 밖(EPERM 등)은 신호가 닿지 않았다는
        // 뜻이라 조용히 삼키면 종료가 왜 안 끝났는지 아무 흔적도 남지 않는다(최종 재리뷰 M-B).
        const code = (e as NodeJS.ErrnoException).code;
        if (code !== "ESRCH") appendSupervisorLog(`worker 신호 ${sig} → ${pid} 실패 — ${reasonOf(e)}`);
      }
    },
    descendants: descendantPids,
    // 묻지 않고 감독자가 준 것을 **그대로** 넘긴다. `?? false`로 감싸지 않는다 — 이제
    // false는 "포기한다"가 아니라 "한 번 더 기다린다"라서, 물어볼 사람이 없는 호출자
    // (supervisor의 기동 실패 정리)에 그 기본값을 씌우면 아무도 답하지 않는 루프가 된다.
    // undefined를 undefined로 두는 것이 곧 "물을 데가 없으면 강제하지 않는다"다.
    onGraceExpired: plan.onGraceExpired,
    knownDescendants: knownWorkerDescendants,
    // packaged main에는 콘솔 싱크가 없다. 스냅샷 실패 기록이 사라지지 않게 로그로 보낸다.
    log: appendSupervisorLog,
  });
}

/**
 * 앱 종료의 서비스 정지. 감독자 역순 종료(A층) 뒤에 핸들과 무관한 종료 회수(B층)를 붙이고, dev의 Vite를 나란히 내린다
 * (Phase 4 스펙 §6.5 "종료 절차"). A층 → B층의 순서·던진 경로·판정 합치기는 app/reap-on-quit.ts의 stopThenReap에 있다.
 *
 * **quit-flow.ts가 아니라 여기다.** runQuitFlow는 이 함수를 부를 뿐이고, 이 함수 자체가 거부하면 before-quit의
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
  await apiFileSync?.removeNow().catch(() => undefined);
  const v = vite;
  vite = null;
  viteApiBase = null;
  const sup = supervisor;
  const [viteSettled, supSettled] = await Promise.allSettled([
    (async (): Promise<number[]> => {
      if (v === null) return [];
      await v.stop(STOP_GRACE_MS);
      return v.alive() && v.pid !== undefined ? [v.pid] : [];
    })(),
    stopThenReap(
      () =>
        sup === null
          ? Promise.resolve<StopOutcome>({ stopped: true, leaked: [] })
          : sup.stopAll({ graceMs: STOP_GRACE_MS, onGraceExpired: askGraceExpired }),
      quitReapDeps(quitReapTarget, appendSupervisorLog),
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

/** 감독자가 없어도 가드의 /bin/cp가 돌고 있을 수 있다 — 끝나기 전에 앱이 나가면 .partial·staging에 계속 쓴다 (스펙 §5.2). */
function stopServices(): Promise<StopOutcome> {
  return afterIo(guardIo, stopServicesNow);
}

/**
 * 서비스 상태 창 (메뉴 → 서비스 → 서비스 상태). 담화 화면이 붙은 뒤에는 준비 화면이 더 이상
 * 그려지지 않으므로(shell-latch.ts) 앱을 쓰는 동안 상태를 볼 곳이 이것뿐이다.
 *
 * 수명·갱신·자동으로 띄우는 규칙은 status-window.ts에, 그리는 재료는 status-view.ts에 있다.
 * 여기 남는 것은 electron 잎과 전역을 읽는 일이다.
 */
const statusWindow = createStatusWindow<BrowserWindow>({
  create: (focus) =>
    createServicesWindow(focus, (e) => appendSupervisorLog(`상태 창을 열지 못했어요 — ${reasonOf(e)}`)),
  alive: (w) => !w.isDestroyed(),
  focus: (w) => {
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  },
  onLoad: (w, listener) => w.webContents.on("did-finish-load", listener),
  onClosed: (w, listener) => w.on("closed", listener),
  run: (w, script) => w.webContents.executeJavaScript(script),
  view: () => servicesViewNow(),
  statuses: () => supervisor?.statuses() ?? [],
  mayAutoOpen: () => {
    const w = mainWindow.current();
    return mayAutoOpen({
      quitting,
      hasWindow: w !== null && !w.isDestroyed(),
      rendererAttached: w !== null && !w.isDestroyed() && !mayRenderShell(mainWindow.attached(), w),
    });
  },
  onAction: (action) => handleServicesAction(action),
  // 묻는 고리가 끝났다 — 창은 떠 있는데 버튼이 죽었다. 로그에만 적으면 사람은 그 사실을 알 길이
  // 없다. 화면이 마지막으로 그려질 때 이 줄을 얹는다.
  onAskFailed: (reason) => {
    actionNotice = reason;
    appendSupervisorLog(reason);
    statusWindow.refresh();
  },
  log: appendSupervisorLog,
});

/**
 * 담화 화면의 화면 언어 (다국어 스펙 §4.1). 흐름은 windows/language-bridge.ts — 여기는 잎이다.
 * 붙는 자리는 둘이다: 담화 화면이 처음 붙을 때(reattachWindow)와 ⌘R로 다시 로드될 때(createWindow의 did-finish-load).
 */
const languageBridge = createLanguageBridge<BrowserWindow>({
  run: (w, script) => w.webContents.executeJavaScript(script),
  alive: (w) => !w.isDestroyed(),
  initial: () =>
    makeUiLanguageStore(app.getPath("userData")).read() ?? pickUiLanguage(app.getPreferredSystemLanguages()),
  save: (lang) => makeUiLanguageStore(app.getPath("userData")).write(lang),
  onChange: () => refreshMenu(),
  log: appendSupervisorLog,
});

/** 회의 감지 켜고 끄기. 첫 읽기는 메뉴를 그릴 때다. */
const detectionStore = makeDetectionStateStore(app.getPath("userData"), appendSupervisorLog);

/**
 * 붙은 창을 렌더러 호출의 대상으로 (이슈 107 DCS-7) — 판단은 windows/renderer-call.ts. 붙은 창(`updateTarget`)은 렌더러가
 * 죽어도 내리지 않는다: 대화상자의 "다시 불러오기"가 같은 창을 되살리고 did-finish-load가 감지를 다시 판단한다.
 */
function attachedRenderer(): LiveRenderer | null {
  const target = mainWindow.updateTarget();
  if (target === null) return null;
  return {
    isDestroyed: () => target.isDestroyed(),
    isCrashed: () => target.webContents.isCrashed(),
    run: (js, userGesture) => target.webContents.executeJavaScript(js, userGesture),
    onGone(listener) {
      // 파괴된 창에서는 webContents 접근이 던진다 — 붙일 때 한 번 잡아 둔다(runUntilGone이 파괴를 먼저 걸렀다).
      const contents = target.webContents;
      contents.on("render-process-gone", listener);
      contents.on("destroyed", listener);
      return () => {
        contents.off("render-process-gone", listener);
        contents.off("destroyed", listener);
      };
    },
  };
}

/** 감지 호출의 대상은 담화 화면이 실제로 붙은 창이다. 없거나 렌더러가 죽었으면, 또는 호출 도중 죽으면 거부. */
function runInAttached(script: string, userGesture = false): Promise<unknown> {
  return runUntilGone(attachedRenderer(), script, userGesture);
}

/**
 * 회의 감지 (스펙 §3·§4). 판단은 app/meeting-detection.ts·app/detection-host.ts에 있고 여기는 잎이다.
 * `ready()`가 거짓이면 카드를 새로 띄우지 않는다. 녹음 중에는 카드 대신 알약(pillWindow)이 남고, 창이 사라져도 폴링이 gone을 볼 때까지 유지된다.
 */
const detection = createMeetingDetection({
  targets: DETECTION_TARGETS,
  setTimer,
  ready: () => isRendererAlive(attachedRenderer()),
  now: Date.now,
  show: (view) => {
    if (view.kind === "prompt") pillWindow.forget();
    if (view.kind === "pill") {
      detectWindow.hide();
      pillWindow.show(view);
    } else {
      pillWindow.hide();
      detectWindow.show(view);
    }
  },
  hide: () => {
    pillWindow.hide();
    detectWindow.hide();
  },
  ...createRendererCalls({
    run: runInAttached,
    stopRecording: () => {
      const target = mainWindow.updateTarget();
      return target === null
        ? Promise.resolve({ stopped: false, reason: "창이 이미 없어요." })
        : stopRecordingIn(target);
    },
    reveal: () => {
      const target = mainWindow.updateTarget();
      if (target === null || target.isDestroyed()) return;
      target.show();
      target.focus();
      // 사용자가 카드를 직접 눌렀다 — 다른 앱(Zoom)이 활성이어도 가져온다.
      app.focus({ steal: true });
    },
    askTimeoutMs: RENDERER_ASK_TIMEOUT_MS,
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    log: appendSupervisorLog,
  }),
  log: appendSupervisorLog,
});

const detectWindow = createDetectWindow<BrowserWindow>({
  create: () =>
    createDetectBrowserWindow((e) => appendSupervisorLog(`감지 카드를 열지 못했어요 — ${reasonOf(e)}`), pillWindow.anchor()),
  alive: (w) => !w.isDestroyed(),
  close: (w) => w.close(),
  onLoad: (w, listener) => w.webContents.on("did-finish-load", listener),
  onClosed: (w, listener) => w.on("closed", listener),
  run: (w, script) => w.webContents.executeJavaScript(script),
  lang: () => languageBridge.current(),
  onAction: ({ token, action }) => detection.onCard(token, action),
  log: appendSupervisorLog,
});

const pillWindow = createPillWindow<BrowserWindow>({
  create: (bounds) =>
    createPillBrowserWindow(bounds, (e) => appendSupervisorLog(`녹음 표시를 열지 못했어요 — ${reasonOf(e)}`)),
  alive: (w) => !w.isDestroyed(),
  close: (w) => w.close(),
  onLoad: (w, listener) => w.webContents.on("did-finish-load", listener),
  onClosed: (w, listener) => w.on("closed", listener),
  run: (w, script) => w.webContents.executeJavaScript(script),
  bounds: (w) => w.getBounds(),
  setBounds: (w, r) => w.setBounds(r, false),
  workAreas: () => screen.getAllDisplays().map((d) => d.workArea),
  cursorArea: () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
  saved: () => detectionStore.pillPosition(),
  save: (p) => detectionStore.setPillPosition(p),
  labels: () => {
    const lang = languageBridge.current();
    return { stop: t(lang, "detect.stop"), open: t(lang, "detect.open") };
  },
  onAction: (token, action) => detection.onCard(token, action),
  log: appendSupervisorLog,
});

const detectionControl = createDetectionControl({
  detection,
  loop: createWatchLoop({
    start: (onEvent) => startMicWatch(micWatchHelperPath(bundleDir("system-audio")), onEvent),
    onEvent: (e) => detection.onWatch(e),
    setTimer,
    log: appendSupervisorLog,
  }),
});

/** 모델 준비 행을 다시 읽는 간격. 감독자의 폴링과 같은 근거다 (writer가 초당 1회 이하로 누른다). */
const READINESS_REFRESH_MS = 2_000;

/**
 * 상태 창이 떠 있는 동안에만 `model_readiness`를 다시 읽는다 (스펙 §6.9 — "상태 창과 FE가 같은 값을
 * 본다"). 리더가 psql 프로세스 하나라 닫힌 창을 위해 2초마다 띄우지 않는다.
 *
 * 값이 그대로면 다시 그리지 않는다 — 갱신 시각만 바뀌는 렌더는 사람에게 아무것도 알리지 않는다.
 */
async function refreshReadiness(): Promise<void> {
  const reader = readModelReadiness;
  // 종료가 시작되면(beginQuit) 더는 묻지 않는다. 이 리더는 **번들 psql 프로세스**를 새로 띄우고,
  // ⌘Q 뒤에 뜬 psql은 stopAll이 postgres에 fast-shutdown을 건 것과 겹쳐 돌다가 종료 후 `ps`
  // 훑기에 남은 프로세스로 잡힌다 (P4-C17·C19). 아래에서 타이머 자체도 끄지만, 이 줄은 이미
  // 깨어나 여기 닿은 한 번을 막는다 — cancelRetry와 scheduleRetry의 quitting 가드와 같은 짝이다.
  if (reader === null || quitting || !statusWindow.isOpen()) return;
  let raw: unknown;
  try {
    raw = await reader();
  } catch {
    return; // 못 읽는 것은 화면이 멈출 이유가 아니다 — 다음 주기에 다시 읽는다.
  }
  const next = parseModelReadiness(raw);
  if (JSON.stringify(next) === JSON.stringify(modelReadiness)) return;
  modelReadiness = next;
  statusWindow.refresh();
}

/**
 * unref: 이 타이머 하나 때문에 이벤트 루프가 살아 있지 않게 한다 (종료가 이것을 기다리지 않는다).
 *
 * **unref는 멈추는 것이 아니다** — 루프를 붙잡지 않을 뿐 프로세스가 사는 동안 2초마다 계속 깨어난다.
 * 그래서 종료의 되돌릴 수 없는 지점(beginQuit)이 이것을 `clearInterval`로 끈다.
 */
const readinessTimer: NodeJS.Timeout = setInterval(() => void refreshReadiness(), READINESS_REFRESH_MS);
readinessTimer.unref?.();

/**
 * dev에서 렌더러가 볼 주소. Vite를 이 시점에 띄우고 첫 서빙까지 기다린다.
 * Vite는 API 포트가 바뀌어도 살려 둔다 — 재시도마다 재기동하면 HMR이 끊긴다. 단,
 * API origin이 포트 폴백으로 바뀌면 VITE_API_BASE_URL이 낡으므로 그때만 재기동한다.
 */
async function rendererTarget(apiBase: string): Promise<{ url: string } | { error: string }> {
  if (app.isPackaged) {
    await migrateUiOriginOnce();
    return { url: `${APP_ORIGIN}/` };
  }
  if (repoRoot === null) return { error: "저장소 폴더를 확인하지 못해 개발 서버를 띄울 수 없어요." };

  const wanted = `${apiBase}/api`;
  if (vite === null || !vite.alive() || viteApiBase !== wanted) {
    if (vite !== null) await vite.stop(STOP_GRACE_MS);
    vite = launchVite({ cwd: repoRoot, apiBaseUrl: wanted });
    viteApiBase = wanted;
  }

  const up = await waitForReady({
    probe: async () => {
      try {
        const res = await fetch(VITE_ORIGIN, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
        return res.status < 500 ? "ready" : "no-response";
      } catch {
        return "no-response";
      }
    },
    isAlive: () => vite?.alive() ?? false,
    timeoutMs: READY_TIMEOUT_MS,
    intervalMs: READY_INTERVAL_MS,
  });
  if (up.kind !== "ready") {
    return { error: `Vite를 띄우지 못했어요: ${lastMeaningfulLine(vite?.stderrTail() ?? "")}` };
  }
  return { url: VITE_ORIGIN };
}

function scheduleRetry(): number | undefined {
  // 종료 중에는 걸지 않는다. before-quit이 cancelRetry()를 돌린 **뒤에** 기동 중이던
  // startOnce가 깨어나 여기 닿을 수 있고, 그러면 종료가 방금 치운 타이머가 되살아나
  // 아무도 치우지 않는다. 화면 문구의 "N초 뒤 재시도"도 거짓말이 된다.
  if (quitting) return undefined;
  const delay = RETRY_DELAYS_MS[Math.min(retryCount, RETRY_DELAYS_MS.length - 1)];
  retryCount += 1;
  cancelRetry();
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void start();
  }, delay);
  return Math.round(delay / 1000);
}

/**
 * 소유권 판정(스펙 §6.4, R1-11) 메커니즘 (a) — 스폰 전 사전 점검.
 * 후보 포트에 이미 응답하는 무언가가 있으면 자식을 아예 띄우지 않고 다음 포트로
 * 넘어간다. 값싸고, 흔한 경우(외부 API가 이미 그 포트를 쥐고 있음)를 스폰조차 없이
 * 막는다. apiSpec.launch()가 매번 새 포트에 대해 부르므로 경쟁은 "점검 뒤 자식이 bind하는
 * 사이" 창 하나뿐이고, 그 창은 메커니즘 (b)가 닫는다.
 */
function isPortOccupied(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const settle = (occupied: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(occupied);
    };
    socket.once("connect", () => settle(true));
    socket.once("error", () => settle(false));
    socket.setTimeout(PROBE_TIMEOUT_MS, () => settle(false));
  });
}

/**
 * 소유권 판정 메커니즘 (b)의 배선. 판정(우리 자식인지 보는 그 한 줄, 조회 실패를 "아니오"로
 * 닫는 규칙)은 process/own-listener.ts에 있다 — 여기 두면 electron을 값으로 import하는 이
 * 파일이라 어떤 테스트도 그것을 부를 수 없고, 술어를 `true`로 바꿔도 초록불이 유지된다
 * (재리뷰 N4). listExternalWorkers와 같은 분리다.
 */
function verifyOwnListener(port: number, childPid: number | undefined): Promise<boolean> {
  return checkOwnListener({ listeners: listenerPids, descendants: descendantPids }, port, childPid);
}

/**
 * 감독자에 넘기는 배선. 판정 자체(우리 것을 빼는 두 줄 포함)는 services/worker-discovery.ts에
 * 있다 — 여기 두면 electron을 값으로 import하는 이 파일이라 어떤 테스트도 그것을 부를 수
 * 없고, `ours.add(pid)`를 빠뜨려도 초록불이 유지된다. `trees`는 공백 든 설치 경로를 접두사로 잘라
 * 읽는 데만 쓴다 (Phase 4 스펙 §6.5).
 */
function listExternalWorkers(trees: readonly KnownTree[]): Promise<number[]> {
  return scanExternalWorkers({
    ps: psArgs,
    ownPid: () => supervisor?.runtimeOf("worker")?.result?.handle?.pid,
    descendants: descendantPids,
    interpreters: trees.map((t) => t.python),
  });
}

/**
 * 번들 트리 하나. packaged는 `Resources/<이름>`, dev는 build-*.sh가 스테이징한 `desktop/build/<이름>`이다
 * (Phase 3 스펙 §6.8, Phase 4 스펙 §6.1). electron-builder의 `extraResources: - from: build`가 그 둘을 같은 모양으로 만든다.
 */
function bundleDir(name: "postgres" | "python" | "ffmpeg" | "models" | "cli" | "system-audio"): string {
  return app.isPackaged ? path.join(process.resourcesPath, name) : path.join(app.getAppPath(), "build", name);
}

/** 번들된 `damwha` 런처. 빌드에 없으면(dev에서 CLI를 안 빌드했다) null — API는 연동 화면을 닫는다. */
function cliLauncher(): string | null {
  const launcher = path.join(bundleDir("cli"), "damwha");
  return fs.existsSync(launcher) ? launcher : null;
}

/** model_readiness 한 행을 읽는 psql의 상한. 로컬 소켓 SELECT 하나라 넉넉하고, ⌘Q가 이만큼만 늦는다. */
const MODEL_READINESS_QUERY_MS = 5_000;

/**
 * 감독자의 준비 유예가 읽는 `app_setting.model_readiness` (스펙 §6.9, 판정 R-P8).
 *
 * 번들 `psql`로 **읽기만** 한다 — Phase 3의 클러스터 판정과 같은 도구·같은 env이고, 앱에는 pg
 * 클라이언트 의존이 없다(desktop/package.json의 dependencies는 비어 있다). 감독자에 Task 11의
 * API를 물리지 않는 것이 이 배선의 요점이다.
 *
 * 돌려주는 것은 **psql이 찍은 텍스트 그대로**다. 해석은 services/model-readiness.ts가 한다 —
 * 이 파일은 vitest가 부르지 못하므로 여기서 JSON.parse까지 하면 아무도 그것을 검사할 수 없다.
 * 못 읽으면 null이고, 감독자는 그것을 "받는 중인 모델 없음"으로 읽는다.
 */
function modelReadinessReader(binaries: PgBinaries, layout: PgLayout): () => Promise<unknown> {
  return async () => {
    const r = await runTool(
      binaries.psql,
      // prettier-ignore
      ["-X", "-A", "-t", "-h", layout.runDir, "-U", DB_SUPERUSER, "-d", DB_NAME,
       "-c", `SELECT value FROM app_setting WHERE key = '${MODEL_READINESS_KEY}'`],
      { env: pgToolEnv(), deadlineMs: MODEL_READINESS_QUERY_MS },
    );
    if (r.code !== 0) return null;
    const out = r.stdout.trim();
    return out === "" ? null : out;
  };
}

/** 상태 창의 postgres 줄에 싣는 디버깅 접속 명령 (스펙 §6.3). 번들 psql을 쓴다 — Homebrew psql이 없는 맥이다. */
function debugCommand(): string {
  const layout = pgLayout(app.getPath("userData"));
  return `"${pgBinaries(bundleDir("postgres")).psql}" -h "${layout.runDir}" -U ${DB_SUPERUSER} ${DB_NAME}`;
}

function currentDatabaseMode(): DatabaseMode | null {
  return launchCtx?.mode ?? null;
}

/**
 * 번들 python이 쓸 userData 쪽 준비. 실패해도 기동을 막지 않고 한 줄 남긴다.
 *
 * - `<userData>/pycache`: PYTHONPYCACHEPREFIX의 자리(스펙 §6.1-b). 쓰기 불가한 prefix는 **오류 없이
 *   무캐시로 강등된다**(실측) — 조용히 느려지므로 만들지 못했거나 이미 있는데 쓸 수 없다는 사실을 남긴다.
 *   mkdirSync(recursive)는 이미 있는 디렉터리에 성공하므로 쓰기·탐색 권한을 따로 본다.
 * - `<userData>/.env`: worker의 Settings가 cwd의 .env를 읽는다(be/worker/damwha_worker/config.py).
 *   앱이 넣는 env가 이기므로 실해는 없지만 있으면 혼란의 원인이라 알린다 (스펙 §6.2). 앱은 그 파일을 만들지 않는다.
 */
function prepareUserDataForPython(userData: string): void {
  const pycache = pycachePrefix(userData);
  try {
    fs.mkdirSync(pycache, { recursive: true });
    fs.accessSync(pycache, fs.constants.W_OK | fs.constants.X_OK);
  } catch (e) {
    appendSupervisorLog(
      `바이트코드 캐시 폴더(${pycache})를 만들거나 쓸 수 없어요 — Python이 캐시 없이 돌아 느려질 수 있어요: ${reasonOf(e)}`,
    );
  }
  if (fs.existsSync(path.join(userData, ".env"))) {
    appendSupervisorLog(
      `${path.join(userData, ".env")}가 있어요 — worker가 cwd의 .env를 읽지만 앱이 넣는 값이 이깁니다. 앱은 이 파일을 쓰지 않으니 지워도 됩니다.`,
    );
  }
}

/** 감독자의 지금 상태를 셸 화면 한 장으로 접는다. 판정은 status-view.ts의 shellStatusFrom에 있다. */
function shellStatusOf(): ShellStatus {
  return shellStatusFrom({
    statuses: supervisor?.statuses() ?? [],
    restartNotice,
    configWarning,
    externalDatabase: currentDatabaseMode()?.kind === "external",
    logPathOf,
    restoreAvailable: restoreAllowedNow(),
    packaged: app.isPackaged,
  });
}

/** 상태 창이 그릴 재료. 판정은 status-view.ts의 servicesView에 있다. */
function servicesViewNow() {
  const mode = currentDatabaseMode();
  return servicesView({
    statuses: supervisor?.statuses() ?? null,
    restartNotice,
    configWarning,
    externalDatabase: mode?.kind === "external",
    debugCommand: mode?.kind === "embedded" ? debugCommand() : null,
    // 스펙 §6.7 — 상태 창의 postgres 로그 참조는 logs/postgres/ 폴더를 가리킨다. row.log는
    // logPathOf("postgres")(기동 싱크) 그대로 두고, 이 값은 postgres 자신이 쌓는 로그의 위치를
    // 옆에 덧붙인다. debugCommand와 같은 길 — 외부 디버그 모드에는 앱의 postgres도 로그도 없다.
    postgresLogDir: mode?.kind === "embedded" ? pgLayout(app.getPath("userData")).logDir : null,
    logPathOf,
    migrationCheckSkipped: migrationWatch.skippedFor(supervisor?.runtimeOf("api")?.result?.handle),
    // 스펙 §6.9 — 모델 준비.
    modelReadiness,
    restarting: [...restartingServices],
    actionNotice,
  });
}

/**
 * 감독자의 상태 변화를 세 곳으로 보낸다 — supervisor.log, 상태 창, 아직 준비 화면이 떠 있는
 * 동안의 메인 창.
 *
 * 렌더러가 이미 붙은 뒤에는 창을 건드리지 않는다. showStatus는 loadFile이라 앱을 쓰는
 * 중에 부르면 사용자가 보던 것을 준비 화면으로 갈아 끼운다. ready 이후의 사망은 감독자가
 * 백오프로 되살리는 중이므로(스펙 §6.8) 그 복구를 화면 전환으로 덮지 않는다.
 */
function renderStatus(statuses: ServiceStatus[]): void {
  const line = statuses
    .map((s) => `${s.id}=${s.process}/${s.health}${s.owned ? "" : "(외부)"}`)
    .join(" ");
  if (line !== lastStatusLine) {
    lastStatusLine = line;
    appendSupervisorLog(`상태 ${line}`);
  }
  // 메인 창 검사보다 **먼저** 보낸다. 상태 창은 메인 창을 닫은 뒤에도 떠 있을 수 있고, 그때
  // 아래 activeWindow는 null이다 — 뒤에 두면 창을 닫는 순간 상태 창이 얼어붙는다.
  statusWindow.onStatus(statuses);
  feedApiFile(statuses);
  const target = activeWindow(generation);
  if (target === null) return;
  if (!mayRenderShell(mainWindow.attached(), target)) return;
  void showShell(target, shellStatusOf()).catch(() => undefined);
}

/**
 * 창을 다시 연 뒤 화면을 붙인다. 서비스는 이미 떠 있으므로 다시 띄우지 않는다 —
 * activate에서 startServices()를 부르면 넷을 또 띄운다.
 */
async function reattachWindow(mine: number): Promise<void> {
  const origin = currentApiOrigin();
  const target = activeWindow(mine);
  if (target === null) return;
  if (origin === null) {
    // 아직 준비 전이면 준비 화면, 이미 넘어져 멈춰 있으면 그 원인을 보여준다 — "준비 중"을
    // 계속 걸어 두면 아무도 준비하고 있지 않은데 기다리라고 말하는 셈이다.
    await showShell(target, shellStatusOf());
    return;
  }
  const renderer = await rendererTarget(origin);
  if ("error" in renderer) {
    await showShell(target, {
      state: "failed",
      detail: renderer.error,
      logPath: logPathOf("api"),
    });
    return;
  }
  // 붙이기 전에 attached를 올리고, loadURL 뒤에도 그대로일 때만 updateTarget을 올리는 순서는
  // mainWindow.attach가 지킨다 (windows/main-window-controller.ts).
  await mainWindow.attach(target, () => target.loadURL(withUiLanguage(renderer.url, languageBridge.current())), {
    // 새 버전 알림이 "붙었다"로 읽는 것은 여기서부터다 (Phase 6b-1 스펙 §3-6).
    attached: (t) => {
      updateScheduler?.onAttached();
      languageBridge.attach(t);
      detection.reevaluate();
    },
    // 붙기 전에 넘어진 서비스(번들 python이 없으면 worker는 몇 밀리초 만에 넘어진다)는 그때 실패 화면에
    // 잠깐 보였을 뿐, 이제 어떤 화면에도 없다. 감독자는 더 낼 상태가 없어 onStatus도 다시 돌지
    // 않으므로, 붙인 직후 여기서 한 번 더 묻는다.
    settled: () => statusWindow.reconsider(),
  });
}

/** 동시 호출을 직렬화한다. 메뉴 재시도와 자동 재시도가 겹칠 수 있다. */
function start(): Promise<void> {
  const run = (starting ?? Promise.resolve()).then(() => startOnce());
  starting = run.catch(() => undefined);
  return run;
}

function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * 실패를 화면과 재시도로 바꾼다. startOnce와 activate가 **같은** 안전망을 쓴다 — Task 12는
 * 이것을 startOnce에만 뒀고, activate의 loadURL 거부는 supervisor.log 한 줄로 끝나 창이
 * 영구히 빈 흰 화면으로 남았다 (리뷰 Important-3).
 */
async function reportFailure(mine: number, what: string, e: unknown): Promise<void> {
  appendSupervisorLog(`${what} — ${reasonOf(e)}`);
  const target = activeWindow(mine);
  if (target === null) return;
  // null이 아니라 지금 감독자의 상태를 본다 — 이미 manual로 선 서비스가 있는데도 그 사실을
  // 못 보고 auto로 읽으면(예: showShell 자체가 거부한 경우) 사람 손이 필요한 실패에 타이머를
  // 다시 건다 (Task 12 fix round 1).
  const seconds = mayAutoRetry(supervisor?.statuses() ?? null, e) ? scheduleRetry() : undefined;
  await showShell(target, {
    state: "failed",
    detail: failureDetail(what, reasonOf(e)),
    retryInSeconds: seconds,
    logPath: logPathOf("supervisor"),
  }).catch(() => undefined);
}

/**
 * startOnce는 startServices를 감싸기만 한다. 이 wrapper가 있는 이유는 그 안쪽이 **스스로**
 * 던지는 예외에 실패 경로가 없었다는 것이다 — 던질 수 있는 지점이 전부
 * `showStatus({state:"starting"})` 뒤라, 예외 하나가 앱을 "준비 중" 화면에 영원히
 * 세웠다. 상태 갱신도, 재시도도, 로그도 없다. 이 Phase가 이미 두 번 값을 치른 조용한
 * 정지와 같은 모양이고, 이번 문은 사용자가 직접 고치는 파일(`config.json`)에서 열린다.
 */
async function startOnce(): Promise<void> {
  const w = mainWindow.current();
  if (w === null || w.isDestroyed()) return;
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
  await showShell(opening, { state: "starting" });

  const existing = supervisor;
  // 담화 화면이 붙은 뒤에도 사용자에게 닿아야 하는 안내. 아래 reattachWindow 다음에 쓴다.
  let announce: string | null = null;
  if (existing === null) {
    if (!(await createSupervisorFor(mine))) return;
  } else {
    // 재시도 전에 config.json을 다시 읽는다. 실패 화면이 "값을 고치면 다시 시도합니다"라고
    // 적는데 ctx.env가 감독자 생성 시점에 얼어붙으면 그 문장이 거짓이 된다 (완료 기준 P2-C8).
    // 실행 중에 바꿀 수 없는 키는 바꾸지 않고 안내를 돌려준다 — shellStatusOf가 그것을 화면에
    // 얹는다.
    const reloaded = reloadConfig();
    restartNotice = reloaded.notice;
    // 상태 창이 떠 있으면 거기에도 싣는다. 대화상자(아래 announce)는 그대로 둔다 — 상태 창은 열려
    // 있지 않을 수 있다.
    statusWindow.refresh();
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
    await showShell(target, { ...shellStatusOf(), retryInSeconds });
    return;
  }
  retryCount = 0;
  // origin은 감독자의 런타임에서 읽는다. Phase 1의 전역 apiOrigin은 이제 쓰지 않는다.
  await reattachWindow(mine);
  // 여기까지 왔다는 것은 담화 화면이 붙었다는 뜻이고, 그 뒤로 shellStatusOf의 안내 줄은
  // **어떤 화면에도 닿지 않는다** — renderStatus는 붙은 창을 다시 그리지 않는다
  // (mayRenderShell, shell-latch.ts). 그런데 embed는 게이트가 아니라서 "API는 running,
  // embed만 failed"가 설계상 정상이고(스펙 §6.7), 그 상태에서 사용자가 고치는 값이 바로
  // EMBED_SERVICE_PORT다 — 안내가 가장 필요한 조합이 정확히 안내가 사라지는 조합이었다
  // (재재리뷰 §3-2). 사용자가 "다시 시도"를 눌러 직접 물은 질문이므로 답은 화면에 있어야
  // 한다: 네이티브 대화상자로 띄운다 (스펙 §6.11). 새 안내일 때만 띄우므로 재시도를
  // 거듭해도 모달이 쌓이지 않는다 (config-reload.ts의 isNew).
  if (announce !== null) announceRestartNotice(mine, announce);
}

/**
 * "다시 켜야 바뀌어요"를 대화상자로 띄운다. 담화 화면이 붙은 뒤에는 이것이 유일한 경로다.
 *
 * await하지 않는다. 기다리면 startServices가 사용자가 버튼을 누를 때까지 끝나지 않고,
 * start()의 직렬화 체인(starting)이 그만큼 통째로 밀린다 — 자동 재시도와 메뉴의 재시도가
 * 사람 손을 기다리게 되는 것은 답이 아니다. 대신 거부를 삼키지 않고 적는다: void 프라미스의
 * 거부는 Electron main의 uncaught exception이 된다.
 */
function announceRestartNotice(mine: number, notice: string): void {
  const options = {
    type: "info" as const,
    message: "이 값은 앱을 다시 켜야 바뀌어요",
    detail: notice,
    buttons: ["확인"],
  };
  const target = activeWindow(mine);
  // 창이 없으면 띄우지 않는다. 여기까지 오는데 창이 없는 경우는 종료 중이거나 더 새로운
  // start()가 세대를 가져간 경우뿐이고, 부모 없는 app-modal은 사용자가 방금 닫은 앱을 위해
  // 화면 한가운데 떠 버린다. 여섯 개의 다른 소비자는 모두 null을 "하지 않는다"로 읽는다 —
  // 이것만 예외였다 (재리뷰 3 §5-2). 안내는 로그에 남으므로 사라지지는 않는다.
  if (target === null) {
    appendSupervisorLog(`재시작 안내를 띄울 창이 없어요 — ${notice}`);
    return;
  }
  const shown = modals.track(dialog.showMessageBox(target, options));
  void shown.catch((e: unknown) => {
    appendSupervisorLog(`재시작 안내를 띄우지 못했어요 — ${reasonOf(e)}`);
  });
}

/**
 * 재시도가 읽는 config.json. Phase 1은 재시도마다 loadConfig를 다시 읽었고, 감독자를 실행당
 * 하나로 묶으면서 그것이 사라졌다 (리뷰 Minor-3). 판정(무엇을 반영하고, 무엇을 두고, 무엇을
 * 한 번만 적는가)은 config-reload.ts에 있다 — 여기 두면 어떤 테스트도 그것을 부를 수 없고,
 * 실제로 그 자리에 있는 동안 결함 둘이 그 안에서 났다 (재리뷰 §4-1·§4-2).
 *
 * 자식 env만 다시 읽는다. ctx.bins·runId·repoRoot는 여기서 갱신해도 소용이 없다 —
 * 번들 경로와 모드도 감독자 생성 때 한 번 정해진다. 그것들을
 * 반영하려면 감독자를 다시 만들어야 하고, 그것은 첫 감독자가 쥔 자식 셋의 유일한 참조를
 * 버리는 일이라 P2-C4가 금지한다. 그러므로 실패 화면의 "값을 고치면 다시 시도합니다"가 참인
 * 범위는 PORT·EMBED_SERVICE_PORT 같은 **자식 env 키**다 — DATABASE_URL·STORAGE_ROOT는 여기 들지
 * 않는다. 그 둘은 모드(cfg.databaseMode)가 정하는 값이라 baseline에서 애초에 빠져 있고
 * (withoutDbKeys), 재시도로 config.json을 다시 읽어도 바뀌지 않는다(스펙 §6.6).
 */
/**
 * "이 API 기동은 마이그레이션 검사를 건너뛰었다". 판정(한 기동에 한 번 적기, 꼬리에서 줄이 밀려나도
 * 유지, 새 기동은 새로)은 services/api.ts의 createMigrationCheckWatch에 있다.
 */
const migrationWatch = createMigrationCheckWatch(appendSupervisorLog);

const reloadConfig = createConfigReloader({
  load: () => loadConfig(app.getPath("userData")),
  live: () => (launchCtx === null ? null : { env: launchCtx.ctx.env, baseline: launchCtx.baseline, mode: launchCtx.mode }),
  log: appendSupervisorLog,
});

/**
 * 상태 창에서 사람이 누른 것 (§6.10 2층 "서비스 다시 시작").
 *
 * **던지지 않는다.** 이 호출이 거부되면 묻는 고리가 끊겨 그 뒤의 버튼이 전부 죽는다
 * (windows/status-window.ts의 ask). 실패는 화면의 한 줄과 supervisor.log로 바뀐다.
 */
async function handleServicesAction(action: ServicesAction): Promise<void> {
  try {
    await restartFromStatusWindow(action.service);
  } catch (e) {
    actionNotice = `요청을 처리하지 못했어요 — ${reasonOf(e)}`;
    appendSupervisorLog(actionNotice);
  }
  statusWindow.refresh();
}

/**
 * 한 서비스를 내렸다가 다시 띄운다 (2층). `retry()`가 아니다 — 그쪽은 살아 있는 서비스를 건너뛴다.
 *
 * 도는 동안 버튼이 진행을 보이게 `restartingServices`에 넣는다. 감독자의 `restartService`는 진행 중인
 * bring을 먼저 기다리므로 수십 초가 걸릴 수 있고, 그동안 버튼이 평범한 모습이면 죽은 것으로 읽힌다.
 */
async function restartFromStatusWindow(id: ServiceId): Promise<void> {
  const sup = supervisor;
  if (sup === null) {
    actionNotice = NO_SERVICES_YET;
    return;
  }
  await trackRestart(id, () => sup.restartService(id));
  actionNotice = `다시 시작 · ${SERVICE_LABELS[id]} — 끝났어요. 위 상태 줄을 확인해 주세요.`;
}

/** 진행 표시를 켜고 끄며 재시작 하나를 돌린다. 실패해도 표시는 반드시 꺼진다. */
async function trackRestart(id: ServiceId, run: () => Promise<void>): Promise<void> {
  restartingServices.add(id);
  actionNotice = `다시 시작 · ${SERVICE_LABELS[id]} — 진행 중이에요.`;
  statusWindow.refresh();
  try {
    await run();
  } finally {
    restartingServices.delete(id);
  }
}

/** 데이터 가드 한 번 (스펙 §5.2). 파일 I/O 전체를 guardIo에 등록한다 — 보류 대화상자는 밖에서 띄운다. */
function guardOnce(
  layout: PgLayout,
  binaries: PgBinaries,
  external: boolean,
  journal: "advance" | "refuse",
  signal: AbortSignal,
): Promise<GuardOutcome> {
  const pause = parsePauseStep(process.env.DAMWHA_RESTORE_PAUSE_AFTER_STEP);
  const env = pgToolEnv();
  return guardIo.track(
    runDataGuard(
      {
        packaged: app.isPackaged,
        external,
        journal,
        currentBuild: currentBuildId(),
        buildInfoFile: path.join(process.resourcesPath, "build-info.json"),
        layout,
        readControldata: async (pgdata, sig) => {
          const r = await runTool(binaries.pgControldata, ["-D", pgdata], { env, deadlineMs: PG_TOOL_DEADLINES.controldata, signal: sig });
          if (!toolOk(r)) throw new Error(describeToolFailure("pg_controldata", r));
          return r.stdout;
        },
        lock: {
          layout,
          psInfo,
          stopOrphan: (pid) => stopOrphanPostmaster(pid, PG_FAST_GRACE_MS, PG_IMMEDIATE_GRACE_MS),
          log: appendSupervisorLog,
        },
        clone: makeClone(runTool),
        now: () => new Date(),
        log: appendSupervisorLog,
        pauseAfterStep:
          pause === null
            ? undefined
            : async (step) => {
                if (step !== pause) return;
                appendSupervisorLog(`되돌리기: 실측용 대기 60초 — ${step}`);
                await new Promise((resolve) => setTimeout(resolve, 60_000));
              },
      },
      signal,
    ),
  );
}

/**
 * 가드를 돌리고 보류면 사람에게 묻는다 (스펙 §7.3). true = 기동을 잇는다, false = 종료로 간다.
 * [이 판으로 계속]은 저널을 지우고 가드를 다시 돌린다 — 그때 새 스냅샷이 뜬다.
 */
async function passDataGuard(mine: number, layout: PgLayout, binaries: PgBinaries, external: boolean): Promise<boolean> {
  for (;;) {
    let out: GuardOutcome;
    try {
      out = await guardOnce(layout, binaries, external, "advance", new AbortController().signal);
    } finally {
      // 거부로 끝나도 메뉴를 새로 그린다 (§7.1) — 저널이 남았으면 되돌리기를 막아야 한다.
      refreshMenu();
    }
    if (out.kind === "proceed") {
      if (out.notice !== null) {
        const target = activeWindow(mine);
        const opts = { type: "info" as const, message: out.notice, buttons: ["확인"], defaultId: 0, cancelId: 0 };
        void modals.track(target === null ? dialog.showMessageBox(opts) : dialog.showMessageBox(target, opts));
      }
      return true;
    }
    const d = holdDialog(out, localTime);
    const target = activeWindow(mine);
    const { response } = await modals.track(target === null ? dialog.showMessageBox(d.options) : dialog.showMessageBox(target, d.options));
    const choice = d.choices[response] ?? "quit";
    if (choice === "continue") {
      releaseHold(layout);
      continue;
    }
    if (choice === "download") await shell.openExternal(RELEASES_PAGE_URL).catch(() => undefined);
    app.quit();
    return false;
  }
}

/**
 * 감독자를 세운다. 세울 수 없는 이유(설정 오류)를 화면에 적었으면 false를 돌려주고,
 * 부른 쪽은 물러난다. 던지는 실패(저장소 부재)는 startOnce의 catch가 받는다.
 */
async function createSupervisorFor(mine: number): Promise<boolean> {
  const userData = app.getPath("userData");
  removeLegacyToken(userData, { log: appendSupervisorLog });

  const cfg = loadConfig(userData);
  if (cfg.warning !== undefined) appendSupervisorLog(cfg.warning);
  for (const note of cfg.notes) appendSupervisorLog(note);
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
    await showShell(target, {
      state: "failed",
      detail: [
        cfg.warning,
        `config.json의 PORT 값 ${JSON.stringify(cfg.env.PORT)}은(는) 1~65535의 정수가 아니에요. 값을 고치면 다시 시도합니다.`,
      ]
        .filter((s): s is string => typeof s === "string" && s.length > 0)
        .join(" / "),
      retryInSeconds: seconds,
      logPath: logPathOf("supervisor"),
    });
    return false;
  }

  // packaged는 항상 null이다 — 저장소를 묻지도 읽지도 않는다. dev만 못 찾으면 여기서 멈춘다 (스펙 §6.3).
  const resolved = resolveRepoRoot({ packaged: app.isPackaged, configured: cfg.repoRoot, appPath: app.getAppPath() });
  if (!app.isPackaged && resolved === null) throw new Error(CAUSES.repoRootMissing.text);
  repoRoot = resolved;

  const dirs = searchDirs(app.getPath("home"), cfg.extraPath);
  const python = pythonBinaries(bundleDir("python"));
  const ffmpeg = ffmpegBinaries(bundleDir("ffmpeg"));
  prepareUserDataForPython(userData);
  // LLM 서버의 주소는 앱이 빈 포트로 정한다. worker는 그 포트에 서버가 이미 있으면 **재사용만** 하고
  // 소유하지 않는다(llm_server.py) — 고정 포트(개발 .env의 8000)를 쓰면 사람이 손으로 띄운 서버를 앱의
  // worker가 그대로 쓰게 되고, 그 서버의 모델도 수명도 앱이 모른다. 실제 bind는 job 직전이라 그 사이 다른
  // 프로세스가 포트를 가져갈 수 있고, 그때는 LLM 서버 기동 실패로 드러난다.
  const { env, baseline } = launchEnv(cfg, await freePort(), pickUiLanguage(app.getPreferredSystemLanguages()));

  const ctx: Omit<LaunchContext, "signal"> = {
    repoRoot: resolved,
    userData,
    packaged: app.isPackaged,
    databaseMode: cfg.databaseMode.kind,
    env,
    bins: { python: python.python, ffmpeg: ffmpeg.ffmpeg, ffprobe: ffmpeg.ffprobe },
    diarizationModelDir: diarizationModelDir(bundleDir("models")),
    runId: RUN_ID,
    searchDirs: dirs,
    logFile: logPathOf,
  };
  // 스트림이 열린 뒤 옮기면 열린 핸들이 옮겨진 파일을 계속 가리킨다 — 띄우기 전에 돌린다.
  for (const id of ["supervisor", "api", "worker", "embed", "postgres"] as const) {
    rotateIfNeeded(logPathOf(id));
  }

  // 이전 실행이 남긴 고아를 **어떤 서비스보다 먼저** 내린다 (Phase 4 스펙 §6.5) — 뒤에 하면 새로 띄운 것과
  // 잠시 공존하고, 고아 worker와 새 worker가 같은 job을 집는다. 트리는 dev·packaged 두 벌이다(하나의 userData를
  // 두 빌드가 함께 쓴다) — ctx.bins는 이번 실행의 한 벌뿐이다. 스캔이 실패하면 manual 실패로 던지고
  // (app/reap-on-start.ts) startOnce의 catch가 원인과 "다시 시도"를 그린다. 감독자가 아직 없으므로 아무것도
  // 뜨지 않고, 메뉴의 "다시 시도"는 이 자리부터 다시 돈다.
  const trees = knownTrees(ctx);
  quitReapTarget = { runId: ctx.runId, trees };
  await reapBeforeStart(systemReapDeps({ runId: ctx.runId, trees, log: appendSupervisorLog }));

  const wantEmbed = {
    model: cfg.env.SEARCH_EMBEDDING_MODEL ?? "BAAI/bge-m3",
    dimension: Number(cfg.env.SEARCH_EMBEDDING_DIM ?? "1024"),
  };

  const mode = cfg.databaseMode;
  const layout = pgLayout(userData);
  const binaries = pgBinaries(bundleDir("postgres"));
  // 데이터 가드 (Phase 6b-2 스펙 §5.2) — 감독자가 postgres를 launch하기 전에 반드시 통과한다. 고아를 내린 뒤라
  // 스토리지에 쓰는 앱 소유 프로세스가 없다(reapBeforeStart가 생존자를 거부한다). layout·binaries·mode가
  // reapBeforeStart보다 뒤에 정의되므로 그 바로 다음, 감독자 조립(embeddedPostgresSpec) 전에 둔다.
  // knownDbMode를 가드 **전에** 채운다 — 가드 안의 refreshMenu()가 외부 모드를 알아야 한다.
  knownDbMode = mode.kind;
  if (!(await passDataGuard(mine, layout, binaries, mode.kind === "external"))) return false;
  // 가드를 기다리는 동안 종료(stopServices)나 새 기동이 끼었으면 감독자를 세우지 않는다.
  if (quitting || mine !== generation) return false;
  // 감독자의 준비 유예와 상태 창이 **같은** 리더를 쓴다 (스펙 §6.9 — 같은 값을 본다). 외부 DB
  // 모드에서는 worker가 이 행을 아예 쓰지 않으므로 리더를 두지 않는다.
  readModelReadiness = mode.kind === "external" ? null : modelReadinessReader(binaries, layout);
  if (readModelReadiness === null) modelReadiness = [];
  const postgres =
    mode.kind === "external"
      ? externalPostgresSpec()
      : embeddedPostgresSpec({
          binaries,
          layout,
          runTool,
          psInfo,
          spawnPostmaster: (logFile) => spawnPostmaster({ binaries, layout, logFile, immediateGraceMs: PG_IMMEDIATE_GRACE_MS }),
          stopOrphan: (pid) => stopOrphanPostmaster(pid, PG_FAST_GRACE_MS, PG_IMMEDIATE_GRACE_MS),
          log: appendSupervisorLog,
          // 첫 기동·"다시 시도"·상태 창 재시작이 모두 launch를 지난다 — 모든 postgres launch가 가드를 거친다 (§5.2).
          // 훅은 저널을 **잇지 않는다**("refuse") — 자동 재시작·상태 창 재시작 때는 API·worker가 떠 있을 수 있어 그 자리에서
          // data/를 바꾸면 안 된다 (§3.1). 저널을 만나면 restorePending으로 거부하고, 교체는 다음 첫 기동의 가드가 한다.
          preLaunch: async (signal) => {
            try {
              const out = await guardOnce(layout, binaries, false, "refuse", signal);
              // "refuse"에서는 보류가 나올 수 없다 — 타입을 좁히는 가드다.
              if (out.kind === "hold") throw new ServiceFailure(CAUSES.restorePending.text(), "manual");
            } finally {
              refreshMenu();
            }
          },
        });
  // 러너에는 감독자의 ctx.env를 그대로 넘긴다. 상속 env 위에 얹고 HF_TOKEN을 빼는 합성은 러너가 한다
  // (migration-runner.ts의 nodeChildEnv, R-6b) — API와 같은 규칙이고, 이 파일에 두면 테스트가 못 본다.
  // packaged는 번들 러너라 저장소가 필요 없다. dev 러너는 저장소에서 pnpm을 부르므로, 저장소가 없으면
  // cwd에 닿기 전에 원인을 낸다 — 위에서 dev는 이미 멈췄으니 타입을 세우는 가드다.
  const migrationRunner = () => {
    if (app.isPackaged) return packagedMigrationRunner({ apiDir: path.join(process.resourcesPath, "api"), env: ctx.env });
    if (resolved === null) throw new Error(CAUSES.repoRootMissing.text);
    return devMigrationRunner({ repoRoot: resolved, env: ctx.env, runTool });
  };
  const migrationGate =
    mode.kind === "external"
      ? undefined
      : async (signal: AbortSignal) =>
          runMigrationGate(
            {
              runner: migrationRunner(),
              runTool,
              binaries,
              layout,
              log: appendSupervisorLog,
              generation: () => readGeneration(layout.generationFile)?.snapshot ?? null,
            },
            signal,
          );

  // 자식을 띄우기 전에 한 번 더 본다. 여기까지 오는 길에는 await가 있고(준비 화면, 빈 포트 조회 —
  // 예전에는 상한 없는 폴더 선택 대화상자도 있었다), 그 사이에 ⌘Q가 들어오면 stopAll()은
  // supervisor를 null로 스냅숏해 아무것도 정리하지 않고 끝난다. 그 **뒤에** 이 컨티뉴에이션이
  // postmaster와 detached 자식 둘을 띄우면 아무도 정리하지 않는 프로세스가 된다.
  // 감독자가 선 뒤로는 감독자 자신의 stopping/pending이 같은 일을 하므로, 구멍은 정확히
  // supervisor가 아직 null인 이 구간 하나다 — Phase 1의 runStart에 있던 검사와 같다
  // (리뷰 Important-2).
  if (activeWindow(mine) === null) return false;

  // 선언 배열은 services/specs.ts에 있다. 종료 순서(§6.9)와 게이트 집합(§6.7)을 그 배열
  // 하나가 정하는데, 여기 두면 어떤 테스트도 그것을 부를 수 없다 (specs.ts의 주석).
  const created = createSupervisor(
    buildSpecs({
      postgres,
      api: {
        verifyOwnListener,
        isPortOccupied,
        cliLauncher,
        onPendingMigrations: () => undefined,
        onMigrationCheckSkipped: (handle) => migrationWatch.skipped(handle),
        ...(migrationGate === undefined ? {} : { migrationGate }),
      },
      embed: {
        probe: (url) => probeEmbedContract(url, wantEmbed),
        freePort,
        listenerPids,
        psArgs,
        log: appendSupervisorLog,
      },
      worker: { listExternal: () => listExternalWorkers(trees), stop: stopOwnWorker },
    }),
    ctx,
    {
      onStatus: renderStatus,
      log: appendSupervisorLog,
      // 외부 DB 모드에서는 걸지 않는다 — 그 모드의 worker는 이 행을 아예 쓰지 않고(스펙 §6.9의
      // DAMWHA_SHARED_STATE=off), 내장 클러스터의 소켓도 없어 psql이 매번 헛돈다.
      ...(readModelReadiness === null ? {} : { readModelReadiness }),
      // worker 재시작(크래시·사람이 누른 재시작 둘 다) 전에 앞 supervisor의 --once 자식을 거둔다
      // (Phase 5 스펙 §8). runId·trees·log는 위 reapBeforeStart와 같은 것을 쓴다 — 별도 ReapDeps를
      // 만들지 않는다.
      reapOwnOnce: () => reapOwnOnceChildren(systemReapDeps({ runId: ctx.runId, trees, log: appendSupervisorLog })),
    },
  );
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

// 시스템 오디오 스킴(스펙 §6.11의 예외 — windows/system-audio-protocol.ts). 특권 등록은 ready **전에**만 된다.
// 화면 스킴 damwha://app(이슈 122)도 같은 특권 — standard·secure라 localStorage와 CORS fetch가 된다. 한 호출로 등록한다.
protocol.registerSchemesAsPrivileged([
  { scheme: SYSTEM_AUDIO_SCHEME, privileges: SYSTEM_AUDIO_PRIVILEGES },
  { scheme: APP_SCHEME, privileges: SYSTEM_AUDIO_PRIVILEGES },
]);
const systemAudio = createSystemAudioProtocol({
  allowedOrigins,
  // damwha://app의 fetch는 Origin·referrer가 없다 — 호출 프레임은 아래 webRequest 관문이 본다(이슈 122).
  headerlessOrigin: () => (app.isPackaged ? APP_ORIGIN : null),
  start: () => startSystemAudio(systemAudioHelperPath(bundleDir("system-audio"))),
  log: appendSupervisorLog,
});

// 중복 실행 방지 — 두 번째 인스턴스는 창을 만들지 않고 기존 창을 앞으로 보낸다 (스펙 P1-C6).
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // main의 예외·거부와 Chromium 자식(GPU·유틸리티)의 죽음은 어디에도 남지 않았다 (이슈 107 DCS-7).
  installMainErrorLogging(process, appendSupervisorLog);
  app.on("child-process-gone", (_event, details) => {
    const line = describeChildGone(details);
    if (line !== null) appendSupervisorLog(line);
  });
  app.on("second-instance", () => {
    // activate와 같은 가드. 'closed'가 창을 내리기 전에도 창은 파괴돼 있을 수 있고
    // (spawn-guard.ts), 그때 isMinimized()가 동기로 던지면 main의 uncaught exception이다.
    const w = mainWindow.current();
    if (w === null || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.focus();
  });

  app.whenReady().then(async () => {
    const updateState = makeUpdateStateStore(app.getPath("userData"), appendSupervisorLog);
    /** 알림을 붙일 창 — 붙은 창, 없으면 전역 창, 없으면 부모 없이(ask()와 같다). */
    const updateParent = (): BrowserWindow | null => {
      for (const w of [mainWindow.updateTarget(), mainWindow.current()]) if (w !== null && !w.isDestroyed()) return w;
      return null;
    };
    const showUpdateBox = (options: Electron.MessageBoxOptions) => {
      const parent = updateParent();
      return parent === null ? dialog.showMessageBox(options) : dialog.showMessageBox(parent, options);
    };
    updateFlow = createUpdateFlow(
      {
        check: () => checkForUpdate(app.getVersion(), { fetch: (url, init) => fetch(url, init), now: Date.now }),
        now: Date.now,
        isAttached: () => isRendererAlive(attachedRenderer()) && mainWindow.updateTarget() === mainWindow.attached(),
        isRecording: () => {
          const target = mainWindow.updateTarget();
          return target === null ? Promise.resolve(false) : isRecordingIn(target);
        },
        isShuttingDown: () => quitting || flows.running() !== null,
        isOtherModalOpen: () => modals.isOpen(),
        loadSkipped: () => updateState.loadSkipped(),
        saveSkipped: (v) => updateState.saveSkipped(v),
        showNewer: async ({ current, latest }) =>
          newerChoice((await showUpdateBox(newerDialogOptions(current, latest))).response),
        showInfo: async (info) => {
          await showUpdateBox(info.kind === "current" ? currentDialogOptions(info.current) : failedDialogOptions(info.detail));
        },
        openExternal: (url) => shell.openExternal(url),
        log: appendSupervisorLog,
      },
      app.getVersion(),
    );
    updateScheduler = createUpdateScheduler({
      packaged: app.isPackaged,
      override: process.env.DAMWHA_UPDATE_CHECK_INTERVAL_MS,
      run: () => {
        void updateFlow?.autoCheck().catch((e: unknown) => {
          appendSupervisorLog(`자동 업데이트 확인 중 예외 — ${reasonOf(e)}`);
        });
      },
      log: appendSupervisorLog,
    });
    applyPermissionBoundary(allowedOrigins);
    protocol.handle(SYSTEM_AUDIO_SCHEME, (request) => systemAudio.handle(request));
    // 시스템 오디오 관문 — 호출 프레임이 허용 origin이 아니면(프레임이 없으면) 처리기에 닿기 전에 끊는다(이슈 122).
    // webRequest의 이벤트마다 세션당 리스너가 하나뿐이다: onBeforeRequest를 다른 곳에서 또 걸면 이 관문이 조용히 덮인다.
    session.defaultSession.webRequest.onBeforeRequest({ urls: [`${SYSTEM_AUDIO_SCHEME}://*/*`] }, (details, callback) => {
      callback({ cancel: !maySystemAudioCaller(details.frame?.url, allowedOrigins()) });
    });
    if (app.isPackaged) {
      const appProtocol = createAppProtocol({
        root: path.join(process.resourcesPath, "api", "dist", "public"),
        apiTarget: currentApiTarget,
        migrating: () => uiMigrating,
      });
      protocol.handle(APP_SCHEME, (request) => appProtocol.handle(request));
    }
    menuHandlers = {
      onRetry: () => {
        // 판정(종료 중이면 무시, 창이 없으면 창부터)은 window-flow.ts의 decideMenuRetry에 있다.
        const w = mainWindow.current();
        const plan = decideMenuRetry({ quitting, hasWindow: w !== null && !w.isDestroyed() });
        if (plan === "ignore") return;
        retryCount = 0;
        cancelRetry();
        if (plan === "open-window") openWindow();
        void start();
      },
      onShowStatus: () => statusWindow.open(),
      onOpenLogs: () => {
        // 진단 자료를 넘길 길 (이슈 107 DCS-8). 실패는 화면이 아니라 supervisor.log에 남긴다 — 열리지 않은 것이 곧 신호다.
        const dir = path.dirname(logPathOf("supervisor"));
        try {
          fs.mkdirSync(dir, { recursive: true });
        } catch (e) {
          appendSupervisorLog(`로그 폴더를 만들지 못함 — ${reasonOf(e)}`);
          return;
        }
        void shell
          .openPath(dir)
          .then((err) => {
            if (err) appendSupervisorLog(`로그 폴더를 열지 못함 — ${err}`);
          })
          .catch((e: unknown) => appendSupervisorLog(`로그 폴더를 열지 못함 — ${reasonOf(e)}`));
      },
      onCheckForUpdates: () => {
        void updateFlow?.manualCheck().catch((e: unknown) => {
          appendSupervisorLog(`업데이트 확인 중 예외 — ${reasonOf(e)}`);
        });
      },
      onToggleMeetingDetection: (on) => {
        detectionStore.setEnabled(on);
        detectionControl.setEnabled(on);
        refreshMenu();
      },
      onRestore: () => {
        void (async () => {
          const layout = pgLayout(app.getPath("userData"));
          // 메뉴 활성과 **같은** 판정을 다시 본다 — 메뉴를 그린 뒤 상태가 바뀌었을 수 있다.
          if (!restoreAllowedNow()) return;
          const snaps = restorableSnapshots(layout.snapshots, PG_MAJOR);
          const d = confirmRestoreDialog(snaps, localTime);
          const w = mainWindow.current();
          const target = w !== null && !w.isDestroyed() ? w : null;
          const { response } = await modals.track(target === null ? dialog.showMessageBox(d.options) : dialog.showMessageBox(target, d.options));
          const sid = d.choices[response] ?? null;
          if (sid === null) return;
          pendingRestore = { snapshot: sid };
          app.quit();
        })().catch((e: unknown) => appendSupervisorLog(`되돌리기 시작 중 예외 — ${reasonOf(e)}`));
      },
    };
    refreshMenu();
    powerMonitor.on("suspend", () => detectionControl.suspend("sleep"));
    powerMonitor.on("resume", () => detectionControl.resume("sleep"));
    screen.on("display-removed", () => pillWindow.refit());
    screen.on("display-metrics-changed", () => pillWindow.refit());
    detectionControl.setEnabled(detectionStore.enabled());
    openWindow();
    await start();
  });

  // macOS 관례. 창을 닫아도 앱과 서비스는 계속 돈다 — 긴 전사가 창을 닫아도 이어진다.
  // Dock에 남으므로 "껐다고 생각했는데 돌고 있다"는 상태는 아니다 (스펙 §6.10).
  app.on("window-all-closed", () => {
    // 의도적으로 app.quit()을 부르지 않는다. Phase 1은 여기서 종료했다.
  });

  app.on("activate", () => {
    const w = mainWindow.current();
    if (w !== null && !w.isDestroyed()) {
      w.show();
      w.focus();
      return;
    }
    // 마무리 중에는 새 창을 만들지 않는다. 자식은 어차피 되살아나지 않지만(spawn-guard가
    // quitting을 본다) "종료 중"인 앱에 준비 화면을 단 창이 뜨고, 그 창이 win이 되어
    // showQuitting·stopRecording의 대상까지 바뀐다. 있는 창을 앞으로 보내는 위 갈래는 둔다.
    if (quitting) return;
    const opened = openWindow();
    const mine = generation;
    // 서비스는 이미 떠 있다. 화면만 다시 붙인다 — 다만 **셸 화면을 먼저 건다.** 그러지 않으면
    // reattachWindow가 loadURL에 닿을 때까지 창이 빈 흰 화면이고(dev에서 Vite가 죽어 있으면
    // rendererTarget이 재기동 + waitForReady의 30초를 통째로 그렇게 돈다), 지금 서비스가 어떤
    // 상태인지도 보이지 않는다. showShell이 래치도 같이 내려 renderStatus가 이 창을 다시
    // 그릴 수 있게 된다 (완료 기준 P2-C12, 리뷰 Important-3).
    // 순서와 실패 경로는 window-flow.ts가 정한다. 잎(loadFile·loadURL·대화상자)만 여기 있다.
    // 감독자가 없는 경우(기동이 감독자를 세우기 전에 접혔다)의 복구도 거기서 정한다.
    void openWindowFlow({
      // 감독자 없이 던진 실패(가드 거부 등)는 shellStatusOf가 빈 "준비 중"으로 그린다 — 원인과 "다시 시도" 안내를 다시 그린다.
      showShell: () =>
        showShell(
          opened,
          supervisor === null && lastStartFailure !== null
            ? { state: "failed", detail: failureDetail("앱을 시작하지 못했어요", reasonOf(lastStartFailure)), logPath: logPathOf("supervisor") }
            : shellStatusOf(),
        ),
      readyToAttach: () => gateUp(supervisor?.statuses() ?? null),
      start,
      attach: () => reattachWindow(mine),
      onFailure: (e) => reportFailure(mine, "창을 다시 붙이지 못했어요", e),
      autoRetryAllowed: () => mayAutoRetry(supervisor?.statuses() ?? null, lastStartFailure ?? undefined),
    }).catch((e: unknown) => {
      // 실패 처리 자체가 거부하면 여기서 멈춘다 — void 프라미스의 거부는 Electron main의
      // uncaught exception이 되고, 하필 화면이 이미 잘못된 순간에 난다.
      appendSupervisorLog(`창을 다시 붙이는 중 예외 — ${reasonOf(e)}`);
    });
  });

  // 앱이 만든 자식은 앱이 정리한다 (스펙 §6.2, P1-C5). 순서·확인·핸드셰이크는
  // quit-flow.ts가 정한다 — 여기 남는 것은 잎과, preventDefault의 짝인 app.quit()뿐이다.
  app.on("before-quit", (event) => {
    const gate = flows.quit.press();
    // 우리 자신의 app.quit()이다. 여기서 막으면 preventDefault의 짝이 사라져 앱이 창도 없이
    // 남아 다시는 끝나지 않는다.
    if (gate === "let-it-quit") return;
    event.preventDefault();
    if (gate === "ignore") {
      // 흐름이 도는 중의 ⌘Q. 통과시키면 Electron이 즉시 창을 파괴하고 프로세스를 끝내
      // 녹음의 꼬리를 잃거나(P2-C13) detached 자식을 고아로 남긴다(P1-C5·P2-C4). 새 흐름을
      // 시작하면 같은 질문을 두 번 받는다. 그 흐름이 창 닫기여도 같다(재리뷰 4의 N3) — 그때는
      // 창 닫기가 끝난 뒤 다시 누르면 된다. 판정은 quit-flow.ts의 decideQuitEvent에 있다.
      appendSupervisorLog(
        flows.running() === "close"
          ? "창을 닫는 중에 종료를 눌렀어요 — 창 닫기가 끝난 뒤 다시 종료해 주세요."
          : "종료하는 중에 종료를 다시 눌렀어요 — 진행 중인 마무리를 기다립니다.",
      );
      return;
    }
    // preventDefault를 부른 이번 종료의 짝. 통과 래치는 **여기서만** 올라간다.
    const quitNow = () => {
      flows.quit.allow();
      app.quit();
    };
    // quitting을 여기서 올리지 않는다. 확인 대화상자에서 "취소"를 고르면 앱은 계속
    // 살아야 하는데, 래치가 먼저 올라가 있으면 그 뒤로 activeWindow가 영원히 null을
    // 돌려줘(spawn-guard) 재시도도 상태 갱신도 죽는다 — 종료하지 않은 앱이 종료된 앱처럼
    // 군다. 되돌릴 수 없는 지점(beginQuit)에서 올린다.
    // beginQuit이 아니라 여기다 — 그 앞의 녹음 조회·확인 대기 중에 카드 시작이 끼어들면 안 된다.
    detectionControl.suspend("quit");
    void runQuitFlow({
      inFlight: async () => {
        const w = mainWindow.current();
        return {
          recording: w !== null && (await isRecordingIn(w)),
          analysing: await isAnalysing(),
        };
      },
      confirm: confirmQuit,
      captureDescendants: captureWorkerDescendants,
      beginQuit: () => {
        quitting = true;
        cancelRetry();
        // 모델 준비 리더도 여기서 끈다 — 이 타이머가 번들 psql을 새로 띄우는 유일한 주기다.
        // 끄지 않으면 stopAll의 fast-shutdown과 겹친 psql이 종료 뒤까지 남는다 (P4-C17·C19).
        clearInterval(readinessTimer);
        // 업데이트 확인 타이머도 여기서 끈다. before-quit이 아니다 — 종료 확인에서 "취소"하면 앱은
        // 계속 살고, 그때 타이머가 죽어 있으면 자동 확인이 영영 돌지 않는다 (Phase 6b-1 스펙 §3-7).
        updateScheduler?.dispose();
        systemAudio.stopAll();
        detectionControl.dispose();
        detectWindow.dispose();
        pillWindow.dispose();
      },
      // activeWindow를 쓰지 않는다 — quitting이 이미 참이라 그것은 항상 null을 돌려준다
      // (spawn-guard). 여기서 보고 싶은 것은 "지금 창이 있는가"뿐이다.
      showQuitting: () => {
        const w = mainWindow.current();
        return w === null || w.isDestroyed() ? Promise.resolve() : showShell(w, { state: "quitting" });
      },
      stopRecording: () => {
        const w = mainWindow.current();
        return w === null ? Promise.resolve({ stopped: false, reason: "창이 이미 없어요." }) : stopRecordingIn(w);
      },
      handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
      flushNotes: () => {
        const w = mainWindow.current();
        return w === null ? Promise.resolve() : flushNotesIn(w);
      },
      noteFlushTimeoutMs: NOTE_FLUSH_TIMEOUT_MS,
      screenTimeoutMs: QUIT_SCREEN_TIMEOUT_MS,
      stopServices,
      log: appendSupervisorLog,
      warn: showQuitNotice,
      // 메뉴의 되돌리기 (스펙 §6.2). 종료가 확정된 뒤·beginQuit 전에 저널을 쓴다 — 쓰지 못하면 사람에게 알리고 종료하지 않는다.
      commit:
        pendingRestore === null
          ? undefined
          : async () => {
              const layout = pgLayout(app.getPath("userData"));
              const sid = pendingRestore!.snapshot;
              try {
                writeJournalAtomic(layout.restoreJournal, {
                  id: chooseRestoreId(layout, new Date()),
                  snapshot: sid,
                  step: "requested",
                  requestedAt: new Date().toISOString(),
                  completedAt: null,
                });
                restoreCommitted = true;
                appendSupervisorLog(`되돌리기: 예약했다 — 스냅샷 ${sid}`);
              } catch (e) {
                pendingRestore = null;
                const opts = { type: "error" as const, message: "되돌리기를 예약하지 못했어요", detail: reasonOf(e), buttons: ["확인"], defaultId: 0, cancelId: 0 };
                void modals.track(dialog.showMessageBox(opts));
                throw e;
              }
            },
      quit: () => {
        if (restoreCommitted) app.relaunch();
        quitNow();
      },
    }).catch((e: unknown) => {
      // preventDefault로 이번 종료를 막았으므로 app.quit()이 반드시 다시 불려야 한다 —
      // 여기서 삼키면 앱이 창도 없이 남아 첫 ⌘Q 뒤로 영영 끝나지 않는다 (Phase 1이 값을
      // 치른 자리다). **확인 대화상자·inFlight·스냅샷의 거부는 더 이상 여기 오지 않는다**:
      // 예전에는 그것들이 이 catch에 걸려 서비스를 하나도 내리지 않고 끝났고(최종 리뷰 I-2),
      // 지금은 runQuitFlow가 그 경우에도 정상 종료 경로(서비스 정지 포함)를 탄다. 여기 오는 것은
      // beginQuit 뒤의 잎이 던진 예외(stopServices 자체의 거부, 경고 표시 실패)뿐이고, 그때
      // quit()은 흐름의 finally가 이미 불렀다 — 아래는 그 짝을 한 번 더 보장할 뿐이다.
      appendSupervisorLog(`종료 중 예외 — ${reasonOf(e)}`);
      quitting = true;
      quitNow();
    })
      .finally(() => {
        // "취소"를 고르면 앱은 그대로 산다. 그때 진입 래치를 내려야 다음 ⌘Q가 다시 묻는다 —
        // 올려 둔 채로 두면 사용자가 앱을 영영 끌 수 없다. 흐름이 실제로 종료로 끝났으면
        // quitAllowed가 이미 올라가 있어 이 하강은 판정에 닿지 못한다.
        flows.quit.settle();
        // 녹음 확인에서 "취소"하면 다음 ⌘Q가 되돌리기로 이어지지 않게 한다.
        if (!quitting) {
          pendingRestore = null;
          detectionControl.resume("quit");
        }
      });
  });
}
