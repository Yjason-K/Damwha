// "live-recording 설계"는 docs/superpowers/specs/2026-09-05-live-recording-design.md,
// "browser-capture 설계"는 docs/superpowers/specs/2026-09-05-live-recording-browser-capture-design.md,
// "capture-hardening 설계"는 docs/superpowers/specs/2026-09-07-live-recording-capture-hardening-design.md.
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";

import { apiClient } from "@/shared/api/client";

import { recentMeetings } from "../lib/recent-meetings";

import {
  LiveUploadRejected,
  type PostResult,
  type RecorderFailure,
} from "../lib/live-recorder";
import type {
  LiveUtterance,
  MeetingStatus,
  MeetingSummary,
} from "../model/types";
import { formatClock, toMeetingSummary } from "./mappers";
import { shareKeys } from "@/features/share/api/share";
import { noteQueryKey } from "./notes";
import type {
  LiveStartRequest,
  LiveStopResponse,
  WireLiveResponse,
  WireLiveUtterance,
  WireMeeting,
} from "./types";

/**
 * 라이브 세션 데이터 레이어 (live-recording 설계 §7.1). 상세 캐시(["meeting", id])와 분리한 이유는
 * 메모와 같다 — 1초마다 상세를 갈아 끼우면 그 캐시를 구독하는 화면 전체가 리렌더된다.
 */

export const liveQueryKey = (id: string) => ["live-utterances", id] as const;

/**
 * 회의가 통째로 사라졌을 때(삭제, 라이브 종료 discard) 그 회의에 딸린 캐시를
 * 지운다 — 남은 캐시는 낡은 화면과 404 폴링 루프로 이어진다.
 */
export function removeMeetingCaches(queryClient: QueryClient, id: string) {
  queryClient.removeQueries({ queryKey: ["meeting", id] });
  queryClient.removeQueries({ queryKey: ["meeting-status", id] });
  queryClient.removeQueries({ queryKey: ["meeting-lenses", id] });
  queryClient.removeQueries({ queryKey: noteQueryKey(id) });
  queryClient.removeQueries({ queryKey: liveQueryKey(id) });
  queryClient.removeQueries({ queryKey: shareKeys.meeting(id) });
  recentMeetings.remove(id);
}

export type LiveState = {
  status: MeetingStatus;
  stage: string | null;
  heartbeatAt: string | null;
  /** 종료 요청 시각. non-null이면 봉인 완료 — 워커가 마무리하는 중이다. */
  stopRequestedAt: string | null;
  items: LiveUtterance[];
};

function toLiveUtterance(w: WireLiveUtterance): LiveUtterance {
  return {
    id: w.id,
    seq: w.seq,
    t: formatClock(w.start_ms),
    startMs: w.start_ms,
    text: w.text,
    speakerName: w.speaker_name,
    similarity: w.similarity,
  };
}

/** failed는 한 번만 읽는다(보존된 미리보기). */
function intervalFor(status: MeetingStatus | undefined): number | false {
  if (status === "recording") return 1000;
  if (status === "uploaded" || status === "processing") return 3000;
  return false;
}

/** 탭이 뒤로 가면 TanStack Query 기본대로 멈췄다가 복귀 시 `after` 커서로 따라잡는다. */
export function useLiveUtterances(
  id: string | undefined,
  status: MeetingStatus | undefined,
): UseQueryResult<LiveState> {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: liveQueryKey(id ?? ""),
    enabled: !!id && status !== undefined && status !== "done",
    queryFn: async () => {
      const prev = queryClient.getQueryData<LiveState>(liveQueryKey(id ?? ""));
      const last = prev?.items.length
        ? prev.items[prev.items.length - 1].seq
        : undefined;
      const { data } = await apiClient.get<WireLiveResponse>(
        `/meetings/${id}/live`,
        { params: last === undefined ? undefined : { after: last } },
      );
      const fresh = data.items.map(toLiveUtterance);
      return {
        status: data.status,
        stage: data.stage,
        heartbeatAt: data.heartbeat_at,
        stopRequestedAt: data.stop_requested_at ?? null,
        items: last === undefined ? fresh : [...(prev?.items ?? []), ...fresh],
      };
    },
    refetchInterval: () => intervalFor(status),
  });
}

export async function postLiveStart(
  vars: LiveStartRequest,
): Promise<MeetingSummary> {
  const { data } = await apiClient.post<WireMeeting>("/meetings/live", vars);
  return toMeetingSummary(data);
}

export function useStartLive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postLiveStart,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["meetings"] });
    },
  });
}

const LIVE_BINARY_HEADERS = { "Content-Type": "application/octet-stream" };

