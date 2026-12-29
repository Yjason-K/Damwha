import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { ApiError, apiClient } from "@/shared/api/client";
import { Toaster } from "@/shared/ui/toaster";
import { MIC_OPEN_TIMEOUT_MS } from "../lib/live-recorder";
import {
  cancelLivePreparation,
  clearLiveCapture,
  getLiveRecorder,
} from "../lib/live-session";
import { SR } from "../lib/pcm-convert";
import type { WorkletCommand, WorkletEvent } from "../lib/pcm-worklet-protocol";
import { makeWireMeeting } from "../api/wire-fixtures";
import { NewMeetingDialog } from "./new-meeting-dialog";
import { defaultLiveTitle } from "../lib/default-live-title";

// 워커 준비 힌트(#327)는 new-meeting-dialog.preparation.test.tsx가 본다. 여기서는 꺼 두어
// 아래의 POST 단언이 녹음 시작·종료 요청만 보게 한다.
vi.mock("../api/worker-preparation", () => ({
  announceWorkerPreparation: () => () => {},
}));

afterEach(async () => {
  // 토스트 store는 모듈 전역이라 cleanup()이 지우지 않는다 — 남겨 두면 다음 테스트가
  // 이전 테스트의 토스트를 자기 것으로 본다. 닫기 버튼이 store에서 빼 준다.
  document
    .querySelectorAll<HTMLElement>('[data-slot="toast-close"]')
    .forEach((b) => b.click());
  clearLiveCapture("m7");
  // 준비만 하고 회의에 붙지 않은 캡처가 남으면 다음 테스트의 소유자를 밀어낸다.
  await cancelLivePreparation();
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "mediaDevices");
  Reflect.deleteProperty(navigator, "permissions");
});

const WIRE = makeWireMeeting({
  id: "m7",
  title: "녹음",
  audio_key: "meetings/m7/original.wav",
  recorded_at: "2026-09-05T10:00:00.000Z",
  status: "recording",
  current_job_id: "job_1",
  processing_version: 0,
  created_at: "2026-09-05T10:00:00.000Z",
});

/** 즉시 settle하지 않는 Promise — 아직 답하지 않은 권한 프롬프트를 흉내낸다. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type CaptureStubOptions = {
  permission?: "granted" | "denied";
  devices?: Array<{ deviceId: string; label: string }>;
  /** 권한 프롬프트를 테스트가 직접 settle한다. 없으면 즉시 스트림을 준다. */
  micPrompt?: Promise<MediaStream>;
  /** getUserMedia 자체가 거부되는 경우(사용자가 프롬프트에서 거부). */
  micRejects?: unknown;
  /** live 탭이 열릴 때 도는 게이트의 권한 프롬프트를 테스트가 직접 settle한다. */
  probePrompt?: Promise<MediaStream>;
  /** 게이트의 권한 프롬프트가 거부되는 경우. */
  probeRejects?: unknown;
  addModuleRejects?: unknown;
  /** Worklet이 첫 유효 입력에서 ready를 보내는가 (설계 §6.3). */
  ready?: boolean;
  /** Worklet이 begin에 begun으로 답하는가 (설계 §7). */
  begun?: boolean;
};

/**
 * 다이얼로그가 회의를 만들기 **전에** 태우는 브라우저 준비 경로 전체를 흉내낸다 —
 * jsdom엔 mediaDevices도 AudioContext도 AudioWorkletNode도 없다. 이 파일이 보는 것은
 * 오디오가 아니라 **순서**다: 어떤 준비 실패가 /meetings/live를 못 가게 막는가,
 * 그리고 열린 트랙이 남는가.
 */
