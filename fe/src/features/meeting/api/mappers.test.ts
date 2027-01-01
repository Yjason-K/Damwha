import { describe, expect, it } from "vitest";
import { env } from "@/shared/config/env";
import type { LensWireItem } from "@/features/lens/model/types";
import {
  formatClock,
  mapMeetingLenses,
  meetingAudioUrl,
  toMeetingDetail,
  toMeetingSummary,
} from "./mappers";
import type {
  WireMeeting,
  WireMeetingDetail,
  WireMeetingListFields,
  WireUtterance,
} from "./types";
import { makeWireMeeting, makeWireMeetingListRow } from "./wire-fixtures";

// 표시 문자열은 로컬 타임존으로 렌더하므로, 기대값도 동일한 Date API로 계산해
// 어떤 TZ에서도 테스트가 안정적이게 한다(하드코딩된 UTC 문자열 금지).
const WD = ["일", "월", "화", "수", "목", "금", "토"] as const;
const p2 = (n: number) => String(n).padStart(2, "0");
function expDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
function expShort(iso: string): string {
  const d = new Date(iso);
  return `${p2(d.getMonth() + 1)}/${p2(d.getDate())}`;
}
function expTime(d: Date): string {
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
function expRange(iso: string, durationMs: number | null): string {
  const d = new Date(iso);
  const base = `${expDate(iso)} (${WD[d.getDay()]}) ${expTime(d)}`;
  return durationMs == null
    ? base
    : `${base} – ${expTime(new Date(d.getTime() + durationMs))}`;
}

function makeMeeting(
  overrides: Partial<WireMeeting & WireMeetingListFields> = {},
): WireMeeting & Partial<WireMeetingListFields> {
  return {
    ...makeWireMeeting({
      id: "mtg_1",
      title: "기획회의",
      original_filename: "회의녹음.m4a",
      audio_key: "meetings/mtg_1/original.m4a",
      recorded_at: "2026-06-21T10:30:00.000Z",
      duration_ms: 3_720_000,
      is_favorite: true,
      folder_id: "fld_1",
    }),
    ...overrides,
  };
}

function makeUtt(overrides: Partial<WireUtterance> = {}): WireUtterance {
  return {
    id: "utt_0",
    meeting_id: "mtg_1",
    speaker_id: null,
    diar_label: "SPEAKER_00",
    start_ms: 0,
    end_ms: 0,
    text: "",
    confidence: null,
    status: "ok",
    transcript_error: null,
    order_index: 0,
    processing_version: 1,
    job_id: null,
    speaker_name: null,
    speaker_status: null,
    ...overrides,
  };
}

// 정렬 검증을 위해 order_index와 배열 순서를 어긋나게 넣는다.
function makeDetail(): WireMeetingDetail {
  return {
    ...makeMeeting(),
    tags: [],
    tag_suggestions: [],
    summary: null,
    utterances: [
      makeUtt({
        id: "utt_2",
        speaker_id: null,
        speaker_name: null,
        speaker_status: null,
        diar_label: "SPEAKER_01",
        start_ms: 60_000,
        end_ms: 120_000,
        text: "네 반갑습니다",
        order_index: 1,
      }),
      makeUtt({
        id: "utt_1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 60_000,
        text: "안녕하세요",
        order_index: 0,
      }),
      makeUtt({
        id: "utt_4",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 3_600_000,
        end_ms: 3_720_000,
        text: "정리합니다",
        order_index: 3,
      }),
      makeUtt({
        id: "utt_3",
        speaker_id: "spk_2",
        speaker_name: "Speaker_001",
        speaker_status: "provisional",
        diar_label: "SPEAKER_02",
        start_ms: 120_000,
        end_ms: 180_000,
        text: "시작하죠",
        order_index: 2,
      }),
      makeUtt({
        id: "utt_5",
        speaker_id: null,
        speaker_name: null,
        speaker_status: null,
        diar_label: "SPEAKER_01",
        start_ms: 180_000,
        end_ms: 181_000,
        text: null,
        status: "silence",
        order_index: 4,
      }),
    ],
    clusters: [
      {
        id: "clu_1",
        diar_label: "SPEAKER_00",
        resolved_speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        suggested_speaker_id: null,
        suggested_speaker_name: null,
        suggested_similarity: null,
      },
      {
        id: "clu_2",
        diar_label: "SPEAKER_01",
        resolved_speaker_id: null,
        speaker_name: null,
        speaker_status: null,
        suggested_speaker_id: null,
        suggested_speaker_name: null,
        suggested_similarity: null,
      },
      {
        id: "clu_3",
        diar_label: "SPEAKER_02",
        resolved_speaker_id: "spk_2",
        speaker_name: "Speaker_001",
        speaker_status: "provisional",
        suggested_speaker_id: null,
        suggested_speaker_name: null,
        suggested_similarity: null,
      },
    ],
  };
}

describe("formatClock", () => {
  it("1시간 미만은 MM:SS로 포맷한다", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(59_000)).toBe("00:59");
    expect(formatClock(61_000)).toBe("01:01");
    expect(formatClock(3_599_000)).toBe("59:59");
  });

  it("1시간 이상은 H:MM:SS로 포맷한다", () => {
    expect(formatClock(3_600_000)).toBe("1:00:00");
    expect(formatClock(3_720_000)).toBe("1:02:00");
    expect(formatClock(3_661_000)).toBe("1:01:01");
  });
});

