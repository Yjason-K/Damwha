import { postLiveChunk, postLiveStop } from "../api/live";
import type { LiveStopResponse } from "../api/types";
import {
  LiveCaptureCancelled,
  LiveRecorder,
  type OpenSystemAudio,
  type RecorderFailure,
  type RecorderStatus,
} from "./live-recorder";
import { toast } from "@/shared/ui/use-toast";
import { apiClient, isApiError } from "@/shared/api/client";

/**
 * 브라우저 탭 하나가 가지는 활성 녹음 하나. 다이얼로그("녹음 시작"을 누른 자리라 마이크
 * 권한을 그 자리에서 받아야 한다)가 만들고, 회의 상세 화면(`pages/meeting.tsx`)이
 * 리마운트를 사이에 두고 이어받아 상태를 배너에 잇고 종료를 부른다. 서버가 'recording'
 * 회의를 하나로 제한하므로(설계 §10.2) 탭 하나에 활성 레코더 하나면 충분해 모듈 스코프
 * 싱글턴에 둔다.
 */
export type LiveCapture = {
  recorder: LiveRecorder;
  /**
   * POST .../live/stop의 응답(outcome). LiveRecorder.stop()의 postStop 계약은
   * Promise<void>라 반환값을 보지 않으므로, stop()이 끝난 뒤 이 값을 읽어
   * discarded/stopping을 가른다.
   */
  stopOutcome: { current: LiveStopResponse | null };
};

type ActiveCapture = LiveCapture & {
  /** 준비만 된 캡처는 아직 회의가 없다 — 회의는 준비가 끝난 뒤에야 만들어진다 (설계 §6). */
  meetingId: string | null;
  /** 회의 상세 화면이 마운트돼 있을 때만 존재 — 배너의 실시간 상태(backlogMs/failed) 구독. */
  pageListener: ((status: RecorderStatus) => void) | null;
  /** 실패를 딱 한 번만 토스트한다 — onStatus는 상태가 바뀔 때마다 계속 불린다. */
  toasted: boolean;
  systemAudioLostToasted: boolean;
  /** 지금 정체 구간을 이미 알렸다. 다시 `on`이 되면 내려서 다음 정체에 또 알린다. */
  systemAudioStallToasted: boolean;
  /** 무음 안내는 세션에 한 번 — 회의 내내 조용한 상대에게 반복하면 소음이다. */
  systemAudioSilentToasted: boolean;
  /** 토스트로 알린 입력 전환 횟수. 전환이 또 일어나면 또 알린다. */
  micSwitchesToasted: number;
};

const FAILURE_MESSAGE: Record<RecorderFailure, string> = {
  buffer_overflow: "업로드가 너무 밀려 더 버틸 수 없었어요.",
  device_ended: "마이크 연결이 끊겼어요.",
  upload_failed: "업로드에 실패했어요.",
  capture_flush_failed: "마지막 오디오를 받아 오지 못했어요.",
};

let active: ActiveCapture | null = null;

/**
 * React 트리 밖의 구독자(라우트 오류 화면). 레코더 상태가 바뀌거나 캡처가 회의에 붙고
 * 떨어질 때 알린다. `useSyncExternalStore`가 비교할 값으로 `version`을 쓴다 — 스냅숏
 * 객체를 매번 새로 만들면 렌더가 끝나지 않는다.
 */
const sessionListeners = new Set<() => void>();
let sessionVersion = 0;

function notifySession(): void {
  sessionVersion++;
  for (const listener of sessionListeners) listener();
}

export function subscribeLiveSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

export function liveSessionVersion(): number {
  return sessionVersion;
}

/** 세션의 종결 결과 — 회의 하나가 어떻게 끝났는가. 서버 ACK의 증거는 `stopOutcome`뿐이다. */
export type RecordingEnd = "acked" | "discarded" | "sealed" | "failed";

/** desktop/src/app/meeting-detection.ts의 `RecordingSnapshot`과 필드가 같아야 한다. */
export interface RecordingSnapshot {
  phase: "idle" | "starting" | "recording" | "stopping" | "ended";
  meetingId: string | null;
  /** 실패가 기록됐다. 서버가 ACK해도 참으로 남는다. */
  failed: boolean;
  systemAudioLost: boolean;
  /** 시스템 오디오 바이트가 끊겼다(이슈 107 DCS-6). 다시 오면 거짓으로 돌아간다. */
  systemAudioStalled: boolean;
  /** 입력 장치가 사라져 기본 입력으로 옮겨 갔다. */
  micSwitched: boolean;
  end: RecordingEnd | null;
}