function stubCapture(options: CaptureStubOptions = {}) {
  const devices = (
    options.devices ?? [{ deviceId: "default", label: "내장 마이크" }]
  ).map((d) => ({ kind: "audioinput" as const, ...d }));

  const stopTrack = vi.fn();
  const stream = {
    getTracks: () => [{ stop: stopTrack }],
    getAudioTracks: () => [{ addEventListener: vi.fn() }],
  } as unknown as MediaStream;

  // 게이트의 권한 프롬프트용 스트림. 실제 캡처와 따로 세는 이유는 이 스트림이 곧바로
  // 닫혀야 하고(녹음 표시등), 캡처 스트림의 누수 검사가 그 stop에 묻히면 안 되기 때문이다.
  const probeStopTrack = vi.fn();
  const probeStream = {
    getTracks: () => [{ stop: probeStopTrack }],
  } as unknown as MediaStream;

  /** 캡처가 요청한 제약들. 게이트의 프롬프트(`audio: true`)와 구별해 센다. */
  const capture: MediaStreamConstraints[] = [];
  const probe: MediaStreamConstraints[] = [];
  const getUserMedia = vi.fn((constraints: MediaStreamConstraints) => {
    if (constraints.audio === true) {
      probe.push(constraints);
      if (options.probeRejects !== undefined)
        return Promise.reject(options.probeRejects);
      return options.probePrompt ?? Promise.resolve(probeStream);
    }
    capture.push(constraints);
    if (options.micRejects !== undefined)
      return Promise.reject(options.micRejects);
    return options.micPrompt ?? Promise.resolve(stream);
  });

  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn().mockResolvedValue(devices),
    },
  });
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: {
      query: vi
        .fn()
        .mockResolvedValue({ state: options.permission ?? "granted" }),
    },
  });

  const posted: WorkletCommand[] = [];
  const port = {
    onmessage: null as ((e: MessageEvent<WorkletEvent>) => void) | null,
    postMessage(message: WorkletCommand) {
      posted.push(message);
      if (message.type === "begin" && options.begun !== false)
        emit({ type: "begun" });
      if (message.type === "flush") emit({ type: "flushed" });
    },
  };
  const emit = (event: WorkletEvent) =>
    port.onmessage?.({ data: event } as MessageEvent<WorkletEvent>);

  const close = vi.fn().mockResolvedValue(undefined);
  class FakeAudioContext {
    sampleRate = SR;
    destination = {};
    audioWorklet = {
      addModule: vi.fn(() =>
        options.addModuleRejects !== undefined
          ? Promise.reject(options.addModuleRejects)
          : Promise.resolve(undefined),
      ),
    };
    createMediaStreamSource = vi.fn().mockReturnValue({ connect: vi.fn() });
    createGain = vi
      .fn()
      .mockReturnValue({ gain: { value: 1 }, connect: vi.fn() });
    close = close;
    // 실제 브라우저에서 오디오가 흐르기 시작하는 지점 — Worklet의 ready는 그 뒤에 온다.
    resume = vi.fn(async () => {
      if (options.ready !== false) emit({ type: "ready" });
    });
  }
  class FakeAudioWorkletNode {
    port = port;
    connect = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  vi.stubGlobal("AudioWorkletNode", FakeAudioWorkletNode);

  return { stopTrack, probeStopTrack, close, stream, posted, capture, probe };
}

function renderDialog(onStarted = vi.fn(), onOpenChange = () => {}) {
  vi.spyOn(apiClient, "get").mockImplementation(async (url: string) =>
    url === "/folders"
      ? ({
          data: [
            {
              id: "fld_1",
              name: "기본 폴더",
              is_default: true,
              created_at: "",
            },
          ],
        } as never)
      : ({
          data: {
            preset: "standard",
            preset_revision: null,
            language: "ko",
            whisper_model: "large-v3-turbo",
            devices: { diarization: "gpu", stt: "gpu" },
          },
        } as never),
  );
  const post = vi
    .spyOn(apiClient, "post")
    .mockResolvedValue({ status: 201, data: WIRE } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Toaster />
      <NewMeetingDialog
        open
        onOpenChange={onOpenChange}
        onCreated={onStarted}
      />
    </QueryClientProvider>,
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "실시간 녹음" }), {
    button: 0,
    ctrlKey: false,
  });
  return { post, onStarted };
}

const startCalls = (post: { mock: { calls: unknown[][] } }) =>
  post.mock.calls.filter((c) => c[0] === "/meetings/live");
