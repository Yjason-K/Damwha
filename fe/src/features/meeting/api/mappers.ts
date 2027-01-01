import { apiBase } from "@/shared/api/api-base";
import { assignTints, speakerTint } from "@/features/speaker/lib/tint";
import { needsReview } from "../lib/needs-review";
import type { LensWireItem } from "@/features/lens/model/types";
import type {
  ClusterInfo,
  LensEntry,
  LensKind,
  Meeting,
  MeetingSummary,
  SpeakerLane,
  SpeakerRef,
  UtteranceEntry,
} from "../model/types";
import type {
  WireMeeting,
  WireMeetingDetail,
  WireMeetingListFields,
  WireUtterance,
} from "./types";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"] as const;

// 병합 블록 표시 상한 — 전폭 기준 약 3~4줄(문단 크기). 스펙:
// fe/docs/superpowers/specs/2026-07-13-merge-block-display-cap-design.md
const MERGE_MAX_CHARS = 400;

const pad2 = (n: number) => String(n).padStart(2, "0");

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function localShortDate(d: Date): string {
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
}

function localTime(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * "2026-06-21 (일) 10:30 – 11:12" 형태의 표시용 구간 문자열.
 * 업로드가 로컬 시각을 UTC ISO로 보내므로, 표시도 대칭적으로 로컬 시각으로
 * 되돌린다(`new Date(iso)`로 파싱 후 로컬 성분 사용).
 */
function buildTimeRange(startIso: string, durationMs: number | null): string {
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return startIso;
  const weekday = WEEKDAYS[start.getDay()];
  const base = `${localDate(start)} (${weekday}) ${localTime(start)}`;
  if (durationMs == null) return base;
  const end = new Date(start.getTime() + durationMs);
  return `${base} – ${localTime(end)}`;
}

/** 회의 오디오 스트리밍 URL. 데스크톱은 런타임 base — 바뀌면 쿼리 무효화로 새 URL이 된다(이슈 122). */
export function meetingAudioUrl(id: string): string {
  return `${apiBase.current()}/meetings/${id}/audio`;
}

const titleOf = (title: string | null) => title ?? "제목 없는 회의";

const durOf = (durationMs: number | null) =>
  durationMs == null ? "00:00" : formatClock(durationMs);

/**
 * 목록 행이면 목록 필드가 있고, 변경 응답(`RETURNING *`)이면 없다 — 없을 때의 기본값은 변경
 * 응답 경로를 위한 것이다.
 */
export function toMeetingSummary(
  wire: WireMeeting & Partial<WireMeetingListFields>,
): MeetingSummary {
  const startIso = wire.recorded_at ?? wire.created_at;
  const start = new Date(startIso);
  return {
    id: wire.id,
    title: titleOf(wire.title),
    date: localDate(start),
    dur: durOf(wire.duration_ms),
    timeRange: buildTimeRange(startIso, wire.duration_ms),
    sub: localShortDate(start),
    fav: wire.is_favorite,
    status: wire.status,
    activity: wire.activity ?? null,
    tags: wire.tags ?? [],
    folderId: wire.folder_id,
    startIso,
    durationMs: wire.duration_ms,
    participantCount: wire.participant_count ?? 0,
    participants: wire.participants ?? [],
    decisionCount: wire.decision_count ?? 0,
    actionCount: wire.action_count ?? 0,
    savedCount: wire.saved_count ?? 0,
    hasMe: wire.has_me ?? false,
    preview: {
      decision: wire.preview_decision ?? null,
      action: wire.preview_action
        ? {
            text: wire.preview_action.text,
            assigneeName: wire.preview_action.assignee_name,
            dueAt: wire.preview_action.due_at,
            done: wire.preview_action.done,
          }
        : null,
      summary: wire.preview_summary ?? null,
    },
  };
}

const identityKey = (u: WireUtterance) => u.speaker_id ?? u.diar_label;

/** transcribe_failed는 실제 발화였으므로 타임라인에는 넣고 전사 카드에서만 뺀다. */
const isVisible = (u: WireUtterance) => {
  if (u.status === "silence") return false;
  if (u.status === "ok" && (u.text == null || u.text.trim() === ""))
    return false;
  return true;
};

export function toMeetingDetail(wire: WireMeetingDetail): Meeting {
  const allUtterances = [...wire.utterances].sort(
    (a, b) => a.order_index - b.order_index,
  );
  const visibleUtterances = allUtterances.filter(isVisible);

  const spkOf = new Map<string, number>();
  for (const u of allUtterances) {
    const key = identityKey(u);
    if (!spkOf.has(key)) spkOf.set(key, spkOf.size + 1);
  }

  const sampleBySpk = new Map<number, WireUtterance>();
  for (const u of allUtterances) {
    const spk = spkOf.get(identityKey(u))!;
    if (!sampleBySpk.has(spk)) sampleBySpk.set(spk, u);
  }

  const tints = assignTints([...sampleBySpk.values()].map((u) => u.speaker_id));
  const speakers: Record<number, SpeakerRef> = {};
  for (const [i, [spk, u]] of [...sampleBySpk].entries()) {
    speakers[spk] = {
      id: u.speaker_id,
      name: u.speaker_name ?? `화자 ${spk}`,
      role: "",
      spk,
      tint: tints[i],
    };
  }

  const attendees = [...sampleBySpk.keys()].sort((a, b) => a - b);

  // transcribe_failed 카드는 안내 문구가 전사 흐름을 끊어 그리지 않는다. sources는 구성
  // 발화의 id·start_ms(검색 히트 점프의 정밀도)와 end_ms·text(srt 내보내기의 병합 이전
  // 경계)를 보존한다.
  const utteranceEntries: UtteranceEntry[] = [];
  for (const u of visibleUtterances) {
    if (u.status === "transcribe_failed") continue;
    const spk = spkOf.get(identityKey(u))!;
    const text = (u.text ?? "").trim();
    const last = utteranceEntries[utteranceEntries.length - 1];
    if (last && last.spk === spk && last.text.length < MERGE_MAX_CHARS) {
      last.text = `${last.text} ${text}`;
      last.sources.push({
        id: u.id,
        startMs: u.start_ms,
        endMs: u.end_ms,
        text,
      });
      continue;
    }
    utteranceEntries.push({
      id: u.id,
      spk,
      t: formatClock(u.start_ms),
      text,
      status: "ok",
      sources: [{ id: u.id, startMs: u.start_ms, endMs: u.end_ms, text }],
    });
  }

  const duration = wire.duration_ms;
  const tracks: SpeakerLane[] =
    duration == null || duration <= 0
      ? []
      : attendees.map((spk) => {
          const own = visibleUtterances.filter(
            (u) => spkOf.get(identityKey(u)) === spk,
          );
          const spokenMs = own.reduce(
            (sum, u) => sum + (u.end_ms - u.start_ms),
            0,
          );
          return {
            spk,
            tint: speakers[spk].tint,
            name: speakers[spk].name,
            dur: formatClock(spokenMs),
            segments: own.map((u) => ({
              start: u.start_ms / duration,
              end: u.end_ms / duration,
            })),
          };
        });

  const spkByDiar = new Map<string, number>();
  for (const u of allUtterances) {
    if (!spkByDiar.has(u.diar_label)) {
      spkByDiar.set(u.diar_label, spkOf.get(identityKey(u))!);
    }
  }
  let fallbackSpk = spkOf.size;
  const clusters: ClusterInfo[] = wire.clusters.map((c) => {
    let spk = spkByDiar.get(c.diar_label);
    if (spk == null) {
      fallbackSpk += 1;
      spk = fallbackSpk;
    }
    return {
      id: c.id,
      diarLabel: c.diar_label,
      spk,
      // 발화가 없는 클러스터는 speakers에 없다.
      tint:
        speakers[spk]?.tint ??
        speakerTint(c.resolved_speaker_id ?? `spk_${spk}`),
      resolvedSpeakerId: c.resolved_speaker_id,
      speakerName: c.speaker_name,
      speakerStatus: c.speaker_status,
      suggestedSpeakerId: c.suggested_speaker_id ?? null,
      suggestedSpeakerName: c.suggested_speaker_name ?? null,
      suggestedSimilarity: c.suggested_similarity ?? null,
    };
  });

  const unverified = clusters.filter(needsReview).map((c) => c.spk);

  const startIso = wire.recorded_at ?? wire.created_at;
  const start = new Date(startIso);

  return {
    id: wire.id,
    title: titleOf(wire.title),
    date: localDate(start),
    dur: durOf(duration),
    timeRange: buildTimeRange(startIso, duration),
    files: wire.original_filename ? [{ name: wire.original_filename }] : [],
    attendees,
    unverified,
    fav: wire.is_favorite,
    tags: wire.tags,
    folderId: wire.folder_id,
    tagSuggestions: wire.tag_suggestions,
    tracks,
    utterances: utteranceEntries,
    topics: wire.summary?.topics ?? [],
    segments: (wire.summary?.segments ?? []).map((s) => ({
      id: s.start_utterance_id,
      startUtteranceId: s.start_utterance_id,
      t: formatClock(s.start_ms),
      title: s.title,
      bullets: s.bullets,
    })),
    summaryStatus: wire.summary?.status ?? null,
    summaryError: wire.summary?.error ?? null,
    status: wire.status,
    recordedAtIso: wire.recorded_at ?? wire.created_at,
    error: wire.error ?? null,
    captureError: wire.capture_error,
    audioUrl: meetingAudioUrl(wire.id),
    totalSeconds: duration == null ? 0 : Math.floor(duration / 1000),
    speakers,
    clusters,
  };
}

export function mapMeetingLenses(
  items: LensWireItem[],
  speakers: Record<number, SpeakerRef>,
): Partial<Record<LensKind, LensEntry[]>> {
  const spkBySpeakerId = new Map<string, number>();
  for (const ref of Object.values(speakers)) {
    if (ref.id) spkBySpeakerId.set(ref.id, ref.spk);
  }

  const grouped: Partial<Record<LensKind, LensEntry[]>> = {};
  for (const item of items) {
    const primary = item.evidence.find((e) => e.relation === "primary") ?? null;
    const who = item.assignee_speaker_id
      ? spkBySpeakerId.get(item.assignee_speaker_id)
      : undefined;
    const speakerId = primary?.utterance.speaker_id;
    const speaker = speakerId ? spkBySpeakerId.get(speakerId) : undefined;
    const entry: LensEntry = {
      id: item.id,
      text: item.text,
      source: item.source === "ai" && !primary ? "hint" : item.source,
      who,
      speaker,
      confidence: item.confidence ?? null,
      ev: primary?.utterance.id ?? "",
      due: item.due_at ?? undefined,
      done: item.completion_status === "done",
    };
    (grouped[item.kind] ??= []).push(entry);
  }
  return grouped;
}
