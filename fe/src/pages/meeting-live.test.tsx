import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { routes } from "@/app/router";
import { apiClient } from "@/shared/api/client";
import type {
  MeetingStages,
  MeetingStatusResponse,
  WireLiveResponse,
  WireMeeting,
  WireMeetingDetail,
  WireUtterance,
} from "@/features/meeting/api/types";
import {
  makeWireMeeting,
  makeWireMeetingListRow,
} from "@/features/meeting/api/wire-fixtures";
import {
  beginLiveCapture,
  clearLiveCapture,
  getLiveRecorder,
  prepareLiveRecorder,
  reserveLiveStart,
} from "@/features/meeting/lib/live-session";
import { SR } from "@/features/meeting/lib/pcm-convert";

// 녹음 중 렌더 예외 재현(#98) — 켜면 라이브 전사가 렌더 중 던진다.
const boom = vi.hoisted(() => ({ on: false }));
// 시작 흐름(`startLiveRecording`)을 흉내 내는 테스트가 잡은 예약 — 실패해도 afterEach가 푼다.
let releaseStart: (() => void) | null = null;
vi.mock("@/features/meeting/ui/live-transcript", async (importOriginal) => {
  const { createElement } = await import("react");
  const m =
    await importOriginal<
      typeof import("@/features/meeting/ui/live-transcript")
    >();
  return {
    ...m,
    LiveTranscript: (props: Parameters<typeof m.LiveTranscript>[0]) => {
      if (boom.on) throw new Error("render boom");
      return createElement(m.LiveTranscript, props);
    },
  };
});

const meeting = (o: Partial<WireMeeting>): WireMeeting =>
  makeWireMeeting({
    title: "지금 회의",
    audio_key: "meetings/m1/original.wav",
    recorded_at: "2026-09-05T10:00:00.000Z",
    status: "recording",
    current_job_id: "job_1",
    processing_version: 0,
    created_at: "2026-09-05T10:00:00.000Z",
    ...o,
  });

const utt = (o: Partial<WireUtterance>): WireUtterance => ({
  id: "u0",
  meeting_id: "m1",
  speaker_id: null,
  diar_label: "SPEAKER_00",
  start_ms: 0,
  end_ms: 0,
  text: "",
  confidence: null,
  status: "ok",
  transcript_error: null,
  order_index: 0,
  processing_version: 0,
  job_id: null,
  speaker_name: null,
  speaker_status: null,
  ...o,
});

let current: WireMeeting = meeting({});
let live: WireLiveResponse = {
  status: "recording",
  stage: "capture",
  heartbeat_at: new Date().toISOString(),
  stop_requested_at: null,
  items: [],
};
// 실제 전사(발화)가 있는 회의를 그리는 케이스(우선순위 테스트)만 채운다 — 기본은 빈 배열.
let currentUtterances: WireUtterance[] = [];

/** be meeting-stages.ts toStages와 같은 값(후속 행 없음). */
function toStagesForTest(status: WireMeeting["status"]): MeetingStages {
  const process = (
    {
      recording: "pending",
      uploaded: "queued",
      processing: "running",
      done: "done",
      failed: "failed",
    } as const
  )[status];
  const ended = process === "done" || process === "failed";
  return {
    process,
    summary: ended ? "skipped" : "pending",
    lens: ended ? "skipped" : "pending",
  };
}