const stopCalls = (post: { mock: { calls: unknown[][] } }) =>
  post.mock.calls.filter((c) => c[0] === "/meetings/m7/live/stop");

const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

/** 게이트는 live 탭이 열릴 때 저절로 돈다 — 장치 목록이 뜨면 시작할 수 있다. */
async function passGate() {
  await screen.findByLabelText("마이크");
}

test("기본 제목은 '녹음 YYYY-MM-DD HH:mm'이다", () => {
  expect(defaultLiveTitle(new Date(2026, 8, 5, 14, 7))).toBe(
    "녹음 2026-09-05 14:07",
  );
});

// 설계 §5.2 — 원 설계에서 회의 중간에 audio_device_failed로 터지던 실패를 전부 시작
// 전으로 옮긴다. insecure context에서는 navigator.mediaDevices 자체가 없다 —
// jsdom의 기본 상태가 정확히 그 상태라 아무것도 stub하지 않는다.
test("insecure context에서는 녹음을 막고 회의를 만들지 않는다", async () => {
  const { post } = renderDialog();
  expect(await screen.findByText(/마이크를 쓸 수 없어요/)).toBeInTheDocument();
  expect(startCalls(post)).toHaveLength(0);
});

test("마이크 권한이 거부됐으면 녹음을 막는다", async () => {
  stubCapture({ permission: "denied" });
  const { post } = renderDialog();
  expect(await screen.findByText(/마이크 권한이 꺼져/)).toBeInTheDocument();
  expect(startCalls(post)).toHaveLength(0);
});

test("입력 장치가 없으면 녹음을 막는다", async () => {
  stubCapture({ devices: [] });
  renderDialog();
  expect(
    await screen.findByText("입력 장치를 찾지 못했어요."),
  ).toBeInTheDocument();
});

test("live 탭을 열면 클릭 없이 권한을 요청하고 마이크 목록을 보여준다", async () => {
  const mic = stubCapture({
    devices: [{ deviceId: "a", label: "내장 마이크" }],
  });
  renderDialog();

  // 승인 전 enumerateDevices()의 label은 빈 문자열이다 — 이름이 보인다는 것은
  // 목록을 띄우기 **전에** 권한을 받아 냈다는 뜻이다.
  expect(await screen.findByLabelText("마이크")).toHaveTextContent(
    "내장 마이크",
  );
  // 프롬프트용 스트림은 곧바로 닫는다 — 다이얼로그를 열어 둔 내내 녹음 표시등이
  // 켜져 있으면 안 된다 (설계 §6.4).
  expect(mic.probeStopTrack).toHaveBeenCalledTimes(1);
  // 아직 캡처는 열지 않았다. 시작은 사용자가 누른다.
  expect(mic.capture).toHaveLength(0);
});

/**
 * 게이트의 수명은 "다이얼로그 한 번 열림"이다. 닫을 때 되돌리지 않으면 다시 열었을 때
 * 장치 목록도 선택도 없는 채로 시작 버튼만 잠겨 있는 화면이 남는다.
 */
test("닫았다 다시 열면 게이트를 다시 돌린다", async () => {
  const mic = stubCapture();
  vi.spyOn(apiClient, "get").mockResolvedValue({ data: {} } as never);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button onClick={() => setOpen(true)}>다시 열기</button>
        <NewMeetingDialog
          open={open}
          onOpenChange={setOpen}
          onCreated={() => {}}
        />
      </>
    );
  }
  render(
    <QueryClientProvider client={qc}>
      <Harness />
    </QueryClientProvider>,
  );
  fireEvent.mouseDown(screen.getByRole("tab", { name: "실시간 녹음" }), {
    button: 0,
    ctrlKey: false,
  });
  await passGate();
  expect(mic.probe).toHaveLength(1);

  click("취소");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  click("다시 열기");

  await passGate();
  expect(mic.probe).toHaveLength(2);
  expect(screen.getByRole("button", { name: "녹음 시작" })).toBeEnabled();
});

