import { describe, expect, it, vi } from "vitest";
import { createUpdateWiring } from "../../src/update/update-wiring";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(flowOver: Partial<{ autoCheck(): Promise<void>; manualCheck(): Promise<void> }> = {}) {
  const order: string[] = [];
  const log: string[] = [];
  const flow = { autoCheck: vi.fn(async () => {}), manualCheck: vi.fn(async () => {}), ...flowOver };
  const scheduler = { onAttached: vi.fn(), dispose: vi.fn() };
  let run: () => void = () => {};
  const deps = {
    createFlow: vi.fn(() => {
      order.push("flow");
      return flow;
    }),
    createScheduler: vi.fn((r: () => void) => {
      order.push("scheduler");
      run = r;
      return scheduler;
    }),
    log: (line: string) => void log.push(line),
  };
  const wiring = createUpdateWiring(deps);
  return { wiring, deps, flow, scheduler, order, log, run: () => run() };
}

describe("createUpdateWiring", () => {
  it("calls before init are no-ops", () => {
    const { wiring, deps } = setup();
    expect(() => {
      wiring.onAttached();
      wiring.dispose();
      wiring.manualCheck();
    }).not.toThrow();
    expect(deps.createFlow).not.toHaveBeenCalled();
    expect(deps.createScheduler).not.toHaveBeenCalled();
  });

  it("init creates the flow before the scheduler", () => {
    const { wiring, order } = setup();
    wiring.init();
    expect(order).toEqual(["flow", "scheduler"]);
  });

  it("scheduler run triggers an auto check", () => {
    const { wiring, flow, run } = setup();
    wiring.init();
    run();
    expect(flow.autoCheck).toHaveBeenCalledTimes(1);
    expect(flow.manualCheck).not.toHaveBeenCalled();
  });

  it("auto check rejection is logged", async () => {
    const { wiring, run, log } = setup({ autoCheck: async () => Promise.reject(new Error("boom")) });
    wiring.init();
    run();
    await settle();
    expect(log).toEqual(["자동 업데이트 확인 중 예외 — boom"]);
  });

  it("manual check rejection is logged", async () => {
    const { wiring, flow, log } = setup({ manualCheck: vi.fn(async () => Promise.reject(new Error("boom"))) });
    wiring.init();
    wiring.manualCheck();
    await settle();
    expect(flow.manualCheck).toHaveBeenCalledTimes(1);
    expect(log).toEqual(["업데이트 확인 중 예외 — boom"]);
  });

  it("dispose and onAttached forward to the scheduler", () => {
    const { wiring, scheduler } = setup();
    wiring.init();
    wiring.onAttached();
    wiring.dispose();
    expect(scheduler.onAttached).toHaveBeenCalledTimes(1);
    expect(scheduler.dispose).toHaveBeenCalledTimes(1);
  });
});