function getResponse(url: string) {
  if (url === "/meetings")
    return Promise.resolve({ data: [makeWireMeetingListRow(current)] });
  if (url === "/settings/processing")
    return Promise.resolve({
      data: {
        preset: "standard",
        preset_revision: "2026-08-12.3",
        language: "ko",
        whisper_model: "large-v3-turbo",
        devices: { diarization: "gpu", stt: "gpu" },
        summary_model: "mlx-community/Qwen3.5-9B-8bit",
      },
    });
  if (url === "/lenses/extraction-status")
    return Promise.resolve({ data: { running: 0, failed: [] } });
  if (url === "/meetings/m1/lenses")
    return Promise.resolve({ data: { items: [], extraction_status: null } });
  if (url === "/meetings/m1/note")
    return Promise.resolve({ data: { note: null } });
  // ResolveDialog(회의 전사 패널 안의 다이얼로그)가 마운트 시 useSpeakers()를
  // 호출해 /speakers를 조회한다 — 실패 회의 케이스도 TranscriptPane을 그리므로
  // 이 라우트가 없으면 unhandled-route 에러로 테스트가 무관한 이유로 깨진다.
  if (url === "/speakers") return Promise.resolve({ data: [] });
  if (url === "/meetings/m1/status")
    return Promise.resolve({
      data: {
        status: current.status,
        stage: live.stage,
        progress: 0,
        error: current.error,
        summary: null,
        lens_extraction: null,
        search_index: null,
        retry: null,
        stages: toStagesForTest(current.status),
      } satisfies MeetingStatusResponse,
    });
  if (url === "/meetings/m1/live") return Promise.resolve({ data: live });
  if (url === "/meetings/m1") {
    const detail: WireMeetingDetail = {
      ...current,
      tags: [],
      tag_suggestions: [],
      utterances: currentUtterances,
      clusters: [],
      summary: null,
    };
    return Promise.resolve({ data: detail });
  }
  return Promise.reject(new Error(`unhandled GET ${url}`));
}

beforeEach(() => {
  current = meeting({});
  live = {
    status: "recording",
    stage: "capture",
    heartbeat_at: new Date().toISOString(),
    stop_requested_at: null,
    items: [],
  };
  currentUtterances = [];
  getSpy = vi
    .spyOn(apiClient, "get")
    .mockImplementation((url: string) => getResponse(url) as never);
});
afterEach(() => {
  boom.on = false;
  releaseStart?.();
  releaseStart = null;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearLiveCapture("m1");
  Reflect.deleteProperty(navigator, "mediaDevices");
});

/**
 * "종료" 버튼이 이제 recorder.stop()을 거치므로, 실제로 시작된 레코더를 이 탭에
 * 등록해 둬야 그 경로를 태운다. AudioContext/AudioWorkletNode는 jsdom에 없어
 * 최소한으로 흉내만 낸다 — 오디오가 실제로 흐르는지는 lib/live-recorder.test.ts가
 * 이미 덮는다; 여기서 보는 것은 "종료 클릭 → recorder.stop() → 올바른 헤더/바디로
 * POST"라는 배선이다.
 */
