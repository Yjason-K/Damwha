import { describe, expect, it, vi } from "vitest";
import { createStatusActions } from "../../src/windows/status-actions";
import { NO_SERVICES_YET } from "../../src/windows/status-view";

function setup(sup: { restartService(id: string): Promise<void> } | null) {
  const deps = {
    supervisor: vi.fn(() => sup),
    refresh: vi.fn(),
    log: vi.fn(),
    describe: (e: unknown) => (e instanceof Error ? e.message : String(e)),
  };
  return { actions: createStatusActions(deps), deps };
}

describe("createStatusActions", () => {
  it("without a supervisor says NO_SERVICES_YET", async () => {
    const { actions, deps } = setup(null);
    await actions.handle({ kind: "restart", service: "worker" });
    expect(actions.notice()).toBe(NO_SERVICES_YET);
    expect(deps.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows progress while restarting and reports the end", async () => {
    let release!: () => void;
    const { actions, deps } = setup({ restartService: vi.fn(() => new Promise<void>((r) => (release = r))) });
    const done = actions.handle({ kind: "restart", service: "worker" });
    await Promise.resolve();
    expect(actions.restarting()).toEqual(["worker"]);
    expect(actions.notice()).toBe("다시 시작 · 작업 처리기 — 진행 중이에요.");
    expect(deps.refresh).toHaveBeenCalledTimes(1);
    release();
    await done;
    expect(actions.restarting()).toEqual([]);
    expect(actions.notice()).toBe("다시 시작 · 작업 처리기 — 끝났어요. 위 상태 줄을 확인해 주세요.");
    expect(deps.refresh).toHaveBeenCalledTimes(2);
  });

  it("a failed restart clears progress and reports", async () => {
    const { actions, deps } = setup({ restartService: vi.fn(async () => Promise.reject(new Error("boom"))) });
    await expect(actions.handle({ kind: "restart", service: "api" })).resolves.toBeUndefined();
    expect(actions.restarting()).toEqual([]);
    expect(actions.notice()).toBe("요청을 처리하지 못했어요 — boom");
    expect(deps.log).toHaveBeenCalledWith("요청을 처리하지 못했어요 — boom");
    expect(deps.refresh).toHaveBeenCalledTimes(2);
  });

  it("askFailed sets the notice, logs and redraws", () => {
    const { actions, deps } = setup(null);
    actions.askFailed("고리가 끊겼어요");
    expect(actions.notice()).toBe("고리가 끊겼어요");
    expect(deps.log).toHaveBeenCalledWith("고리가 끊겼어요");
    expect(deps.refresh).toHaveBeenCalledTimes(1);
  });
});
