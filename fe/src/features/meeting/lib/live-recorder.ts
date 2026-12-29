// "설계 §N": §2.x·§3.3.2·§5.x는 docs/superpowers/specs/2026-09-05-live-recording-browser-capture-design.md,
// §3.3·§4.2·§6(번호 항목은 "§6의 N번")·§7은 docs/superpowers/specs/2026-09-07-live-recording-capture-hardening-design.md.
import { ChunkAccumulator, SR } from "./pcm-convert";
import { SystemAudioMixer } from "./pcm-mix";
import type { WorkletCommand, WorkletEvent } from "./pcm-worklet-protocol";
// Vite 문서가 명시한 워크릿 로딩 패턴: `new URL('./pcm-worklet.ts', import.meta.url)`은
// 정적 에셋 규칙("URL이 정적으로 분석 가능해야 하고, 아니면 코드가 그대로 남아 런타임
// 오류가 난다")을 따르지만, .ts 파일은 Vite의 에셋 목록에도 assetsInclude에도 없다 —
// 그 경로를 태우면 트랜스파일 없이 원본 TS 소스를 그대로 복사해 낸다(TS 전용 구문이
// 그대로 남아 브라우저가 파싱조차 못 한다). `?worker&url`은 대상을
// Rollup 워커 빌드로 한 번 더 태워 TS→JS 트랜스파일을 거친 뒤 그 산출물의 URL만 돌려준다
// (Worker를 생성하지 않는다 — AudioWorkletNode가 필요한 건 URL이지 Worker 인스턴스가
// 아니다). 빌드 산출물은 `pnpm fe verify:worklet`이 검사한다.
import pcmWorkletUrl from "./pcm-worklet.ts?worker&url";
import { SystemAudioUnavailable } from "./system-audio";
import { SystemAudioHealth } from "./system-audio-health";

export const BUFFER_LIMIT_MS = 60_000;
export const BACKLOG_WARN_MS = 30_000;
const CHUNK_MS = 1024;

/**
 * 준비 단계의 ACK 한도 (설계 §6의 4·6번). ctx.resume·ready·begun이 각각 이 시간을 받는다.
 * 권한 프롬프트에는 이 5초를 걸지 않는다 — 사람이 프롬프트를 읽는 시간을 실패로 세면
 * origin당 첫 녹음이 반응 속도 때문에 실패한다. 권한 창을 포함한 마이크 열기는
 * `MIC_OPEN_TIMEOUT_MS`가 따로 잰다.
 */
export const PREPARE_ACK_TIMEOUT_MS = 5_000;
export const FLUSH_ACK_TIMEOUT_MS = 2_000;
export const DRAIN_TIMEOUT_MS = 60_000;
export const MAX_CAPTURE_MS = 4 * 60 * 60 * 1000;
export const MIC_REOPEN_TIMEOUT_MS = 5_000;
/**
 * 시작할 때 마이크를 여는 상한 (이슈 139). 처음 쓰는 마이크는 macOS 권한 창에 답할 때까지 `getUserMedia`가 멈춘다
 * (실측 11분, 그동안 Chromium이 오디오 서비스를 4분마다 죽였다). 상한이 없으면 시작 예약이 영영 남아 새 녹음·녹음 종료·
 * 오류 화면의 새로고침이 다 막힌다. 30초는 그 창을 읽을 시간이고 — 권한이 있으면 실측 ≤623ms — 넘기면 답한 뒤 다시
 * 시작하면 된다. 권한 창은 앱마다 한 번이라 그 비용도 한 번이다.
 */
export const MIC_OPEN_TIMEOUT_MS = 30_000;
/** 시작할 때 시스템 오디오를 여는 상한 (이슈 139). 실측 ≤698ms, 권한을 준 직후 첫 회 3,016ms. */
export const SYSTEM_AUDIO_OPEN_TIMEOUT_MS = 10_000;

/** 게이트가 녹음을 막는 이유 (설계 §5.2). 전부 시작 **전에** 드러나야 한다. */
export type CaptureBlock = "insecure" | "denied" | "no_device" | "unavailable";

export type CaptureSupport =
  | { ok: true }
  | { ok: false; reason: Exclude<CaptureBlock, "unavailable"> };

/** 회의를 만들기 전에 부른다. 원 설계에서 회의 중간에 audio_device_failed로 터지던 실패를
 *  전부 시작 전으로 옮긴다 (설계 §5.2). */