describe("meetingAudioUrl", () => {
  it("apiBaseUrl 기준 오디오 경로를 만든다", () => {
    expect(meetingAudioUrl("mtg_1")).toBe(
      `${env.apiBaseUrl}/meetings/mtg_1/audio`,
    );
  });
});

describe("toMeetingSummary", () => {
  it("회의 행을 목록 요약으로 매핑한다", () => {
    const recordedAt = "2026-06-21T10:30:00.000Z";
    const summary = toMeetingSummary(makeMeeting());
    expect(summary).toEqual({
      id: "mtg_1",
      title: "기획회의",
      date: expDate(recordedAt),
      dur: "1:02:00",
      timeRange: expRange(recordedAt, 3_720_000),
      sub: expShort(recordedAt),
      fav: true,
      status: "done",
      activity: null,
      tags: [],
      folderId: "fld_1",
      startIso: recordedAt,
      durationMs: 3_720_000,
      participantCount: 0,
      participants: [],
      decisionCount: 0,
      actionCount: 0,
      savedCount: 0,
      hasMe: false,
      preview: { decision: null, action: null, summary: null },
    });
  });

  it("목록 행의 태그·참석자·집계를 옮기고, 변경 응답(RETURNING *)에는 없어 기본값이 된다 — 폴더는 둘 다 준다", () => {
    const row = toMeetingSummary(
      makeWireMeetingListRow({
        folder_id: "fld_7",
        tags: [{ id: "tag_1", name: "출시" }],
        participants: [{ id: "spk_1", name: "김영재", provisional: false }],
        participant_count: 1,
        decision_count: 2,
      }),
    );
    expect(row).toMatchObject({
      tags: [{ id: "tag_1", name: "출시" }],
      participants: [{ id: "spk_1", name: "김영재", provisional: false }],
      participantCount: 1,
      decisionCount: 2,
      folderId: "fld_7",
    });
    const changed = toMeetingSummary(makeMeeting({ folder_id: "fld_3" }));
    expect(changed).toMatchObject({
      tags: [],
      participants: [],
      participantCount: 0,
      folderId: "fld_3",
    });
  });

  it("카드용 집계와 미리보기를 옮긴다", () => {
    const summary = toMeetingSummary(
      makeMeeting({
        participant_count: 4,
        decision_count: 2,
        action_count: 3,
        saved_count: 1,
        has_me: true,
        preview_decision: "출시는 5월",
        preview_action: {
          text: "초안 공유",
          assignee_name: "박수민",
          due_at: "2026-04-02",
          done: false,
        },
        preview_summary: "일정 논의",
      }),
    );
    expect(summary).toMatchObject({
      participantCount: 4,
      decisionCount: 2,
      actionCount: 3,
      savedCount: 1,
      hasMe: true,
      preview: {
        decision: "출시는 5월",
        action: {
          text: "초안 공유",
          assigneeName: "박수민",
          dueAt: "2026-04-02",
          done: false,
        },
        summary: "일정 논의",
      },
    });
  });

  it("title이 null이면 대체 제목, recorded_at이 없으면 created_at을 쓴다", () => {
    const createdAt = "2026-07-03T09:00:00.000Z";
    const summary = toMeetingSummary(
      makeMeeting({
        title: null,
        recorded_at: null,
        duration_ms: null,
        is_favorite: false,
        status: "processing",
        created_at: createdAt,
      }),
    );
    expect(summary.title).toBe("제목 없는 회의");
    expect(summary.date).toBe(expDate(createdAt));
    expect(summary.dur).toBe("00:00");
    // duration이 없으면 종료 시각은 붙지 않는다.
    expect(summary.timeRange).toBe(expRange(createdAt, null));
    expect(summary.sub).toBe(expShort(createdAt));
    expect(summary.fav).toBe(false);
    expect(summary.status).toBe("processing");
  });
});

