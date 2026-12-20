import { spawn, type ChildProcess } from "child_process";
import type { UtilityProcess } from "electron";
import { nodeChildEnv, type ApiEnv } from "../config/config";
import { APP_ORIGIN } from "../windows/origin";
import { VITE_ORIGIN } from "../dev/vite-origin";
import type { ProcessHandle } from "../process/handle";
import { makeSink, sinkTails } from "../process/output";
import type { ForkFn, SpawnFn } from "../process/tool-runner";

export interface LaunchOptions {
  entry: string;
  cwd: string;
  env: ApiEnv;
  logFile?: string;
  spawnFn?: SpawnFn;
  /** launchPackaged의 fork — main.ts가 electron utilityProcess.fork를 넘긴다. launchDev는 쓰지 않는다. */
  forkFn?: ForkFn;
  instance: string;
  /** 번들된 `damwha` 런처. 없으면(dev에서 빌드 안 함) null. */
  cliLauncher: string | null;
}

export type ApiLaunchMode = "dev" | "packaged";

/**
 * API 자식이 받는 env **전체**.
 *
 * - HF_TOKEN (config.ts의 nodeChildEnv, R-6b): 앱은 토큰을 쓰지 않는다.
 * - 상속분을 까는 이유: env를 주면 환경이 통째로 **대체**된다 — 예전엔 options.env만 줘서 packaged의 API 자식이
 *   PATH·HOME·TMPDIR·LANG 없이 돌았다. 실측 결과: be/src/system/capabilities.ts의 execFile('sysctl', …)이 이름만으로
 *   부르는데, PATH가 없으면 execvp가 /usr/bin:/bin으로 되돌아가고 /usr/sbin/sysctl은 거기 없어 ENOENT — packaged
 *   앱만 chip: null을 보고했다. utilityProcess의 env 타입이 Record<string, string>이라 값 없는 키도 여기서 빠진다.
 * - HOST: config.json 한 줄로 LAN에 열리지 않는다.
 * - ALLOWED_ORIGINS·ALLOWED_HOSTS도 여기서 **최종값**을 정한다(spec 2026-10-08 §3.6). 상속 env나 config.json에서 온
 *   값은 남기지 않는다: packaged는 화면 origin `damwha://app` 하나(이슈 122 — 화면이 API를 http로 직접 부른다),
 *   dev는 Vite origin 하나다. ALLOWED_HOSTS는 둘 다 빈 값이다.
 *   (dev의 be는 be/.env를 dotenv로 읽지만 dotenv는 이미 있는 env를 덮지 않으므로 ALLOWED_ORIGINS는 이 값이 이긴다.)
 */
export function apiChildEnv(
  env: ApiEnv,
  mode: ApiLaunchMode,
  inherited: Record<string, string | undefined> = process.env,
  extra: { instance: string; cliLauncher: string | null },
): Record<string, string> {
  const out: Record<string, string> = { ...nodeChildEnv(env, inherited), HOST: "127.0.0.1" };
  // CLI 연결(spec 2026-10-20 §2.5). 런처가 없으면 be가 연동 API를 404로 닫는다.
  // 지우지 않고 빈 값으로 둔다 — dev의 be는 be/.env를 dotenv로 읽고, dotenv는 env에 **없는** 키만 채우므로 지운 키는
  // 그 파일 값으로 되살아난다(#189-5). be는 두 키의 빈 값을 "없음"으로 읽는다(ALLOWED_HOSTS 기본값 '', 런처는 truthy 검사).
  out.DAMWHA_INSTANCE = extra.instance;
  out.DAMWHA_CLI_LAUNCHER = extra.cliLauncher ?? "";
  out.ALLOWED_HOSTS = "";
  // 위 보장은 dotenv가 덮어쓰지 않을 때만 선다 — dotenv/config는 이 키가 비어 있지 않으면 ("false"도) be/.env로 덮는다.
  delete out.DOTENV_CONFIG_OVERRIDE;
  // 공유 서비스 주소(spec 2026-10-09 §2.7). packaged는 be의 기본값(운영 주소)을 쓴다 — 개발자 셸에서
  // 상속된 http://localhost:8787 같은 값이 서명된 앱으로 새지 않게 한다. dev는 be/.env·셸 값을 그대로 둔다.
  if (mode === "packaged") delete out.SHARE_API_URL;
  out.ALLOWED_ORIGINS = mode === "dev" ? VITE_ORIGIN : APP_ORIGIN;
  return out;
}

/**
 * 리스너가 던져도 삼킨다 — 자식의 'exit' 이벤트 안이라 던지면 main의 uncaught exception이 된다.
 * 창을 닫는 종료가 이 알림을 부르므로, 리스너가 건드리는 BrowserWindow는 그 사이 파괴됐을 수 있다.
 */
function notify(listener: (code: number) => void, exitCode: number): void {
  try {
    listener(exitCode);
  } catch {
    // 알릴 곳이 없다. 자식은 이미 죽었고 이 예외를 올릴 화면도 없다.
  }
}

/** 종료 알림을 모으는 작은 상자. */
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

export function launchPackaged(options: LaunchOptions & { forkFn: ForkFn }): ProcessHandle {
  const sink = makeSink(options.logFile);
  const exit = exitNotifier();
  // utilityProcess는 app.whenReady() 뒤에만 부를 수 있다. main.ts가 그 순서를 지킨다.
  const child: UtilityProcess = options.forkFn(options.entry, [], {
    cwd: options.cwd,
    stdio: "pipe",
    env: apiChildEnv(options.env, "packaged", process.env, options),
  });
  // utilityProcess.pid는 fork() 직후 undefined이고 'spawn'에서야 채워진다(Fix round 2 실측).
  // pid가 비면 verifyOwnListener가 자기 자식을 인정하지 못한다.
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
  // 'error' 리스너가 없으면 EventEmitter가 던져 main 프로세스째 죽는다.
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
      // before-quit의 stopAll()이 이것을 거친다 — 던지면 app.quit()까지 못 가 앱이 창 없이 남는다.
      try {
        child.kill();
      } catch {
        // escalate가 SIGKILL로 이어받는다.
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
    // detached가 없으면 자식이 부모의 프로세스 그룹에 들어가 process.kill(-pid)가
    // 그룹을 못 찾고, pnpm만 죽어 nest가 만든 손자 API가 남는다.
    detached: true,
    env: apiChildEnv(options.env, "dev", process.env, options),
  });
  const pid = child.pid;
  child.stdout?.on("data", (b: Buffer) => sink.write(b, false));
  child.stderr?.on("data", (b: Buffer) => sink.write(b, true));
  child.on("exit", (exitCode) => {
    sink.close();
    exit.settle(exitCode ?? 0);
  });
  // spawn 자체가 실패하면 Node는 'exit'가 아니라 'error'를 낸다. 리스너가 없으면 main 프로세스째 죽는다.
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
