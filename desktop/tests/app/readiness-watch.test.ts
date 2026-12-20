import { describe, expect, it, vi } from "vitest";
import { createReadinessWatch, READINESS_REFRESH_MS } from "../../src/app/readiness-watch";

const ROW = JSON.stringify({ entries: { "BAAI/bge-m3": { state: "ready", bytes_done: 1, bytes_total: 1 } } });
const ROW2 = JSON.stringify({ entries: { "BAAI/bge-m3": { state: "downloading", bytes_done: 1, bytes_total: 2 } } });

function setup(over: { quitting?: boolean; open?: boolean } = {}) {
  let tick: (() => void) | null = null;
  const cancel = vi.fn();
  const deps = {
    isQuitting: vi.fn(() => over.quitting ?? false),
    isOpen: vi.fn(() => over.open ?? true),
    refresh: vi.fn(),
    every: vi.fn((fn: () => void, _ms: number) => {
      tick = fn;
      return { cancel };
    }),
  };
  const watch = createReadinessWatch(deps);
  return { watch, deps, cancel, tick: () => tick?.() };
}

describe("createReadinessWatch", () => {
  it("starts one timer at READINESS_REFRESH_MS that refreshes", async () => {
    const { deps, watch, tick } = setup();
    expect(READINESS_REFRESH_MS).toBe(2_000);
    expect(deps.every).toHaveBeenCalledTimes(1);
    expect(deps.every.mock.calls[0]?.[1]).toBe(2_000);
    const reader = vi.fn(async () => ROW);
    watch.setReader(reader);
    tick();
    await vi.waitFor(() => expect(reader).toHaveBeenCalledTimes(1));
  });

  it("does not read while quitting or closed", async () => {
    for (const s of [setup({ quitting: true }), setup({ open: false })]) {
      const reader = vi.fn(async () => ROW);
      s.watch.setReader(reader);
      await s.watch.refresh();
      expect(reader).not.toHaveBeenCalled();
    }
  });

  it("does not read without a reader", async () => {
    const { watch, deps } = setup();
    await watch.refresh();
    expect(deps.refresh).not.toHaveBeenCalled();
    expect(watch.reader()).toBeNull();
  });

  it("redraws only when the value changes", async () => {
    const { watch, deps } = setup();
    const reader = vi.fn(async () => ROW);
    watch.setReader(reader);
    await watch.refresh();
    await watch.refresh();
    expect(deps.refresh).toHaveBeenCalledTimes(1);
    expect(watch.entries().map((e) => e.state)).toEqual(["ready"]);
    reader.mockResolvedValueOnce(ROW2);
    await watch.refresh();
    expect(deps.refresh).toHaveBeenCalledTimes(2);
    expect(watch.entries().map((e) => e.state)).toEqual(["downloading"]);
  });

  it("keeps the entries when the reader rejects", async () => {
    const { watch, deps } = setup();
    const reader = vi.fn(async () => ROW);
    watch.setReader(reader);
    await watch.refresh();
    reader.mockRejectedValueOnce(new Error("psql"));
    await watch.refresh();
    expect(watch.entries()).toHaveLength(1);
    expect(deps.refresh).toHaveBeenCalledTimes(1);
  });

  it("setReader(null) clears the entries and the reader", async () => {
    const { watch } = setup();
    const reader = vi.fn(async () => ROW);
    watch.setReader(reader);
    expect(watch.reader()).toBe(reader);
    await watch.refresh();
    watch.setReader(null);
    expect(watch.entries()).toEqual([]);
    expect(watch.reader()).toBeNull();
  });

  it("dispose cancels the timer", () => {
    const { watch, cancel } = setup();
    watch.dispose();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