/**
 * 마지막 세션의 종결 스냅숏. `active`와 따로 두는 이유: 화면의 종료는 `clearLiveCapture`로
 * `active`를 지우므로, 그 뒤에도 main이 결과를 읽어야 한다. 새 시작이 지운다.
 */
let lastEnd: RecordingSnapshot | null = null;

const IDLE_SNAPSHOT: RecordingSnapshot = {
  phase: "idle",
  meetingId: null,
  failed: false,
  systemAudioLost: false,
  systemAudioStalled: false,
  micSwitched: false,
  end: null,
};

function endOf(entry: ActiveCapture): RecordingEnd | null {
  const { status } = entry.recorder;
  if (!status.stopSettled && status.sealed === null) return null;
  const outcome = entry.stopOutcome.current;
  if (outcome?.outcome === "discarded") return "discarded";
  // 4시간 상한만 정상 종료다. 스위퍼의 봉인(`sealed`)은 회의가 이어지는 중에 끊긴 것이다.
  if (status.sealed === "duration_limit") return "sealed";
  if (status.sealed !== null) return "failed";
  // postLiveStop은 200일 때만 outcome을 채운다 — Promise 완료가 아니라 이것이 ACK의 증거다.
  return outcome !== null ? "acked" : "failed";
}

function snapshotOf(entry: ActiveCapture): RecordingSnapshot {
  const { status } = entry.recorder;
  const end = endOf(entry);
  return {
    // ended는 end가 있을 때만이다. 실패했지만 서버 stop이 아직 필요한 캡처는 recording이다.
    phase:
      end !== null
        ? "ended"
        : status.phase === "stopping"
          ? "stopping"
          : "recording",
    meetingId: entry.meetingId,
    failed: status.failed !== null,
    systemAudioLost: status.systemAudio === "lost",
    systemAudioStalled: status.systemAudio === "stalled",
    micSwitched: status.micSwitches > 0,
    end,
  };
}

/** main이 2초마다 묻는 녹음 상태 (설계 §4.4). */
export function liveSessionSnapshot(): RecordingSnapshot {
  if (starting !== null) {
    return { ...IDLE_SNAPSHOT, phase: "starting" };
  }
  if (active?.meetingId != null) return snapshotOf(active);
  return lastEnd ?? IDLE_SNAPSHOT;
}

/**
 * 이 캡처가 아직 **살아 있는** 녹음인가 — 새 녹음을 막을 근거가 되는 유일한 조건이다.
 *
 * `meetingId`만 보면 안 된다: 서버가 4시간 상한에서 스스로 봉인하면(`duration_limit`)
 * 회의가 recording을 벗어나 배너와 종료 버튼이 사라지고, `clearLiveCapture`를 부르는
 * 유일한 자리(`pages/meeting.tsx`의 종료 성공 핸들러)에 아무도 닿지 못한다. 그러면
 * `active`는 영원히 남아 그 탭의 모든 새 녹음이 "진행 중인 녹음을 먼저 종료해 주세요."로
 * 거절된다 — 새로고침 전까지. (수용 테스트 R9.)
 *
 * 레코더가 `stopped`여도 종료 요청의 응답을 받지 못했다면 꼬리를 보존해야 한다.
 * 서버 응답을 받거나 서버가 스스로 봉인한 뒤에만 새 캡처가 그 자리를 대체한다.
 */
/**
 * 이 탭에 이미 살아 있는 녹음이 있어 새 준비를 거절했다.
 *
 * 문구가 아니라 **타입**으로 알리는 이유: 화면에 보일 문장은 화면이 정한다
 * (`fe/CLAUDE.md` — UI 문구는 한국어). 데이터 레이어가 한국어 문장을 던지면, 화면은
 * "이 Error.message는 사용자에게 보여도 되는가"를 구별할 방법이 없어 결국 레코더의
 * 진단용 영어까지 같이 토스트에 싣게 된다.
 */
export class LiveCaptureBusy extends Error {
  constructor() {
    super("a live capture is already running in this tab");
  }
}

function hasUnconfirmedStop(entry: ActiveCapture): boolean {
  return (
    entry.recorder.status.phase === "stopped" &&
    entry.recorder.status.stopSettled &&
    entry.recorder.status.sealed === null &&
    entry.stopOutcome.current === null
  );
}

function isLiveCapture(entry: ActiveCapture): boolean {
  return (
    entry.meetingId !== null &&
    entry.recorder.status.sealed === null &&
    (entry.recorder.status.phase !== "stopped" || hasUnconfirmedStop(entry))
  );
}