test("게이트를 통과하기 전에는 녹음 시작을 누를 수 없다", async () => {
  const prompt = deferred<MediaStream>();
  const mic = stubCapture({ probePrompt: prompt.promise });
  const { post } = renderDialog();

  const button = screen.getByRole("button", { name: "녹음 시작" });
  expect(button).toBeDisabled();
  click("녹음 시작");
  expect(startCalls(post)).toHaveLength(0);

  prompt.resolve(mic.stream);
  await passGate();
  await waitFor(() => expect(button).toBeEnabled());
});

test("게이트 전 폼 제출(Enter)은 회의를 만들지 않고, 통과 뒤 제출은 한 번 만든다", async () => {
  const prompt = deferred<MediaStream>();
  const mic = stubCapture({ probePrompt: prompt.promise });
  const { post, onStarted } = renderDialog();
  const form = screen.getByLabelText("제목 (선택)").closest("form")!;

  fireEvent.submit(form);
  // 준비(마이크 열기)도 시작하지 않는다 — 회의 생성은 그 뒤라 지금 세면 늘 0이다.
  await new Promise((r) => setTimeout(r, 0));
  expect(mic.capture).toHaveLength(0);
  expect(startCalls(post)).toHaveLength(0);

  prompt.resolve(mic.stream);
  await passGate();
  fireEvent.submit(form);
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
  expect(startCalls(post)).toHaveLength(1);
});

test("게이트의 권한 프롬프트를 거부하면 안내하고 녹음 시작을 막는다", async () => {
  const mic = stubCapture({
    probeRejects: new DOMException("denied", "NotAllowedError"),
  });
  const { post } = renderDialog();

  expect(await screen.findByText(/마이크 권한이 꺼져/)).toBeInTheDocument();
  expect(screen.queryByLabelText("마이크")).toBeNull();
  expect(screen.getByRole("button", { name: "녹음 시작" })).toBeDisabled();
  // 버튼은 막혀 있어도 폼 제출(Enter)은 들어온다 — 그것도 캡처를 열지 않는다.
  fireEvent.submit(screen.getByLabelText("제목 (선택)").closest("form")!);
  await new Promise((r) => setTimeout(r, 0));
  expect(mic.capture).toHaveLength(0);
  expect(startCalls(post)).toHaveLength(0);
});

/**
 * 프롬프트를 거부한 사용자는 다이얼로그를 닫았다 열지 않고도 다시 시도할 수 있어야
 * 한다 — 게이트가 클릭이 아니라 탭 열림에 묶이면서 재시도 경로가 사라졌었다.
 */
test("게이트가 실패해도 다시 확인으로 재시도할 수 있다", async () => {
  const prompt = deferred<MediaStream>();
  const mic = stubCapture({
    probeRejects: new DOMException("x", "AbortError"),
  });
  renderDialog();

  expect(await screen.findByText(/다른 앱/)).toBeInTheDocument();
  // 두 번째 시도에서는 사용자가 마이크를 놓아 주고 허용한다.
  mic.probeStopTrack.mockClear();
  Object.assign(navigator.mediaDevices, {
    getUserMedia: vi.fn(() => prompt.promise),
  });
  click("다시 확인");
  prompt.resolve(mic.stream);

  await passGate();
  expect(screen.getByRole("button", { name: "녹음 시작" })).toBeEnabled();
});

test("고른 마이크로 캡처를 연다", async () => {
  const mic = stubCapture({
    devices: [
      { deviceId: "a", label: "내장 마이크" },
      { deviceId: "b", label: "USB 마이크" },
    ],
  });
  const { onStarted } = renderDialog();
  await passGate();

  // Radix Select는 jsdom에서 pointer 이벤트를 못 받아 클릭으로 열리지 않는다.
  // 트리거에 포커스 후 ArrowDown으로 열고 옵션을 클릭한다 (`fe/CLAUDE.md`).
  const trigger = screen.getByLabelText("마이크");
  expect(trigger).toHaveTextContent("내장 마이크");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "USB 마이크" }));
  click("녹음 시작");

  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
  expect(mic.capture[0].audio).toMatchObject({ deviceId: { exact: "b" } });
});

