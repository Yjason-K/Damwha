import * as fsp from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiFileSync, removeApiFileIfOwned, writeApiFile } from "../../src/services/api-file";

const DATA = { port: 3001, app_pid: 4242, instance: "inst-a", version: "1.2.3" };

let dir: string;
beforeEach(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), "api-file-"));
});
afterEach(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
});

const read = async () => JSON.parse(await fsp.readFile(path.join(dir, "api.json"), "utf8"));
const exists = (): Promise<boolean> =>
  fsp.access(path.join(dir, "api.json")).then(
    () => true,
    () => false,
  );

describe("writeApiFile", () => {
  it("writes atomically with 0600", async () => {
    await writeApiFile(dir, DATA);
    expect(await read()).toEqual(DATA);
    expect((await fsp.stat(path.join(dir, "api.json"))).mode & 0o777).toBe(0o600);
    // 임시 파일이 남지 않는다 — rename으로 끝났다.
    expect(await fsp.readdir(dir)).toEqual(["api.json"]);
  });

  it("replaces an earlier file", async () => {
    await writeApiFile(dir, DATA);
    await writeApiFile(dir, { ...DATA, instance: "inst-b" });
    expect((await read()).instance).toBe("inst-b");
  });
});

describe("removeApiFileIfOwned", () => {
  it("removes when the instance matches", async () => {
    await writeApiFile(dir, DATA);
    await removeApiFileIfOwned(dir, "inst-a");
    expect(await exists()).toBe(false);
  });

  it("remove skips when instance differs", async () => {
    await writeApiFile(dir, DATA);
    await removeApiFileIfOwned(dir, "someone-else");
    expect(await read()).toEqual(DATA);
  });

  it("remove no-op when file missing", async () => {
    await expect(removeApiFileIfOwned(dir, "inst-a")).resolves.toBeUndefined();
  });

  it("leaves a corrupt file alone", async () => {
    await fsp.writeFile(path.join(dir, "api.json"), "{not json");
    await removeApiFileIfOwned(dir, "inst-a");
    expect(await exists()).toBe(true);
  });
});

