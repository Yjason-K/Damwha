import { LENS_KINDS, LENS_META } from "@/features/lens/model/meta";

import type { LensEntry, LensKind, Meeting } from "../model/types";

export type SummarySource = Pick<
  Meeting,
  "title" | "timeRange" | "attendees" | "speakers" | "topics" | "segments"
>;

export type SummaryExtras = {
  lenses: Partial<Record<LensKind, LensEntry[]>>;
  note: string;
};

function lensLine(
  kind: LensKind,
  entry: LensEntry,
  speakers: Meeting["speakers"],
): string {
  const box = kind === "decision" ? "" : entry.done ? "[x] " : "[ ] ";
  const assignee = entry.who == null ? undefined : speakers[entry.who]?.name;
  const details = [
    assignee && `담당: ${assignee}`,
    entry.due && `기한: ${entry.due}`,
  ].filter(Boolean);
  return `- ${box}${entry.text}${details.length ? ` (${details.join(", ")})` : ""}`;
}

export function buildSummaryExport(
  source: SummarySource,
  { lenses, note }: SummaryExtras,
): string {
  const people = source.attendees.map((spk) => source.speakers[spk].name);
  const blocks = [
    `# ${source.title}`,
    people.length
      ? `${source.timeRange}\n참석자: ${people.join(", ")}`
      : source.timeRange,
  ];
  if (source.segments.length) {
    blocks.push("## 요약");
    for (const s of source.segments) {
      blocks.push(`### ${s.t} ${s.title}`);
      if (s.bullets.length)
        blocks.push(s.bullets.map((b) => `- ${b}`).join("\n"));
    }
  }
  if (source.topics.length) {
    blocks.push("## 주요 주제", source.topics.map((t) => `- ${t}`).join("\n"));
  }
  for (const kind of LENS_KINDS) {
    const entries = lenses[kind] ?? [];
    if (!entries.length) continue;
    blocks.push(
      `## ${LENS_META[kind].label}`,
      entries.map((e) => lensLine(kind, e, source.speakers)).join("\n"),
    );
  }
  if (note.trim()) blocks.push("## 메모", note.trim());
  return `${blocks.join("\n\n")}\n`;
}