async function stubMicAndStartRecorder(
  meetingId: string,
  { holdBegin = false }: { holdBegin?: boolean } = {},
) {
  const track = new EventTarget();
  const stream = {
    getTracks: () => [{ stop: vi.fn() }],
    getAudioTracks: () => [track],
  };
  const getUserMedia = vi.fn().mockResolvedValue(stream);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  // Worklet은 ready/begun/flushed ACK로만 말한다 (설계 §7) — 이 스텁이 그 셋을 답한다.
  const port = {
    onmessage: null as ((e: MessageEvent<unknown>) => void) | null,
    postMessage(message: { type: string }) {
      // holdBegin이면 begun ACK를 테스트가 직접 보낸다 — 시작이 덜 끝난 구간을 만든다.
      if (message.type === "begin" && !holdBegin) emit({ type: "begun" });
      if (message.type === "flush") emit({ type: "flushed" });
    },
  };
  const emit = (event: unknown) =>
    port.onmessage?.({ data: event } as MessageEvent<unknown>);
  class FakeAudioContext {
    sampleRate = SR;
    destination = {};
    audioWorklet = { addModule: vi.fn().mockResolvedValue(undefined) };
    createMediaStreamSource = vi.fn().mockReturnValue({ connect: vi.fn() });
    createGain = vi
      .fn()
      .mockReturnValue({ gain: { value: 1 }, connect: vi.fn() });
    close = vi.fn().mockResolvedValue(undefined);
    resume = vi.fn(async () => emit({ type: "ready" }));
  }
  class FakeAudioWorkletNode {
    port = port;
    connect = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", FakeAudioWorkletNode);
  // 준비가 끝난 뒤에야 회의에 붙인다 (설계 §6) — 화면은 그 결과인 활성 캡처만 본다.
  const capture = await prepareLiveRecorder();
  const begun = beginLiveCapture(capture, meetingId);
  if (!holdBegin) await begun;
  // 레코더는 끊긴 뒤 마이크를 다시 연다 — 남은 입력이 없어야 실패로 멈춘다.
  const endDevice = () => {
    getUserMedia.mockRejectedValue(new Error("no input device"));
    track.dispatchEvent(new Event("ended"));
  };
  return { ...capture, emit, begun, endDevice };
}

let getSpy: { mock: { calls: unknown[][] } };
const statusCalls = () =>
  getSpy.mock.calls.filter((c) => c[0] === "/meetings/m1/status").length;

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

test("녹음 중인 회의는 라이브 배너와 라이브 전사를 그리고 플레이바는 없다", async () => {
  live.items = [
    {
      id: "lut_1",
      seq: 0,
      start_ms: 0,
      end_ms: 800,
      text: "첫 발화예요",
      speaker_id: "sp_1",
      speaker_name: "영재",
      similarity: 0.82,
    },
  ];
  renderAt("/meetings/m1");
  expect(await screen.findByText("첫 발화예요")).toBeInTheDocument();
  expect(screen.getByRole("status", { name: /녹음/ })).toHaveTextContent(
    "녹음 중",
  );
  expect(screen.getByRole("button", { name: "종료" })).toBeInTheDocument();
  expect(screen.queryByRole("slider")).toBeNull();
  expect(
    screen.getByText("녹음이 끝나면 요약과 할 일·결정·약속을 정리해요"),
  ).toBeInTheDocument();
});

// #327: 워커가 세션을 집기 전(stage null)에도 이 탭의 마이크는 이미 돌고 있다. 예전에는 그동안
// "작업 처리기를 기다리는 중"만 보여 녹음이 시작되지 않은 것처럼 읽혔다.
test("이 탭이 녹음을 시작했으면 워커가 붙기 전에도 녹음 중과 캡처부터의 경과 시간을 보여준다", async () => {
  // recorded_at에서 세면 10분대가 나온다 — 방금 시작한 캡처의 시계와 갈린다.
  current = meeting({
    recorded_at: new Date(Date.now() - 10 * 60_000).toISOString(),
  });
  live = { ...live, stage: null, heartbeat_at: null };
  await stubMicAndStartRecorder("m1");
  renderAt("/meetings/m1");

  const banner = await screen.findByRole("status", { name: "녹음 상태" });
  await waitFor(() => expect(banner).toHaveTextContent("녹음 중"));
  expect(banner).toHaveTextContent(/00:0\d/);
  expect(banner).toHaveTextContent("실시간 자막을 준비하고 있어요");
  expect(within(banner).getByRole("button", { name: "종료" })).toBeEnabled();
});

// 회의에 붙은 캡처가 있다는 것만으로는 녹음이 아니다 — Worklet의 begun ACK 전에는 한 샘플도
// 잡히지 않는다.
test("시작 ACK 전에는 녹음 중으로 보이지 않다가 ACK가 오면 녹음 중이 된다", async () => {
  live = { ...live, stage: null, heartbeat_at: null };
  releaseStart = reserveLiveStart();
  const capture = await stubMicAndStartRecorder("m1", { holdBegin: true });
  renderAt("/meetings/m1");

  const banner = await screen.findByRole("status", { name: "녹음 상태" });
  // 화면이 이 탭의 레코더를 구독하는 효과까지 끝난 뒤에 본다.
  await act(async () => {});
  expect(banner).toHaveTextContent("작업 처리기를 기다리는 중");
  expect(banner).not.toHaveTextContent("녹음 중");

  await act(async () => {
    capture.emit({ type: "begun" });
    await capture.begun;
    releaseStart?.();
    releaseStart = null;
  });
  await waitFor(() => expect(banner).toHaveTextContent("녹음 중"));
});

test("종료를 누르면 recorder.stop()을 거쳐 오프셋·꼬리를 실은 stop을 보낸다", async () => {
  await stubMicAndStartRecorder("m1");
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
  } as never);
  renderAt("/meetings/m1");
  const btn = await screen.findByRole("button", { name: "종료" });
  btn.click();
  // 실제 마이크가 없어 청크는 하나도 안 쌓였으므로(오프셋 0) 꼬리는 빈 바디다 — 이
  // 테스트가 보는 것은 "예전처럼 몸통 없이 부르지 않는다"는 배선이다(설계 §5.4).
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/meetings/m1/live/stop",
      expect.any(Uint8Array),
      expect.objectContaining({
        headers: expect.objectContaining({
          "Content-Type": "application/octet-stream",
          "X-Audio-Offset": "0",
          "X-Final-Offset": "0",
        }),
      }),
    ),
  );
});

