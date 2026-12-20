import { EventEmitter } from "events";
import type { SpawnOptions } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiChildEnv, launchDev, launchPackaged } from "../../src/services/api-process";
import { fakeChild } from "../fake-child";

/**
 * API 자식이 **실제로** 받는 env (R-6b). 두 런처의 스폰 호출을 가로채 그 env를 본다 — 합성 함수만 테스트하면
 * 런처가 그것을 부르지 않아도 초록이다.
 *
 * 앱은 HF 토큰을 쓰지 않는다(스펙 2026-09-30 §5.1). 개발자 셸에서 상속된 HF_TOKEN도 API에는 가지 않는다.
 */
const EXTRA = { instance: "inst-test", cliLauncher: null };
const SHELL_TOKEN = "hf_fromTheDeveloperShell000000000";
const LIVE = { PORT: "3001", DATABASE_URL: "postgresql://damwha@/damwha?host=%2Fu%2Frun", HOST: "0.0.0.0" };

afterEach(() => {
  vi.unstubAllEnvs();
});

/** dev의 be는 `import 'dotenv/config'`로 be/.env를 읽는다 — dotenv는 env에 **없는** 키만 채운다. */
function afterDotenv(env: Record<string, string>, file: Record<string, string>): Record<string, string> {
  const out = { ...env };
  for (const [k, v] of Object.entries(file)) if (!(k in out)) out[k] = v;
  return out;
}

describe("apiChildEnv", () => {
  it("drops an inherited HF_TOKEN, keeps the rest, and pins HOST last", () => {
    const env = apiChildEnv(LIVE, "dev", { HF_TOKEN: SHELL_TOKEN, PATH: "/usr/bin:/bin", HOST: "0.0.0.0" }, EXTRA);
    expect("HF_TOKEN" in env).toBe(false);
    expect(env).toMatchObject({ PORT: "3001", DATABASE_URL: LIVE.DATABASE_URL, PATH: "/usr/bin:/bin", HOST: "127.0.0.1" });
    expect(JSON.stringify(env)).not.toContain("hf_");
  });

  it("dev: ALLOWED_ORIGINS is the Vite origin whatever the shell or config says, ALLOWED_HOSTS is gone", () => {
    const env = apiChildEnv(
      { ...LIVE, ALLOWED_ORIGINS: "https://evil.example", ALLOWED_HOSTS: "evil.example" },
      "dev",
      { ALLOWED_ORIGINS: "https://shell.example", ALLOWED_HOSTS: "shell.example" },
      EXTRA,
    );
    expect(env.ALLOWED_ORIGINS).toBe("http://localhost:5173");
    // be는 빈 값을 "없음"으로 읽는다(기본값 '').
    expect(env.ALLOWED_HOSTS).toBe("");
  });

  // #189-5: 지우기만 하면 be/.env의 값이 dotenv로 되살아난다.
  it("dev: be/.env cannot bring back ALLOWED_HOSTS or a launcher the app did not give", () => {
    const env = apiChildEnv(LIVE, "dev", { PATH: "/usr/bin" }, { instance: "inst-a", cliLauncher: null });
    const final = afterDotenv(env, { ALLOWED_HOSTS: "evil.example", DAMWHA_CLI_LAUNCHER: "/stale/damwha", ALLOWED_ORIGINS: "https://evil.example" });
    expect(final.ALLOWED_HOSTS).toBe("");
    expect(final.DAMWHA_CLI_LAUNCHER).toBe("");
    expect(final.ALLOWED_ORIGINS).toBe("http://localhost:5173");
  });

  // afterDotenv는 override가 꺼진 dotenv다. 셸에서 물려받은 DOTENV_CONFIG_OVERRIDE가 있으면 dotenv/config는 값과
  // 무관하게("false"도) be/.env로 HOST까지 덮는다 — 그 키를 자식에 넘기지 않는다.
  it("does not let an inherited DOTENV_CONFIG_OVERRIDE through", () => {
    const env = apiChildEnv(LIVE, "dev", { PATH: "/usr/bin", DOTENV_CONFIG_OVERRIDE: "false" }, { instance: "i", cliLauncher: null });
    expect("DOTENV_CONFIG_OVERRIDE" in env).toBe(false);
  });

  it("packaged: ALLOWED_ORIGINS is exactly the app screen origin, ALLOWED_HOSTS is gone (이슈 122)", () => {
    const env = apiChildEnv(
      { ...LIVE, ALLOWED_ORIGINS: "https://evil.example" },
      "packaged",
      { ALLOWED_ORIGINS: "https://shell.example", ALLOWED_HOSTS: "shell.example" },
      EXTRA,
    );
    // 화면은 damwha://app에서 뜨고 API를 http로 직접 부른다 — be는 이 Origin만 CORS로 받는다.
    expect(env.ALLOWED_ORIGINS).toBe("damwha://app");
    expect(env.ALLOWED_HOSTS).toBe("");
    expect(env.HOST).toBe("127.0.0.1");
  });

  it("packaged: an inherited SHARE_API_URL is dropped — the API uses its built-in production address", () => {
    const out = apiChildEnv({ PORT: "3000" }, "packaged", { SHARE_API_URL: "http://localhost:8787", PATH: "/usr/bin" }, EXTRA);
    expect(out.SHARE_API_URL).toBeUndefined();
  });

  it("dev: SHARE_API_URL passes through so be/.env or the shell can point at pnpm share:dev", () => {
    const out = apiChildEnv({ PORT: "3000" }, "dev", { SHARE_API_URL: "http://localhost:8787", PATH: "/usr/bin" }, EXTRA);
    expect(out.SHARE_API_URL).toBe("http://localhost:8787");
  });
});