describe("createApiFileSync", () => {
  const sync = () => createApiFileSync({ dir, pid: 4242, version: "1.2.3" });
  const up = { process: "running", health: "ok" } as const;

  it("publishes once api is running and ok, with the launch's port and instance", async () => {
    const s = sync();
    await s.update({ process: "starting", health: "unknown" }, { origin: "http://127.0.0.1:3001", instance: "inst-a" });
    expect(await exists()).toBe(false);
    await s.update(up, { origin: "http://127.0.0.1:3001", instance: "inst-a" });
    expect(await read()).toEqual(DATA);
  });

  it("does not publish a degraded api, and keeps a published file through degraded", async () => {
    const s = sync();
    const launch = { origin: "http://127.0.0.1:3001", instance: "inst-a" };
    await s.update({ process: "running", health: "degraded" }, launch);
    expect(await exists()).toBe(false);
    await s.update(up, launch);
    await s.update({ process: "running", health: "degraded" }, launch);
    expect(await exists()).toBe(true);
  });

  it("removes the file when api stops or fails, and republishes under the next launch's instance", async () => {
    const s = sync();
    await s.update(up, { origin: "http://127.0.0.1:3001", instance: "inst-a" });
    await s.update({ process: "failed", health: "unknown" }, { origin: "http://127.0.0.1:3001", instance: "inst-a" });
    expect(await exists()).toBe(false);
    await s.update(up, { origin: "http://127.0.0.1:3002", instance: "inst-b" });
    expect(await read()).toMatchObject({ port: 3002, instance: "inst-b" });
  });

  it("removeNow clears only its own file", async () => {
    const s = sync();
    await s.update(up, { origin: "http://127.0.0.1:3001", instance: "inst-a" });
    await writeApiFile(dir, { ...DATA, instance: "other-app" });
    await s.removeNow();
    expect((await read()).instance).toBe("other-app");
  });

  it("removes on stopped even when the launch is already gone (supervisor nulls result before emitting stopped)", async () => {
    const s = sync();
    await s.update(up, { origin: "http://127.0.0.1:3001", instance: "inst-a" });
    await s.update({ process: "stopped", health: "unknown" }, null);
    expect(await exists()).toBe(false);
  });

  it("never republishes the instance removeNow took down, but publishes the next launch", async () => {
    const s = sync();
    const a = { origin: "http://127.0.0.1:3001", instance: "inst-a" };
    await s.update(up, a);
    await s.removeNow();
    await s.update(up, a);
    expect(await exists()).toBe(false);
    await s.update(up, { origin: "http://127.0.0.1:3002", instance: "inst-b" });
    expect(await read()).toMatchObject({ port: 3002, instance: "inst-b" });
  });

  it("runs overlapping calls one after another — a slow write never lands after the removal", async () => {
    // status-feed.ts의 feedApiFile은 await하지 않는다. 쓰기가 삭제 뒤에 끝나면 죽은 API를 가리키는 api.json이 남는다.
    const events: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const slow = {
      writeFile: async (file: string, data: string, options: { mode: number }) => {
        events.push("write:start");
        await held;
        await fsp.writeFile(file, data, options);
        events.push("write:end");
      },
      rename: async (from: string, to: string) => {
        await fsp.rename(from, to);
        events.push("rename");
      },
      readFile: (file: string, encoding: "utf8") => {
        events.push("read");
        return fsp.readFile(file, encoding);
      },
      unlink: async (file: string) => {
        events.push("unlink");
        await fsp.unlink(file);
      },
    };
    const s = createApiFileSync({ dir, pid: 1, version: "1", fs: slow });
    const launch = { origin: "http://127.0.0.1:3001", instance: "inst-a" };
    const first = s.update(up, launch);
    const second = s.update({ process: "failed", health: "unknown" }, launch);
    // 쓰기를 붙잡은 동안 삭제는 시작조차 하지 않는다.
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    expect(events).toEqual(["write:start"]);
    release();
    await Promise.all([first, second]);
    expect(events).toEqual(["write:start", "write:end", "rename", "read", "unlink"]);
    expect(await exists()).toBe(false);
  });

  it("retries a failed write on the next update of the same launch", async () => {
    // 되돌리지 않으면 앱을 다시 켤 때까지 CLI가 앱을 못 찾는다.
    let failures = 1;
    const flaky = {
      writeFile: async (file: string, data: string, options: { mode: number }) => {
        if (failures-- > 0) throw new Error("ENOSPC");
        await fsp.writeFile(file, data, options);
      },
      rename: (from: string, to: string) => fsp.rename(from, to),
      readFile: (file: string, encoding: "utf8") => fsp.readFile(file, encoding),
      unlink: (file: string) => fsp.unlink(file),
    };
    const s = createApiFileSync({ dir, pid: 4242, version: "1.2.3", fs: flaky });
    const launch = { origin: "http://127.0.0.1:3001", instance: "inst-a" };
    await s.update(up, launch);
    expect(await exists()).toBe(false);
    await s.update(up, launch);
    expect(await read()).toEqual(DATA);
  });

  // #192: 감독자는 바뀐 것이 없으면 상태를 다시 내보내지 않는다 — 쓰기 실패의 재시도가 다음 갱신에 기대면
  // 서비스가 건강한 채로 머무는 동안 영영 다시 쓰지 않아 CLI가 앱을 못 찾는다.
  describe("retrying a failed write on its own (#192)", () => {
    const flakyFs = (failures: { n: number }) => ({
      writeFile: async (file: string, data: string, options: { mode: number }) => {
        if (failures.n-- > 0) throw new Error("ENOSPC");
        await fsp.writeFile(file, data, options);
      },
      rename: (from: string, to: string) => fsp.rename(from, to),
      readFile: (file: string, encoding: "utf8") => fsp.readFile(file, encoding),
      unlink: (file: string) => fsp.unlink(file),
    });
    const launch = { origin: "http://127.0.0.1:3001", instance: "inst-a" };

    it("writes again without another status update", async () => {
      const s = createApiFileSync({ dir, pid: 4242, version: "1.2.3", fs: flakyFs({ n: 1 }), retryMs: 5 });
      await s.update(up, launch);
      expect(await exists()).toBe(false);
      await vi.waitFor(async () => expect(await read()).toEqual(DATA));
      await s.removeNow();
    });

    it("uses the latest state — does not write for an api that stopped before the retry", async () => {
      const s = createApiFileSync({ dir, pid: 4242, version: "1.2.3", fs: flakyFs({ n: 1 }), retryMs: 20 });
      await s.update(up, launch);
      await s.update({ process: "stopped", health: "unknown" }, null);
      await new Promise((r) => setTimeout(r, 60));
      expect(await exists()).toBe(false);
    });

    it("a write that fails after removeNow was called does not come back", async () => {
      let rejectWrite: (e: Error) => void = () => undefined;
      const held = {
        writeFile: () =>
          new Promise<void>((_, reject) => {
            rejectWrite = reject;
          }),
        rename: async () => undefined,
        readFile: (file: string, encoding: "utf8") => fsp.readFile(file, encoding),
        unlink: async () => undefined,
      };
      let writes = 0;
      const counting = { ...held, writeFile: (...a: []) => (writes++, held.writeFile(...a)) };
      const s = createApiFileSync({ dir, pid: 4242, version: "1.2.3", fs: counting, retryMs: 5 });
      void s.update(up, launch);
      await vi.waitFor(() => expect(writes).toBe(1));
      const removed = s.removeNow();
      rejectWrite(new Error("ENOSPC"));
      await removed;
      await new Promise((r) => setTimeout(r, 40));
      expect(writes).toBe(1);
    });

    it("a stop-time running/ok update does not publish an instance whose write had failed", async () => {
      // 정지 중간 상태(아직 running/ok)가 removeNow 뒤에 온다 — 게시에 실패해 published가 비어 있어도 그 instance는 퇴역이다.
      const s = createApiFileSync({ dir, pid: 4242, version: "1.2.3", fs: flakyFs({ n: 1 }), retryMs: 10_000 });
      await s.update(up, launch);
      await s.removeNow();
      await s.update(up, launch);
      expect(await exists()).toBe(false);
    });

    it("retires the instance seen when removeNow was called, not a newer one queued after it", async () => {
      const s = createApiFileSync({ dir, pid: 4242, version: "1.2.3", fs: flakyFs({ n: 1 }), retryMs: 10_000 });
      const b = { origin: "http://127.0.0.1:3002", instance: "inst-b" };
      await s.update(up, launch);
      const removed = s.removeNow();
      const next = s.update(up, b);
      await removed;
      await next;
      expect((await read()).instance).toBe("inst-b");
      await s.removeNow();
    });

    it("removeNow cancels a pending retry", async () => {
      const s = createApiFileSync({ dir, pid: 4242, version: "1.2.3", fs: flakyFs({ n: 1 }), retryMs: 20 });
      await s.update(up, launch);
      await s.removeNow();
      await new Promise((r) => setTimeout(r, 60));
      expect(await exists()).toBe(false);
    });
  });

  it("reports write and remove failures through the injected log", async () => {
    const lines: string[] = [];
    const failing = {
      writeFile: async () => {
        throw new Error("EACCES");
      },
      rename: async () => undefined,
      readFile: async () => "",
      unlink: async () => undefined,
    };
    const s = createApiFileSync({ dir, pid: 1, version: "1", fs: failing, log: (l) => lines.push(l) });
    await s.update(up, { origin: "http://127.0.0.1:3001", instance: "inst-a" });
    expect(lines.join("\n")).toMatch(/api\.json.*EACCES/);
  });
});