async function reconcileUnconfirmedStop(entry: ActiveCapture): Promise<void> {
  let stopError: unknown;
  try {
    await entry.recorder.stop();
  } catch (error) {
    stopError = error;
  }
  if (!hasUnconfirmedStop(entry)) return;

  let terminal: boolean;
  try {
    const { data } = await apiClient.get<{ status: string }>(
      `/meetings/${entry.meetingId}`,
    );
    terminal = ["uploaded", "processing", "done", "failed"].includes(
      data.status,
    );
  } catch (error) {
    if (isApiError(error) && error.statusCode === 404) terminal = true;
    else throw stopError ?? error;
  }
  if (terminal) {
    if (active === entry) {
      active = null;
      notifySession();
    }
    return;
  }
  throw stopError ?? new LiveCaptureBusy();
}

/**
 * 캡처를 준비하고 **그 순간부터** 모듈 소유자로 예약한다 (설계 §6).
 *
 * 예약이 준비보다 먼저인 이유: getUserMedia가 답하기까지 몇 초가 걸리고 그 사이 버튼을
 * 다시 누를 수 있다. 예약이 없으면 두 번째 prepare가 첫 번째를 모른 채 마이크를 하나 더
 * 열고, 둘 중 하나는 아무도 멈출 수 없는 채로 남는다.
 *
 * 이미 녹음 중이면 시작하지 않는다 — 이전 레코더를 fire-and-forget stop하면서 새 녹음을
 * 만들면 그 stop의 실패가 조용히 사라지고 두 회의가 겹친다 (설계 §6).
 */
export async function prepareLiveRecorder(
  deviceId?: string,
  openSystemAudio?: OpenSystemAudio,
): Promise<LiveCapture> {
  // 종료 응답을 잃은 세션은 먼저 재시도하고, 여전히 미확인이면 서버 상태를 본다.
  // 오프라인이거나 recording이면 꼬리와 소유자를 유지한다.
  if (active && hasUnconfirmedStop(active)) {
    await reconcileUnconfirmedStop(active);
  }
  if (active && isLiveCapture(active)) throw new LiveCaptureBusy();
  // 이전 예약 — 회의에 붙지 않은 준비이거나, 이미 끝난(봉인·실패·종료) 캡처다.
  // 새 예약을 세운 뒤에 정리한다.
  const previous = active;

  const stopOutcome: { current: LiveStopResponse | null } = { current: null };
  const recorder = new LiveRecorder({
    postChunk: postLiveChunk,
    postStop: (id, offset, final, body, elapsedMs, failure) =>
      postLiveStop(id, offset, final, body, elapsedMs, failure, (res) => {
        stopOutcome.current = res;
      }),
  });

  const entry: ActiveCapture = {
    meetingId: null,
    recorder,
    stopOutcome,
    pageListener: null,
    toasted: false,
    systemAudioLostToasted: false,
    systemAudioStallToasted: false,
    systemAudioSilentToasted: false,
    micSwitchesToasted: 0,
  };
  // 이 onStatus 슬롯은 여기서 딱 한 번만 세우고 절대 덮어쓰지 않는다 — 실패를 토스트로
  // 알리는 유일한 통로이고, 레코더는 회의 상세 화면보다 오래 산다(다른 페이지로
  // 이동해도 녹음은 계속된다). 배너가 필요로 하는 실시간 상태는 pageListener로 따로
  // 전달한다 — subscribeLiveStatus만 그 필드를 건드린다.
  recorder.onStatus = (status) => {
    if (status.failed && !entry.toasted) {
      entry.toasted = true;
      toast({
        variant: "error",
        title: "녹음이 중단됐어요",
        description: `${FAILURE_MESSAGE[status.failed]} 지금까지 녹음된 내용은 남아 있어요.`,
      });
    }
    if (status.systemAudio === "lost" && !entry.systemAudioLostToasted) {
      entry.systemAudioLostToasted = true;
      toast({
        variant: "error",
        title: "시스템 오디오 녹음이 끊겼어요",
        description:
          "마이크는 계속 녹음하고 있어요. 이제부터 상대방 목소리는 녹음되지 않아요.",
      });
    }
    if (status.systemAudio === "stalled" && !entry.systemAudioStallToasted) {
      entry.systemAudioStallToasted = true;
      toast({
        variant: "error",
        title: "시스템 오디오가 들어오지 않아요",
        description:
          "마이크는 계속 녹음하고 있어요. 출력 장치를 바꿨다면 녹음을 다시 시작해야 상대방 목소리가 녹음돼요.",
      });
    } else if (status.systemAudio === "on") {
      entry.systemAudioStallToasted = false;
    }
    if (status.systemAudioSilent && !entry.systemAudioSilentToasted) {
      entry.systemAudioSilentToasted = true;
      toast({
        title: "시스템 오디오가 1분째 조용해요",
        description:
          "상대방 소리가 들리는데도 이 안내가 보이면 시스템 설정 › 개인정보 보호 및 보안 › 화면 및 시스템 오디오 녹음에서 담화를 허용했는지 확인하세요.",
      });
    }
    if (status.micSwitches > entry.micSwitchesToasted) {
      entry.micSwitchesToasted = status.micSwitches;
      toast({
        title: "마이크가 바뀌었어요",
        description:
          "쓰던 입력 장치가 끊겨 기본 입력으로 이어서 녹음하고 있어요.",
      });
    }
    // end는 meetingId가 지워지기 전에(clearLiveCapture보다 먼저) 여기서 쓴다.
    if (
      entry.meetingId !== null &&
      (active === entry || lastEnd?.meetingId === entry.meetingId)
    ) {
      const snap = snapshotOf(entry);
      if (snap.end !== null) lastEnd = snap;
    }
    entry.pageListener?.(status);
    notifySession();
  };

  // 예약은 **첫 await 이전에** 끝낸다. 이 함수의 비동기 앞부분에서 예약하면 같은 tick의
  // 두 번째 클릭이 예약을 못 보고 마이크를 하나 더 연다.
  active = entry;
  if (previous) await previous.recorder.dispose();
  try {
    await recorder.prepare(deviceId, openSystemAudio);
  } finally {
    // 준비에 실패했거나, 준비 중에 다른 시작이 소유권을 가져갔으면 예약을 놓는다.
    if (active === entry && recorder.status.phase !== "prepared") active = null;
  }
  return entry;
}

