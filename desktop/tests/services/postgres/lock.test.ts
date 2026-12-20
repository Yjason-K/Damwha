import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ServiceFailure } from "../../../src/services/failure";
import { pgLayout, type PgLayout } from "../../../src/services/postgres/layout";
import { clearPostmasterLock, type LockDeps } from "../../../src/services/postgres/lock";

let root: string;
let layout: PgLayout;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "dw-lock-"));
  layout = pgLayout(path.join(root, "ud"));
  fs.mkdirSync(layout.pgdata, { recursive: true });
  fs.mkdirSync(layout.runDir, { recursive: true });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const pidfile = (pid: number) =>
  fs.writeFileSync(path.join(layout.pgdata, "postmaster.pid"), [String(pid), layout.pgdata, "0", "5432", layout.runDir, "", "", "ready   ", ""].join("\n"));
const ours = (): LockDeps["psInfo"] => async () => ({ comm: "/B/postgres/bin/postgres", args: `/B/postgres/bin/postgres -D ${layout.pgdata}` });

function deps(over: Partial<LockDeps> = {}): LockDeps & { lines: string[]; stopped: number[] } {
  const lines: string[] = [];
  const stopped: number[] = [];
  return { layout, psInfo: async () => null, stopOrphan: async (pid) => (stopped.push(pid), "fast"), log: (l) => void lines.push(l), lines, stopped, ...over };
}

describe("clearPostmasterLock", () => {
  it("does nothing without a pid file", async () => {
    const d = deps();
    await clearPostmasterLock(d);
    expect(d.stopped).toEqual([]);
  });
  it("stops our orphan postmaster", async () => {
    pidfile(4242);
    const d = deps({ psInfo: ours() });
    await clearPostmasterLock(d);
    expect(d.stopped).toEqual([4242]);
  });
  it("refuses when the orphan leaks", async () => {
    pidfile(4242);
    await expect(clearPostmasterLock(deps({ psInfo: ours(), stopOrphan: async () => "leaked" }))).rejects.toBeInstanceOf(ServiceFailure);
  });
  it("removes a stale lock whose pid was reused", async () => {
    pidfile(4242);
    fs.writeFileSync(`${layout.socketFile}.lock`, "x");
    await clearPostmasterLock(deps({ psInfo: async () => ({ comm: "/usr/bin/vim", args: "vim" }) }));
    expect(fs.existsSync(path.join(layout.pgdata, "postmaster.pid"))).toBe(false);
    expect(fs.existsSync(`${layout.socketFile}.lock`)).toBe(false);
  });
  it("refuses and deletes nothing when ps fails", async () => {
    pidfile(4242);
    await expect(clearPostmasterLock(deps({ psInfo: async () => { throw new Error("ps timed out"); } }))).rejects.toBeInstanceOf(ServiceFailure);
    expect(fs.existsSync(path.join(layout.pgdata, "postmaster.pid"))).toBe(true);
  });
  // #189-2: 파일이 없을 때만 "락 없음"이다. 있는데 못 읽거나 내용이 깨졌으면 살아 있는 postmaster가 없다고
  // 증명하지 못했다 — 데이터 가드가 그 위에서 스냅샷·교체를 하면 안 된다. PostgreSQL도 빈·깨진 락 파일로는
  // 기동을 거부한다("lock file ... is empty" / "bogus data in lock file").
  it("refuses and deletes nothing when the pid file exists but cannot be read", async () => {
    fs.mkdirSync(path.join(layout.pgdata, "postmaster.pid"));
    await expect(clearPostmasterLock(deps())).rejects.toBeInstanceOf(ServiceFailure);
    expect(fs.existsSync(path.join(layout.pgdata, "postmaster.pid"))).toBe(true);
  });
  it.each([
    ["empty", ""],
    ["garbage", "not-a-pid\n"],
    // 단일 사용자 모드의 postgres는 음수 pid를 쓴다 — 살아 있는 서버다.
    ["a single-user backend's negative pid", "-4242\n/u/data/postgres\n"],
  ])("refuses and deletes nothing when the pid file is %s", async (_name, text) => {
    fs.writeFileSync(path.join(layout.pgdata, "postmaster.pid"), text);
    await expect(clearPostmasterLock(deps())).rejects.toBeInstanceOf(ServiceFailure);
    expect(fs.readFileSync(path.join(layout.pgdata, "postmaster.pid"), "utf8")).toBe(text);
  });
});
