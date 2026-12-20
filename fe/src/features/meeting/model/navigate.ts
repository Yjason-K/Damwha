import type { UtteranceEntry } from "./types";

const REWIND_GRACE_MS = 1_500;

function startOf(u: UtteranceEntry) {
  return u.sources[0]?.startMs ?? 0;
}

function sortedByStart(utterances: readonly UtteranceEntry[]) {
  return [...utterances].sort((a, b) => startOf(a) - startOf(b));
}

function currentIndex(sorted: readonly UtteranceEntry[], currentMs: number) {
  let idx = -1;
  for (let i = 0; i < sorted.length; i += 1) {
    if (startOf(sorted[i]) <= currentMs) idx = i;
  }
  return idx;
}

export function currentUtterance(
  utterances: readonly UtteranceEntry[],
  currentMs: number,
): string | null {
  const sorted = sortedByStart(utterances);
  return sorted[currentIndex(sorted, currentMs)]?.id ?? null;
}

/** prev는 음악 플레이어 관례를 따른다. */
export function adjacentUtterance(
  utterances: readonly UtteranceEntry[],
  currentMs: number,
  dir: "prev" | "next",
): string | null {
  const sorted = sortedByStart(utterances);
  if (dir === "next") {
    return sorted.find((u) => startOf(u) > currentMs)?.id ?? null;
  }
  const idx = currentIndex(sorted, currentMs);
  if (idx < 0) return null;
  const current = sorted[idx];
  if (currentMs - startOf(current) >= REWIND_GRACE_MS) return current.id;
  return sorted[idx - 1]?.id ?? null;
}