/**
 * 한 요청의 상한 (capture-hardening 설계 §7). 응답 없는 소켓 하나가 in-flight 슬롯을 영원히 물고 있으면
 * 큐는 60초 상한까지 부풀고, 정상 stop의 drain은 끝날 수가 없다 — 각 시도를 잘라 내야
 * 재전송 루프가 돈다. axios는 signal이 abort되면 요청을 취소하고 reject하므로,
 * 레코더 입장에선 여느 네트워크 실패와 같은 모양(같은 청크 재전송)이 된다.
 */
const REQUEST_TIMEOUT_MS = 10_000;

type LiveBoundaryResponse = {
  expected_offset?: number;
  code?: string;
};

const SERVER_SEALS = ["sealed", "duration_limit"] as const;

/**
 * 종단 상태의 409(회의가 더는 recording이 아님, io_error)는 오프셋을 싣지 않는다. 그 값을
 * 그대로 받으면 this.offset = undefined → "X-Audio-Offset: undefined" → 400 → 무한 재시도 →
 * 60초 뒤 엉뚱한 이름(buffer_overflow)으로 죽고, stop마저 undefined 오프셋을 실어 봉인이 안 된다.
 */
function toPostResult(
  status: number,
  data: LiveBoundaryResponse | undefined,
): PostResult {
  if (typeof data?.expected_offset !== "number") {
    throw new LiveUploadRejected(
      "live chunk rejected without an expected_offset",
    );
  }
  const seal = SERVER_SEALS.find((c) => c === data.code);
  return {
    status: status === 200 ? 200 : 409,
    expected: data.expected_offset,
    ...(seal ? { code: seal } : {}),
  };
}

/**
 * 409의 expected_offset이 잃어버린 ACK 뒤 재동기화의 근거라, 청크와 stop은 409를
 * ApiError로 reject하지 않고 validateStatus로 정상 응답에 넣어 PostResult로 읽는다.
 */
export async function postLiveChunk(
  id: string,
  offset: number,
  body: Uint8Array,
  elapsedMs: number,
): Promise<PostResult> {
  const res = await apiClient.post<LiveBoundaryResponse>(
    `/meetings/${id}/live/audio`,
    body,
    {
      headers: {
        ...LIVE_BINARY_HEADERS,
        "X-Audio-Offset": String(offset),
        "X-Capture-Elapsed": String(elapsedMs),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      validateStatus: (s) => s === 200 || s === 409,
    },
  );
  return toPostResult(res.status, res.data);
}

/**
 * stop도 서버의 확정 경계로 판정된다: ACK 유실로 서버 경계가 우리보다 앞서 있으면
 * 409 missing_chunk가 그 경계를 싣고 오고, 레코더는 거기서 빈 stop을 재시도한다 (capture-hardening 설계 §7).
 * 옛 구현처럼 409를 그냥 던지면 그 경계가 사라져 세션이 영영 봉인되지 못한다.
 *
 * outcome을 onStopped로 따로 넘기는 것은 LiveRecorder가 그 값을 보지 않아서다 —
 * discarded는 회의가 통째로 사라진 것이라 캐시 정리·네비게이션이 달라야 한다.
 */
export async function postLiveStop(
  id: string,
  offset: number,
  final: number,
  body: Uint8Array,
  elapsedMs: number,
  failure: RecorderFailure | null,
  onStopped?: (res: LiveStopResponse) => void,
): Promise<PostResult> {
  const res = await apiClient.post<LiveStopResponse & LiveBoundaryResponse>(
    `/meetings/${id}/live/stop`,
    body,
    {
      headers: {
        ...LIVE_BINARY_HEADERS,
        "X-Audio-Offset": String(offset),
        "X-Final-Offset": String(final),
        "X-Capture-Elapsed": String(elapsedMs),
        ...(failure ? { "X-Capture-Error": failure } : {}),
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      validateStatus: (s) => s === 200 || s === 409,
    },
  );
  if (res.status === 409) return toPostResult(409, res.data);
  onStopped?.(res.data);
  return { status: 200, expected: final };
}

/**
 * 녹음 종료. 실제 POST는 이 훅이 만들지 않는다 — 종료는 브라우저 레코더가 워크릿을
 * 멈추고 버퍼를 비운 뒤 꼬리를 실어 보내야 하므로(browser-capture 설계 §5.4), 호출자가 그 절차
 * 전체(보통 LiveRecorder.stop())를 stop으로 넘긴다.
 */
export function useStopLive() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      id: string;
      stop: () => Promise<LiveStopResponse | null>;
    }) => vars.stop(),
    onSuccess: (data, vars) => {
      if (!data) return;
      if (data.outcome === "discarded") {
        removeMeetingCaches(queryClient, vars.id);
      } else {
        queryClient.invalidateQueries({ queryKey: ["meeting", vars.id] });
        queryClient.invalidateQueries({
          queryKey: ["meeting-status", vars.id],
        });
      }
      queryClient.invalidateQueries({ queryKey: ["meetings"] });
    },
  });
}