/**
 * 설계 §6 — 준비가 끝난 뒤에만 `/meetings/live`를 보낸다. 아래 네 개는 "준비 실패"의
 * 네 모양이고, 전부 같은 두 가지를 요구한다: 회의를 만들지 않았을 것, 그리고 열린
 * 트랙을 남기지 않았을 것. 순서가 뒤집혀 있던 옛 코드에서는 전부 빈 회의가 남았다.
 */
test("권한 프롬프트에서 거부하면 회의를 만들지 않는다", async () => {
  const mic = stubCapture({
    micRejects: new DOMException("denied", "NotAllowedError"),
  });
  const { post, onStarted } = renderDialog();
  await passGate();
  click("녹음 시작");

  expect(await screen.findByText("마이크를 열지 못했어요")).toBeInTheDocument();
  expect(startCalls(post)).toHaveLength(0);
  expect(onStarted).not.toHaveBeenCalled();
  expect(screen.queryByText("발화가 실시간으로 표시돼요.")).toBeNull();
  // 스트림을 얻지도 못했으니 정리할 트랙도 없다.
  expect(mic.stopTrack).not.toHaveBeenCalled();
});

test("마이크는 얻었지만 Worklet 로딩이 실패하면 트랙을 닫고 회의를 만들지 않는다", async () => {
  const mic = stubCapture({
    addModuleRejects: new Error("worklet load failed"),
  });
  const { post, onStarted } = renderDialog();
  await passGate();
  click("녹음 시작");

  await waitFor(() => expect(mic.stopTrack).toHaveBeenCalledTimes(1));
  expect(startCalls(post)).toHaveLength(0);
  expect(onStarted).not.toHaveBeenCalled();
});

test("ready ACK가 5초 안에 오지 않으면 마이크·컨텍스트를 닫고 회의를 만들지 않는다", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const mic = stubCapture({ ready: false });
  const { post, onStarted } = renderDialog();
  await passGate();
  click("녹음 시작");

  await vi.advanceTimersByTimeAsync(5000);
  await waitFor(() => expect(mic.stopTrack).toHaveBeenCalledTimes(1));
  expect(mic.close).toHaveBeenCalledTimes(1);
  expect(startCalls(post)).toHaveLength(0);
  expect(onStarted).not.toHaveBeenCalled();
});

test("ready ACK 뒤에야 회의를 만들고, begun ACK 뒤에 상세로 이동한다", async () => {
  const mic = stubCapture();
  const { post, onStarted } = renderDialog();
  const title = screen.getByLabelText("제목 (선택)") as HTMLInputElement;
  fireEvent.change(title, { target: { value: "주간 회의" } });
  fireEvent.click(screen.getByRole("radio", { name: "요약 나중에 실행" }));
  await passGate();
  expect(startCalls(post)).toHaveLength(0);

  click("녹음 시작");
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));

  expect(post).toHaveBeenCalledWith("/meetings/live", {
    title: "주간 회의",
    defer_summary: true,
    folder_id: "fld_1",
  });
  // 준비(마이크·Worklet)가 회의 생성보다 먼저다 — 이 순서가 이 태스크의 핵심이다.
  expect(mic.capture).toHaveLength(1);
  expect(mic.posted).toContainEqual({ type: "begin" });
  // 성공하면 브라우저 레코더를 이 회의 id로 등록한다 — 종료가 이 인스턴스를 찾아야 한다.
  expect(getLiveRecorder("m7")).toBeDefined();
  expect(mic.stopTrack).not.toHaveBeenCalled();
});

test("고른 전사 언어로 녹음 회의를 만든다", async () => {
  stubCapture();
  const { post, onStarted } = renderDialog();
  await passGate();
  const trigger = screen.getByLabelText("전사 언어");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "영어" }));

  click("녹음 시작");
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));

  expect(startCalls(post)[0][1]).toMatchObject({
    processing: { language: "en" },
  });
});

