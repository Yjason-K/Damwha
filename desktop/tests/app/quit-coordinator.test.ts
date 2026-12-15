import { describe, expect, it, vi } from "vitest";
import { createQuitCoordinator, type QuitCoordinatorDeps } from "../../src/app/quit-coordinator";
import { createFlowLatch, type FlowLatch } from "../../src/app/quit-flow";
import type { QuitStopOutcome } from "../../src/services/types";

/** 흐름이 끝날 때까지 매크로태스크 몇 번을 넘긴다. 잎이 전부 즉시 끝나는 가짜라 이것으로 충분하다. */
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

function setup(over: Partial<QuitCoordinatorDeps> = {}, flows: FlowLatch = createFlowLatch()) {
  const log: string[] = [];
  const order: string[] = [];
  const deps: QuitCoordinatorDeps = {
    flows,
    suspendDetection: vi.fn(() => void order.push("suspend")),
    resumeDetection: vi.fn(),
    cleanup: vi.fn(),
    writeRestoreJournal: vi.fn(),
    showRestoreError: vi.fn(),
    relaunch: vi.fn(() => void order.push("relaunch")),
    appQuit: vi.fn(() => void order.push("appQuit")),
    inFlight: vi.fn(async () => ({ recording: false, analysing: false })),
    confirm: vi.fn(async () => {
      order.push("confirm");
      return true;
    }),
    captureDescendants: vi.fn(async () => {}),
    showQuitting: vi.fn(async () => {}),
    screenTimeoutMs: 1_000,
    stopRecording: vi.fn(async () => ({ stopped: true })),
    handshakeTimeoutMs: 1_000,
    flushNotes: vi.fn(async () => {}),
    noteFlushTimeoutMs: 1_000,
    stopServices: vi.fn(async (): Promise<QuitStopOutcome> => ({ stopped: true, leaked: [] })),
    log: (line: string) => void log.push(line),
    warn: vi.fn(async () => {}),
    ...over,
  };
  const quit = createQuitCoordinator(deps);
  const press = () => {
    const preventDefault = vi.fn();
    quit.onBeforeQuit(preventDefault);
    return preventDefault;
  };
  return { deps, quit, press, log, order, flows };
}

const analysing = async () => ({ recording: false, analysing: true });