test("종료 응답 유실 뒤 미확인 409가 와도 다시 종료하면 꼬리를 재전송한다", async () => {
  const capture = await stubMicAndStartRecorder("m1");
  let stopCalls = 0;
  const post = vi.spyOn(apiClient, "post").mockImplementation(async (url) => {
    if (url === "/meetings/m1/live/audio") {
      return { status: 200, data: { expected_offset: 32768 } };
    }
    stopCalls++;
    if (stopCalls === 1) throw new Error("response lost");
    if (stopCalls === 2) {
      return {
        status: 409,
        data: { code: "missing_chunk", expected_offset: 32768 },
      };
    }
    return {
      status: 200,
      data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
    };
  });
  capture.recorder.enqueue(new Uint8Array(32768));
  await capture.recorder.drain();
  capture.emit({ type: "pcm", pcm: new Int16Array([1, 2, 3]).buffer });
  renderAt("/meetings/m1");
  const button = await screen.findByRole("button", { name: "종료" });

  await act(async () => {
    fireEvent.click(button);
  });
  expect(stopCalls).toBe(1);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "종료" }));
  });
  expect(stopCalls).toBe(2);
  expect(capture.stopOutcome.current).toBeNull();
  expect(getLiveRecorder("m1")?.recorder).toBe(capture.recorder);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "종료" }));
  });

  expect(stopCalls).toBe(3);
  const stops = post.mock.calls.filter(
    ([url]) => url === "/meetings/m1/live/stop",
  );
  for (const [, body, config] of stops) {
    expect(body).toEqual(new Uint8Array([1, 0, 2, 0, 3, 0]));
    expect(config?.headers).toMatchObject({
      "X-Audio-Offset": "32768",
      "X-Final-Offset": "32774",
    });
  }
  expect(capture.stopOutcome.current?.outcome).toBe("stopping");
  expect(getLiveRecorder("m1")).toBeUndefined();
});

test("이 탭에서 시작하지 않은 녹음은 종료 대신 안내만 한다 — 오프셋을 몰라 꼬리를 보낼 수 없다", async () => {
  const post = vi.spyOn(apiClient, "post");
  renderAt("/meetings/m1");
  const btn = await screen.findByRole("button", { name: "종료" });
  btn.click();
  // 새로고침 등으로 이 탭에 레코더가 없으면 마지막으로 받아준 오프셋을 아무도 모른다
  // — 예전처럼 몸통 없이 stop을 부르면 400이고, cancel로 대체하면 이미 녹음된 내용을
  // 파괴적으로 버린다. 그래서 여기선 네트워크를 아예 부르지 않는다(안내는 토스트 —
  // 이 테스트는 실제 앱 Toaster를 마운트하지 않는 스텁 라우터라 문구까지는 보지 않는다).
  await new Promise((r) => setTimeout(r, 0));
  expect(post).not.toHaveBeenCalledWith(
    "/meetings/m1/live/stop",
    expect.anything(),
    expect.anything(),
  );
  expect(post).not.toHaveBeenCalledWith("/meetings/m1/cancel");
});

test("실패한 회의에 라이브 행이 남아 있으면 읽기 전용 미리보기를 그린다", async () => {
  current = meeting({
    status: "failed",
    error: { code: "stale_worker", message: "worker lost" },
  });
  live = {
    status: "failed",
    stage: "capture",
    heartbeat_at: null,
    stop_requested_at: null,
    items: [
      {
        id: "lut_1",
        seq: 0,
        start_ms: 0,
        end_ms: 800,
        text: "남은 발화",
        speaker_id: null,
        speaker_name: null,
        similarity: null,
      },
    ],
  };
  renderAt("/meetings/m1");
  expect(await screen.findByText("남은 발화")).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("처리에 실패했어요");
  fireEvent.keyDown(screen.getByRole("button", { name: "더보기" }), {
    key: "Enter",
  });
  expect(
    screen.getByRole("menuitem", { name: "회의 재처리" }),
  ).toBeInTheDocument();
});