/**
 * 준비된 캡처를 방금 만들어진 회의에 붙인다 (설계 §6.5).
 *
 * 실패하면 서버에 남은 그 회의를 0바이트 stop으로 정리한다 — id를 알고 있으므로
 * orphan 스캐너를 90초 기다릴 이유가 없다. 생성 POST는 재시도하지 않는다 (설계 §6).
 */
export async function beginLiveCapture(
  capture: LiveCapture,
  meetingId: string,
): Promise<void> {
  const entry = active;
  if (!entry || entry.recorder !== capture.recorder) {
    // 이 캡처는 이미 다른 시작에 밀렸다. 방금 만든 회의만 정리하고 끝낸다.
    await discardMeeting(capture, meetingId);
    throw new LiveCaptureCancelled(
      "this capture was superseded by another start",
    );
  }
  entry.meetingId = meetingId;
  notifySession();
  try {
    await capture.recorder.begin(meetingId);
  } catch (err) {
    if (active === entry) {
      active = null;
      notifySession();
    }
    await discardMeeting(capture, meetingId);
    throw err;
  }
}

/**
 * 준비만 하고 회의에 붙지 않은 캡처를 취소한다. 활성 녹음(회의가 있는 캡처)은 건드리지
 * 않는다 — 라우트 전환이나 모달 닫기가 진행 중인 녹음을 끝내면 안 된다 (설계 §6).
 */
export async function cancelLivePreparation(): Promise<void> {
  const entry = active;
  if (!entry || entry.meetingId !== null) return;
  active = null;
  await entry.recorder.dispose();
}

/** 붙이지 못한 회의를 0바이트 stop으로 지운다. 실패해도 orphan 스캐너가 회수한다. */
export async function discardMeeting(capture: LiveCapture, meetingId: string) {
  await postLiveStop(meetingId, 0, 0, new Uint8Array(0), 0, null, (res) => {
    capture.stopOutcome.current = res;
  }).catch(() => undefined);
}

/**
 * 녹음 시작 흐름(`start-live.ts`)이 진행 중이라는 예약. 모달이든 회의 감지 카드든 시작은
 * 이 예약 하나를 거치므로, 준비(getUserMedia 몇 초)와 생성 POST 사이에 다른 시작이 끼어
 * 마이크를 하나 더 열거나 회의를 둘 만드는 일이 없다. 끝나면(성공·실패·취소 무관) 풀린다.
 */
let starting: Promise<void> | null = null;

export function isLiveStarting(): boolean {
  return starting !== null;
}

/** 진행 중인 시작이 끝날 때까지 기다린다. 없으면 바로 돌아온다. 시작의 실패는 전하지 않는다. */
export async function awaitLiveStart(): Promise<void> {
  await starting;
}

/**
 * 시작 예약을 세우고 놓는 함수를 돌려준다. 이미 시작 중이거나, 살아 있는 녹음 또는 회의에
 * 붙지 않은 준비만 된 캡처가 있으면 `LiveCaptureBusy`다.
 */
