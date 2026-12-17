import { expect, test } from "vitest";

import { isSpeakerBoundsValid } from "./speaker-bounds";

test("비어 있으면 유효하다", () => {
  expect(isSpeakerBoundsValid(undefined)).toBe(true);
  expect(isSpeakerBoundsValid({})).toBe(true);
  expect(isSpeakerBoundsValid({ min: 3 })).toBe(true);
  expect(isSpeakerBoundsValid({ max: 3 })).toBe(true);
});

test("min ≤ max면 유효하고, min > max면 아니다", () => {
  expect(isSpeakerBoundsValid({ min: 2, max: 2 })).toBe(true);
  expect(isSpeakerBoundsValid({ min: 2, max: 5 })).toBe(true);
  expect(isSpeakerBoundsValid({ min: 5, max: 2 })).toBe(false);
});
