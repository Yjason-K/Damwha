import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoadedConfig } from "../../src/config/config";
import {
  createServiceLifecycle,
  RETRY_DELAYS_MS,
  type LaunchCtx,
  type LifecycleHost,
  type LifecycleSupervisor,
} from "../../src/app/service-lifecycle";
import type { GuardOutcome } from "../../src/app/data-guard";
import { ServiceFailure } from "../../src/services/failure";
import type { ProcessHandle } from "../../src/process/handle";
import type { ServiceStatus, StopOutcome } from "../../src/services/types";
import type { ShellStatus } from "../../src/windows/shell-window";

type Win = { id: number; destroyed: boolean };

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function apiStatus(process: ServiceStatus["process"], recovery?: "auto" | "manual"): ServiceStatus {
  return { id: "api", process, health: "unknown", owned: true, ...(recovery ? { recovery } : {}) } as ServiceStatus;
}

function fakeSupervisor() {
  let statuses: ServiceStatus[] = [apiStatus("running")];
  let workerHandle: ProcessHandle | null = null;
  const sup = {
    statuses: vi.fn(() => statuses),
    start: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
    stopAll: vi.fn(async (): Promise<StopOutcome> => ({ stopped: true, leaked: [] })),
    runtimeOf: vi.fn((id: string) => (id === "worker" ? { result: { handle: workerHandle } } : undefined)),
  };
  return {
    sup,
    setStatuses: (s: ServiceStatus[]) => void (statuses = s),
    setWorker: (h: ProcessHandle | null) => void (workerHandle = h),
  };
}

function cfgWith(port: string, kind: "embedded" | "external" = "embedded"): LoadedConfig {
  return {
    env: { PORT: port },
    created: false,
    notes: [],
    extraPath: [],
    databaseMode: kind === "embedded" ? { kind } : { kind, url: "postgres://x" },
  };
}