describe("createQuitCoordinator", () => {
  it("isQuitting is false before any quit", () => {
    const { quit } = setup();
    expect(quit.isQuitting()).toBe(false);
  });

  it("idle quit runs the flow and quits", async () => {
    const { deps, quit, press } = setup();
    const prevent = press();
    expect(prevent).toHaveBeenCalledTimes(1);
    await settle();
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.cleanup).toHaveBeenCalledTimes(1);
    expect(deps.stopServices).toHaveBeenCalledTimes(1);
    expect(deps.appQuit).toHaveBeenCalledTimes(1);
    expect(deps.relaunch).not.toHaveBeenCalled();
    expect(quit.isQuitting()).toBe(true);
  });

  it("let-it-quit passes without preventDefault", async () => {
    const { deps, press } = setup();
    press();
    await settle();
    // 우리 자신의 app.quit()이 낸 before-quit.
    const prevent = press();
    expect(prevent).not.toHaveBeenCalled();
    expect(deps.cleanup).toHaveBeenCalledTimes(1);
  });

  it("suspends detection before asking", async () => {
    const { order, press } = setup({ inFlight: analysing });
    press();
    await settle();
    expect(order.indexOf("suspend")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("suspend")).toBeLessThan(order.indexOf("confirm"));
  });

  it("cancel keeps the app alive and clears the pending restore", async () => {
    const confirm = vi.fn(async () => false);
    const { deps, quit, press } = setup({ inFlight: analysing, confirm });
    quit.requestRestore("s1");
    press();
    await settle();
    expect(quit.isQuitting()).toBe(false);
    expect(deps.cleanup).not.toHaveBeenCalled();
    expect(deps.appQuit).not.toHaveBeenCalled();
    expect(deps.writeRestoreJournal).not.toHaveBeenCalled();
    expect(deps.resumeDetection).toHaveBeenCalledTimes(1);

    // 다음 ⌘Q는 다시 묻고, 되돌리기로 이어지지 않는다.
    confirm.mockResolvedValue(true);
    const prevent = press();
    expect(prevent).toHaveBeenCalledTimes(1);
    await settle();
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(deps.writeRestoreJournal).not.toHaveBeenCalled();
    expect(deps.relaunch).not.toHaveBeenCalled();
    expect(deps.appQuit).toHaveBeenCalledTimes(1);
  });

  it("press during a running quit flow is ignored and logged", async () => {
    let answer: (ok: boolean) => void = () => {};
    const confirm = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    const { deps, press, log } = setup({ inFlight: analysing, confirm });
    press();
    await settle();
    const prevent = press();
    expect(prevent).toHaveBeenCalledTimes(1);
    expect(log).toContain("종료하는 중에 종료를 다시 눌렀어요 — 진행 중인 마무리를 기다립니다.");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(deps.suspendDetection).toHaveBeenCalledTimes(1);
    answer(true);
    await settle();
    expect(deps.appQuit).toHaveBeenCalledTimes(1);
  });

  it("press during a running close flow is ignored and logged", () => {
    const flows = createFlowLatch();
    expect(flows.forWindow().press()).toBe("run-flow");
    const { deps, press, log } = setup({}, flows);
    const prevent = press();
    expect(prevent).toHaveBeenCalledTimes(1);
    expect(log).toContain("창을 닫는 중에 종료를 눌렀어요 — 창 닫기가 끝난 뒤 다시 종료해 주세요.");
    expect(deps.inFlight).not.toHaveBeenCalled();
    expect(deps.suspendDetection).not.toHaveBeenCalled();
  });

  it("restore commits the journal and relaunches", async () => {
    const { deps, quit, press, log, order } = setup();
    quit.requestRestore("s1");
    press();
    await settle();
    expect(deps.writeRestoreJournal).toHaveBeenCalledWith("s1");
    expect(log).toContain("되돌리기: 예약했다 — 스냅샷 s1");
    expect(order.indexOf("relaunch")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("relaunch")).toBeLessThan(order.indexOf("appQuit"));
    expect(deps.relaunch).toHaveBeenCalledTimes(1);
  });

  it("commit failure does not quit", async () => {
    const boom = new Error("disk");
    const writeRestoreJournal = vi.fn(() => {
      throw boom;
    });
    const { deps, quit, press } = setup({ writeRestoreJournal });
    quit.requestRestore("s1");
    press();
    await settle();
    expect(deps.showRestoreError).toHaveBeenCalledWith(boom);
    expect(deps.appQuit).not.toHaveBeenCalled();
    expect(deps.cleanup).not.toHaveBeenCalled();
    expect(quit.isQuitting()).toBe(false);
    expect(deps.resumeDetection).toHaveBeenCalledTimes(1);

    // 예약은 지워졌다 — 다시 종료하면 저널 없이 끝난다.
    press();
    await settle();
    expect(writeRestoreJournal).toHaveBeenCalledTimes(1);
    expect(deps.relaunch).not.toHaveBeenCalled();
    expect(deps.appQuit).toHaveBeenCalledTimes(1);
  });

  it("beginQuit raises quitting before cleanup", async () => {
    let seen: boolean | null = null;
    const { quit, press } = setup({ cleanup: () => void (seen = quit.isQuitting()) });
    press();
    await settle();
    expect(seen).toBe(true);
  });

  it("a rejection after beginQuit still quits", async () => {
    const { deps, quit, press, log } = setup({
      stopServices: vi.fn(async () => {
        throw new Error("stop failed");
      }),
    });
    press();
    await settle();
    // 흐름의 finally와 바깥 catch가 둘 다 부를 수 있다(현행) — 정확히 한 번을 단언하지 않는다.
    expect((deps.appQuit as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(log.some((l) => l.startsWith("종료 중 예외 — "))).toBe(true);
    expect(quit.isQuitting()).toBe(true);
    expect(deps.resumeDetection).not.toHaveBeenCalled();
  });
});