test("생성 요청이 409면 준비한 캡처를 정리하고 begin을 보내지 않는다", async () => {
  const mic = stubCapture();
  const { onStarted } = renderDialog();
  await passGate();
  vi.spyOn(apiClient, "post").mockRejectedValue(
    new ApiError(409, "a recording is already in progress"),
  );
  click("녹음 시작");

  expect(await screen.findByText("이미 녹음 중이에요")).toBeInTheDocument();
  // dispose — 준비한 마이크를 반드시 닫는다. 여기서 새지 않는 것이 순서를 뒤집은 이유다.
  await waitFor(() => expect(mic.stopTrack).toHaveBeenCalledTimes(1));
  expect(mic.posted).not.toContainEqual({ type: "begin" });
  expect(onStarted).not.toHaveBeenCalled();
  // 레코더 자원만 놓고 live-session의 예약(active)을 그대로 두면 죽은 캡처가 남는다 —
  // 짝이 맞는 호출은 dispose가 아니라 cancelLivePreparation이다.
  expect(getLiveRecorder("m7")).toBeUndefined();
});

test("생성 요청이 409로 실패한 뒤에도 같은 다이얼로그에서 다시 시작할 수 있다", async () => {
  const mic = stubCapture();
  const { onStarted } = renderDialog();
  await passGate();
  const conflict = vi
    .spyOn(apiClient, "post")
    .mockRejectedValue(new ApiError(409, "a recording is already in progress"));
  click("녹음 시작");
  await screen.findByText("이미 녹음 중이에요");

  // 진행 중인 녹음을 종료한 뒤의 재시도 — 준비부터 다시 돈다.
  conflict.mockResolvedValue({ status: 201, data: WIRE } as never);
  click("녹음 시작");
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
  expect(mic.capture).toHaveLength(2);
  expect(getLiveRecorder("m7")).toBeDefined();
});

test("준비를 마치고 회의를 만드는 중에는 Escape로 닫히지 않는다", async () => {
  const mic = stubCapture();
  const onOpenChange = vi.fn();
  const { post, onStarted } = renderDialog(vi.fn(), onOpenChange);
  await passGate();
  const creation = deferred<unknown>();
  post.mockImplementation(() => creation.promise as never);
  click("녹음 시작");
  // 준비(마이크·Worklet)는 끝났고 /meetings/live 응답만 기다린다.
  try {
    await waitFor(() => expect(startCalls(post)).toHaveLength(1));
    expect(mic.capture).toHaveLength(1);
    // 생성 mutation의 pending이 렌더에 반영된 뒤에 누른다 — 취소 버튼이 그 신호다.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "취소" })).toBeDisabled(),
    );

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  } finally {
    // 단언이 실패해도 시작 흐름을 끝까지 돌려 다음 테스트에 캡처를 남기지 않는다.
    creation.resolve({ status: 201, data: WIRE });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "취소" })).toBeEnabled(),
    );
  }
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
});

test("201 뒤 begin이 실패하면 0바이트 stop으로 그 회의를 정리하고 성공을 알리지 않는다", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const mic = stubCapture({ begun: false });
  const { post, onStarted } = renderDialog();
  await passGate();
  click("녹음 시작");

  // begun ACK 5초 초과 (설계 §6.6).
  await vi.advanceTimersByTimeAsync(5000);
  await waitFor(() => expect(stopCalls(post)).toHaveLength(1));

  // 회의 id는 이미 알고 있다 — 0바이트 stop이 그 회의를 서버에서 지운다 (설계 §6).
  const [, body, config] = stopCalls(post)[0] as [
    string,
    Uint8Array,
    { headers: Record<string, string> },
  ];
  expect(body.byteLength).toBe(0);
  expect(config.headers["X-Audio-Offset"]).toBe("0");
  expect(config.headers["X-Final-Offset"]).toBe("0");
  expect(onStarted).not.toHaveBeenCalled();
  expect(startCalls(post)).toHaveLength(1); // 생성을 다시 시도하지 않는다 (설계 §6)
  await waitFor(() => expect(mic.stopTrack).toHaveBeenCalledTimes(1));
});

