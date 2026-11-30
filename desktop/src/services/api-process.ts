import { spawn, type ChildProcess } from "child_process";
import type { UtilityProcess } from "electron";
import { nodeChildEnv, type ApiEnv } from "../config/config";
import { APP_ORIGIN } from "../windows/origin";
import { VITE_ORIGIN } from "../dev/vite-origin";
import type { ProcessHandle } from "../process/handle";
import { makeSink, sinkTails } from "../process/output";
import type { ForkFn, SpawnFn } from "../process/tool-runner";

/**
 * electron을 모듈 최상단에서 값으로 import하지 않는다. 그러면 이 파일을 평범한 Node에서
 * 부를 수 없고, launchDev의 프로세스 그룹 종료를 Electron 밖에서 검증할 수 없다.
 * 타입만 최상단에서 가져오고 값은 쓰는 자리에서 받는다.
 */
function electronUtilityProcess() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require("electron") as typeof import("electron")).utilityProcess;
}

export interface LaunchOptions {
  /** packaged면 Resources/api/dist/main.js. dev에서는 쓰이지 않는다. */
  entry: string;
  cwd: string;
  env: ApiEnv;
  /** 있으면 stdout·stderr를 여기에도 쓴다. */
  logFile?: string;
  /** launchDev의 스폰. 없으면 child_process.spawn — 테스트가 자식이 받는 env를 본다. */
  spawnFn?: SpawnFn;
  /** launchPackaged의 fork. 없으면 electron utilityProcess.fork — 테스트가 자식이 받는 env를 본다. */
  forkFn?: ForkFn;
  /** 이 기동의 nonce — API가 /api/health에 되돌려 준다 (api-file.ts). */
  instance: string;
  /** 번들된 `damwha` 런처. 없으면(dev에서 빌드 안 함) null. */
  cliLauncher: string | null;
}

export type ApiLaunchMode = "dev" | "packaged";

/**
 * API 자식이 받는 env **전체** — 두 런처가 이것 하나를 쓴다.
 *
 * - 상속 env 위에 감독자의 env를 얹고 HF_TOKEN을 뺀다 (config.ts의 nodeChildEnv, R-6b). 앱은 토큰을 쓰지
 *   않는다 — 개발자 셸에서 상속된 토큰도 여기서는 빠진다.
 * - 상속분을 까는 이유: env를 주면 환경이 통째로 **대체**된다 — 예전엔 options.env만 줘서 packaged의 API 자식이
 *   PATH·HOME·TMPDIR·LANG 없이 돌았다. 실측 결과: be/src/system/capabilities.ts의 execFile('sysctl', …)이 이름만으로
 *   부르는데, PATH가 없으면 execvp가 /usr/bin:/bin으로 되돌아가고 /usr/sbin/sysctl은 거기 없어 ENOENT — packaged
 *   앱만 chip: null을 보고했다. utilityProcess의 env 타입이 Record<string, string>이라 값 없는 키도 여기서 빠진다.
 * - HOST가 **마지막**이다. config.json 한 줄로 LAN에 열리지 않는다.
 * - ALLOWED_ORIGINS·ALLOWED_HOSTS도 여기서 **최종값**을 정한다(spec 2026-10-08 §3.6). 상속 env나 config.json에서 온
 *   값은 남기지 않는다: packaged는 화면 origin `damwha://app` 하나(이슈 122 — 화면이 API를 http로 직접 부른다),
 *   dev는 Vite origin 하나다. ALLOWED_HOSTS는 둘 다 없다.
 *   (dev의 be는 be/.env를 dotenv로 읽지만 dotenv는 이미 있는 env를 덮지 않으므로 ALLOWED_ORIGINS는 이 값이 이긴다.)
 * - SHARE_API_URL: packaged는 상속값을 버려 be의 운영 기본 주소를 쓴다. dev는 그대로 통과한다.
 */