test("마이크를 못 연 실패는 권한 안내를 보여주고 재처리 버튼을 숨긴다", async () => {
  current = meeting({
    status: "failed",
    error: { code: "audio_device_failed", message: "no mic" },
  });
  live = {
    status: "failed",
    stage: null,
    heartbeat_at: null,
    stop_requested_at: null,
    items: [],
  };
  renderAt("/meetings/m1");
  const alert = await screen.findByRole("alert");
  expect(within(alert).getByText("마이크를 열지 못했어요")).toBeInTheDocument();
  fireEvent.keyDown(screen.getByRole("button", { name: "더보기" }), {
    key: "Enter",
  });
  expect(screen.queryByRole("menuitem", { name: "회의 재처리" })).toBeNull();
});

// 리뷰 회귀 1: '종료' 뒤 done이 되기 전(uploaded/processing)에도 실제 전사가
// 아직 없으므로 라이브 미리보기가 이어져야 한다 — status==="failed"로만
// 좁혀져 있던 예전 배선에서는 이 케이스가 빈 화면이었다.
test("처리 중인 회의는 실제 전사가 없으면 라이브 미리보기를 이어서 그린다", async () => {
  current = meeting({ status: "processing", error: null });
  live = {
    status: "processing",
    stage: "stt",
    heartbeat_at: null,
    stop_requested_at: null,
    items: [
      {
        id: "lut_1",
        seq: 0,
        start_ms: 0,
        end_ms: 800,
        text: "처리 중에도 남아 있는 발화",
        speaker_id: null,
        speaker_name: null,
        similarity: null,
      },
    ],
  };
  renderAt("/meetings/m1");
  expect(
    await screen.findByText("처리 중에도 남아 있는 발화"),
  ).toBeInTheDocument();
});

// 리뷰 회귀 2 (우선순위 고정): 재처리 실패라도 이전 처리 버전의 실제 전사가
// 남아 있으면 그 전사가 이긴다 — TranscriptPane의 "utterances.length === 0"
// 가드에 기대는 것이지 여기서 새 분기를 만들지 않는다.
test("실제 전사가 남아 있는 실패는 라이브 미리보기 대신 전사를 그린다", async () => {
  current = meeting({
    status: "failed",
    error: { code: "worker_crashed", message: "oops" },
  });
  currentUtterances = [utt({ id: "u1", text: "이전 버전의 실제 전사" })];
  live = {
    status: "failed",
    stage: "stt",
    heartbeat_at: null,
    stop_requested_at: null,
    items: [
      {
        id: "lut_1",
        seq: 0,
        start_ms: 0,
        end_ms: 800,
        text: "이번 실패의 라이브 미리보기",
        speaker_id: null,
        speaker_name: null,
        similarity: null,
      },
    ],
  };
  renderAt("/meetings/m1");
  expect(await screen.findByText("이전 버전의 실제 전사")).toBeInTheDocument();
  expect(screen.queryByText("이번 실패의 라이브 미리보기")).toBeNull();
});

// 리뷰 회귀 3 (I2): useMeetingStatus는 폴링 지속 여부를 자기 마지막 응답으로 정하는데,
// 녹음 중 그 응답은 늘 recording이다. 그 상태가 active 집합에서 빠져 있으면 폴링이
// 거기서 멈추고 아무도 다시 깨우지 않아, 종료 뒤 배치 패스 내내 배너가 "처리 중 · 0%"에
// 박힌다. 상태 하나를 고정해 간격만 보는 테스트로는 잡히지 않는다 — 전이를 태워야 한다.
test("녹음에서 처리로 넘어가도 상태 폴링이 이어진다", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  renderAt("/meetings/m1");
  expect(
    await screen.findByRole("status", { name: "녹음 상태" }),
  ).toHaveTextContent("녹음 중");
  await waitFor(() => expect(statusCalls()).toBeGreaterThan(0));
  const before = statusCalls();

  // 워커가 finalize했다 — 회의는 uploaded를 지나 배치 패스로 들어간다.
  current = meeting({ status: "processing" });
  live = { ...live, status: "processing", stage: "stt" };
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });

  expect(statusCalls()).toBeGreaterThan(before);
  // 낡은 capture 응답이 아니라 방금 받은 배치 stage를 그린다.
  expect(screen.getByText("받아쓰기 · 0%")).toBeInTheDocument();
});

