import type { UiLanguage } from '@damwha/contracts';
import { SHARE_LIMITS } from './constants.js';

/** 사용자가 고른 공유 범위 (spec §2.1). anonymize는 구조화된 화자 이름에만 적용된다. */
export type ShareScope = {
  summary: boolean;
  lenses: boolean;
  transcript: boolean;
  note: boolean;
  anonymize: boolean;
};

export type ShareSpeaker = { ref: string; name: string | null };
export type ShareSummarySegment = { title: string; bullets: string[]; start_ms: number; end_ms: number };
export type ShareLens = {
  kind: 'action' | 'decision' | 'promise';
  text: string;
  done: boolean;
  due_at: string | null;
  assignee_ref: string | null;
  start_ms: number | null;
  /** primary 근거가 현재 버전 발화일 때만 true — 그때만 뷰어가 발화 목록으로 스크롤한다 (spec §2.1). */
  linkable: boolean;
};
export type ShareUtterance = { speaker_ref: string | null; start_ms: number; end_ms: number; text: string };

/**
 * 만료 시각은 페이로드에 없다 — 권위는 공유 서버다(spec selfhost-v2 §2.4). 암호화는 업로드 전에 끝나므로 여기 넣으면
 * 서버가 정한 실제 값과 어긋난다. 뷰어는 GET 응답의 `X-Share-Expires-At`으로 받는다.
 */
export type SharePayloadV1 = {
  v: 1;
  created_at: string;
  ui_language: UiLanguage;
  meeting: { title: string | null; recorded_at: string; duration_ms: number | null };
  speakers: ShareSpeaker[];
  summary?: { topics: string[]; segments: ShareSummarySegment[] };
  lenses?: ShareLens[];
  transcript?: ShareUtterance[];
  note?: { body_md: string };
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStrOrNull = (x: unknown) => x === null || isStr(x);
const isNumOrNull = (x: unknown) => x === null || isNum(x);
/** 뷰어가 `Intl.DateTimeFormat`에 넘기는 값 — 날짜로 읽히지 않으면 렌더 중 RangeError다. */
const isDate = (x: unknown) => isStr(x) && Number.isFinite(Date.parse(x));

const isSpeaker = (x: unknown) => isObj(x) && isStr(x.ref) && isStrOrNull(x.name);
const isSegment = (x: unknown) =>
  isObj(x) && isStr(x.title) && Array.isArray(x.bullets) && x.bullets.every(isStr) && isNum(x.start_ms) && isNum(x.end_ms);
const isLens = (x: unknown) =>
  isObj(x) &&
  (x.kind === 'action' || x.kind === 'decision' || x.kind === 'promise') &&
  isStr(x.text) &&
  typeof x.done === 'boolean' &&
  isStrOrNull(x.due_at) &&
  isStrOrNull(x.assignee_ref) &&
  isNumOrNull(x.start_ms) &&
  typeof x.linkable === 'boolean';
const isUtterance = (x: unknown) =>
  isObj(x) && isStrOrNull(x.speaker_ref) && isNum(x.start_ms) && isNum(x.end_ms) && isStr(x.text);

const over = (xs: unknown[], max: number) => xs.length > max;

/**
 * 값이 v1 공유본인지와 한도 안인지 (#129). 링크는 누구나 만들 수 있으므로 GCM은 "키를 가진 쪽이 만들었다"만 보장한다 —
 * 렌더러가 읽는 필드는 전부 모양을 본다. 모르는 필드는 통과시킨다. 개수는 원소를 훑기 전에 본다.
 */
export function checkSharePayload(x: unknown): 'ok' | 'bad' | 'too_large' {
  if (!isObj(x)) return 'bad';
  const { meeting, speakers, summary, lenses, transcript, note } = x;
  if (x.v !== 1 || !isStr(x.created_at) || (x.ui_language !== 'ko' && x.ui_language !== 'en')) return 'bad';
  if (!isObj(meeting) || !isStrOrNull(meeting.title) || !isDate(meeting.recorded_at) || !isNumOrNull(meeting.duration_ms)) return 'bad';
  if (!Array.isArray(speakers)) return 'bad';
  if (summary !== undefined && !(isObj(summary) && Array.isArray(summary.topics) && Array.isArray(summary.segments))) return 'bad';
  if (lenses !== undefined && !Array.isArray(lenses)) return 'bad';
  if (transcript !== undefined && !Array.isArray(transcript)) return 'bad';
  if (note !== undefined && !(isObj(note) && isStr(note.body_md))) return 'bad';

  const segments = (summary?.segments ?? []) as unknown[];
  if (
    over(speakers, SHARE_LIMITS.speakers) ||
    over((summary?.topics ?? []) as unknown[], SHARE_LIMITS.topics) ||
    over(segments, SHARE_LIMITS.segments) ||
    segments.some((s) => isObj(s) && Array.isArray(s.bullets) && over(s.bullets, SHARE_LIMITS.bulletsPerSegment)) ||
    over(lenses ?? [], SHARE_LIMITS.lenses) ||
    over(transcript ?? [], SHARE_LIMITS.transcript) ||
    (note !== undefined && (note.body_md as string).length > SHARE_LIMITS.noteChars)
  ) {
    return 'too_large';
  }

  const ok =
    speakers.every(isSpeaker) &&
    ((summary?.topics ?? []) as unknown[]).every(isStr) &&
    segments.every(isSegment) &&
    (lenses ?? []).every(isLens) &&
    (transcript ?? []).every(isUtterance);
  return ok ? 'ok' : 'bad';
}

export function isSharePayloadV1(x: unknown): x is SharePayloadV1 {
  return checkSharePayload(x) === 'ok';
}