describe("toMeetingDetail", () => {
  const detail = toMeetingDetail(makeDetail());

  it("spk를 등장 순 distinct 화자 식별에 1..n으로 부여한다", () => {
    expect(detail.attendees).toEqual([1, 2, 3]);
    expect(detail.speakers).toEqual({
      1: { id: "spk_1", name: "김영재", role: "", spk: 1, tint: 1 },
      2: { id: null, name: "화자 2", role: "", spk: 2, tint: 3 },
      3: { id: "spk_2", name: "Speaker_001", role: "", spk: 3, tint: 2 },
    });
  });

  it("색은 등장 순서가 아니라 화자 id를 따르고, 레인과 클러스터도 같은 색을 쓴다", () => {
    const tints = new Map(
      Object.values(detail.speakers).map((s) => [s.spk, s.tint]),
    );
    expect(detail.tracks.map((t) => t.tint)).toEqual(
      detail.tracks.map((t) => tints.get(t.spk)),
    );
    const known = detail.clusters.filter((c) => tints.has(c.spk));
    expect(known.length).toBeGreaterThan(0);
    expect(known.map((c) => c.tint)).toEqual(
      known.map((c) => tints.get(c.spk)),
    );
  });

  it("unverified는 미해결(speaker_id null) 또는 provisional 화자의 spk다", () => {
    expect(detail.unverified).toEqual([2, 3]);
  });

  it("발화를 order_index 순으로 정렬하고 id/시각/텍스트를 매핑한다", () => {
    expect(detail.utterances).toEqual([
      {
        id: "utt_1",
        spk: 1,
        t: "00:00",
        text: "안녕하세요",
        status: "ok",
        sources: [
          { id: "utt_1", startMs: 0, endMs: 60_000, text: "안녕하세요" },
        ],
      },
      {
        id: "utt_2",
        spk: 2,
        t: "01:00",
        text: "네 반갑습니다",
        status: "ok",
        sources: [
          {
            id: "utt_2",
            startMs: 60_000,
            endMs: 120_000,
            text: "네 반갑습니다",
          },
        ],
      },
      {
        id: "utt_3",
        spk: 3,
        t: "02:00",
        text: "시작하죠",
        status: "ok",
        sources: [
          {
            id: "utt_3",
            startMs: 120_000,
            endMs: 180_000,
            text: "시작하죠",
          },
        ],
      },
      {
        id: "utt_4",
        spk: 1,
        t: "1:00:00",
        text: "정리합니다",
        status: "ok",
        sources: [
          {
            id: "utt_4",
            startMs: 3_600_000,
            endMs: 3_720_000,
            text: "정리합니다",
          },
        ],
      },
    ]);
  });

  it("tracks는 화자별 구간을 duration_ms로 나눈 0–1 비율이다", () => {
    expect(detail.tracks).toHaveLength(3);
    const [lane1, lane2, lane3] = detail.tracks;

    expect(lane1.spk).toBe(1);
    expect(lane1.dur).toBe("03:00");
    expect(lane1.segments[0].start).toBeCloseTo(0, 5);
    expect(lane1.segments[0].end).toBeCloseTo(60_000 / 3_720_000, 5);
    expect(lane1.segments[1].start).toBeCloseTo(3_600_000 / 3_720_000, 5);
    expect(lane1.segments[1].end).toBeCloseTo(1, 5);

    expect(lane2.spk).toBe(2);
    expect(lane2.dur).toBe("01:00");
    expect(lane2.segments).toHaveLength(1);

    expect(lane3.spk).toBe(3);
    expect(lane3.dur).toBe("01:00");
  });

  it("duration_ms가 null이면 tracks는 빈 배열이다", () => {
    const noDuration = toMeetingDetail({
      ...makeDetail(),
      duration_ms: null,
    });
    expect(noDuration.tracks).toEqual([]);
    expect(noDuration.totalSeconds).toBe(0);
    expect(noDuration.dur).toBe("00:00");
  });

  it("clusters를 서버 clu_* id로 파생하고 diar_label 그룹의 spk를 붙인다", () => {
    expect(detail.clusters).toEqual([
      {
        id: "clu_1",
        diarLabel: "SPEAKER_00",
        spk: 1,
        tint: 1,
        resolvedSpeakerId: "spk_1",
        speakerName: "김영재",
        speakerStatus: "ready",
        suggestedSpeakerId: null,
        suggestedSpeakerName: null,
        suggestedSimilarity: null,
      },
      {
        id: "clu_2",
        diarLabel: "SPEAKER_01",
        spk: 2,
        tint: 3,
        resolvedSpeakerId: null,
        speakerName: null,
        speakerStatus: null,
        suggestedSpeakerId: null,
        suggestedSpeakerName: null,
        suggestedSimilarity: null,
      },
      {
        id: "clu_3",
        diarLabel: "SPEAKER_02",
        spk: 3,
        tint: 2,
        resolvedSpeakerId: "spk_2",
        speakerName: "Speaker_001",
        speakerStatus: "provisional",
        suggestedSpeakerId: null,
        suggestedSpeakerName: null,
        suggestedSimilarity: null,
      },
    ]);
  });

  it("제안 구간에 걸린 클러스터는 후보와 유사도를 함께 실어 나른다", () => {
    // 자기 화자(spk_2)를 유지한 채 후보(spk_9)를 달고 온다 — 둘은 공존한다.
    const wire = makeDetail();
    wire.clusters = wire.clusters.map((c) =>
      c.id === "clu_3"
        ? {
            ...c,
            suggested_speaker_id: "spk_9",
            suggested_speaker_name: "이수민",
            suggested_similarity: 0.71,
          }
        : c,
    );
    const banded = toMeetingDetail(wire).clusters.find(
      (c) => c.id === "clu_3",
    )!;
    expect(banded.resolvedSpeakerId).toBe("spk_2");
    expect(banded.suggestedSpeakerId).toBe("spk_9");
    expect(banded.suggestedSpeakerName).toBe("이수민");
    expect(banded.suggestedSimilarity).toBeCloseTo(0.71, 2);
  });

  it("발화가 없는 클러스터는 안정적 대체 spk를 받는다", () => {
    const wire = makeDetail();
    wire.clusters = [
      ...wire.clusters,
      {
        id: "clu_9",
        diar_label: "SPEAKER_09",
        resolved_speaker_id: null,
        speaker_name: null,
        speaker_status: null,
        suggested_speaker_id: null,
        suggested_speaker_name: null,
        suggested_similarity: null,
      },
    ];
    const withOrphan = toMeetingDetail(wire);
    const orphan = withOrphan.clusters.find((c) => c.id === "clu_9")!;
    expect(orphan.diarLabel).toBe("SPEAKER_09");
    // 발화에서 부여된 spk는 3개(1..3)이므로 대체 번호는 4.
    expect(orphan.spk).toBe(4);
    // 미해결이므로 unverified에도 포함된다.
    expect(withOrphan.unverified).toContain(4);
  });

  it("파생 불가 필드는 빈 기본값, 파일/오디오/상태는 그대로 매핑한다", () => {
    expect(detail.topics).toEqual([]);
    expect(detail.files).toEqual([{ name: "회의녹음.m4a" }]);
    expect(detail.audioUrl).toBe(`${env.apiBaseUrl}/meetings/mtg_1/audio`);
    expect(detail.totalSeconds).toBe(3_720);
    expect(detail.status).toBe("done");
    expect(detail.fav).toBe(true);
  });

  it("original_filename이 없으면 files는 빈 배열이다", () => {
    const detailNoFile = toMeetingDetail({
      ...makeDetail(),
      original_filename: null,
    });
    expect(detailNoFile.files).toEqual([]);
  });

  it("silence 발화는 utterances와 tracks에서 제거된다", () => {
    expect(detail.utterances.map((u) => u.id)).not.toContain("utt_5");
    // utt_5(SPEAKER_01, 1초)가 lane2의 막대·발화시간에 잡히지 않는다.
    const lane2 = detail.tracks.find((l) => l.spk === 2)!;
    expect(lane2.dur).toBe("01:00");
    expect(lane2.segments).toHaveLength(1);
  });

  it("transcribe_failed 발화는 카드에서 빠지지만 타임라인에는 포함된다", () => {
    const wire = makeDetail();
    wire.utterances.push(
      makeUtt({
        id: "utt_6",
        speaker_id: "spk_2",
        speaker_name: "Speaker_001",
        speaker_status: "provisional",
        diar_label: "SPEAKER_02",
        start_ms: 200_000,
        end_ms: 210_000,
        text: null,
        status: "transcribe_failed",
        order_index: 5,
      }),
    );
    const d = toMeetingDetail(wire);
    expect(d.utterances.find((u) => u.id === "utt_6")).toBeUndefined();
    // 실제 발화였으므로 타임라인 막대·발화시간에는 포함된다.
    const lane3 = d.tracks.find((l) => l.spk === 3)!;
    expect(lane3.dur).toBe("01:10");
    expect(lane3.segments).toHaveLength(2);
  });

  it("ok인데 text가 빈(whitespace-only 포함) 발화는 제거된다", () => {
    const wire = makeDetail();
    wire.utterances.push(
      makeUtt({
        id: "utt_7",
        diar_label: "SPEAKER_01",
        start_ms: 190_000,
        end_ms: 195_000,
        text: "   ",
        status: "ok",
        order_index: 6,
      }),
    );
    const d = toMeetingDetail(wire);
    expect(d.utterances.map((u) => u.id)).not.toContain("utt_7");
  });

  it("발화가 전부 silence인 화자도 참석자와 타임라인 레인에 남는다", () => {
    const wire = makeDetail();
    wire.utterances = [
      makeUtt({
        id: "a1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 60_000,
        text: "안녕하세요",
        order_index: 0,
      }),
      makeUtt({
        id: "a2",
        speaker_id: null,
        speaker_name: null,
        speaker_status: null,
        diar_label: "SPEAKER_01",
        start_ms: 60_000,
        end_ms: 70_000,
        text: null,
        status: "silence",
        order_index: 1,
      }),
    ];
    const d = toMeetingDetail(wire);
    // 화자 번호·참석자는 전체 발화(silence 포함) 기준으로 파생된다.
    expect(d.attendees).toEqual([1, 2]);
    expect(d.speakers[2].name).toBe("화자 2");
    // 레인은 남되 막대·발화시간은 0.
    const lane2 = d.tracks.find((l) => l.spk === 2)!;
    expect(lane2.dur).toBe("00:00");
    expect(lane2.segments).toEqual([]);
    // 트랜스크립트에는 나오지 않는다.
    expect(d.utterances.map((u) => u.id)).toEqual(["a1"]);
  });

  it("연속된 같은 화자의 ok 발화를 하나로 병합한다", () => {
    const wire = makeDetail();
    wire.utterances = [
      makeUtt({
        id: "b1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 60_000,
        text: "안녕하세요",
        order_index: 0,
      }),
      makeUtt({
        id: "b2",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 60_000,
        end_ms: 120_000,
        text: "반갑습니다",
        order_index: 1,
      }),
      makeUtt({
        id: "b3",
        speaker_id: null,
        speaker_name: null,
        speaker_status: null,
        diar_label: "SPEAKER_01",
        start_ms: 120_000,
        end_ms: 180_000,
        text: "네",
        order_index: 2,
      }),
    ];
    const d = toMeetingDetail(wire);
    expect(d.utterances).toEqual([
      {
        id: "b1",
        spk: 1,
        t: "00:00",
        text: "안녕하세요 반갑습니다",
        status: "ok",
        sources: [
          { id: "b1", startMs: 0, endMs: 60_000, text: "안녕하세요" },
          { id: "b2", startMs: 60_000, endMs: 120_000, text: "반갑습니다" },
        ],
      },
      {
        id: "b3",
        spk: 2,
        t: "02:00",
        text: "네",
        status: "ok",
        sources: [{ id: "b3", startMs: 120_000, endMs: 180_000, text: "네" }],
      },
    ]);
  });

  it("transcribe_failed를 사이에 두고 떨어진 같은 화자 발화는 병합된다", () => {
    const wire = makeDetail();
    wire.utterances = [
      makeUtt({
        id: "c1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 10_000,
        text: "앞",
        order_index: 0,
      }),
      makeUtt({
        id: "c2",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 10_000,
        end_ms: 20_000,
        text: null,
        status: "transcribe_failed",
        order_index: 1,
      }),
      makeUtt({
        id: "c3",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 20_000,
        end_ms: 30_000,
        text: "뒤",
        order_index: 2,
      }),
    ];
    const d = toMeetingDetail(wire);
    expect(
      d.utterances.map((u) => ({ id: u.id, text: u.text, status: u.status })),
    ).toEqual([{ id: "c1", text: "앞 뒤", status: "ok" }]);
    expect(d.utterances[0].sources).toEqual([
      { id: "c1", startMs: 0, endMs: 10_000, text: "앞" },
      { id: "c3", startMs: 20_000, endMs: 30_000, text: "뒤" },
    ]);
  });

  it("silence를 사이에 두고 떨어진 같은 화자 발화도 병합된다", () => {
    const wire = makeDetail();
    wire.utterances = [
      makeUtt({
        id: "d1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 10_000,
        text: "앞",
        order_index: 0,
      }),
      makeUtt({
        id: "d2",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 10_000,
        end_ms: 20_000,
        text: null,
        status: "silence",
        order_index: 1,
      }),
      makeUtt({
        id: "d3",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 20_000,
        end_ms: 30_000,
        text: "뒤",
        order_index: 2,
      }),
    ];
    const d = toMeetingDetail(wire);
    expect(d.utterances).toHaveLength(1);
    expect(d.utterances[0].text).toBe("앞 뒤");
    expect(d.utterances[0].sources.map((s) => s.id)).toEqual(["d1", "d3"]);
  });

  it("tracks 막대와 spokenMs는 병합과 무관하게 발화 단위 그대로다", () => {
    const wire = makeDetail();
    wire.utterances = [
      makeUtt({
        id: "b1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 60_000,
        text: "안녕하세요",
        order_index: 0,
      }),
      makeUtt({
        id: "b2",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 60_000,
        end_ms: 120_000,
        text: "반갑습니다",
        order_index: 1,
      }),
    ];
    const d = toMeetingDetail(wire);
    // 목록은 1개 블록으로 병합되지만 타임라인 막대는 발화 2개 그대로.
    expect(d.utterances).toHaveLength(1);
    const lane1 = d.tracks.find((l) => l.spk === 1)!;
    expect(lane1.segments).toHaveLength(2);
    expect(lane1.dur).toBe("02:00");
  });

  it("병합 블록이 400자 상한을 넘으면 발화 경계에서 분할된다", () => {
    const long = (ch: string) => ch.repeat(300);
    const wire = makeDetail();
    wire.utterances = [
      makeUtt({
        id: "e1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 60_000,
        text: long("가"),
        order_index: 0,
      }),
      makeUtt({
        id: "e2",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 60_000,
        end_ms: 120_000,
        text: long("나"),
        order_index: 1,
      }),
      makeUtt({
        id: "e3",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 120_000,
        end_ms: 180_000,
        text: long("다"),
        order_index: 2,
      }),
    ];
    const d = toMeetingDetail(wire);
    // e1(300자)에 e2를 붙일 때는 상한(400) 미만이라 병합(601자),
    // e3을 붙일 때는 601 >= 400이라 새 블록.
    expect(d.utterances).toHaveLength(2);
    expect(d.utterances[0].text).toBe(`${long("가")} ${long("나")}`);
    expect(d.utterances[0].sources.map((s) => s.id)).toEqual(["e1", "e2"]);
    // 분할된 블록도 불변식을 지킨다: id는 첫 source, t는 첫 source의 시각.
    expect(d.utterances[1]).toEqual({
      id: "e3",
      spk: 1,
      t: "02:00",
      text: long("다"),
      status: "ok",
      sources: [
        { id: "e3", startMs: 120_000, endMs: 180_000, text: long("다") },
      ],
    });
  });

  it("400자를 넘는 단일 발화는 쪼개지지 않고 한 블록으로 유지된다", () => {
    const wire = makeDetail();
    wire.utterances = [
      makeUtt({
        id: "f1",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 0,
        end_ms: 60_000,
        text: "가".repeat(500),
        order_index: 0,
      }),
      makeUtt({
        id: "f2",
        speaker_id: "spk_1",
        speaker_name: "김영재",
        speaker_status: "ready",
        diar_label: "SPEAKER_00",
        start_ms: 60_000,
        end_ms: 120_000,
        text: "뒤",
        order_index: 1,
      }),
    ];
    const d = toMeetingDetail(wire);
    // f1은 단독으로 이미 상한 초과 → f2는 병합되지 않고 새 블록.
    expect(d.utterances.map((u) => u.text)).toEqual(["가".repeat(500), "뒤"]);
    expect(d.utterances[0].sources).toEqual([
      { id: "f1", startMs: 0, endMs: 60_000, text: "가".repeat(500) },
    ]);
    expect(d.utterances[1].sources).toEqual([
      { id: "f2", startMs: 60_000, endMs: 120_000, text: "뒤" },
    ]);
  });
});