// 리뷰 회귀 4 (I4): 워커가 죽은 상태에서 stop은 job에 플래그만 찍는다 — 읽을 워커가
// 없으니 회의는 reaper의 stale 창(30분)까지 recording으로 남고, 그동안
// meeting_single_recording_idx가 새 녹음을 막는다. cancel만이 즉시 풀어준다.
test("워커 신호가 끊긴 배너의 버튼은 cancel을 호출한다", async () => {
  live = {
    ...live,
    heartbeat_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    stop_requested_at: null,
  };
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    data: { meeting_id: "m1", job_id: "job_1", status: "failed" },
  } as never);
  renderAt("/meetings/m1");
  const btn = await screen.findByRole("button", { name: "녹음 취소" });
  btn.click();
  await waitFor(() => expect(post).toHaveBeenCalledWith("/meetings/m1/cancel"));
  expect(post).not.toHaveBeenCalledWith("/meetings/m1/live/stop");
});

// POST /live/stop은 봉인만 하고 200을 준다 — 마무리(전사 꼬리 + finalize)는 워커가
// 자기 주기에 하고, 그동안 회의는 계속 'recording'이라 이 배너가 서 있는다. 예전에는
// stopLive.isPending만 버튼을 죽여서, 응답이 오는 순간 종료 버튼이 되살아났다.
// 다시 누르면 레코더가 이미 정리된 뒤라 "이 화면에서는 종료할 수 없어요"만 떴다.
test("종료 요청이 도착한 뒤에는 종료 버튼이 죽고 마무리 중으로 보인다", async () => {
  live = { ...live, stop_requested_at: new Date().toISOString() };
  renderAt("/meetings/m1");

  const btn = await screen.findByRole("button", { name: "종료 중…" });
  expect(btn).toBeDisabled();
  // 배너로 좁힌다 — 회의 상태 배지의 "녹음 중"은 meeting.status를 그대로 비추는
  // 별개 표시이고, 마무리 구간에도 그 status는 실제로 'recording'이라 맞는 말이다.
  const banner = screen.getByRole("status", { name: "녹음 상태" });
  expect(within(banner).getByText("녹음을 마무리하는 중")).toBeInTheDocument();
  expect(within(banner).queryByText("녹음 중")).toBeNull();
});

// 마무리 구간에도 워커는 죽을 수 있다. 그때 유일한 탈출구는 '녹음 취소'이므로
// stale 판정이 계속 살아 있어야 한다 — 경과 시계를 얼리는 방식으로 고쳤다면
// 이 배너는 영영 뜨지 않았을 것이다.
test("마무리 중에 워커 신호가 끊기면 취소 배너로 넘어간다", async () => {
  live = {
    ...live,
    stop_requested_at: new Date().toISOString(),
    heartbeat_at: new Date(Date.now() - 5 * 60_000).toISOString(),
  };
  renderAt("/meetings/m1");

  expect(
    await screen.findByRole("button", { name: "녹음 취소" }),
  ).toBeInTheDocument();
});

// 이슈 236: 종료가 레코더를 정리한 뒤에도 화면에는 마지막 실패 사유가 남는다. 그 사유가
// 신호 끊김을 가리면 새로고침해야만 취소할 수 있다.
test("캡처가 실패한 녹음을 종료한 뒤 워커 신호가 끊겨도 녹음을 취소할 수 있다", async () => {
  const capture = await stubMicAndStartRecorder("m1");
  const post = vi.spyOn(apiClient, "post").mockImplementation((async (
    url: string,
  ) => {
    if (url === "/meetings/m1/live/stop") {
      live = {
        ...live,
        stop_requested_at: new Date().toISOString(),
        heartbeat_at: new Date(Date.now() - 5 * 60_000).toISOString(),
      };
      return {
        status: 200,
        data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
      };
    }
    return { data: { meeting_id: "m1", job_id: "job_1", status: "failed" } };
  }) as never);
  renderAt("/meetings/m1");
  await screen.findByRole("button", { name: "종료" });
  act(() => {
    capture.endDevice();
  });
  // 같은 문구의 토스트도 뜨므로 종료 버튼이 든 배너로 좁힌다.
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "종료" }).closest("[role=alert]"),
    ).toHaveTextContent("녹음이 중단됐어요"),
  );
  fireEvent.click(screen.getByRole("button", { name: "종료" }));

  fireEvent.click(
    await screen.findByRole(
      "button",
      { name: "녹음 취소" },
      { timeout: 3_000 },
    ),
  );
  await waitFor(() => expect(post).toHaveBeenCalledWith("/meetings/m1/cancel"));
  expect(getLiveRecorder("m1")).toBeUndefined();
});