/**
 * `fe/CLAUDE.md` — UI 문구는 한국어다. 레코더가 던지는 메시지는 전부 진단용 영어라
 * ("the capture worklet never acknowledged begun") 토스트에 그대로 실으면 안 된다.
 * begun ACK 타임아웃은 그 영어가 사용자에게 닿는 가장 쉬운 길이었다.
 */
test("레코더의 진단용 영어 메시지는 토스트에 새지 않는다", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stubCapture({ begun: false });
  renderDialog();
  await passGate();
  click("녹음 시작");

  await vi.advanceTimersByTimeAsync(5000);
  expect(
    await screen.findByText("녹음을 시작하지 못했어요"),
  ).toBeInTheDocument();
  expect(screen.queryByText(/acknowledged begun/)).toBeNull();
  expect(screen.getByText("잠시 후 다시 시도해 주세요.")).toBeInTheDocument();
});

test("준비 실패도 사용자가 할 수 있는 일을 한국어로 말한다", async () => {
  stubCapture({ addModuleRejects: new Error("worklet load failed") });
  renderDialog();
  await passGate();
  click("녹음 시작");

  expect(await screen.findByText("마이크를 열지 못했어요")).toBeInTheDocument();
  expect(screen.queryByText(/worklet load failed/)).toBeNull();
  expect(
    screen.getByText("마이크 권한과 연결을 확인한 뒤 다시 시도해 주세요."),
  ).toBeInTheDocument();
});

/**
 * `dispose()`와 `cancelLivePreparation()`은 짝이 다르다: dispose는 레코더 자원만 놓고
 * live-session의 예약(`active`)은 그대로 두며, **회의에 이미 붙은 녹음도 죽인다**.
 * begin이 성공한 뒤의 예외(여기서는 상세 이동 콜백)가 그 차이를 드러낸다 — 녹음은
 * 서버에서 이미 시작됐고 오디오가 흐르고 있는데, 잘못된 정리가 마이크를 꺼 버린다.
 */
test("시작에 성공한 뒤의 예외가 이미 시작된 녹음을 죽이지 않는다", async () => {
  const mic = stubCapture();
  const onStarted = vi.fn(() => {
    throw new Error("navigation blew up");
  });
  renderDialog(onStarted);
  await passGate();
  click("녹음 시작");

  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
  // 녹음은 살아 있어야 한다 — 마이크도, 이 탭의 활성 캡처 등록도.
  expect(mic.stopTrack).not.toHaveBeenCalled();
  expect(getLiveRecorder("m7")).toBeDefined();
  expect(getLiveRecorder("m7")?.recorder.status.phase).toBe("recording");
});

test("준비 중에 취소하면 늦게 도착한 스트림을 즉시 닫고 회의를 만들지 않는다", async () => {
  const prompt = deferred<MediaStream>();
  const mic = stubCapture({ micPrompt: prompt.promise });
  const { post, onStarted } = renderDialog();
  await passGate();
  click("녹음 시작"); // 권한 프롬프트가 뜬 채로 멈춘다

  click("취소"); // 사용자가 기다리다 그만둔다
  prompt.resolve(mic.stream); // 프롬프트가 뒤늦게 허용으로 끝난다

  // 늦게 온 스트림의 주인은 아무도 아니다 — 붙들고 있으면 녹음 표시등만 켜진 채 남는다.
  await waitFor(() => expect(mic.stopTrack).toHaveBeenCalledTimes(1));
  expect(startCalls(post)).toHaveLength(0);
  expect(onStarted).not.toHaveBeenCalled();
});

/**
 * 설계 §6.4 — 사용자가 프롬프트를 한참 들여다보다 허용을 눌러도 녹음은 시작돼야 한다.
 * ready·begun의 5초 제한은 이 대기에 걸리지 않는다. 상한은 마이크 열기 제한
 * (MIC_OPEN_TIMEOUT_MS, 이슈 139)이고, 그 직전에 답해도 성공한다.
 */