describe("toMeetingDetail — 요약", () => {
  it("summary가 없으면 빈 주제/단락과 null 상태로 매핑한다", () => {
    const detail = toMeetingDetail({
      ...makeMeeting(),
      tags: [],
      tag_suggestions: [],
      utterances: [],
      clusters: [],
      summary: null,
    });
    expect(detail.topics).toEqual([]);
    expect(detail.segments).toEqual([]);
    expect(detail.summaryStatus).toBeNull();
  });

  it("주제를 문자열 배열 그대로 옮긴다", () => {
    const detail = toMeetingDetail({
      ...makeMeeting(),
      tags: [],
      tag_suggestions: [],
      utterances: [],
      clusters: [],
      summary: {
        status: "done",
        topics: ["파이프라인 실행 순서"],
        segments: [],
        error: null,
      },
    });
    expect(detail.topics).toEqual(["파이프라인 실행 순서"]);
    expect(detail.summaryStatus).toBe("done");
  });

  it("단락을 시각 표기와 함께 뷰 형태로 옮긴다", () => {
    const detail = toMeetingDetail({
      ...makeMeeting(),
      tags: [],
      tag_suggestions: [],
      utterances: [],
      clusters: [],
      summary: {
        status: "done",
        topics: [],
        segments: [
          {
            start_utterance_id: "utt_1",
            end_utterance_id: "utt_9",
            start_ms: 67_000,
            end_ms: 130_000,
            title: "티켓 등록 수정",
            bullets: ["공유를 해드릴 것임"],
          },
        ],
        error: null,
      },
    });
    expect(detail.segments).toEqual([
      {
        id: "utt_1",
        startUtteranceId: "utt_1",
        t: "01:07",
        title: "티켓 등록 수정",
        bullets: ["공유를 해드릴 것임"],
      },
    ]);
  });
});

