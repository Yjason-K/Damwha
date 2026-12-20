import { describe, expect, it, vi } from "vitest";
import { isRendererAlive, runUntilGone, type LiveRenderer } from "../../src/windows/renderer-call";

/**
 * 붙은 창의 렌더러 호출 (이슈 107 DCS-7). 죽은 렌더러의 executeJavaScript는 거부도 해결도 하지 않는다(#145) —
 * 호출 **도중** 렌더러가 죽어도 마찬가지라, 상한이 없는 감지 `start`는 상태 기계의 60초를 다 쓰고서야 끝났다.
 */
function fakeRenderer(over: Partial<LiveRenderer> = {}) {
  const listeners = new Set<() => void>();
  const target: LiveRenderer = {
    isDestroyed: () => false,
    isCrashed: () => false,
    run: () => new Promise(() => {}),
    onGone: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    ...over,
  };
  return { target, listeners, die: () => [...listeners].forEach((l) => l()) };
}

/** 포기하지 않는 호출자. */
const live = () => ({ signal: new AbortController().signal });

describe("isRendererAlive", () => {
  it("is false without a window, for a destroyed window and for a crashed renderer", () => {
    expect(isRendererAlive(null)).toBe(false);
    expect(isRendererAlive(fakeRenderer({ isDestroyed: () => true }).target)).toBe(false);
    expect(isRendererAlive(fakeRenderer({ isCrashed: () => true }).target)).toBe(false);
    expect(isRendererAlive(fakeRenderer().target)).toBe(true);
  });

  it("does not ask a destroyed window whether it crashed — that would throw", () => {
    const isCrashed = vi.fn(() => {
      throw new Error("Object has been destroyed");
    });
    expect(isRendererAlive(fakeRenderer({ isDestroyed: () => true, isCrashed }).target)).toBe(false);
    expect(isCrashed).not.toHaveBeenCalled();
  });
});

describe("runUntilGone", () => {
  it("rejects up front when the renderer is already dead, without running the script", async () => {
    const run = vi.fn(() => Promise.resolve(1));
    await expect(runUntilGone(null, "x", live())).rejects.toThrow("담화 화면이 붙어 있지 않아요.");
    await expect(runUntilGone(fakeRenderer({ isCrashed: () => true, run }).target, "x", live())).rejects.toThrow(
      "담화 화면의 렌더러가 죽었어요.",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("passes the script, the gesture flag and the result through", async () => {
    const run = vi.fn((_s: string, _g?: boolean) => Promise.resolve({ ok: true }));
    const { target, listeners } = fakeRenderer({ run });
    await expect(runUntilGone(target, "go()", { ...live(), userGesture: true })).resolves.toEqual({ ok: true });
    expect(run).toHaveBeenCalledWith("go()", true);
    expect(listeners.size).toBe(0);
  });

  it("rejects an in-flight call the moment the renderer dies", async () => {
    const { target, listeners, die } = fakeRenderer();
    const call = runUntilGone(target, "never()", live());
    expect(listeners.size).toBe(1);
    die();
    await expect(call).rejects.toThrow("담화 화면의 렌더러가 죽었어요.");
    expect(listeners.size).toBe(0);
  });

  it("removes its listener when the call fails, too", async () => {
    const { target, listeners } = fakeRenderer({ run: () => Promise.reject(new Error("bridge")) });
    await expect(runUntilGone(target, "x", live())).rejects.toThrow("bridge");
    expect(listeners.size).toBe(0);
  });

  // #192: 멈춘(죽지 않은) 렌더러에는 거부도 gone도 오지 않는다. 호출자가 포기하는 그 자리에서 리스너를 뗀다 —
  // 늦게 떼면 2초 폴링마다 리스너가 쌓인다(Codex 리뷰 P2).
  it("detaches its listener and rejects the moment the caller aborts", async () => {
    const run = vi.fn(() => new Promise<unknown>(() => undefined));
    const { target, listeners } = fakeRenderer({ run });
    const ac = new AbortController();
    const call = runUntilGone(target, "hang()", { signal: ac.signal });
    await Promise.resolve();
    expect(run).toHaveBeenCalledTimes(1); // 이미 나가서 멈춘 호출이다
    expect(listeners.size).toBe(1);
    ac.abort();
    await expect(call).rejects.toThrow();
    expect(listeners.size).toBe(0);
  });

  it("does not run the script when the caller gives up right after calling (codex 리뷰)", async () => {
    const run = vi.fn(() => Promise.resolve(1));
    const { target, listeners } = fakeRenderer({ run });
    const ac = new AbortController();
    const call = runUntilGone(target, "start()", { signal: ac.signal });
    ac.abort();
    await expect(call).rejects.toThrow();
    await Promise.resolve();
    expect(run).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it("does not run the script when the renderer dies right after calling (codex 리뷰)", async () => {
    const run = vi.fn(() => Promise.resolve(1));
    const { target, die } = fakeRenderer({ run });
    const call = runUntilGone(target, "start()", live());
    die();
    await expect(call).rejects.toThrow("렌더러가 죽었어요");
    await Promise.resolve();
    expect(run).not.toHaveBeenCalled();
  });

  it("does not run the script when the caller has already given up", async () => {
    const run = vi.fn(() => Promise.resolve(1));
    const { target, listeners } = fakeRenderer({ run });
    const ac = new AbortController();
    ac.abort();
    await expect(runUntilGone(target, "x", { signal: ac.signal })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it("turns a synchronous throw from run into a rejection", async () => {
    const { target, listeners } = fakeRenderer({
      run: () => {
        throw new Error("Object has been destroyed");
      },
    });
    await expect(runUntilGone(target, "x", live())).rejects.toThrow("Object has been destroyed");
    expect(listeners.size).toBe(0);
  });
});
