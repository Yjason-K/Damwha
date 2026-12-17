import type { SpeakerBounds } from "../api/types";

/** 그 이상은 힌트가 아니라 오입력. */
export const SPEAKER_BOUND_MAX = 20;

/** 서버도 min > max를 400으로 거절한다. */
export function isSpeakerBoundsValid(
  value: SpeakerBounds | undefined,
): boolean {
  if (!value) return true;
  return (
    value.min === undefined || value.max === undefined || value.min <= value.max
  );
}
