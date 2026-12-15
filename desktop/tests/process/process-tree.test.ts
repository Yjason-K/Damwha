import { describe, expect, it } from "vitest";
import { descendantsIn, listenerPids } from "../../src/process/process-tree";

const PS = "  PID  PPID\n    1     0\n   10     1\n   11    10\n   12     1\n";

describe("descendantsIn", () => {
  it("부모가 자식보다 앞선 BFS 순서로 자손을 모은다", () => {
    expect([...descendantsIn(PS, 1)]).toEqual([10, 12, 11]);
  });

  it("root 자신은 결과에 넣지 않는다", () => {
    expect(descendantsIn(PS, 1).has(1)).toBe(false);
    expect([...descendantsIn(PS, 10)]).toEqual([11]);
  });

  it("머리 줄만 있으면 빈 Set", () => {
    expect(descendantsIn("  PID  PPID\n", 1).size).toBe(0);
  });

  it("숫자가 아닌 줄은 건너뛴다", () => {
    expect([...descendantsIn("  PID  PPID\n   10     1\n  abc   1\n   11 x\n   12    10\n", 1)]).toEqual([10, 12]);
  });
});

// #189-3: lsof의 exit 1만 "리스너 없음"이다. 시간 초과·실행 실패까지 빈 배열로 돌려주면 부르는 쪽(embed 채택)이
// 주인을 읽지 못한 리스너를 "아무도 없음"으로 보고 채택한다.
describe("listenerPids", () => {
  const fail = (e: object) => async () => {
    throw Object.assign(new Error("Command failed: /usr/sbin/lsof"), e);
  };

  it("reads pids from lsof's output", async () => {
    expect(await listenerPids(8100, async () => ({ stdout: "4321\n4322\n" }))).toEqual([4321, 4322]);
  });

  it("treats lsof's exit 1 as no listener", async () => {
    expect(await listenerPids(8100, fail({ code: 1, stdout: "", stderr: "" }))).toEqual([]);
  });

  // -t는 경고를 끈다 — exit 1에 stderr가 있으면 "없음"이 아니라 실행 오류다.
  it("rejects lsof's exit 1 when it also printed an error", async () => {
    await expect(listenerPids(8100, fail({ code: 1, stdout: "", stderr: "lsof: unknown option" }))).rejects.toThrow();
  });

  // 일부 pid를 쓰고 exit 1로 끝났다면 "없음"이 아니다 — 버리면 주인을 보지 않고 채택한다.
  it("rejects lsof's exit 1 when it still printed pids", async () => {
    await expect(listenerPids(8100, fail({ code: 1, stdout: "4321\n", stderr: "" }))).rejects.toThrow();
  });

  it("rejects when lsof times out or cannot run — not the same as no listener", async () => {
    await expect(listenerPids(8100, fail({ code: null, killed: true, signal: "SIGTERM" }))).rejects.toThrow();
    await expect(listenerPids(8100, fail({ code: "ENOENT" }))).rejects.toThrow();
    await expect(listenerPids(8100, fail({ code: 2 }))).rejects.toThrow();
  });
});