test("녹음 중 화면이 렌더 중 깨져도 셸과 녹음 종료 버튼이 남고, 종료하면 stop을 보낸다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = await stubMicAndStartRecorder("m1");
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    status: 200,
    data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
  } as never);
  boom.on = true;
  renderAt("/meetings/m1");

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "화면을 그리지 못했어요",
  );
  expect(
    screen.getByRole("navigation", { name: "주 탐색" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Unexpected Application Error/)).toBeNull();
  // 녹음 중에는 새로고침이 레코더를 없애므로 막는다
  expect(screen.getByRole("button", { name: "새로고침" })).toBeDisabled();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "녹음 종료" }));
  });
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/meetings/m1/live/stop",
      expect.any(Uint8Array),
      expect.anything(),
    ),
  );
  await waitFor(() => expect(getLiveRecorder("m1")).toBeUndefined());
  expect(capture.stopOutcome.current?.outcome).toBe("stopping");
  expect(screen.queryByRole("button", { name: "녹음 종료" })).toBeNull();
  expect(screen.getByRole("button", { name: "새로고침" })).toBeEnabled();
});

test("오류 화면의 녹음 종료가 응답을 못 받으면 캡처를 남기고, 다시 누르면 끝낸다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = await stubMicAndStartRecorder("m1");
  const post = vi
    .spyOn(apiClient, "post")
    .mockRejectedValueOnce(new Error("response lost"))
    .mockResolvedValue({
      status: 200,
      data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
    } as never);
  const stopPosts = () =>
    post.mock.calls.filter((c) => c[0] === "/meetings/m1/live/stop").length;
  boom.on = true;
  renderAt("/meetings/m1");

  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "녹음 종료" }));
  });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "녹음 종료" })).toBeEnabled(),
  );
  expect(
    screen.getByText("녹음을 종료하지 못했어요. 다시 눌러 주세요."),
  ).toBeInTheDocument();
  expect(capture.stopOutcome.current).toBeNull();
  expect(getLiveRecorder("m1")?.recorder).toBe(capture.recorder);
  expect(stopPosts()).toBe(1);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "녹음 종료" }));
  });
  await waitFor(() => expect(getLiveRecorder("m1")).toBeUndefined());
  expect(stopPosts()).toBe(2);
  expect(capture.stopOutcome.current?.outcome).toBe("stopping");
  expect(screen.queryByRole("button", { name: "녹음 종료" })).toBeNull();
  expect(screen.getByRole("button", { name: "새로고침" })).toBeEnabled();
});

test("시작 ACK 전에 오류 화면에서 종료하면 시작이 끝난 뒤에 멈춘다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  releaseStart = reserveLiveStart();
  const capture = await stubMicAndStartRecorder("m1", { holdBegin: true });
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    status: 200,
    data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
  } as never);
  boom.on = true;
  renderAt("/meetings/m1");

  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "녹음 종료" }));
  });
  // begin() ACK가 오기 전에는 멈추지 않는다 — 먼저 멈추면 늦은 ACK가 녹음을 되살린다.
  expect(post).not.toHaveBeenCalledWith(
    "/meetings/m1/live/stop",
    expect.anything(),
    expect.anything(),
  );

  await act(async () => {
    capture.emit({ type: "begun" });
    await capture.begun;
    releaseStart?.();
    releaseStart = null;
  });
  await waitFor(() => expect(getLiveRecorder("m1")).toBeUndefined());
  expect(post).toHaveBeenCalledWith(
    "/meetings/m1/live/stop",
    expect.any(Uint8Array),
    expect.anything(),
  );
  expect(capture.recorder.status.phase).not.toBe("recording");
  expect(capture.stopOutcome.current?.outcome).toBe("stopping");
});

