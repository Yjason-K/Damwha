import { SAMPLE_MAX_SECONDS } from "@/shared/lib/use-sample-player";

import type { Meeting } from "./types";

export type Sample = { start: number; end: number };

export function pickSample(meeting: Meeting, spk: number): Sample | null {
  const total = meeting.totalSeconds;
  if (!(total > 0)) return null;
  const lane = meeting.tracks?.find((t) => t.spk === spk);
  if (!lane) return null;
  let best: { start: number; end: number } | null = null;
  for (const seg of lane.segments) {
    if (!best || seg.end - seg.start > best.end - best.start) best = seg;
  }
  if (!best || best.end <= best.start) return null;
  const start = best.start * total;
  const end = Math.min(best.end * total, start + SAMPLE_MAX_SECONDS);
  return { start, end };
}
