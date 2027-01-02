/**
 * 와이어(서버 JSON) 타입.
 *
 * 서버가 timestamptz를 `Date.toJSON()`으로 직렬화하므로 날짜/시각 필드는 모두
 * ISO 8601 문자열이다. 회의/화자 계약은 snake_case, 검색 계약만 camelCase다.
 * 매핑 레이어(`./mappers.ts`)가 이 형태를 `../model/types.ts`의 도메인 형태로
 * 변환한다.
 */

import type { MeetingActivity } from "../model/types";

export { ApiError, isApiError } from "@/shared/api/client";

export type MeetingStatus =
  | "recording"
  | "uploaded"
  | "processing"
  | "done"
  | "failed";

/**
 * 회의별 화자 수 힌트 — 업로드 multipart `speakers`(JSON 문자열) / 재처리 body.
 * 서버가 pyannote min/max_speakers로 넘긴다. 둘 중 하나만 줘도 되고 min ≤ max.
 */
export type SpeakerBounds = { min?: number; max?: number };

export type SpeakerStatus = "pending" | "ready" | "provisional" | "failed";

export type UtteranceStatus = "ok" | "silence" | "transcribe_failed";

/** jsonb error 컬럼 — 고정 스키마 없음. 방어적으로 다룬다. */
export type JsonError = {
  code?: string;
  message?: string;
  stage?: string | null;
  [key: string]: unknown;
};

/**
 * `meeting.capture_error.code`가 가질 수 있는 값 — "이 녹음을 어떻게 얻었는가"의 사유다.
 *
 * 두 곳에서 온다: 브라우저가 stop의 `X-Capture-Error`로 실어 보내는 캡처 실패
 * (`RecorderFailure`와 같은 집합 + 서버가 모르는 값을 접어 넣는 `capture_failed`)와,
 * 서버가 스스로 붙이는 사유(`producer_abandoned`·`capture_gap`·`preview_worker_lost`).
 */
export type CaptureErrorCode =
  | "device_ended"
  | "buffer_overflow"
  | "upload_failed"
  | "capture_flush_failed"
  | "capture_failed"
  | "capture_gap"
  | "producer_abandoned"
  | "preview_worker_lost";

/** capture_error 컬럼. 모르는 code도 올 수 있으므로 화면은 계속 방어적으로 읽는다. */
export type CaptureError = Omit<JsonError, "code"> & {
  code?: CaptureErrorCode;
};

/**
 * meeting row (`SELECT *`·`RETURNING *`). 업로드·녹음 시작·즐겨찾기·PATCH 응답이 이 모양이고,
 * 목록 행(`WireMeetingListRow`)과 상세(`WireMeetingDetail`)는 여기에 필드를 더한다.
 */
export type WireMeeting = {
  id: string;
  title: string | null;
  original_filename: string | null;
  audio_key: string;
  normalized_key: string | null;
  recorded_at: string | null;
  duration_ms: number | null;
  status: MeetingStatus;
  is_favorite: boolean;
  current_job_id: string | null;
  processing_version: number;
  error: JsonError | null;
  /**
   * 라이브 캡처가 어떻게 얻어졌는가(예: producer_abandoned, capture_gap) — error("이 회의의
   * 처리가 실패했는가")와는 별개다.
   */
  capture_error: CaptureError | null;
  created_at: string;
  /** 회의가 들어 있는 폴더(마이그레이션 030, NOT NULL). */
  folder_id: string;
};

/**
 * GET /meetings 행에만 붙는 필드 — 태그와 카드용 집계(폴더 회의 목록 스펙 §2.4). 해당 행이
 * 없으면 서버가 0·false·null·빈 배열을 준다.
 */
export type WireMeetingListFields = {
  activity: MeetingActivity | null;
  tags: WireTag[];
  participant_count: number;
  /** 카드 아바타 — 현재 처리 버전에서 클러스터가 묶인 화자(중복 없이). */
  participants: WireParticipant[];
  decision_count: number;
  action_count: number;
  saved_count: number;
  /** 현재 처리 버전의 클러스터 중 '나'(`speaker.is_me`) 화자에 묶인 것이 있는가. */
  has_me: boolean;
  preview_decision: string | null;
  preview_action: WirePreviewAction | null;
  preview_summary: string | null;
};

/** GET /meetings의 한 행. */
export type WireMeetingListRow = WireMeeting & WireMeetingListFields;

export type WireParticipant = {
  id: string;
  name: string;
  provisional: boolean;
};

/** 카드 미리보기용 할 일 하나 — open을 먼저 고른다. due_at은 `YYYY-MM-DD`. */
export type WirePreviewAction = {
  text: string;
  assignee_name: string | null;
  due_at: string | null;
  done: boolean;
};

/** GET /folders 행 — 기본 폴더가 먼저, 나머지는 이름순. */
export type WireFolder = {
  id: string;
  name: string;
  is_default: boolean;
  created_at: string;
};