function setup(over: Partial<LifecycleHost<Win, LifecycleSupervisor, string, string>> = {}) {
  const win: Win = { id: 1, destroyed: false };
  let quitting = false;
  const calls: string[] = [];
  const shells: ShellStatus[] = [];
  const logs: string[] = [];
  const s = fakeSupervisor();
  const ctx = { runId: "run-1" } as unknown as LaunchCtx;
  const host: LifecycleHost<Win, LifecycleSupervisor, string, string> = {
    currentWindow: () => win,
    isDestroyed: (w) => w.destroyed,
    isQuitting: () => quitting,
    showShell: vi.fn(async (_w, status) => void shells.push(status)),
    shellStatus: () => ({ state: "starting" }) as ShellStatus,
    logPath: (id) => `/logs/${id}.log`,
    log: (line) => void logs.push(line),
    packaged: false,
    reattach: vi.fn(async () => void calls.push("reattach")),
    announceRestart: vi.fn(),
    reloadConfig: vi.fn(() => {
      calls.push("reloadConfig");
      return { notice: null, isNew: false };
    }),
    refreshStatusWindow: vi.fn(),
    readConfig: vi.fn(() => {
      calls.push("readConfig");
      return cfgWith("3000");
    }),
    resolveRepo: vi.fn(() => {
      calls.push("resolveRepo");
      return "/repo";
    }),
    prepareLaunch: vi.fn(() => {
      calls.push("prepareLaunch");
      return "prep";
    }),
    freePort: vi.fn(async () => {
      calls.push("freePort");
      return 8000;
    }),
    launchContext: vi.fn(() => {
      calls.push("launchContext");
      return { ctx, baseline: {}, defaults: {} };
    }),
    rotateLogs: vi.fn(() => void calls.push("rotateLogs")),
    knownTrees: vi.fn(() => {
      calls.push("knownTrees");
      return [];
    }),
    reapBeforeStart: vi.fn(async () => void calls.push("reapBeforeStart")),
    passDataGuard: vi.fn(async () => {
      calls.push("passDataGuard");
      return true;
    }),
    assembleParts: vi.fn(() => {
      calls.push("assembleParts");
      return "parts";
    }),
    buildSupervisor: vi.fn(() => {
      calls.push("buildSupervisor");
      return s.sup;
    }),
    runDataGuard: vi.fn(async (): Promise<GuardOutcome> => ({ kind: "proceed", notice: null }) as GuardOutcome),
    removeApiFile: vi.fn(async () => void calls.push("removeApiFile")),
    takeVite: vi.fn(() => {
      calls.push("takeVite");
      return null;
    }),
    askGraceExpired: vi.fn(async () => false),
    stopAndReap: vi.fn((stop: () => Promise<StopOutcome>) => stop()),
    descendants: vi.fn(async () => new Set([11, 12])),
    ...over,
  };
  s.sup.start.mockImplementation(async () => void calls.push("start"));
  const life = createServiceLifecycle(host);
  return {
    life,
    host,
    win,
    calls,
    shells,
    logs,
    sup: s,
    setQuitting: (q: boolean) => void (quitting = q),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createServiceLifecycle", () => {
  it("launch steps run in the old order", async () => {
    const { life, calls } = setup();
    await life.start();
    expect(calls).toEqual([
      "readConfig",
      "resolveRepo",
      "prepareLaunch",
      "freePort",
      "launchContext",
      "rotateLogs",
      "knownTrees",
      "reapBeforeStart",
      "passDataGuard",
      "assembleParts",
      "buildSupervisor",
      "start",
      "reattach",
    ]);
  });

  it("start creates the supervisor once and retries through it", async () => {
    const { life, host, sup } = setup();
    await life.start();
    await life.start();
    expect(host.buildSupervisor).toHaveBeenCalledTimes(1);
    expect(sup.sup.start).toHaveBeenCalledTimes(1);
    expect(host.reloadConfig).toHaveBeenCalledTimes(1);
    expect(host.refreshStatusWindow).toHaveBeenCalledTimes(1);
    expect(sup.sup.retry).toHaveBeenCalledTimes(1);
    expect(host.reattach).toHaveBeenCalledTimes(2);
  });

  it("concurrent starts are serialized", async () => {
    const gate = deferred<void>();
    const { life, host, sup } = setup();
    sup.sup.start.mockImplementation(() => gate.promise);
    const first = life.start();
    await flush();
    const second = life.start();
    await flush();
    // 두 번째는 첫 번째가 끝나기 전에 startOnce에 들어가지 않는다 — 준비 화면은 한 번뿐이다.
    expect(host.showShell).toHaveBeenCalledTimes(1);
    expect(life.generation()).toBe(1);
    gate.resolve();
    await first;
    await second;
    expect(life.generation()).toBe(2);
  });

  it("state is filled in order", async () => {
    let modeAtGuard: string | null = "unset";
    let supAtStart: unknown = "unset";
    const { life, sup } = setup({
      passDataGuard: async () => {
        modeAtGuard = life.knownDbMode();
        return true;
      },
    });
    sup.sup.start.mockImplementation(async () => {
      supAtStart = life.supervisor();
    });
    await life.start();
    expect(modeAtGuard).toBe("embedded");
    expect(supAtStart).toBe(sup.sup);
    expect(life.repoRoot()).toBe("/repo");
    expect(life.launchContext()?.mode).toEqual({ kind: "embedded" });
  });

  it("quitting during the data guard stops before the supervisor", async () => {
    const guard = deferred<boolean>();
    const t = setup({ passDataGuard: () => guard.promise });
    const run = t.life.start();
    await flush();
    t.setQuitting(true);
    guard.resolve(true);
    await run;
    expect(t.host.assembleParts).not.toHaveBeenCalled();
    expect(t.host.buildSupervisor).not.toHaveBeenCalled();
    expect(t.life.supervisor()).toBeNull();
  });

  it("a destroyed window during assembly stops before the supervisor", async () => {
    const t = setup();
    (t.host.assembleParts as ReturnType<typeof vi.fn>).mockImplementation(() => {
      t.win.destroyed = true;
      return "parts";
    });
    await t.life.start();
    expect(t.host.buildSupervisor).not.toHaveBeenCalled();
  });

  it("an older generation no longer owns the window", async () => {
    const t = setup();
    await t.life.start();
    const first = t.life.generation();
    await t.life.start();
    expect(t.life.activeWindow(first)).toBeNull();
    expect(t.life.activeWindow(t.life.generation())).toBe(t.win);
    const before = (t.host.showShell as ReturnType<typeof vi.fn>).mock.calls.length;
    await t.life.reportFailure(first, "창을 다시 붙이지 못했어요", new Error("x"));
    expect((t.host.showShell as ReturnType<typeof vi.fn>).mock.calls.length).toBe(before);
    expect(t.logs).toContain("창을 다시 붙이지 못했어요 — x");
  });

  it("retry delays follow RETRY_DELAYS_MS", async () => {
    const t = setup();
    t.sup.setStatuses([apiStatus("failed", "auto")]);
    const seen: (number | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      await t.life.start();
      seen.push(t.shells.at(-1)?.retryInSeconds);
    }
    expect(seen).toEqual([3, 8, 20, 20]);
    expect(RETRY_DELAYS_MS).toEqual([3_000, 8_000, 20_000]);
    // 걸린 타이머가 start를 다시 부른다.
    const retries = t.sup.sup.retry.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.sup.sup.retry.mock.calls.length).toBe(retries + 1);
  });

  it("no retry when a service stands manual", async () => {
    const t = setup();
    t.sup.setStatuses([apiStatus("failed", "auto")]);
    await t.life.start();
    expect(t.shells.at(-1)?.retryInSeconds).toBe(3);
    t.sup.setStatuses([apiStatus("failed", "manual")]);
    await t.life.start();
    expect(t.shells.at(-1)?.retryInSeconds).toBeUndefined();
    // 이전 auto 실패의 타이머도 지워졌다.
    const retries = t.sup.sup.retry.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sup.sup.retry.mock.calls.length).toBe(retries);
  });

  it("no retry while quitting", async () => {
    const t = setup({
      reapBeforeStart: async () => {
        throw new Error("boom");
      },
    });
    const run = t.life.start();
    await flush();
    t.setQuitting(true);
    await run;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.host.readConfig).toHaveBeenCalledTimes(1);
  });

  it("a failure before the supervisor exists is kept", async () => {
    const manual = new ServiceFailure("고아 스캔 실패", "manual");
    let fail = true;
    const t = setup({
      reapBeforeStart: async () => {
        if (fail) throw manual;
      },
    });
    await t.life.start();
    expect(t.life.lastStartFailure()).toBe(manual);
    expect(t.logs.some((l) => l.startsWith("앱을 시작하지 못했어요 — "))).toBe(true);
    expect(t.shells.at(-1)?.state).toBe("failed");
    expect(t.shells.at(-1)?.retryInSeconds).toBeUndefined();
    fail = false;
    await t.life.start();
    expect(t.life.lastStartFailure()).toBeNull();
  });

  it("an invalid PORT shows the cause and schedules a retry", async () => {
    const t = setup({ readConfig: vi.fn(() => cfgWith("70000")) });
    await t.life.start();
    expect(t.host.buildSupervisor).not.toHaveBeenCalled();
    const last = t.shells.at(-1);
    expect(last?.state).toBe("failed");
    expect(last?.detail).toBe("config.json의 PORT 값 \"70000\"은(는) 1~65535의 정수가 아니에요. 값을 고치면 다시 시도합니다.");
    expect(last?.retryInSeconds).toBe(3);
  });

  it("a rejected supervisor start is rolled back", async () => {
    const t = setup();
    t.sup.sup.start.mockImplementationOnce(async () => {
      throw new Error("prepare failed");
    });
    await t.life.start();
    expect(t.life.supervisor()).toBeNull();
    expect(t.life.launchContext()).toBeNull();
    await t.life.start();
    expect(t.host.buildSupervisor).toHaveBeenCalledTimes(2);
  });

  // 종료 회수 B층은 핸들도 감독자 상태도 보지 않아야 A층이 놓친 것을 찾는다 — 롤백이 대상까지 지우면 B층이 건너뛰어져 자식이 샌다.
  it("a rolled-back supervisor start still leaves the quit reap target", async () => {
    const trees = [
      { root: "/repo", python: "/repo/be/worker/.venv/bin/python" },
      { root: "/bundle", python: "/bundle/python/bin/python3.12" },
    ];
    const t = setup({ knownTrees: vi.fn(() => trees.map((tree) => ({ ...tree }))) });
    t.sup.sup.start.mockImplementationOnce(async () => {
      throw new Error("prepare failed");
    });
    await t.life.start();
    expect(t.life.supervisor()).toBeNull();
    await t.life.stopServices();
    expect((t.host.stopAndReap as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual({ runId: "run-1", trees });
  });

  it("resetRetries clears a pending retry", async () => {
    const t = setup();
    t.sup.setStatuses([apiStatus("failed", "auto")]);
    await t.life.start();
    t.life.resetRetries();
    const retries = t.sup.sup.retry.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.sup.sup.retry.mock.calls.length).toBe(retries);
  });

  it("descendant snapshots keep the last success", async () => {
    const t = setup();
    await t.life.start();
    expect(t.life.knownDescendants()).toBeUndefined();
    let alive = true;
    t.sup.setWorker({ pid: 10, alive: () => alive } as unknown as ProcessHandle);
    await t.life.captureDescendants();
    expect([...(t.life.knownDescendants() ?? [])]).toEqual([11, 12]);
    alive = false;
    await t.life.captureDescendants();
    expect([...(t.life.knownDescendants() ?? [])]).toEqual([11, 12]);
  });

  it("stopServices waits for guard io and stops vite and the supervisor", async () => {
    const io = deferred<GuardOutcome>();
    const vite = { pid: 99, stop: vi.fn(async () => {}), alive: () => true } as unknown as ProcessHandle;
    const t = setup({
      runDataGuard: () => io.promise,
      takeVite: vi.fn(() => {
        t.calls.push("takeVite");
        return vite;
      }),
    });
    await t.life.start();
    void t.life.guard(false, "refuse", new AbortController().signal);
    const stopping = t.life.stopServices();
    await flush();
    expect(t.host.stopAndReap).not.toHaveBeenCalled();
    io.resolve({ kind: "proceed", notice: null } as GuardOutcome);
    const out = await stopping;
    expect(t.calls.indexOf("removeApiFile")).toBeLessThan(t.calls.indexOf("takeVite"));
    expect(t.sup.sup.stopAll).toHaveBeenCalledWith({ graceMs: 5_000, onGraceExpired: t.host.askGraceExpired });
    expect((t.host.stopAndReap as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual({ runId: "run-1", trees: [] });
    expect(vite.stop).toHaveBeenCalledWith(5_000);
    expect(out.stopped).toBe(false);
    expect(out.leaked).toEqual([99]);
    expect(out.detail).toBe("개발 서버(Vite)가 유예 안에 끝나지 않았어요.");
  });

  it("stopServices waits for both and prefers the supervisor error", async () => {
    const viteGate = deferred<void>();
    const vite = { pid: 99, stop: vi.fn(() => viteGate.promise), alive: () => false } as unknown as ProcessHandle;
    const supErr = new Error("sup");
    const t = setup({
      takeVite: () => vite,
      stopAndReap: vi.fn(async () => {
        throw supErr;
      }),
    });
    let settled = false;
    const stopping = t.life.stopServices().then(
      () => (settled = true),
      (e: unknown) => {
        settled = true;
        return e;
      },
    );
    await flush();
    expect(settled).toBe(false);
    viteGate.reject(new Error("vite"));
    expect(await stopping).toBe(supErr);
  });

  it("stopServices without a supervisor stops nothing", async () => {
    const t = setup();
    const out = await t.life.stopServices();
    expect(out).toEqual({ stopped: true, leaked: [] });
    expect((t.host.stopAndReap as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBeNull();
  });
});