export async function checkCaptureSupport(): Promise<CaptureSupport> {
  // insecure context에서는 navigator.mediaDevices 자체가 undefined다. localhost는
  // secure context지만 http://192.168.x.x는 아니다 — 기기를 분리하는 날 걸린다.
  if (!navigator.mediaDevices?.getUserMedia)
    return { ok: false, reason: "insecure" };
  try {
    const st = await navigator.permissions?.query({
      name: "microphone" as PermissionName,
    });
    if (st?.state === "denied") return { ok: false, reason: "denied" };
  } catch {
    /* permissions.query를 지원하지 않는 브라우저 — 계속 진행한다 */
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  if (!devices.some((d) => d.kind === "audioinput")) {
    return { ok: false, reason: "no_device" };
  }
  return { ok: true };
}

export type CaptureDevices =
  | { ok: true; devices: MediaDeviceInfo[] }
  | { ok: false; reason: CaptureBlock };

/**
 * 사용자가 할 수 있는 일이 셋 다 다르다 — 사이트 설정에서 허용하기(denied), 마이크
 * 연결하기(no_device), 점유한 앱 닫기(unavailable). DOMException의 message는 진단용
 * 영어라 쓰지 않는다.
 */
function blockOf(error: unknown): CaptureBlock {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "no_device";
  if (name === "NotReadableError" || name === "AbortError")
    return "unavailable";
  return "denied";
}

/**
 * live 탭이 열릴 때 부른다: 권한을 **요청**하고 고를 수 있는 마이크를 돌려준다.
 *
 * checkCaptureSupport와 달리 프롬프트를 띄우는 이유는 label 때문이다 — 승인 전
 * enumerateDevices()는 label이 빈 문자열이라 "마이크 1/2"밖에 못 보여주고, 그러면
 * 사용자는 무엇을 고르는지 모른 채 고르게 된다. 순서도 그래서 이렇다: 먼저 프롬프트를
 * 띄워도 소용없는 경우(insecure·이미 거부됨·장치 없음)를 걸러내고, 그 다음에 묻는다.
 *
 * 프롬프트용 스트림은 그 자리에서 닫는다. 붙들고 있으면 다이얼로그를 열어 둔 내내
 * 브라우저 녹음 표시등이 켜져 있다 (설계 §6의 4번). 실제 캡처는 prepare()가 자기 제약으로
 * (AGC·노이즈 억제 끔 — 설계 §2.4) 다시 연다: 권한은 이미 받았으므로 다시 묻지 않는다.
 */
export async function requestCaptureDevices(): Promise<CaptureDevices> {
  const support = await checkCaptureSupport();
  if (!support.ok) return support;
  let probe: MediaStream;
  try {
    probe = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    return { ok: false, reason: blockOf(err) };
  }
  probe.getTracks().forEach((t) => t.stop());
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === "audioinput",
  );
  if (devices.length === 0) return { ok: false, reason: "no_device" };
  return { ok: true, devices };
}

export type RecorderFailure =
  | "buffer_overflow"
  | "device_ended"
  | "upload_failed"
  | "capture_flush_failed";

/**
 * 재시도로 회복될 수 없는 업로드 거절. 재동기화할 오프셋 없는 거절은 다시 보내도 같은
 * 답이 온다 — 무한 재시도하다 60초 뒤 buffer_overflow로 죽는 대신 그 자리에서 끝낸다.
 */
export class LiveUploadRejected extends Error {}

/**
 * 준비가 취소됐다. 실패가 아니라 사용자의 취소·다른 시작에 밀린 것이므로, 호출자가
 * 오류 토스트를 띄우지 않고 조용히 접을 수 있도록 다른 타입으로 구별한다 (설계 §6의 4번).
 */
export class LiveCaptureCancelled extends Error {
  constructor(message = "capture preparation was cancelled") {
    super(message);
  }
}

/**
 * 서버가 스스로 봉인한 사유. duration_limit은 4시간 상한에 닿은 정상 종료이고, sealed는
 * 스위퍼나 다른 경로가 이 세션을 이미 닫았다는 뜻이다 (설계 §3.3·§4.2).
 */
export type ServerSeal = "sealed" | "duration_limit";

/**
 * 시스템 오디오(16 kHz·mono·int16 LE 바이트) 스트림을 연다. 데스크톱 앱에서만 주어진다. 스트림을 cancel하면
 * 데스크톱 쪽 헬퍼가 꺼져야 한다.
 */
export type OpenSystemAudio = () => Promise<ReadableStream<Uint8Array>>;

/**
 * AGC·노이즈 억제·에코 제거는 신호를 변형해 ECAPA 임베딩과 정본 STT를 같이 나쁘게 만든다
 * (설계 §2.4).
 */
function micConstraints(deviceId?: string): MediaTrackConstraints {
  return {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 1,
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  };
}