/** 회의에 붙은 태그. PUT /meetings/:id/tags 응답의 tags도 같은 모양이다. */
export type WireTag = { id: string; name: string };

/** GET /tags 행 — 회의에 붙어 있는 태그만, 이름순. */
export type WireTagSummary = WireTag & { meeting_count: number };

/** GET /meetings/:id 응답의 발화(utterance) — speaker 필드 LEFT JOIN 포함. */
export type WireUtterance = {
  id: string;
  meeting_id: string;
  speaker_id: string | null;
  diar_label: string;
  start_ms: number;
  end_ms: number;
  text: string | null;
  confidence: number | null;
  status: UtteranceStatus;
  transcript_error: JsonError | null;
  order_index: number;
  processing_version: number;
  job_id: string | null;
  speaker_name: string | null;
  speaker_status: SpeakerStatus | null;
};

/**
 * GET /meetings/:id 응답의 클러스터(meeting_cluster + speaker LEFT JOIN).
 * 현재 processing_version 행만, diar_label 순으로. id는 실제 clu_<n> PK다.
 */
export type WireCluster = {
  id: string;
  diar_label: string;
  resolved_speaker_id: string | null;
  speaker_name: string | null;
  speaker_status: SpeakerStatus | null;
  /**
   * 성문 점수가 자동 연결 문턱(IDENTIFY_THRESHOLD)에는 못 미치지만 제안 문턱
   * (IDENTIFY_SUGGEST_THRESHOLD)은 넘은 후보. 이 클러스터는 자기 화자를 그대로
   * 갖고 있고, 이 값은 "같은 사람일 수 있다"는 제안일 뿐이다. resolve하면 서버가
   * 지운다. 세 필드는 함께 채워지거나 함께 null이다.
   */
  suggested_speaker_id: string | null;
  suggested_speaker_name: string | null;
  suggested_similarity: number | null;
};

export type SummaryStatus = "queued" | "running" | "done" | "failed";

export type WireSummarySegment = {
  start_utterance_id: string;
  end_utterance_id: string;
  start_ms: number;
  end_ms: number;
  title: string;
  bullets: string[];
};

/** GET /meetings/:id 응답의 요약 — 현재 processing_version이 아니면 서버가 null을 준다. */
export type WireSummary = {
  status: SummaryStatus;
  topics: string[];
  segments: WireSummarySegment[];
  /** status가 failed일 때의 사유. 워커 WorkerError.to_json() 모양. */
  error: JsonError | null;
};

export type WireMeetingDetail = WireMeeting & {
  tags: WireTag[];
  utterances: WireUtterance[];
  clusters: WireCluster[];
  summary: WireSummary | null;
  /** 요약이 기존 태그 중에서 고른 추천 — 서버가 읽을 때 지금 있고 아직 안 붙은 것만 남긴다. */
  tag_suggestions: string[];
};

/** speaker row (SELECT * FROM speaker). enroll, list, get, rename 응답. */
export type WireSpeaker = {
  id: string;
  name: string;
  enrollment_status: SpeakerStatus;
  current_job_id: string | null;
  enrollment_error: JsonError | null;
  created_at: string;
  /**
   * 미리듣기 좌표 — 이 화자의 가장 긴 발화 한 구간. 셋은 함께 오거나 함께
   * null이다. 조회(GET)에만 실리고 등록/이름 변경 응답에는 없어서 optional.
   */
  sample_meeting_id?: string | null;
  sample_start_ms?: number | null;
  sample_end_ms?: number | null;
  /** '나'로 지정된 화자인가(최대 한 명). */
  is_me: boolean;
  /** 현재 처리 버전에서 이 화자가 등장한 회의(최신순). 조회(GET)에만 실린다. */
  meetings?: { id: string; title: string | null }[];
  /** 이 화자의 클러스터에 남은 "같은 사람일 수 있음" 후보(가장 유사한 것). 조회에만 실린다. */
  suggestion?: { id: string; name: string; similarity: number } | null;
};

/**
 * GET /meetings/:id/status의 search_index — 현재 processing_version의 최신 index_meeting
 * job 요약.
 */
export type SearchIndexStatus = {
  status: "queued" | "running" | "done" | "failed";
  error: JsonError | null;
  updated_at: string;
};

/**
 * 상태 엔드포인트가 싣는 요약 "생성 상태".
 * GET /meetings/:id 의 `summary`(topics + segments 전체)와는 다른 것이다.
 */
export type SummaryGenerationStatus = {
  status: SummaryStatus;
  model: string | null;
  error: JsonError | null;
};

/** 상태 엔드포인트의 lens_extraction — 현재 processing_version의 마지막 추출 run. */
export type LensExtractionRunStatus = {
  status: "queued" | "running" | "done" | "failed";
  model: string | null;
  error: JsonError | null;
  finished_at: string | null;
};

