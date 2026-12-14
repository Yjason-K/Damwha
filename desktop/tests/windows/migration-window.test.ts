import * as os from "os";
import { afterEach, describe, expect, it, vi } from "vitest";

/** loadURL이 끝나지 않는 숨은 창 — 시간 초과로 파괴돼도 응답이 오지 않는 경우다. */
const windows: Array<{ destroyed: boolean }> = [];
vi.mock("electron", () => ({
  BrowserWindow: class {
    destroyed = false;
    webContents = {
      setWindowOpenHandler: () => undefined,
      on: () => undefined,
      getURL: () => "",
      executeJavaScript: async () => ({}),
    };
    constructor() {
      windows.push(this);
    }
    loadURL() {
      return new Promise<void>(() => undefined);
    }
    isDestroyed() {
      return this.destroyed;
    }
    destroy() {
      this.destroyed = true;
    }
  },
}));

import { migrationWindowDeps } from "../../src/windows/migration-window";

afterEach(() => {
  windows.length = 0;
});

const flush = () => new Promise((r) => setImmediate(r));

describe("migrationWindowDeps.writeNew — abort", () => {
  it("abort되면 __migrate를 정확히 한 번 닫고 창을 파괴한다", async () => {
    const calls: boolean[] = [];
    const deps = migrationWindowDeps({ userData: os.tmpdir(), setMigrating: (on) => calls.push(on) });
    const ac = new AbortController();
    void deps.writeNew({} as never, ac.signal).catch(() => undefined);
    await flush();
    expect(calls).toEqual([true]);
    ac.abort();
    await flush();
    expect(calls).toEqual([true, false]);
    expect(windows[0].destroyed).toBe(true);
  });

  it("창이 응답하지 않아도 abort와 함께 끝난다", async () => {
    const deps = migrationWindowDeps({ userData: os.tmpdir(), setMigrating: () => undefined });
    const ac = new AbortController();
    const done = deps.writeNew({} as never, ac.signal);
    ac.abort();
    await expect(done).rejects.toThrow();
  });
});