/**
 * 시스템 오디오의 상태. `lost`는 녹음 도중 스트림이 끝났다는 뜻이다 — 마이크는 계속 녹음되므로
 * 캡처 실패(`failed`)로 올리지 않는다. `stalled`는 스트림은 열려 있는데 바이트가 끊긴 것이다
 * (이슈 107 DCS-6).
 */
export type SystemAudioState = "off" | "on" | "stalled" | "lost";

/** 시스템 오디오 정체·무음 판정 간격. 마이크 프레임과 따로 돈다 — Worklet이 멈추면 판정도 멈추면 안 된다. */
const SYSTEM_AUDIO_CHECK_MS = 1_000;

export type RecorderPhase =
  | "idle"
  | "preparing"
  | "prepared"
  | "recording"
  | "stopping"
  | "stopped";

export interface RecorderStatus {
  backlogMs: number;
  failed: RecorderFailure | null;
  sealed: ServerSeal | null;
  /**
   * `sealed !== null`을 그대로 옮긴 값. 읽는 곳이 테스트뿐이다 — 필드 정리는 이슈 240.
   */
  sealedByServer: boolean;
  phase: RecorderPhase;
  /**
   * begun ACK가 와 캡처가 실제로 시작된 시각(epoch ms). 회의에 붙은 뒤에도 ACK를 기다리는 동안은
   * null이다 — 화면이 워커보다 먼저 "녹음 중"을 말하는 근거라, 캡처 전에 서면 안 된다 (이슈 327).
   */
  captureStartedAt: number | null;
  systemAudio: SystemAudioState;
  /**
   * 재생이 없거나 TCC 권한이 없을 때 같은 모양이라 장애가 아니라 확인 안내의 근거다
   * (system-audio-health.ts).
   */
  systemAudioSilent: boolean;
  micSwitches: number;
  /**
   * `stop()`이 (성공이든 실패든) 끝났다. `phase: "stopped"`는 실패·봉인으로도 오므로 서버 stop을
   * 시도했는지는 이 값만 안다. `stop()`의 finally에서 `stopped`로 가기 직전에 선다.
   */
  stopSettled: boolean;
}

/**
 * 업로드 응답. expected는 서버의 확정 경계이고, code가 있으면 재동기화가 아니라 종료 사유다.
 */
export interface PostResult {
  status: 200 | 409;
  expected: number;
  code?: ServerSeal;
}

function ackSlot() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** `withTimeout`의 상한에 걸렸다. 단계 자신의 실패와 가른다. */
export class LiveStepTimeout extends Error {}

/**
 * 정해진 시간 안에 끝나지 않으면 던진다. 성공하면 타이머를 반드시 지운다 — 남겨 두면
 * 이미 끝난 준비가 몇 초 뒤에 깨어나 테스트의 fake timer와 실제 탭 모두를 어지럽힌다.
 */