test("시작 ACK 전에 오류 화면에서 종료하고 다시 시도로 돌아와 회의 화면에서 종료해도 시작이 끝난 뒤에 멈춘다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  releaseStart = reserveLiveStart();
  const capture = await stubMicAndStartRecorder("m1", { holdBegin: true });
  const post = vi.spyOn(apiClient, "post").mockResolvedValue({
    status: 200,
    data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
  } as never);
  const stopPosted = () =>
    post.mock.calls.some((c) => c[0] === "/meetings/m1/live/stop");
  boom.on = true;
  renderAt("/meetings/m1");

  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "녹음 종료" }));
  });
  // 오류 화면의 종료가 시작을 기다리는 사이 회의 화면을 되살린다 — 회의 화면의 종료는
  // 별개의 mutation이라, 시작을 기다리지 않으면 여기서 먼저 멈춘다.
  boom.on = false;
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "종료" }));
  });
  expect(stopPosted()).toBe(false);

  await act(async () => {
    capture.emit({ type: "begun" });
    await capture.begun;
    releaseStart?.();
    releaseStart = null;
  });
  await waitFor(() => expect(getLiveRecorder("m1")).toBeUndefined());
  expect(stopPosted()).toBe(true);
  expect(capture.recorder.status.phase).not.toBe("recording");
  expect(capture.stopOutcome.current?.outcome).toBe("stopping");
});

test("녹음 준비 중에는 회의가 붙기 전이라도 새로고침을 막는다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  releaseStart = reserveLiveStart();
  boom.on = true;
  renderAt("/meetings/m1");

  const reload = await screen.findByRole("button", { name: "새로고침" });
  expect(reload).toBeDisabled();
  // 녹음 중 안내가 아니라 시작 중이라는 사실을 알린다 — 아직 녹음도, 종료할 대상도 없다.
  expect(reload).toHaveAccessibleDescription(
    "녹음을 시작하는 중이에요. 시작이 끝나면 새로고침할 수 있어요.",
  );
  expect(screen.queryByRole("button", { name: "녹음 종료" })).toBeNull();

  act(() => {
    releaseStart?.();
    releaseStart = null;
  });
  expect(screen.getByRole("button", { name: "새로고침" })).toBeEnabled();
});

test("오류 화면의 종료가 진행 중에 다른 화면으로 떠나도 ACK 뒤 캡처를 놓는다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = await stubMicAndStartRecorder("m1");
  let respond!: () => void;
  vi.spyOn(apiClient, "post").mockImplementation(
    () =>
      new Promise((resolve) => {
        respond = () =>
          resolve({
            status: 200,
            data: { meeting_id: "m1", job_id: "job_1", outcome: "stopping" },
          } as never);
      }),
  );
  boom.on = true;
  const router = renderAt("/meetings/m1");

  await act(async () => {
    fireEvent.click(await screen.findByRole("button", { name: "녹음 종료" }));
  });
  await waitFor(() => expect(respond).toBeDefined());
  // 응답 전에 오류 화면을 떠난다 — mutate()의 호출별 콜백은 이제 불리지 않는다.
  boom.on = false;
  await act(async () => {
    await router.navigate("/meetings");
  });
  expect(screen.queryByRole("button", { name: "녹음 종료" })).toBeNull();

  await act(async () => {
    respond();
  });
  await waitFor(() => expect(getLiveRecorder("m1")).toBeUndefined());
  expect(capture.stopOutcome.current?.outcome).toBe("stopping");
});

test("녹음 중이 아니면 오류 화면에 녹음 종료가 없고 다시 시도로 복구한다", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  boom.on = true;
  renderAt("/meetings/m1");

  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "녹음 종료" })).toBeNull();
  expect(screen.getByRole("button", { name: "새로고침" })).toBeEnabled();

  boom.on = false;
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  });
  expect(
    await screen.findByRole("button", { name: "종료" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
});