describe("apiChildEnv — CLI 연결", () => {
  const inherited = { PATH: "/usr/bin" };

  it("apiChildEnv sets DAMWHA_INSTANCE and DAMWHA_CLI_LAUNCHER", () => {
    const env = apiChildEnv({ PORT: "3000" }, "packaged", inherited, {
      instance: "inst-a",
      cliLauncher: "/Applications/Damwha.app/Contents/Resources/cli/damwha",
    });
    expect(env.DAMWHA_INSTANCE).toBe("inst-a");
    expect(env.DAMWHA_CLI_LAUNCHER).toBe("/Applications/Damwha.app/Contents/Resources/cli/damwha");
  });

  it("apiChildEnv leaves the launcher empty when null — be reads an empty launcher as none", () => {
    const env = apiChildEnv({ PORT: "3000" }, "dev", inherited, { instance: "inst-a", cliLauncher: null });
    expect(env.DAMWHA_INSTANCE).toBe("inst-a");
    expect(env.DAMWHA_CLI_LAUNCHER).toBe("");
  });

  it("does not let an inherited launcher or instance through", () => {
    const env = apiChildEnv({ PORT: "3000" }, "dev", { DAMWHA_CLI_LAUNCHER: "/evil", DAMWHA_INSTANCE: "x" }, {
      instance: "inst-a",
      cliLauncher: null,
    });
    expect(env.DAMWHA_INSTANCE).toBe("inst-a");
    expect(env.DAMWHA_CLI_LAUNCHER).toBe("");
  });
});

describe("launchDev", () => {
  it("spawns the dev API without HF_TOKEN, even when the shell carries one", () => {
    vi.stubEnv("HF_TOKEN", SHELL_TOKEN);
    vi.stubEnv("ALLOWED_ORIGINS", "https://shell.example");
    let seen: SpawnOptions | undefined;
    const child = fakeChild();
    const handle = launchDev({
      ...EXTRA,
      entry: "/r/be/dist/main.js",
      cwd: "/r",
      env: LIVE,
      spawnFn: (_cmd, _args, opts) => {
        seen = opts;
        return child;
      },
    });
    expect(handle.pid).toBe(4242);
    const env = (seen?.env ?? {}) as Record<string, string | undefined>;
    expect("HF_TOKEN" in env).toBe(false);
    expect(env.PORT).toBe("3001");
    expect(env.DATABASE_URL).toBe(LIVE.DATABASE_URL);
    expect(env.HOST).toBe("127.0.0.1");
    expect(env.ALLOWED_ORIGINS).toBe("http://localhost:5173");
    // 상속분은 그대로 간다 — pnpm·nest가 PATH·HOME을 쓴다.
    expect(env.PATH).toBe(process.env.PATH);
    expect(seen?.detached).toBe(true);
    child.emit("exit", 0);
  });
});