export function reserveLiveStart(): () => void {
  if (
    starting ||
    (active &&
      ((isLiveCapture(active) && !hasUnconfirmedStop(active)) ||
        active.meetingId === null))
  )
    throw new LiveCaptureBusy();
  lastEnd = null; // 새 세션의 첫 조회에 이전 세션의 end가 보이면 안 된다
  let release!: () => void;
  starting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const mine = starting;
  notifySession();
  return () => {
    if (starting === mine) {
      starting = null;
      notifySession();
    }
    release();
  };
}

/**
 * 화면(회의 화면·오류 화면)에서 이 캡처를 멈추는 공용 경로. 시작 흐름이 아직 begin() ACK를
 * 기다리는 중이면 그 뒤에 멈춘다 — 먼저 멈추면 늦게 온 ACK가 레코더를 다시 `recording`으로
 * 되돌리고 4시간 상한 타이머까지 건다. 데스크톱 브리지(`stopLiveRecording`)와 같은 순서다.
 */
export async function stopLiveCapture(capture: LiveCapture): Promise<void> {
  await awaitLiveStart();
  await capture.recorder.stop();
}

/** 이 회의 id의 활성 레코더. 다른 회의거나 없으면 undefined. */
export function getLiveRecorder(meetingId: string): LiveCapture | undefined {
  return active?.meetingId === meetingId ? active : undefined;
}

/**
 * 회의 상세 화면(배너)이 실시간 상태(backlogMs/failed)를 받을 콜백을 등록/해제한다.
 * recorder.onStatus 자체는 건드리지 않는다 — 그 슬롯은 prepareLiveRecorder가 실패 토스트용
 * 으로 이미 쓰고 있고, 페이지가 마운트돼 있지 않아도 계속 살아 있어야 한다. 화면이
 * 없어지면(unmount) null로 부른다.
 */
export function subscribeLiveStatus(
  meetingId: string,
  listener: ((status: RecorderStatus) => void) | null,
): void {
  if (active?.meetingId === meetingId) active.pageListener = listener;
}

/** 종료 뒤 정리. 이미 다른 회의로 넘어갔으면(다른 녹음이 새로 시작됐으면) 손대지 않는다. */
export function clearLiveCapture(meetingId: string): void {
  if (active?.meetingId === meetingId) {
    active = null;
    notifySession();
  }
}

/**
 * 서버의 종료 ACK가 아직 없는 캡처 — 화면이 깨졌을 때 오류 화면이 종료를 맡을 대상이다.
 * 살아 있는 캡처뿐 아니라 레코더 실패로 `stopped`에 수렴했지만 서버 stop을 아직 못 보낸
 * 캡처와 응답을 잃은 캡처도 포함한다(`finishLiveCapture`와 같은 범위). 서버가 스스로
 * 봉인한 캡처는 더 보낼 것이 없어 뺀다.
 */
export function getUnfinishedLiveCapture():
  | (LiveCapture & { meetingId: string })
  | undefined {
  if (
    active === null ||
    active.meetingId === null ||
    active.recorder.status.sealed !== null ||
    active.stopOutcome.current !== null
  )
    return undefined;
  return { ...active, meetingId: active.meetingId };
}

/**
 * 데스크톱 앱의 종료 handshake가 쓴다. 창을 닫으면 렌더러가 파괴돼 stop()이 아예 불리지
 * 않으므로(이 코드베이스에 beforeunload 훅이 없다), main이 종료 전에 이것을 물어본다.
 */
export function hasLiveCapture(): boolean {
  return active !== null && isLiveCapture(active);
}

/**
 * 활성 녹음을 화면의 종료 버튼과 **같은 경로**로 중지한다. 별도 종료 경로를 만들면 둘이
 * 갈라져, 화면으로 끝낸 녹음과 앱 종료로 끝낸 녹음의 마감이 달라진다.
 */
export async function stopActiveLiveCapture(): Promise<void> {
  if (active === null || !isLiveCapture(active)) return;
  await active.recorder.stop();
}

/**
 * 레코더 실패로 이미 `stopped`에 수렴한 세션에도 서버 stop을 보낸다 — `stopActiveLiveCapture`는
 * 살아 있는 캡처만 멈추므로 이 경우 회의가 `recording`에 남는다. `stop()`은 중복 호출에 같은
 * Promise를 돌려준다.
 */
export async function finishLiveCapture(): Promise<void> {
  if (active === null || active.meetingId === null) return;
  await active.recorder.stop();
}
