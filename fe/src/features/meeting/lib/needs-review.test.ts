import { expect, test } from "vitest";
import { needsReview } from "./needs-review";

test.each([
  [null, null, true],
  [null, "ready", true],
  ["spk_1", "provisional", true],
  ["spk_1", "ready", false],
  ["spk_1", "pending", false],
  ["spk_1", "failed", false],
] as const)("resolved=%s status=%s → %s", (id, status, want) => {
  expect(needsReview({ resolvedSpeakerId: id, speakerStatus: status })).toBe(
    want,
  );
});