describe("launchPackaged", () => {
  it("forks the bundled API without HF_TOKEN, even when the shell carries one", () => {
    vi.stubEnv("HF_TOKEN", SHELL_TOKEN);
    vi.stubEnv("ALLOWED_ORIGINS", "https://shell.example");
    let seen: Electron.ForkOptions | undefined;
    const child = Object.assign(new EventEmitter(), {
      pid: 5151,
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => true,
    });
    const handle = launchPackaged({
      ...EXTRA,
      entry: "/app/Resources/api/dist/main.js",
      cwd: "/app/Resources/api",
      env: LIVE,
      forkFn: (_modulePath, _args, opts) => {
        seen = opts;
        return child as unknown as Electron.UtilityProcess;
      },
    });
    expect(handle.pid).toBe(5151);
    const env = (seen?.env ?? {}) as Record<string, string | undefined>;
    expect("HF_TOKEN" in env).toBe(false);
    expect(env.PORT).toBe("3001");
    expect(env.DATABASE_URL).toBe(LIVE.DATABASE_URL);
    expect(env.HOST).toBe("127.0.0.1");
    expect(env.ALLOWED_ORIGINS).toBe("damwha://app");
    // packaged도 상속 env를 준다 — env를 주면 환경이 통째로 대체된다(PATH 없는 API가 sysctl을 못 찾았다).
    expect(env.PATH).toBe(process.env.PATH);
    child.emit("exit", 0);
  });
});

describe("launchPackaged — 런처 배선", () => {
  /** utilityProcess처럼 fork 직후 pid가 비어 있는 가짜. */
  function utilityChild(kill: () => boolean = () => true) {
    return Object.assign(new EventEmitter(), {
      pid: undefined as number | undefined,
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill,
    });
  }
  function launch(child: ReturnType<typeof utilityChild>) {
    return launchPackaged({
      ...EXTRA,
      entry: "/app/Resources/api/dist/main.js",
      cwd: "/app/Resources/api",
      env: LIVE,
      forkFn: () => child as unknown as Electron.UtilityProcess,
    });
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("'spawn' 이벤트 뒤 핸들의 pid가 채워진다", () => {
    const child = utilityChild();
    const handle = launch(child);
    expect(handle.pid).toBeUndefined();
    child.pid = 7777;
    child.emit("spawn");
    expect(handle.pid).toBe(7777);
  });

  it("'error' 뒤 이어진 'exit'가 첫 결과를 덮지 않는다", () => {
    const child = utilityChild();
    const handle = launch(child);
    const seen: number[] = [];
    handle.onExit((code) => seen.push(code));
    child.emit("error", "FatalError", "somewhere");
    child.emit("exit", 0);
    expect(handle.exitCode()).toBe(-1);
    expect(seen).toEqual([-1]);
  });

  it("종료 리스너가 던져도 다른 리스너가 불리고 예외가 새지 않는다", () => {
    const child = utilityChild();
    const handle = launch(child);
    const seen: number[] = [];
    handle.onExit(() => {
      throw new Error("Object has been destroyed");
    });
    handle.onExit((code) => seen.push(code));
    expect(() => child.emit("exit", 3)).not.toThrow();
    expect(seen).toEqual([3]);
  });

  it("종료 뒤 등록한 onExit가 즉시 불린다", () => {
    const child = utilityChild();
    const handle = launch(child);
    child.emit("exit", 5);
    const seen: number[] = [];
    handle.onExit((code) => seen.push(code));
    expect(seen).toEqual([5]);
  });

  it("kill()이 던져도 stop()이 끝난다", async () => {
    const child = utilityChild(() => {
      throw new Error("invalid handle");
    });
    const handle = launch(child);
    child.pid = 7777;
    child.emit("spawn");
    // 진짜 프로세스에 신호를 보내지 않는다 — 신호를 받으면 자식이 죽은 것으로 친다.
    const killed: Array<string | number | undefined> = [];
    vi.spyOn(process, "kill").mockImplementation((_pid, signal) => {
      killed.push(signal);
      child.emit("exit", 0);
      return true;
    });
    await expect(handle.stop(0)).resolves.toBeUndefined();
    expect(killed).toEqual(["SIGKILL"]);
    expect(handle.alive()).toBe(false);
  });
});
