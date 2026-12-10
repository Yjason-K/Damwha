import { describe, expect, it } from "vitest";
import {
  createMainWindowController,
  type AttachHooks,
  type MainWindowHost,
} from "../../src/windows/main-window-controller";
import type { ShellStatus } from "../../src/windows/shell-window";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface FakeWin {
  id: string;
}

/** 잎만 가짜다. closed는 테스트가 직접 쏜다 — Electron에서 그 이벤트가 언제 오는지는 우리가 정하지 않는다. */
function setup() {
  let made = 0;
  const closers = new Map<FakeWin, () => void>();
  const shown: Array<{ target: FakeWin; status: ShellStatus }> = [];
  const host: MainWindowHost<FakeWin> = {
    create: () => ({ id: `w${++made}` }),
    onClosed: (win, cb) => closers.set(win, cb),
    showStatus: async (target, status) => {
      shown.push({ target, status });
      await tick();
    },
  };
  const ctrl = createMainWindowController(host);
  const hookLog: string[] = [];
  const hooks: AttachHooks<FakeWin> = {
    attached: (t) => hookLog.push(`attached:${t.id}`),
    settled: () => hookLog.push("settled"),
  };
  const close = (w: FakeWin) => closers.get(w)?.();
  return { ctrl, shown, hookLog, hooks, close };
}

const quittingStatus: ShellStatus = { state: "quitting" };

describe("main-window-controller", () => {
  it("open sets current and returns the created window", () => {
    const { ctrl } = setup();
    const w = ctrl.open();
    expect(w.id).toBe("w1");
    expect(ctrl.current()).toBe(w);
  });

  it("closed of an older window does not clear the newer one", () => {
    const { ctrl, close } = setup();
    const a = ctrl.open();
    const b = ctrl.open();
    close(a);
    expect(ctrl.current()).toBe(b);
    close(b);
    expect(ctrl.current()).toBeNull();
  });

  it("current returns the window until closed fires", () => {
    // 파괴 판정은 부르는 쪽(main.ts의 isDestroyed)이 한다 — 컨트롤러는 closed만 본다.
    const { ctrl } = setup();
    const w = ctrl.open();
    expect(ctrl.current()).toBe(w);
  });

  it("showShell clears both latches and forwards to showStatus", async () => {
    const { ctrl, shown, hooks } = setup();
    const t = ctrl.open();
    await ctrl.attach(t, tick, hooks);
    expect(ctrl.updateTarget()).toBe(t);
    await ctrl.showShell(t, quittingStatus);
    expect(ctrl.attached()).toBeNull();
    expect(ctrl.updateTarget()).toBeNull();
    expect(shown).toEqual([{ target: t, status: quittingStatus }]);
  });

  it("attach raises attached before load and update target after", async () => {
    const { ctrl, hookLog, hooks } = setup();
    const t = ctrl.open();
    let during: { attached: FakeWin | null; update: FakeWin | null } | null = null;
    const ok = await ctrl.attach(
      t,
      async () => {
        during = { attached: ctrl.attached(), update: ctrl.updateTarget() };
        await tick();
      },
      hooks,
    );
    expect(during).toEqual({ attached: t, update: null });
    expect(ok).toBe(true);
    expect(ctrl.updateTarget()).toBe(t);
    expect(hookLog).toEqual(["attached:w1", "settled"]);
  });

  it("showShell during load cancels the attach but still settles", async () => {
    const { ctrl, hookLog, hooks } = setup();
    const t = ctrl.open();
    const ok = await ctrl.attach(
      t,
      async () => {
        void ctrl.showShell(t, quittingStatus);
        await tick();
      },
      hooks,
    );
    expect(ok).toBe(false);
    expect(ctrl.attached()).toBeNull();
    expect(ctrl.updateTarget()).toBeNull();
    expect(hookLog).toEqual(["settled"]);
  });

  it("rejected load propagates and does not settle", async () => {
    const { ctrl, hookLog, hooks } = setup();
    const t = ctrl.open();
    await expect(
      ctrl.attach(
        t,
        async () => {
          await tick();
          throw new Error("ERR_ABORTED");
        },
        hooks,
      ),
    ).rejects.toThrow("ERR_ABORTED");
    expect(hookLog).toEqual([]);
    expect(ctrl.attached()).toBe(t);
    expect(ctrl.updateTarget()).toBeNull();
  });

  it("reattach after showShell restores the update target", async () => {
    const { ctrl, hookLog, hooks } = setup();
    const t = ctrl.open();
    await ctrl.attach(t, tick, hooks);
    await ctrl.showShell(t, quittingStatus);
    await ctrl.attach(t, tick, hooks);
    expect(ctrl.updateTarget()).toBe(t);
    expect(hookLog).toEqual(["attached:w1", "settled", "attached:w1", "settled"]);
  });
});
