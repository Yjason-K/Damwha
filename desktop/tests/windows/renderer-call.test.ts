import { describe, expect, it, vi } from "vitest";
import { RENDERER_CALL_CAP_MS, isRendererAlive, runUntilGone, type LiveRenderer } from "../../src/windows/renderer-call";
import { FINISH_TIMEOUT_MS } from "../../src/app/detection-host";
import { START_LIMIT_MS } from "../../src/app/meeting-detection";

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
    await expect(runUntilGone(null, "x")).rejects.toThrow("담화 화면이 붙어 있지 않아요.");
    await expect(runUntilGone(fakeRenderer({ isCrashed: () => true, run }).target, "x")).rejects.toThrow(
      "담화 화면의 렌더러가 죽었어요.",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("passes the script, the gesture flag and the result through", async () => {
    const run = vi.fn((_s: string, _g?: boolean) => Promise.resolve({ ok: true }));
    const { target, listeners } = fakeRenderer({ run });
    await expect(runUntilGone(target, "go()", true)).resolves.toEqual({ ok: true });
    expect(run).toHaveBeenCalledWith("go()", true);
    expect(listeners.size).toBe(0);
  });

  it("rejects an in-flight call the moment the renderer dies", async () => {
    const { target, listeners, die } = fakeRenderer();
    const call = runUntilGone(target, "never()");
    expect(listeners.size).toBe(1);
    die();
    await expect(call).rejects.toThrow("담화 화면의 렌더러가 죽었어요.");
    expect(listeners.size).toBe(0);
  });

  it("removes its listener when the call fails, too", async () => {
    const { target, listeners } = fakeRenderer({ run: () => Promise.reject(new Error("bridge")) });
    await expect(runUntilGone(target, "x")).rejects.toThrow("bridge");
    expect(listeners.size).toBe(0);
  });

  it("gives up after the cap on a renderer that hangs without dying, and detaches its listener", async () => {
    // 멈춘(죽지 않은) 렌더러에는 거부도 gone도 오지 않는다. 호출자의 상한(최대 75초)이 지난 뒤에도 리스너가 남으면
    // 2초 폴링마다 둘씩 쌓인다(Codex 리뷰 P2).
    vi.useFakeTimers();
    try {
      const { target, listeners } = fakeRenderer();
      const call = runUntilGone(target, "hang()");
      const settled = expect(call).rejects.toThrow("응답하지 않아요");
      await vi.advanceTimersByTimeAsync(RENDERER_CALL_CAP_MS - 1);
      expect(listeners.size).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await settled;
      expect(listeners.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns a synchronous throw from run into a rejection", async () => {
    const { target, listeners } = fakeRenderer({
      run: () => {
        throw new Error("Object has been destroyed");
      },
    });
    await expect(runUntilGone(target, "x")).rejects.toThrow("Object has been destroyed");
    expect(listeners.size).toBe(0);
  });
});

describe("RENDERER_CALL_CAP_MS", () => {
  // 호출자의 상한이 먼저 끝나야 한다 — 그 뒤에 남은 리스너만 이 상한이 거둔다.
  it("렌더러 호출자들의 상한(finish·감지 녹음 시작)보다 길다", () => {
    expect(RENDERER_CALL_CAP_MS).toBeGreaterThan(FINISH_TIMEOUT_MS);
    expect(RENDERER_CALL_CAP_MS).toBeGreaterThan(START_LIMIT_MS);
  });
});
