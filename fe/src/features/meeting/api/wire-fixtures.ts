/**
 * 테스트용 와이어 픽스처. 서버가 늘 주는 필드를 모두 채운 기본값에 덮어쓸 것만 넘긴다 —
 * 와이어 타입에 필수 필드가 생기면 여기 한 곳만 고치면 된다. 테스트에서만 import한다.
 */
import type {
  WireMeeting,
  WireMeetingDetail,
  WireMeetingListRow,
  WireSpeaker,
} from "./types";

export function makeWireMeeting(over: Partial<WireMeeting> = {}): WireMeeting {
  return {
    id: "m1",
    title: "회의",
    original_filename: null,
    audio_key: "meetings/m1/original.m4a",
    normalized_key: null,
    recorded_at: "2026-06-21T09:00:00.000Z",
    duration_ms: null,
    status: "done",
    is_favorite: false,
    current_job_id: null,
    processing_version: 1,
    error: null,
    capture_error: null,
    created_at: "2026-06-21T09:00:00.000Z",
    folder_id: "fld_1",
    ...over,
  };
}

export function makeWireMeetingListRow(
  over: Partial<WireMeetingListRow> = {},
): WireMeetingListRow {
  return {
    ...makeWireMeeting(),
    activity: null,
    tags: [],
    participant_count: 0,
    participants: [],
    decision_count: 0,
    action_count: 0,
    saved_count: 0,
    has_me: false,
    preview_decision: null,
    preview_action: null,
    preview_summary: null,
    ...over,
  };
}

export function makeWireMeetingDetail(
  over: Partial<WireMeetingDetail> = {},
): WireMeetingDetail {
  return {
    ...makeWireMeeting(),
    tags: [],
    tag_suggestions: [],
    utterances: [],
    clusters: [],
    summary: null,
    ...over,
  };
}

export function makeWireSpeaker(over: Partial<WireSpeaker> = {}): WireSpeaker {
  return {
    id: "spk_1",
    name: "화자",
    enrollment_status: "ready",
    current_job_id: null,
    enrollment_error: null,
    created_at: "2026-06-21T09:00:00.000Z",
    is_me: false,
    ...over,
  };
}
