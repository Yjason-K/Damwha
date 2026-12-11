import { describe, expect, it, vi } from "vitest";
import { createStatusFeed, type ApiFileSyncLike } from "../../src/app/status-feed";
import type { ServiceStatus } from "../../src/services/types";

type Win = { id: number };

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function status(over: Partial<ServiceStatus> = {}): ServiceStatus {
  return { id: "api", process: "running", health: "ok", owned: true, restarts: 0, ...over };
}

function setup(over: Partial<Parameters<typeof createStatusFeed<Win>>[0]> = {}) {
  const calls: string[] = [];
  const file: ApiFileSyncLike & { update: ReturnType<typeof vi.fn>; removeNow: ReturnType<typeof vi.fn> } = {
    update: vi.fn(async () => {
      calls.push("update");
    }),
    removeNow: vi.fn(async () => undefined),
  };
  const deps = {
    log: vi.fn((line: string) => {
      calls.push(`log ${line}`);
    }),
    toStatusWindow: vi.fn(() => {
      calls.push("statusWindow");
    }),
    apiLaunch: vi.fn(() => ({ origin: "http://127.0.0.1:3000", instance: "i1" }) as { origin: string; instance: string } | null),
    makeApiFile: vi.fn(() => file),
    shellTarget: vi.fn((): Win | null => {
      calls.push("shellTarget");
      return { id: 1 };
    }),
    mayRender: vi.fn(() => true),
    showShell: vi.fn(async () => {
      calls.push("showShell");
    }),
    ...over,
  };
  return { feed: createStatusFeed<Win>(deps), deps, file, calls };
}

describe("createStatusFeed", () => {
  it("logs a status line only when it changes", () => {
    const { feed, deps } = setup();
    feed.render([status(), status({ id: "worker", owned: false, process: "stopped", health: "unknown" })]);
    feed.render([status(), status({ id: "worker", owned: false, process: "stopped", health: "unknown" })]);
    expect(vi.mocked(deps.log).mock.calls).toEqual([["상태 api=running/ok worker=stopped/unknown(외부)"]]);
  });

  it("sends to the status window before checking the main window", () => {
    const { feed, calls } = setup({ shellTarget: vi.fn(() => null) });
    feed.render([status()]);
    expect(calls).toEqual(["log 상태 api=running/ok", "statusWindow", "update"]);
    const { feed: feed2, calls: calls2 } = setup();
    feed2.render([status()]);
    expect(calls2).toEqual(["log 상태 api=running/ok", "statusWindow", "update", "shellTarget", "showShell"]);
  });

  it("feeds the api file even without a main window", () => {
    const { feed, file, deps } = setup({ shellTarget: vi.fn(() => null) });
    feed.render([status()]);
    expect(file.update).toHaveBeenCalledWith(status(), { origin: "http://127.0.0.1:3000", instance: "i1" });
    expect(deps.showShell).not.toHaveBeenCalled();
  });

  it("creates the api file sync once", () => {
    const { feed, deps } = setup();
    feed.render([status()]);
    feed.render([status({ health: "degraded" })]);
    expect(deps.makeApiFile).toHaveBeenCalledTimes(1);
  });

  it("passes null launch without an origin", () => {
    const { feed, file } = setup({ apiLaunch: vi.fn(() => null) });
    feed.render([status({ id: "worker" })]);
    expect(file.update).toHaveBeenCalledWith(undefined, null);
  });

  it("does not redraw when the renderer is attached", () => {
    const { feed, deps } = setup({ mayRender: vi.fn(() => false) });
    feed.render([status()]);
    expect(deps.mayRender).toHaveBeenCalledWith({ id: 1 });
    expect(deps.showShell).not.toHaveBeenCalled();
  });

  it("swallows shell and api file rejections", async () => {
    const { feed, file } = setup({ showShell: vi.fn(async () => Promise.reject(new Error("gone"))) });
    file.update.mockRejectedValueOnce(new Error("disk"));
    feed.render([status()]);
    await flush();
  });

  it("removeApiFile is undefined before the first render and swallows rejection after", async () => {
    const { feed, file } = setup();
    expect(feed.removeApiFile()).toBeUndefined();
    feed.render([status()]);
    file.removeNow.mockRejectedValueOnce(new Error("busy"));
    await expect(feed.removeApiFile()).resolves.toBeUndefined();
    expect(file.removeNow).toHaveBeenCalledTimes(1);
  });
});