/** 재시도 대기 상태. job이 없으면 null. */
export type RetryStatus = {
  /**
   * 재시도 예산 소비량 = attempts − interruptions
   * (docs/superpowers/specs/2026-09-24-electron-phase-6b-attempts-split-design.md §4.1).
   */
  failures: number;
  max_attempts: number;
  /** 크래시·강제 종료·heartbeat 부재로 회수된 횟수. 재시도 예산과 따로 센다. */
  interruptions: number;
  next_attempt_at: string | null;
  /**
   * 마지막 시도가 남긴 **job의** 오류. `MeetingStatusResponse.error`(회의의 오류)와 다른
   * 사실이다 — 재시도 대기 중인 회의는 아직 실패하지 않아 그쪽이 null이다.
   */
  error: JsonError | null;
};

/**
 * 단계별 상태 — 후속 단계 행이 없고 처리가 끝났으면 skipped(지금은 기다릴 것이 없다.
 * 미룬 것은 나중에 수동 실행으로 생긴다).
 */
export type StageState =
  | "pending"
  | "queued"
  | "running"
  | "done"
  | "failed"
  | "skipped";
export type MeetingStages = {
  process: StageState;
  summary: StageState;
  lens: StageState;
};

/**
 * 워커가 job을 집은 뒤 첫 단계(stage)를 찍기 전의 준비 구간 (이슈 327). 값이 있으면 순서를 기다리는
 * 것이 아니다 — `preparing`은 모델을 올리는 중, `normalizing`은 오디오를 변환하는 중이다.
 */
export type StartupPhase = "preparing" | "normalizing";

/** GET /meetings/:id/status 응답. be가 싣는 capture_error는 빠져 있다(이슈 240). */
export type MeetingStatusResponse = {
  status: MeetingStatus;
  stage: string | null;
  /** 이 필드를 모르는 옛 API는 싣지 않는다. */
  startup_phase?: StartupPhase | null;
  progress: number | null;
  error: JsonError | null;
  summary: SummaryGenerationStatus | null;
  lens_extraction: LensExtractionRunStatus | null;
  search_index: SearchIndexStatus | null;
  retry: RetryStatus | null;
  stages: MeetingStages;
};

/** POST /meetings/:id/clusters/:clusterId/resolve 요청 — 정확히 하나만. */
export type ResolveClusterRequest = {
  speaker_id?: string;
  new_name?: string;
};

export type ResolveClusterResponse = {
  speaker_id: string;
  updated_utterances: number;
  merged_speaker_deleted: boolean;
};

/** 쓰는 곳이 없다(이슈 240). */
export type SearchRequest = {
  q?: string;
  limit?: number;
  filters?: {
    dateFrom?: string | null;
    dateTo?: string | null;
    speakerIds?: string[] | null;
    meetingIds?: string[] | null;
    tagIds?: string[] | null;
  };
};

export type SearchResult = {
  utteranceId: string;
  meetingId: string;
  meetingTitle: string | null;
  recordedAt: string | null;
  speaker: { id: string; name: string } | null;
  diarLabel: string;
  startMs: number;
  endMs: number;
  text: string | null;
  score: number;
};

export type SearchResponse = {
  mode: "hybrid" | "keyword" | "browse";
  semantic: boolean;
  hasMore: boolean;
  results: SearchResult[];
};

/** 쓰는 곳이 없다(이슈 240). */
export type WireApiError = {
  statusCode: number;
  message: string;
  error?: string;
};

/** GET /meetings/:id/live 의 라이브 발화 1행. 화자는 전부 추정이다(docs/superpowers/specs/2026-09-05-live-recording-design.md §2.8). */
export type WireLiveUtterance = {
  id: string;
  seq: number;
  start_ms: number;
  end_ms: number;
  text: string;
  speaker_id: string | null;
  speaker_name: string | null;
  similarity: number | null;
};

/**
 * GET /meetings/:id/live 응답. heartbeat_at은 세션 job의 locked_at.
 *
 * stop_requested_at이 non-null이면 봉인은 끝났고 워커가 마무리하는 중이다. 그동안에도
 * status는 'recording'이라, 이 필드가 "녹음 중"과 "마무리 중"을 가르는 유일한 근거다.
 */
export type WireLiveResponse = {
  status: MeetingStatus;
  stage: string | null;
  heartbeat_at: string | null;
  stop_requested_at: string | null;
  items: WireLiveUtterance[];
};

/** POST /meetings/live 요청(JSON) — 업로드 필드에서 audio·recorded_at이 빠진다. */
export type LiveStartRequest = {
  title?: string;
  processing?: import("@/features/settings/api/types").ProcessingOverride;
  speakers?: SpeakerBounds;
  defer_lens?: boolean;
  defer_summary?: boolean;
  /** 생략하면 서버가 기본 폴더에 넣는다. */
  folder_id?: string;
};

export type LiveStopResponse = {
  meeting_id: string;
  job_id: string;
  outcome: "stopping" | "finalized" | "discarded";
};
