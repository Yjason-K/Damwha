import type { ClusterInfo } from "../model/types";

/** 사용자가 화자를 확인해야 하는 클러스터인가 — 아직 묶이지 않았거나 자동 생성 화자에 묶였다. */
export function needsReview(
  c: Pick<ClusterInfo, "resolvedSpeakerId" | "speakerStatus">,
): boolean {
  return c.resolvedSpeakerId == null || c.speakerStatus === "provisional";
}
