/**
 * 회의 도메인 모델 타입.
 *
 * API 매핑 레이어(`../api/mappers.ts`)가 산출하고 UI(`../ui/**`, `pages/**`)가
 * 소비하는 도메인 형태의 단일 출처. 와이어(서버 JSON) 타입은 `../api/types.ts`에
 * 별도로 두고, 여기서는 매핑 이후의 UI 친화 형태만 정의한다.
 */

import type { JsonError, SummaryStatus } from "../api/types";

export type MeetingStatus =
  | "recording"
  | "uploaded"
  | "processing"
  | "done"
  | "failed";

/** 회의별 등장 화자. `spk`는 회의 안 번호(등장 순), `tint`는 색 번호(`speaker/lib/tint.ts`). */
export type SpeakerRef = {
  id: string | null;
  name: string;
  role: string;
  spk: number;
  tint: number;
};

/** 화자 타임라인 구간 — start/end는 회의 전체 길이 대비 0–1 비율. */
export type TrackSegment = { start: number; end: number; soft?: boolean };

export type SpeakerLane = {
  spk: number;
  tint: number;
  name: string;
  dur: string;
  segments: TrackSegment[];
};

/**
 * 병합 블록을 구성하는 원본 발화 참조 — seek은 ms 정밀도의 startMs로 한다.
 */
export type UtteranceSource = {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
};

/**
 * 발화 카드 — 연속된 같은 화자의 ok 발화가 하나의 블록으로 병합된 표시 단위.
 * 매퍼가 silence와 transcribe_failed를 걸러 status는 늘 `ok`다 —
 * `transcribe_failed`는 닿지 않는 분기다(이슈 240).
 */
export type UtteranceEntry = {
  id: string;
  spk: number;
  t: string;
  text: string;
  status: "ok" | "transcribe_failed";
  sources: UtteranceSource[];
  quoted?: boolean;
};

export type LensKind = "action" | "decision" | "promise";

export type LensSource = "ai" | "user" | "edited" | "hint";

export type LensEntry = {
  id: string;
  text: string;
  source: LensSource;
  who?: number;
  /** 근거 발화를 말한 화자의 번호(spk). 누가 한 말인지 보여 주어 오탐을 가르게 한다. */
  speaker?: number;
  confidence?: "high" | "medium" | "low" | null;
  ev: string;
  due?: string;
  done: boolean;
};

export type SummarySegmentView = {
  id: string;
  startUtteranceId: string;
  t: string;
  title: string;
  bullets: string[];
};

export type FileEntry = { name: string };

export type MeetingFilter = "recent" | "fav";

export type MeetingTag = { id: string; name: string };

export type ClusterInfo = {
  id: string;
  diarLabel: string;
  spk: number;
  tint: number;
  resolvedSpeakerId: string | null;
  speakerName: string | null;
  speakerStatus: "pending" | "ready" | "provisional" | "failed" | null;
  /** 성문이 "같은 사람일 수 있다"고 본 후보 — 확정이 아니라 사용자가 고를 재료. */
  suggestedSpeakerId: string | null;
  suggestedSpeakerName: string | null;
  /** 코사인 유사도 원값(0~1). 제안이 없으면 null. */
  suggestedSimilarity: number | null;
};

/** 회의에 남은 일. 서버가 job으로 판정한다 — `status`만으로는 재시도 대기와 전사 뒤 작업을 알 수 없다. */
export type MeetingActivity = {
  state: "recording" | "queued" | "retrying" | "running";
  /** `preparing`·`normalizing`·워커 단계, 전사 뒤에는 `summary`·`lens`. */
  step: string | null;
  /** 0~100. */
  progress: number | null;
};

export type MeetingSummary = {
  id: string;
  title: string;
  date: string;
  dur: string;
  timeRange: string;
  sub: string;
  fav: boolean;
  status: MeetingStatus;
  /** 남은 일이 없으면 null. */
  activity: MeetingActivity | null;
  tags: MeetingTag[];
  /** 회의가 들어 있는 폴더. */
  folderId: string | null;
  /** 회의 시작 시각(ISO). 정렬·날짜 라벨 기준. */
  startIso: string;
  durationMs: number | null;
  participantCount: number;
  /** 아바타로 그릴 참석자. `provisional`은 아직 이름이 정해지지 않은 화자다. */
  participants: { id: string; name: string; provisional: boolean }[];
  decisionCount: number;
  actionCount: number;
  savedCount: number;
  /** '나'로 지정된 화자가 이 회의의 현재 처리 결과에 등장하는가. */
  hasMe: boolean;
  preview: MeetingPreview;
};

export type MeetingPreview = {
  decision: string | null;
  action: {
    text: string;
    assigneeName: string | null;
    /** `YYYY-MM-DD`. */
    dueAt: string | null;
    done: boolean;
  } | null;
  summary: string | null;
};

/** 회의 폴더. 회의는 정확히 한 폴더에 들어 있다 — 태그(분류)와 달리 위치다. */
export type Folder = { id: string; name: string; isDefault: boolean };

export type Meeting = {
  id: string;
  title: string;
  date: string;
  dur: string;
  timeRange: string;
  files: FileEntry[];
  attendees: number[];
  unverified?: number[];
  fav?: boolean;
  tags: MeetingTag[];
  folderId: string | null;
  /** 요약이 추천한 기존 태그 이름. 붙이는 건 사용자다. */
  tagSuggestions: string[];
  tracks: SpeakerLane[];
  utterances: UtteranceEntry[];
  topics: string[];
  segments: SummarySegmentView[];
  summaryStatus: SummaryStatus | null;
  summaryError: JsonError | null;
  status: MeetingStatus;
  /** 녹음 시작 시각(ISO). 라이브 배너의 경과 시간 기준. */
  recordedAtIso: string;
  /** status가 failed일 때의 사유. 운영자 취소는 code === "cancelled". 없으면 null. */
  error: JsonError | null;
  /**
   * 라이브 캡처 이력(예: producer_abandoned) — error와 분리된 이유는 최종 처리가 성공해
   * 회의가 done이 된 뒤에도 "브라우저 연결이 끊겨 여기까지 녹음됐다"는 사실은 남아야
   * 하기 때문이다. 없으면 null.
   */
  captureError: JsonError | null;
  audioUrl: string;
  totalSeconds: number;
  speakers: Record<number, SpeakerRef>;
  clusters: ClusterInfo[];
};

/** 라이브 미리보기 발화 — 화자는 추정이라 이름과 유사도만 있다. */
export type LiveUtterance = {
  id: string;
  seq: number;
  t: string;
  startMs: number;
  text: string;
  speakerName: string | null;
  similarity: number | null;
};
