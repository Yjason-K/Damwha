import type { SpawnOptions } from "child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { launchVite } from "../../src/dev/vite-process";
import { fakeChild } from "../fake-child";

const spawned: Array<{ cmd: string; args: readonly string[]; opts: SpawnOptions; child: ReturnType<typeof fakeChild> }> = [];
vi.mock("child_process", () => ({
  spawn: (cmd: string, args: readonly string[], opts: SpawnOptions) => {
    const child = fakeChild();
    spawned.push({ cmd, args, opts, child });
    return child;
  },
}));

afterEach(() => {
  spawned.length = 0;
  vi.restoreAllMocks();
});

describe("launchVite", () => {
  it("fe dev 서버를 자기 프로세스 그룹으로 띄우고, API 주소를 셸 env로 넘긴다", () => {
    launchVite({ cwd: "/repo", apiBaseUrl: "http://127.0.0.1:51734/api" });
    const [{ cmd, args, opts }] = spawned;
    expect([cmd, ...args]).toEqual(["pnpm", "--filter", "damwha-fe", "run", "dev"]);
    expect(opts.cwd).toBe("/repo");
    expect(opts.detached).toBe(true);
    expect((opts.env as Record<string, string>).VITE_API_BASE_URL).toBe("http://127.0.0.1:51734/api");
  });

  it("spawn 실패('error')는 -1로 한 번만 알리고, 뒤이은 'exit'가 덮지 않는다", () => {
    const handle = launchVite({ cwd: "/repo", apiBaseUrl: "x" });
    const seen: number[] = [];
    handle.onExit((c) => seen.push(c));
    const { child } = spawned[0];
    expect(() => child.emit("error", new Error("spawn pnpm ENOENT"))).not.toThrow();
    child.emit("exit", 0);
    expect(seen).toEqual([-1]);
    expect(handle.exitCode()).toBe(-1);
    expect(handle.stderrTail()).toContain("spawn failed: spawn pnpm ENOENT");
  });

  it("stop()은 그룹에 SIGTERM, 유예 안에 안 죽으면 SIGKILL", async () => {
    const handle = launchVite({ cwd: "/repo", apiBaseUrl: "x" });
    const { child } = spawned[0];
    const signals: Array<[number, string | number | undefined]> = [];
    vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
      signals.push([pid, signal]);
      if (signal === "SIGKILL") child.emit("exit", null);
      return true;
    });
    await handle.stop(0);
    expect(signals).toEqual([
      [-4242, "SIGTERM"],
      [-4242, "SIGKILL"],
    ]);
    expect(handle.alive()).toBe(false);
  });
});
