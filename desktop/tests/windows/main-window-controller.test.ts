import { describe, expect, it } from "vitest";
import {
  attachRenderer,
  createMainWindowController,
  type MainWindowHost,
  type ReattachSteps,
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
  const close = (w: FakeWin) => closers.get(w)?.();
  /**
   * main.ts의 reattachWindow와 같은 모양: begin → await load → finish.
   * 컨트롤러가 load를 감싸지 않는 이유는 await 경계 하나 — 감싸면 호출부가 microtask 하나 늦게 돈다(PR #181 리뷰).
   */
  const attach = async (t: FakeWin, load: () => Promise<void> = tick) => {
    const token = ctrl.beginAttach(t);
    await load();
    return ctrl.finishAttach(token);
  };
  return { ctrl, shown, close, attach };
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
    const { ctrl, shown, attach } = setup();
    const t = ctrl.open();
    await attach(t);
    expect(ctrl.updateTarget()).toBe(t);
    await ctrl.showShell(t, quittingStatus);
    expect(ctrl.attached()).toBeNull();
    expect(ctrl.updateTarget()).toBeNull();
    expect(shown).toEqual([{ target: t, status: quittingStatus }]);
  });

  it("beginAttach raises attached and finishAttach raises the update target", async () => {
    const { ctrl, attach } = setup();
    const t = ctrl.open();
    let during: { attached: FakeWin | null; update: FakeWin | null } | null = null;
    const ok = await attach(t, async () => {
      during = { attached: ctrl.attached(), update: ctrl.updateTarget() };
      await tick();
    });
    expect(during).toEqual({ attached: t, update: null });
    expect(ok).toBe(true);
    expect(ctrl.updateTarget()).toBe(t);
  });

  it("finishAttach answers synchronously", () => {
    // 프라미스를 돌려주면 reattachWindow가 await 경계를 하나 더 지게 된다 — 옛 main.ts와 타이밍이 달라진다.
    const { ctrl } = setup();
    const t = ctrl.open();
    expect(ctrl.finishAttach(ctrl.beginAttach(t))).toBe(true);
  });

  // #192: 래치가 창만 들면, 셸로 되돌린 뒤 같은 창을 다시 붙이는 사이 끝난 **앞** load가 "붙었다"로 통과한다.
  it("an older load finishing after showShell and a newer attach of the same window does not count", () => {
    const { ctrl } = setup();
    const t = ctrl.open();
    const first = ctrl.beginAttach(t);
    void ctrl.showShell(t, quittingStatus);
    const second = ctrl.beginAttach(t);
    expect(ctrl.finishAttach(first)).toBe(false);
    expect(ctrl.updateTarget()).toBeNull();
    expect(ctrl.finishAttach(second)).toBe(true);
    expect(ctrl.updateTarget()).toBe(t);
  });

  it("a superseded attach of the same window does not count", () => {
    const { ctrl } = setup();
    const t = ctrl.open();
    const first = ctrl.beginAttach(t);
    const second = ctrl.beginAttach(t);
    expect(ctrl.finishAttach(first)).toBe(false);
    expect(ctrl.finishAttach(second)).toBe(true);
  });

  it("showShell during load makes finishAttach answer false", async () => {
    const { ctrl, attach } = setup();
    const t = ctrl.open();
    const ok = await attach(t, async () => {
      void ctrl.showShell(t, quittingStatus);
      await tick();
    });
    expect(ok).toBe(false);
    expect(ctrl.attached()).toBeNull();
    expect(ctrl.updateTarget()).toBeNull();
  });

  it("a rejected load leaves attached raised and the update target down", async () => {
    // main.ts는 거부되면 finishAttach까지 가지 않는다(await가 던진다) — 그때의 상태다.
    const { ctrl, attach } = setup();
    const t = ctrl.open();
    await expect(
      attach(t, async () => {
        await tick();
        throw new Error("ERR_ABORTED");
      }),
    ).rejects.toThrow("ERR_ABORTED");
    expect(ctrl.attached()).toBe(t);
    expect(ctrl.updateTarget()).toBeNull();
  });

  it("reattach after showShell restores the update target", async () => {
    const { ctrl, attach } = setup();
    const t = ctrl.open();
    await attach(t);
    await ctrl.showShell(t, quittingStatus);
    expect(await attach(t)).toBe(true);
    expect(ctrl.updateTarget()).toBe(t);
  });
});

// #189-11: 화면 주소를 기다리는 동안(dev는 Vite를 최대 30초) 창이 닫히거나 갈리거나 종료가 시작될 수 있다.
// 그 뒤에 옛 창을 붙이거나 탐색하면 닫힌 창에 loadURL을 부르거나, 종료 화면을 앱 화면으로 덮는다.
describe("attachRenderer (#189-11)", () => {
  function steps(over: Partial<ReattachSteps> = {}) {
    let current = true;
    const log: string[] = [];
    let resolveTarget!: (r: { url: string } | { error: string }) => void;
    const s: ReattachSteps = {
      stillCurrent: () => current,
      target: () => new Promise((r) => (resolveTarget = r)),
      showError: async (e) => void log.push(`error:${e}`),
      load: async (url) => void log.push(`load:${url}`),
      attached: () => void log.push("attached"),
      ...over,
    };
    return { s, log, resolve: (r: { url: string } | { error: string }) => resolveTarget(r), leave: () => (current = false) };
  }

  it("loads and announces the attachment when the window is still current", async () => {
    const { ctrl } = setup();
    const w = ctrl.open();
    const st = steps();
    const done = attachRenderer(ctrl, w, st.s);
    st.resolve({ url: "u" });
    await expect(done).resolves.toBe(true);
    expect(st.log).toEqual(["load:u", "attached"]);
    expect(ctrl.updateTarget()).toBe(w);
  });

  it.each([
    ["a url", { url: "u" }],
    ["an error", { error: "vite" }],
  ])("touches nothing when the window stopped being current while waiting for %s", async (_, result) => {
    const { ctrl } = setup();
    const w = ctrl.open();
    const st = steps();
    const done = attachRenderer(ctrl, w, st.s);
    st.leave();
    st.resolve(result);
    await expect(done).resolves.toBe(false);
    expect(st.log).toEqual([]);
    expect(ctrl.attached()).toBeNull();
  });

  it("does not announce an attachment when the window stopped being current during the load", async () => {
    const { ctrl } = setup();
    const w = ctrl.open();
    const st = steps();
    st.s.load = async (url) => {
      st.log.push(`load:${url}`);
      st.leave();
    };
    const done = attachRenderer(ctrl, w, st.s);
    st.resolve({ url: "u" });
    await done;
    expect(st.log).toEqual(["load:u"]);
    expect(ctrl.updateTarget()).toBeNull();
  });
});