test("권한 프롬프트 대기에는 5초 제한이 걸리지 않는다", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const prompt = deferred<MediaStream>();
  const mic = stubCapture({ micPrompt: prompt.promise });
  const { post, onStarted } = renderDialog();
  await passGate();
  click("녹음 시작");

  await vi.advanceTimersByTimeAsync(MIC_OPEN_TIMEOUT_MS - 1_000); // 상한 직전
  expect(startCalls(post)).toHaveLength(0); // 아직 준비 중이라 회의도 없다
  expect(mic.stopTrack).not.toHaveBeenCalled(); // 그리고 포기하지도 않았다

  prompt.resolve(mic.stream);
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
});

test("시작 요청이 도는 동안 버튼을 다시 눌러도 회의를 두 번 만들지 않는다", async () => {
  const prompt = deferred<MediaStream>();
  const mic = stubCapture({ micPrompt: prompt.promise });
  const { post, onStarted } = renderDialog();
  await passGate();
  click("녹음 시작");
  click("녹음 시작"); // 연타
  click("녹음 시작");

  prompt.resolve(mic.stream);
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
  expect(startCalls(post)).toHaveLength(1);
  expect(mic.capture).toHaveLength(1);
});

/**
 * 데스크톱 앱의 시스템 오디오 스킴을 흉내낸다. 브라우저에는 그 스킴이 없어 fetch가 거부된다 —
 * `desktop: false`가 그 상태다.
 */
function stubSystemAudio(
  options: { desktop?: boolean; pcmStatus?: number } = {},
) {
  const fetchMock = vi.fn(async (url: string) => {
    if (options.desktop === false) throw new TypeError("unknown scheme");
    if (url.endsWith("/status"))
      return new Response(JSON.stringify({ available: true, busy: false }));
    if ((options.pcmStatus ?? 200) !== 200)
      return new Response("{}", { status: options.pcmStatus });
    return new Response(new ReadableStream<Uint8Array>());
  });
  vi.stubGlobal("fetch", fetchMock);
  const pcmCalls = () =>
    fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/pcm"));
  return { fetchMock, pcmCalls };
}

test("브라우저에서는 시스템 오디오 옵션을 보여주지 않는다", async () => {
  stubCapture();
  const sys = stubSystemAudio({ desktop: false });
  renderDialog();
  await passGate();
  await waitFor(() => expect(sys.fetchMock).toHaveBeenCalled());
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
});

test("데스크톱에서는 옵션이 켜진 채로 보이고, 시스템 오디오와 함께 녹음을 시작한다", async () => {
  stubCapture();
  const sys = stubSystemAudio();
  const { onStarted } = renderDialog();
  await passGate();
  const toggle = await screen.findByRole("switch", {
    name: "시스템 오디오도 녹음",
  });
  expect(toggle).toBeChecked();
  click("녹음 시작");
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
  expect(sys.pcmCalls()).toHaveLength(1);
});

test("옵션을 끄면 시스템 오디오를 열지 않고, 그 선택을 기억한다", async () => {
  stubCapture();
  const sys = stubSystemAudio();
  const { onStarted } = renderDialog();
  await passGate();
  fireEvent.click(
    await screen.findByRole("switch", { name: "시스템 오디오도 녹음" }),
  );
  click("녹음 시작");
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith("m7"));
  expect(sys.pcmCalls()).toHaveLength(0);
  expect(localStorage.getItem("damwha:live-system-audio")).toBe("off");
});

test("시스템 오디오를 열지 못하면 회의를 만들지 않고 마이크도 닫는다", async () => {
  const mic = stubCapture();
  stubSystemAudio({ pcmStatus: 503 });
  const { post } = renderDialog();
  await passGate();
  await screen.findByRole("switch", { name: "시스템 오디오도 녹음" });
  click("녹음 시작");
  expect(
    await screen.findByText("시스템 오디오를 열지 못했어요"),
  ).toBeInTheDocument();
  expect(startCalls(post)).toHaveLength(0);
  expect(mic.stopTrack).toHaveBeenCalled();
});
