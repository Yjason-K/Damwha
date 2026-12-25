import { expect, test } from "vitest";

import { assignTints, speakerTint } from "./tint";

test("화자 색은 id로 정해져 팔레트 8색을 돈다", () => {
  expect(["spk_1", "spk_8", "spk_9"].map(speakerTint)).toEqual([1, 8, 1]);
});

test("한 회의에서 색이 겹치면 번호가 큰 화자가 빈 색으로 옮긴다 — 나온 순서와 무관하다", () => {
  expect(assignTints(["spk_9", "spk_1", "spk_2"])).toEqual([3, 1, 2]);
  expect(assignTints(["spk_1", "spk_2", "spk_9"])).toEqual([1, 2, 3]);
});

test("등록되지 않은 화자는 등록된 화자가 쓰지 않는 색을 받는다", () => {
  expect(assignTints([null, "spk_1", null])).toEqual([2, 1, 3]);
});

test("화자가 8명을 넘어 빈 색이 없어도 팔레트 안의 색을 준다", () => {
  const tints = assignTints([
    ...Array.from({ length: 9 }, (_, i) => `spk_${i + 1}`),
    null,
  ]);
  expect(tints.slice(0, 9)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 1]);
  expect(tints[9]).toBeGreaterThanOrEqual(1);
  expect(tints[9]).toBeLessThanOrEqual(8);
});