export async function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new LiveStepTimeout(message)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export class LiveRecorder {
  offset = 0;
  status: RecorderStatus = {
    backlogMs: 0,
    failed: null,
    sealed: null,
    sealedByServer: false,
    phase: "idle",
    captureStartedAt: null,
    systemAudio: "off",
    systemAudioSilent: false,
    micSwitches: 0,
    stopSettled: false,
  };
  onStatus: (s: RecorderStatus) => void = () => {};

  private queue: { body: Uint8Array; elapsedMs: number }[] = [];
  private pump: Promise<void> | null = null;
  private meetingId = "";
  private startedAt = 0;
  /** 마지막으로 캡처된 프레임의 경과값. 큐에 못 들어간(청크 미완성) 꼬리를 stop()이
   *  봉인할 때, 그 시점(전송 시각)이 아니라 이 값(캡처 시각)을 실어 보낸다. */
  private lastCaptureElapsedMs = 0;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private node: AudioWorkletNode | null = null;
  private mixer: SystemAudioMixer | null = null;
  private readonly systemHealth = new SystemAudioHealth();
  private systemCheck: ReturnType<typeof setInterval> | null = null;
  private systemReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private readonly chunks = new ChunkAccumulator();
  private generation = 0;
  private ready = ackSlot();
  private begun = ackSlot();
  private flushed = ackSlot();
  private flushDone = false;
  private captureTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * 실패·봉인 뒤에 `enqueue`가 되돌려보낸 청크가 있는가.
   *
   * `device_ended`의 flush 창이 이걸 필요로 한다: fail()이 flush를 보낸 뒤 도착한 자투리가
   * accumulator에서 완전한 청크를 완성하면 `enqueue`가 그것을 버리는데(이미 failed),
   * 남은 나머지는 accumulator에 남는다 — 큐가 비어 있어도 그 나머지는 **구멍 뒤** 바이트다.
   */
  private droppedChunk = false;
  private stopping: Promise<void> | null = null;
  private stopTail: Uint8Array | null = null;
  private releasing: Promise<void> | null = null;

  constructor(
    private readonly deps: {
      postChunk: (
        id: string,
        offset: number,
        body: Uint8Array,
        elapsedMs: number,
      ) => Promise<PostResult>;
      postStop?: (
        id: string,
        offset: number,
        final: number,
        body: Uint8Array,
        elapsedMs: number,
        failure: RecorderFailure | null,
      ) => Promise<PostResult>;
      retryDelayMs?: number;
      bufferLimitMs?: number;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return this.deps.now ? this.deps.now() : performance.now();
  }

  /**
   * 마이크·AudioContext·Worklet을 회의 **없이** 먼저 확보한다 (설계 §6).
   *
   * 이 순서가 이 클래스의 존재 이유다. 회의를 먼저 만들면 권한 거절·장치 부재·Worklet
   * 로딩 실패가 전부 빈 회의를 서버에 남기고, 그 회의는 부분 유일 인덱스로 다음 녹음까지
   * 막는다. 여기까지 성공한 캡처만 `/meetings/live`를 부를 자격을 얻는다.
   */
  async prepare(
    deviceId?: string,
    openSystemAudio?: OpenSystemAudio,
  ): Promise<void> {
    if (this.status.phase !== "idle") {
      throw new Error(`cannot prepare a recorder in ${this.status.phase}`);
    }
    const gen = this.generation;
    this.setPhase("preparing");
    let stream: MediaStream;
    const opening = navigator.mediaDevices.getUserMedia({
      audio: micConstraints(deviceId),
    });
    try {
      // 설계 §6의 4번은 권한 창에 상한을 두지 않았다 — 사람이 읽는 시간을 실패로 세지 않으려고. 그 대가가 이슈 139였다:
      // 답하지 않은 권한 창 하나가 시작 예약을 영영 붙든다. 상한은 그 창을 읽을 만큼 길게 둔다(MIC_OPEN_TIMEOUT_MS).
      stream = await withTimeout(
        opening,
        MIC_OPEN_TIMEOUT_MS,
        "the microphone did not open in time",
      );
    } catch (err) {
      void opening.then(
        (late) => late.getTracks().forEach((t) => t.stop()),
        () => undefined,
      );
      await this.endCapture();
      throw err;
    }
    if (gen !== this.generation) {
      stream.getTracks().forEach((t) => t.stop());
      throw new LiveCaptureCancelled();
    }
    this.stream = stream;

    try {
      // 요청한 sampleRate를 일부 브라우저는 생성자에서 곧바로 거부한다.
      const ctx = new AudioContext({ sampleRate: SR });
      // this.ctx를 여기서 바로 세운다 — 아래 어느 단계에서 던지든 release()가 이 ctx를
      // 찾아 닫을 수 있어야 한다.
      this.ctx = ctx;
      // 요청한 sampleRate를 user agent가 만족하지 않을 수 있다. 48 kHz PCM에 16 kHz
      // 헤더를 씌우면 느리고 낮아진 정본이 조용히 만들어진다 (설계 §2.3).
      if (ctx.sampleRate !== SR) {
        throw new Error(`browser gave ${ctx.sampleRate} Hz, need ${SR} Hz`);
      }
      await ctx.audioWorklet.addModule(pcmWorkletUrl);
      this.checkGeneration(gen);

      const node = new AudioWorkletNode(ctx, "pcm-processor");
      this.node = node;
      // 핸들러를 연결 **전에** 건다 — ready는 첫 유효 입력 quantum에서 오므로 연결 뒤에
      // 걸면 그 첫 메시지를 놓칠 수 있다.
      node.port.onmessage = (e: MessageEvent<WorkletEvent>) =>
        this.onWorkletEvent(e.data);
      this.source = ctx.createMediaStreamSource(stream);
      this.source.connect(node);
      // gain=0을 거쳐 destination에 잇는다 — 연결되지 않은 노드는 처리 수명을 잃고,
      // 그냥 이으면 마이크 소리가 스피커로 되돌아 하울링이 된다 (설계 §7).
      const silent = ctx.createGain();
      silent.gain.value = 0;
      node.connect(silent);
      silent.connect(ctx.destination);

      await withTimeout(
        Promise.resolve(ctx.resume()),
        PREPARE_ACK_TIMEOUT_MS,
        "the audio context did not resume in time",
      );
      this.checkGeneration(gen);
      await withTimeout(
        this.ready.promise,
        PREPARE_ACK_TIMEOUT_MS,
        "the capture worklet never reported ready",
      );
      this.checkGeneration(gen);
      // 시스템 오디오도 회의를 만들기 **전에** 연다 — 권한·헬퍼 실패가 빈 recording 회의를 남기지 않게
      // (docs/superpowers/specs/2026-10-26-system-audio-capture-design.md §2.5).
      if (openSystemAudio) {
        const pcm = await this.openSystemAudioWithin(openSystemAudio);
        if (gen !== this.generation) {
          void pcm.cancel().catch(() => undefined);
          throw new LiveCaptureCancelled();
        }
        const reader = pcm.getReader();
        this.systemReader = reader;
        this.mixer = new SystemAudioMixer();
        void this.pumpSystemAudio(reader);
        this.setSystemAudio("on");
      }
    } catch (err) {
      // 마이크·AudioContext를 켜 둔 채 실패하면 브라우저 녹음 표시등이 켜진 채 아무것도 잡지 않는다.
      await this.endCapture();
      throw err;
    }
    this.setPhase("prepared");
  }

  /**
   * 시스템 오디오를 상한 안에 연다 (이슈 139). 상한에 걸리면 헬퍼 실패와 같이 `SystemAudioUnavailable`이다 — 사용자가 할
   * 일(다시 시도하거나 끄고 마이크만으로)이 같다.
   */
  private async openSystemAudioWithin(
    openSystemAudio: OpenSystemAudio,
  ): Promise<ReadableStream<Uint8Array>> {
    const opening = openSystemAudio();
    try {
      return await withTimeout(
        opening,
        SYSTEM_AUDIO_OPEN_TIMEOUT_MS,
        "system audio did not open in time",
      );
    } catch (err) {
      if (!(err instanceof LiveStepTimeout)) throw err;
      void opening.then(
        (late) => late.cancel().catch(() => undefined),
        () => undefined,
      );
      throw new SystemAudioUnavailable(err.message);
    }
  }

  /**
   * 준비된 캡처를 이 회의에 붙인다 (설계 §6의 5·6번).
   */
  async begin(meetingId: string): Promise<void> {
    if (this.status.phase !== "prepared") {
      throw new Error(`cannot begin a recorder in ${this.status.phase}`);
    }
    this.meetingId = meetingId;
    try {
      this.post({ type: "begin" });
      await withTimeout(
        this.begun.promise,
        PREPARE_ACK_TIMEOUT_MS,
        "the capture worklet never acknowledged begun",
      );
    } catch (err) {
      // 자원은 여기서 반납한다. 서버에 남은 회의의 정리(재시도 없는 0바이트 stop)는
      // 호출자 몫이다.
      await this.endCapture();
      throw err;
    }
    // 준비 중에 쌓인 시스템 오디오는 녹음 시계 0 이전의 소리라 버린다.
    this.mixer?.reset();
    // getUserMedia의 권한 프롬프트 대기를 시계에서 뺀다 — 그 전에 시작하면 origin당
    // 첫 녹음마다 프롬프트 대기 시간만큼의 가짜 capture_gap이 영구히 남는다.
    this.startedAt = performance.now();
    this.captureTimer = setTimeout(() => void this.stop(), MAX_CAPTURE_MS);
    if (this.stream) this.watchMic(this.stream);
    this.status = { ...this.status, captureStartedAt: Date.now() };
    this.setPhase("recording");
    this.watchSystemAudio();
  }

  /**
   * ended는 장치 제거·권한 회수다. 이걸 안 보면 워크릿이 무음을 계속 내보내 실제 대화가
   * 무음으로 기록된 채 회의가 정상 완료로 표시된다 (설계 §5.3). Chromium은 기본 장치로 연
   * 트랙도 새 기본 입력으로 옮겨 주지 않고 끝낸다(2026-11-02 실측) — 그래서 직접 다시 연다.
   */
  private watchMic(stream: MediaStream) {
    stream.getAudioTracks()[0]?.addEventListener("ended", () => {
      if (stream === this.stream) void this.reopenMic();
    });
  }

  /**
   * 사라진 입력 대신 기본 입력을 연다. 사용자가 고른 장치였어도 기본 입력으로 간다 — 회의
   * 내용을 잃는 것보다 다른 마이크로 이어지는 쪽이 낫다.
   *
   * AudioContext와 Worklet은 그대로 쓴다. 다시 여는 동안 PCM이 오지 않아 그 시간은 정본에서
   * 빠진다. 서버는 누적 경과 시간과 확정된 오디오 길이의 차가 2초를 넘으면 `capture_gap`으로 남긴다.
   */
  private async reopenMic() {
    const opening = navigator.mediaDevices.getUserMedia({
      audio: micConstraints(),
    });
    let next: MediaStream;
    try {
      next = await withTimeout(
        opening,
        MIC_REOPEN_TIMEOUT_MS,
        "the replacement microphone did not open in time",
      );
    } catch {
      void opening.then(
        (late) => late.getTracks().forEach((t) => t.stop()),
        () => undefined,
      );
      if (!this.releasing) this.fail("device_ended");
      return;
    }
    if (this.releasing || !this.ctx || !this.node) {
      next.getTracks().forEach((t) => t.stop());
      return;
    }
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = next;
    this.source = this.ctx.createMediaStreamSource(next);
    this.source.connect(this.node);
    this.watchMic(next);
    this.status = {
      ...this.status,
      micSwitches: this.status.micSwitches + 1,
    };
    this.onStatus(this.status);
  }

  /** 회의를 만들기 전의 취소·실패 정리 (설계 §6의 6번). */
  async dispose(): Promise<void> {
    this.generation += 1;
    await this.endCapture();
  }

  /**
   * 캡처의 끝 — 자원을 반납하고 `stopped`로 수렴시킨다 (설계 §6). 이것이 없으면
   * 마이크·노드·ctx가 이미 사라진 뒤에도 phase가 "recording"으로 남아, phase를 보는
   * 화면은 존재하지 않는 녹음을 살아 있다고 읽는다.
   */
  private endCapture(flush = false): Promise<void> {
    return this.release({ flush }).finally(() => this.setPhase("stopped"));
  }

  private checkGeneration(gen: number) {
    if (gen !== this.generation) throw new LiveCaptureCancelled();
  }

  private post(command: WorkletCommand) {
    this.node?.port.postMessage(command);
  }

  private onWorkletEvent(event: WorkletEvent) {
    switch (event.type) {
      case "ready":
        this.ready.resolve();
        return;
      case "begun":
        this.begun.resolve();
        return;
      case "flushed":
        this.flushDone = true;
        this.flushed.resolve();
        return;
      case "pcm":
        this.lastCaptureElapsedMs = this.elapsedMs();
        for (const chunk of this.chunks.push(
          this.mixed(new Int16Array(event.pcm)),
        )) {
          this.enqueue(chunk, this.lastCaptureElapsedMs);
        }
        return;
    }
  }

  private mixed(mic: Int16Array): Int16Array {
    return this.mixer ? this.mixer.mixInto(mic) : mic;
  }

  private async pumpSystemAudio(
    reader: ReadableStreamDefaultReader<Uint8Array>,
  ) {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        this.mixer?.pushBytes(value);
        if (this.systemReader === reader)
          this.systemHealth.onBytes(value, this.now());
      }
    } catch {
      /* 아래에서 끝난 것과 같게 다룬다 */
    }
    // release()가 거둔 것이 아니라 스트림이 스스로 끝났다 — 헬퍼가 죽었거나 연결이 끊겼다.
    if (this.systemReader === reader) {
      this.systemReader = null;
      this.stopSystemCheck();
      this.setSystemAudio("lost", false);
    }
  }

  private watchSystemAudio() {
    const reader = this.systemReader;
    if (reader === null) return;
    this.systemHealth.start(this.now());
    this.systemCheck = setInterval(() => {
      if (
        reader !== this.systemReader ||
        this.status.phase !== "recording" ||
        this.status.systemAudio === "lost"
      ) {
        return;
      }
      const v = this.systemHealth.check(this.now());
      const next: SystemAudioState = v.stalled ? "stalled" : "on";
      if (
        next !== this.status.systemAudio ||
        v.silent !== this.status.systemAudioSilent
      ) {
        this.setSystemAudio(next, v.silent);
      }
    }, SYSTEM_AUDIO_CHECK_MS);
  }

  private stopSystemCheck() {
    if (this.systemCheck !== null) {
      clearInterval(this.systemCheck);
      this.systemCheck = null;
    }
  }

  private setSystemAudio(
    systemAudio: SystemAudioState,
    systemAudioSilent = this.status.systemAudioSilent,
  ) {
    this.status = { ...this.status, systemAudio, systemAudioSilent };
    this.onStatus(this.status);
  }

  enqueue(chunk: Uint8Array, elapsedMs = 0) {
    // 버린 청크는 정본의 구멍이고, sendStop이 그 뒤의 자투리를 실으면 안 된다.
    if (this.status.failed !== null || this.status.sealed !== null) {
      this.droppedChunk = true;
      return;
    }
    this.queue.push({ body: chunk, elapsedMs });
    this.report();
    if (
      this.queue.length * CHUNK_MS >
      (this.deps.bufferLimitMs ?? BUFFER_LIMIT_MS)
    ) {
      // 무한 재시도 큐는 탭 OOM으로 끝나고 OOM은 조용한 손실이다 (설계 §2.9).
      this.fail("buffer_overflow");
      return;
    }
    if (!this.pump) {
      this.pump = this.run().finally(() => {
        this.pump = null;
      });
    }
  }

  async drain(): Promise<void> {
    while (this.pump) await this.pump;
  }

  private wait(): Promise<void> {
    return new Promise((r) => setTimeout(r, this.deps.retryDelayMs ?? 1000));
  }

  /**
   * 업로드 루프 (설계 §3.3). 옛 코드는 409를 "이미 받음"으로 읽어 결손 409(expected가 이
   * 청크의 *시작*)에서도 청크를 버리고 전진했고, 그렇게 생긴 구멍은 봉인된 뒤에야 드러났다.
   */
  private async run(): Promise<void> {
    while (this.queue.length > 0 && this.status.failed === null) {
      const { body, elapsedMs } = this.queue[0];
      try {
        // elapsedMs는 이 청크가 "잡힌" 시각이다(enqueue 때 같이 실었다) — 지금(전송
        // 시각)을 다시 재면 백로그·재시도 대기가 그대로 오탐 갭으로 둔갑한다 (설계
        // §3.3.2).
        const res = await this.deps.postChunk(
          this.meetingId,
          this.offset,
          body,
          elapsedMs,
        );
        const end = this.offset + body.byteLength;
        if (res.code === "sealed" || res.code === "duration_limit") {
          this.markServerSeal(res.code);
          return;
        }
        if (res.expected === end) {
          this.offset = end;
          this.queue.shift();
        } else if (res.status === 409 && res.expected === this.offset) {
          await this.wait();
        } else {
          throw new LiveUploadRejected("invalid audio acknowledgement");
        }
      } catch (e) {
        if (e instanceof LiveUploadRejected) {
          this.fail("upload_failed");
          return;
        }
        await this.wait();
        continue;
      }
      this.report();
    }
  }

  private elapsedMs(): number {
    return Math.round(performance.now() - this.startedAt);
  }

  private setPhase(phase: RecorderPhase) {
    this.status = { ...this.status, phase };
    this.onStatus(this.status);
  }

  private report() {
    this.status = { ...this.status, backlogMs: this.queue.length * CHUNK_MS };
    this.onStatus(this.status);
  }

  /**
   * 캡처 실패. 나중 사유가 덮으면 "마이크가 끊겼다"가 "flush를 못 했다"로 바뀐다.
   * 서버의 meeting.capture_error는 이 규칙을 따르지 않는다 — stop이 실어 보낸 사유로 덮어쓴다.
   */
  private recordFailure(reason: RecorderFailure) {
    if (this.status.failed !== null) return;
    this.status = { ...this.status, failed: reason };
    this.onStatus(this.status);
  }

  private fail(reason: RecorderFailure) {
    // 자원 반납을 **먼저** 건다. flush 없는 release()는 첫 await 전에 트랙을 멈추므로,
    // 이 순서라야 upload_failed 토스트가 뜨는 시점에 마이크가 이미 꺼져 있다 (설계 §7).
    // device_ended는 Worklet이 들고 있는 자투리가 아직 진짜 오디오이므로 flush를 시도한다.
    void this.endCapture(reason === "device_ended");
    this.recordFailure(reason);
  }

  /**
   * 서버가 스스로 봉인했다. 캡처 실패가 아니므로 failed로 표시하지 않는다 — failed는
   * stop이 X-Capture-Error로 실어 보내 meeting.capture_error에 남는 값이라, 4시간 상한에
   * 정상 도달한 녹음을 "마이크가 끊겼다"와 같은 칸에 넣게 된다 (설계 §4.2).
   *
   * 남은 큐는 버린다. 서버 경계는 이미 최종이라 그 청크들은 무엇을 해도 받아들여지지
   * 않고, 들고 있으면 stop이 그 위에 꼬리를 이어 붙일 위험만 남는다.
   */
  private markServerSeal(code: ServerSeal) {
    this.queue = [];
    void this.endCapture();
    this.setSealed(code);
  }

  private setSealed(sealed: ServerSeal | null) {
    this.status = {
      ...this.status,
      sealed,
      sealedByServer: sealed !== null,
      backlogMs: this.queue.length * CHUNK_MS,
    };
    this.onStatus(this.status);
  }

  /**
   * 종료: flush → ACK → 자원 반납 → drain → stop 자투리 (설계 §7).
   *
   * `status.failed`를 stop 요청에 실어 보낸다 — 그것이 이 실패가 브라우저 탭 바깥에
   * 남는 유일한 통로다. 토스트와 배너는 탭을 닫으면 사라지고, 정본 오디오는 짧아진 채
   * "정상 완료"로 보인다 (설계 §5.3·§7).
   */
  stop(): Promise<void> {
    if (!this.stopping) {
      this.stopping = this.runStop()
        .then(() => {
          if (this.stopTail !== null && this.status.sealed === null) {
            this.stopping = null;
          }
        })
        .catch((error: unknown) => {
          this.stopping = null;
          throw error;
        })
        .finally(() => {
          this.status = { ...this.status, stopSettled: true };
          this.setPhase("stopped");
        });
    }
    return this.stopping;
  }

  private async runStop(): Promise<void> {
    // 이미 실패·봉인으로 stopped에 수렴했으면 되돌리지 않는다 — 그때 남은 일은 서버 봉인뿐이고
    // 감아 내릴 캡처가 없다. phase는 앞으로만 간다.
    if (this.status.phase !== "stopped") this.setPhase("stopping");
    // flush ACK를 기다린 뒤에 자원을 반납한다. 순서가 뒤집히면 Worklet이 들고 있던
    // 마지막 자투리(최대 511샘플)가 매 녹음마다 조용히 사라진다 (설계 §7).
    // 여기서는 endCapture가 아니라 release를 부른다 — drain과 stop POST가 끝날 때까지
    // "stopping"이 유지돼야 하고, stopped로의 수렴은 stop()의 finally가 맡는다.
    await this.release({ flush: true });
    try {
      await withTimeout(this.drain(), DRAIN_TIMEOUT_MS, "drain timed out");
    } catch {
      this.recordFailure("upload_failed");
    }
    await this.sendStop();
  }

  private async sendStop(): Promise<void> {
    if (!this.deps.postStop) return;
    // 구멍 위에 최신 꼬리를 이어 붙이면 [offset..][구멍][꼬리]가 "정상 완료"로 봉인된다
    // (설계 §7).
    const tail = (this.stopTail ??=
      this.queue.length > 0 || this.droppedChunk || this.status.sealed !== null
        ? new Uint8Array(0)
        : this.chunks.flush());
    const res = await this.deps.postStop(
      this.meetingId,
      this.offset,
      this.offset + tail.byteLength,
      tail,
      this.lastCaptureElapsedMs,
      this.status.failed,
    );
    if (res.status === 200) {
      this.stopTail = null;
      return;
    }
    if (res.code) {
      this.markServerSeal(res.code);
      return;
    }
    if (res.expected <= this.offset) {
      this.recordFailure("upload_failed");
      return;
    }
    // 서버의 확정 경계가 우리보다 앞서 있다 — 우리가 못 받은 ACK가 있었다는 뜻이다.
    // 로컬 미전송 PCM은 버린다 — 그것을 성공으로 표시하는 것보다 짧은 녹음이 정직하다.
    this.offset = res.expected;
    this.stopTail = new Uint8Array(0);
    const retry = await this.deps.postStop(
      this.meetingId,
      this.offset,
      this.offset,
      new Uint8Array(0),
      this.lastCaptureElapsedMs,
      this.status.failed,
    );
    if (retry.status === 200) {
      this.stopTail = null;
      return;
    }
    if (retry.code) {
      this.markServerSeal(retry.code);
      return;
    }
    this.recordFailure("upload_failed");
  }

  /**
   * 자원 반납의 **유일한** 경로. 정상 종료·flush 실패·업로드 실패·서버 봉인이 전부
   * 여기로 모인다 — 손으로 여러 벌을 만들면 다음 실패 경로가 하나 빠지기 쉽다.
   * 여러 번 불려도 한 번만 돈다.
   */
  private release(options: { flush?: boolean } = {}): Promise<void> {
    if (!this.releasing) this.releasing = this.runRelease(options.flush);
    return this.releasing;
  }

  private async runRelease(flush = false): Promise<void> {
    if (this.captureTimer !== null) {
      clearTimeout(this.captureTimer);
      this.captureTimer = null;
    }
    this.stopSystemCheck();
    if (this.status.systemAudioSilent)
      this.setSystemAudio(this.status.systemAudio, false);
    // Worklet이 들고 있는 것을 먼저 받아 낸다 (설계 §7). 이 순서가 뒤집혀 있어서 마지막
    // 자투리가 매번 사라졌다.
    if (flush && this.node && !this.flushDone) {
      this.post({ type: "flush" });
      try {
        await withTimeout(
          this.flushed.promise,
          FLUSH_ACK_TIMEOUT_MS,
          "the capture worklet never acknowledged flush",
        );
      } catch {
        this.recordFailure("capture_flush_failed");
      }
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.source = null;
    const systemReader = this.systemReader;
    this.systemReader = null;
    void systemReader?.cancel().catch(() => undefined);
    this.node?.disconnect();
    this.node = null;
    const ctx = this.ctx;
    this.ctx = null;
    await ctx?.close().catch(() => undefined);
  }
}
