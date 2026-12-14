import { describe, expect, it } from "vitest";
import { descendantsIn } from "../../src/process/process-tree";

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