export function apiChildEnv(
  env: ApiEnv,
  mode: ApiLaunchMode,
  inherited: Record<string, string | undefined> = process.env,
  extra: { instance: string; cliLauncher: string | null },
): Record<string, string> {
  const out: Record<string, string> = { ...nodeChildEnv(env, inherited), HOST: "127.0.0.1" };
  // CLI 연결(spec 2026-10-20 §2.5): 상속분은 버리고 이 기동의 값만 둔다. 런처가 없으면 be가 연동 API를 404로 닫는다.
  delete out.DAMWHA_INSTANCE;
  delete out.DAMWHA_CLI_LAUNCHER;
  out.DAMWHA_INSTANCE = extra.instance;
  if (extra.cliLauncher !== null) out.DAMWHA_CLI_LAUNCHER = extra.cliLauncher;
  delete out.ALLOWED_ORIGINS;
  delete out.ALLOWED_HOSTS;
  // 공유 서비스 주소(spec 2026-10-09 §2.7). packaged는 be의 기본값(운영 주소)을 쓴다 — 개발자 셸에서
  // 상속된 http://localhost:8787 같은 값이 서명된 앱으로 새지 않게 한다. dev는 be/.env·셸 값을 그대로 둔다.
  if (mode === "packaged") delete out.SHARE_API_URL;
  out.ALLOWED_ORIGINS = mode === "dev" ? VITE_ORIGIN : APP_ORIGIN;
  return out;
}

/**
 * 리스너가 던져도 삼킨다. 이 호출은 자식의 'exit' 이벤트 안에서 일어나므로, 던지면
 * 그대로 Electron main 프로세스의 uncaught exception이 된다. 실제 경로가 있다 —
 * watchForDeath의 리스너가 BrowserWindow를 건드리는데, 창을 닫는 행위 자체가 자식을
 * 죽이는 종료를 부르므로 검사와 사용 사이에 창이 파괴될 수 있고 loadFile은 그때
 * 'Object has been destroyed'를 **동기로** 던진다. 알림 실패가 앱을 죽일 이유는 없다.
 */
function notify(listener: (code: number) => void, exitCode: number): void {
  try {
    listener(exitCode);
  } catch {
    // 알릴 곳이 없다. 자식은 이미 죽었고 이 예외를 올릴 화면도 없다.
  }
}

/** 종료 알림을 모으는 작은 상자. 이미 종료된 뒤 등록해도 즉시 부른다. */
function exitNotifier() {
  const listeners: Array<(code: number) => void> = [];
  let code: number | null = null;
  return {
    settle(exitCode: number) {
      if (code !== null) return;
      code = exitCode;
      for (const l of listeners) notify(l, exitCode);
    },
    add(listener: (code: number) => void) {
      if (code !== null) notify(listener, code);
      else listeners.push(listener);
    },
    code: () => code,
  };
}

/**
 * SIGTERM으로 안 죽으면 SIGKILL. utilityProcess.kill()에는 신호 인자가 없다.
 * SIGKILL 뒤에도 유한 시간만 기다린다 — 무한 대기는 종료를 막는다.
 */