describe("toMeetingDetail — captureError", () => {
  it("capture_error를 그대로 옮긴다 — done이 된 뒤에도 남아야 하는 캡처 이력이다", () => {
    const detail = toMeetingDetail({
      ...makeDetail(),
      capture_error: {
        code: "producer_abandoned",
        message: "the browser stopped sending audio",
      },
    });
    expect(detail.captureError).toEqual({
      code: "producer_abandoned",
      message: "the browser stopped sending audio",
    });
  });

  it("capture_error가 null이면 null이다", () => {
    const detail = toMeetingDetail(makeDetail());
    expect(detail.captureError).toBeNull();
  });

  it("상세의 태그와 추천 태그를 옮긴다", () => {
    const detail = toMeetingDetail({
      ...makeDetail(),
      tags: [{ id: "tag_1", name: "출시" }],
      tag_suggestions: ["예산"],
    });
    expect(detail.tags).toEqual([{ id: "tag_1", name: "출시" }]);
    expect(detail.tagSuggestions).toEqual(["예산"]);
  });
});

describe("mapMeetingLenses", () => {
  const SPEAKERS = {
    1: { id: "spk_1", name: "김영재", role: "", spk: 1, tint: 1 },
    2: { id: "spk_2", name: "박민수", role: "", spk: 2, tint: 2 },
  };

  function wireItem(over: Partial<LensWireItem> = {}): LensWireItem {
    return {
      id: "lns_1",
      meeting_id: "mtg_1",
      kind: "action",
      text: "실행 로그 작성",
      source: "ai",
      assignee_speaker_id: null,
      due_at: null,
      evidence: [
        {
          relation: "primary",
          utterance: { id: "utt_1", start_ms: 0, text: "", speaker_name: null },
        },
      ],
      ...over,
    } as LensWireItem;
  }

  it("kind별로 묶는다", () => {
    const result = mapMeetingLenses(
      [
        wireItem(),
        wireItem({ id: "lns_2", kind: "decision", text: "v2로 한정" }),
      ],
      SPEAKERS,
    );
    expect(result.action?.map((i) => i.text)).toEqual(["실행 로그 작성"]);
    expect(result.decision?.map((i) => i.text)).toEqual(["v2로 한정"]);
  });

  it("담당 화자 id를 화자 틴트 번호로 바꾼다", () => {
    const result = mapMeetingLenses(
      [wireItem({ assignee_speaker_id: "spk_2" })],
      SPEAKERS,
    );
    expect(result.action?.[0].who).toBe(2);
  });

  it("모르는 담당 화자는 who를 비운다", () => {
    const result = mapMeetingLenses(
      [wireItem({ assignee_speaker_id: "spk_99" })],
      SPEAKERS,
    );
    expect(result.action?.[0].who).toBeUndefined();
  });

  it("primary 근거의 발화 id를 ev에 담는다", () => {
    const result = mapMeetingLenses([wireItem()], SPEAKERS);
    expect(result.action?.[0].ev).toBe("utt_1");
  });

  it("근거가 사라진 AI 항목은 source를 hint로 낮춘다", () => {
    const result = mapMeetingLenses([wireItem({ evidence: [] })], SPEAKERS);
    expect(result.action?.[0].source).toBe("hint");
    expect(result.action?.[0].ev).toBe("");
  });

  it("completion_status가 done이면 done을 true로 이어받는다", () => {
    const result = mapMeetingLenses(
      [wireItem({ completion_status: "done" })],
      SPEAKERS,
    );
    expect(result.action?.[0].done).toBe(true);
  });

  it("completion_status가 open이면 done을 false로 이어받는다", () => {
    const result = mapMeetingLenses(
      [wireItem({ completion_status: "open" })],
      SPEAKERS,
    );
    expect(result.action?.[0].done).toBe(false);
  });
});