async function escalate(
  kill: (signal: NodeJS.Signals) => void,
  exited: () => boolean,
  graceMs: number,
): Promise<void> {
  const waitUntil = async (ms: number) => {
    const start = Date.now();
    while (!exited() && Date.now() - start < ms) {
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  await waitUntil(graceMs);
  if (exited()) return;
  kill("SIGKILL");
  await waitUntil(2_000);
}

export function launchPackaged(options: LaunchOptions): ProcessHandle {
  const sink = makeSink(options.logFile);
  const exit = exitNotifier();
  // utilityProcess는 app.whenReady() 뒤에만 부를 수 있다. main.ts가 그 순서를 지킨다.
  const fork: ForkFn = options.forkFn ?? ((modulePath, args, opts) => electronUtilityProcess().fork(modulePath, args, opts));
  const child: UtilityProcess = fork(options.entry, [], {
    cwd: options.cwd,
    stdio: "pipe",
    // 상속 env·HF_TOKEN 제외·HOST 고정 — 그 이유는 apiChildEnv에 있다. launchDev와 같은 함수다.
    env: apiChildEnv(options.env, "packaged", process.env, options),
  });
  // utilityProcess.pid는 fork() 직후 undefined이고 'spawn' 이벤트에서야 채워진다
  // (Fix round 2 실측). 동기로 한 번만 잡아 두면 packaged 모드에서 이 handle의 pid가
  // 영원히 undefined가 되어, pid로 소유권을 확인하는 verifyOwnListener()가 자기
  // 자식조차 인정하지 못하고 매 시도가 30초 타임아웃으로 죽는다 — let으로 두고
  // 'spawn'에서 갱신해, getter·kill 경로 모두 최신 값을 본다.
  let pid = child.pid;
  child.once("spawn", () => {
    pid = child.pid;
  });
  child.stdout?.on("data", (b: Buffer) => sink.write(b, false));
  child.stderr?.on("data", (b: Buffer) => sink.write(b, true));
  child.on("exit", (exitCode: number) => {
    sink.close();
    exit.settle(exitCode);
  });
  // spawn 자체가 실패하면 Node는 'exit'가 아니라 'error'를 낸다. 리스너가 없으면
  // EventEmitter가 예외를 던져 Electron main 프로세스째 죽는다 — 자식의 실패를
  // 화면에 올린다는 이 모듈의 목적과 정반대다. settle은 멱등이라 'exit'가 뒤이어
  // 오더라도 먼저 기록된 코드가 유지된다.
  // UtilityProcess의 'error'는 ChildProcess와 시그니처가 달라 (type, location, report) —
  // Electron 타입 선언에 맞춘다. 문서상 'error' 뒤에도 'exit'가 반드시 오지만,
  // 리스너 자체가 없으면 EventEmitter가 예외를 던지는 문제는 동일하다.
  child.on("error", (type, location) => {
    sink.write(`utility process error: ${type} ${location}\n`, true);
    sink.close();
    exit.settle(-1);
  });
  return {
    get pid() {
      return pid;
    },
    alive: () => exit.code() === null,
    ...sinkTails(sink),
    exitCode: exit.code,
    onExit: exit.add,
    async stop(graceMs) {
      if (exit.code() !== null) return;
      // 두 런처를 통틀어 유일하게 맨몸이던 kill 호출이다. before-quit의
      // stopAll()이 이것을 거치므로, 던지면 app.quit()까지 못 가고 앱이 창 없이
      // 남는다. 실패해도 아래 escalate가 SIGKILL로 이어 간다.
      try {
        child.kill();
      } catch {
        // 이미 죽었거나 핸들이 유효하지 않다 — escalate가 이어받는다.
      }
      await escalate(
        (signal) => {
          if (pid === undefined) return;
          try {
            process.kill(pid, signal);
          } catch {
            // 이미 죽었으면 ESRCH — 무시한다.
          }
        },
        () => exit.code() !== null,
        graceMs,
      );
    },
  };
}

/**
 * 개발에서는 nest start --watch를 쓴다 — 모듈이 아니라 CLI라 utilityProcess로 못 띄운다.
 * cwd는 pnpm --filter가 be/로 맞춰 주므로 be/.env가 오늘처럼 읽힌다 (스펙 §6.3).
 */
export function launchDev(options: LaunchOptions): ProcessHandle {
  const sink = makeSink(options.logFile);
  const exit = exitNotifier();
  const child: ChildProcess = (options.spawnFn ?? spawn)("pnpm", ["--filter", "damwha-be", "run", "dev"], {
    cwd: options.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    // 필수다. detached가 없으면 자식이 부모의 프로세스 그룹에 들어가 process.kill(-pid)가
    // 그룹을 못 찾고, pnpm만 죽어 nest가 만든 손자 API가 남는다.
    detached: true,
    // 상속 env·HF_TOKEN 제외·HOST 고정 — launchPackaged와 같은 함수다 (apiChildEnv).
    env: apiChildEnv(options.env, "dev", process.env, options),
  });
  const pid = child.pid;
  child.stdout?.on("data", (b: Buffer) => sink.write(b, false));
  child.stderr?.on("data", (b: Buffer) => sink.write(b, true));
  child.on("exit", (exitCode) => {
    sink.close();
    exit.settle(exitCode ?? 0);
  });
  // spawn 자체가 실패하면 Node는 'exit'가 아니라 'error'를 낸다. 리스너가 없으면
  // EventEmitter가 예외를 던져 Electron main 프로세스째 죽는다 — 자식의 실패를
  // 화면에 올린다는 이 모듈의 목적과 정반대다. settle은 멱등이라 'exit'가 뒤이어
  // 오더라도 먼저 기록된 코드가 유지된다.
  child.on("error", (err: Error) => {
    sink.write(`spawn failed: ${err.message}\n`, true);
    sink.close();
    exit.settle(-1);
  });
  const killGroup = (signal: NodeJS.Signals) => {
    if (pid === undefined) return;
    try {
      // 음수 pid = 프로세스 그룹 전체. detached로 만들었으므로 pid가 그룹 리더다.
      process.kill(-pid, signal);
    } catch {
      try {
        child.kill(signal);
      } catch {
        // 이미 죽었다.
      }
    }
  };
  return {
    get pid() {
      return pid;
    },
    alive: () => exit.code() === null,
    ...sinkTails(sink),
    exitCode: exit.code,
    onExit: exit.add,
    async stop(graceMs) {
      if (exit.code() !== null) return;
      killGroup("SIGTERM");
      await escalate(killGroup, () => exit.code() !== null, graceMs);
    },
  };
}
