import type { DetectionDeps, RecordingSnapshot, SuspendReason } from "./meeting-detection";
import type { MicWatchEvent } from "../process/mic-watch";
import { runHandshake, runWithin } from "../windows/recording-bridge";

/**
 * 회의 감지를 앱에 잇는 판단 (스펙 §4). main.ts는 잎만 주고, 언제 헬퍼를 갈지와
 * 렌더러 호출의 상한은 여기서 정한다.
 */

/** 재기동 백오프의 처음과 끝. */
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;

/**
 * finish 상한: flush 2초 + 드레인 60초 + stop POST 10초 + 409면 빈 stop POST 10초 = 82초에 여유를 얹는다 (#189-15).
 * 종료 핸드셰이크(HANDSHAKE_TIMEOUT_MS)와 같은 값이다. 넘기면 거부해야 상태 기계가 빠져나온다.
 */
export const FINISH_TIMEOUT_MS = 90_000;

const SNAPSHOT_SCRIPT = "window.__damwha_desktop.recordingStatus()";
const FINISH_SCRIPT = "window.__damwha_desktop.finishRecording()";
const START_SCRIPT =
  "window.__damwha_desktop?.startDetectedRecording?.() ?? {started:false, reason:'no-bridge'}";
const CANCEL_SCRIPT = "window.__damwha_desktop?.cancelDetectedRecording?.()";

export function setTimer(fn: () => void, ms: number): () => void {
  const t = setTimeout(fn, ms);
  return () => clearTimeout(t);
}

/**
 * 렌더러에 녹음 상태를 묻는다. 거부(창·다리 없음)는 `gone`, 상한 초과는 `timeout`이다. 둘은 다르다 — `gone`은
 * 그 자리에서 끊긴 것이고 `timeout`은 봉쇄일 수 있어 상태 기계가 연속 횟수를 센다.
 */
export async function askSnapshot(
  call: (signal: AbortSignal) => Promise<unknown>,
  timeoutMs: number,
): Promise<RecordingSnapshot | "timeout" | "gone"> {
  // 상한에 걸리면 렌더러 호출도 그 자리에서 거둔다(#192).
  const ac = new AbortController();
  // 파괴된 webContents의 executeJavaScript는 동기로 던진다 (askIsRecording과 같은 이유로 then 안에서 부른다).
  const asked = Promise.resolve()
    .then(() => call(ac.signal))
    .then(
      (v): RecordingSnapshot | "gone" => (typeof v === "object" && v !== null ? (v as RecordingSnapshot) : "gone"),
      () => "gone" as const,
    );
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    return await Promise.race([asked, expired]);
  } finally {
    clearTimeout(timer);
    // 결과가 정해진 뒤에 거둔다 — 먼저 거두면 그 거부가 "timeout"을 앞지른다.
    ac.abort();
  }
}

export interface WatchLoop {
  start(): void;
  stop(): void;
  restart(): void;
}

export function createWatchLoop(deps: {
  start: (onEvent: (e: MicWatchEvent) => void) => { stop(): void };
  onEvent(e: MicWatchEvent): void;
  setTimer(fn: () => void, ms: number): () => void;
  log(line: string): void;
}): WatchLoop {
  let running = false;
  /** 지금 헬퍼의 세대. 갈아 치운 헬퍼의 늦은 이벤트가 새 헬퍼의 스냅숏을 불명으로 되돌리지 않게 한다. */
  let gen = 0;
  let failures = 0;
  let helper: { stop(): void } | null = null;
  let cancelBackoff: (() => void) | null = null;

  function retire(): void {
    gen++;
    cancelBackoff?.();
    cancelBackoff = null;
    helper?.stop();
    helper = null;
  }

  function onExit(): void {
    helper = null;
    deps.onEvent({ kind: "exit" });
    const delay = Math.min(BACKOFF_BASE_MS * 2 ** failures, BACKOFF_MAX_MS);
    failures++;
    deps.log(`mic-watch: 헬퍼가 끝나 ${delay / 1000}초 뒤 다시 띄운다`);
    cancelBackoff = deps.setTimer(() => {
      cancelBackoff = null;
      spawn();
    }, delay);
  }

  function spawn(): void {
    const mine = ++gen;
    try {
      helper = deps.start((e) => {
        if (mine !== gen) return;
        if (e.kind === "exit") return onExit();
        if (e.kind === "snapshot") failures = 0;
        deps.onEvent(e);
      });
    } catch (e) {
      deps.log(`mic-watch: 헬퍼를 띄우지 못했다 — ${e instanceof Error ? e.message : String(e)}`);
      onExit();
    }
  }

  return {
    start() {
      if (running) return;
      running = true;
      failures = 0;
      spawn();
    },
    stop() {
      running = false;
      retire();
    },
    restart() {
      if (!running) return;
      retire();
      spawn();
    },
  };
}

/**
 * 상태 기계와 감시 루프를 함께 움직이는 입구. 상태 기계는 멈춘 동안의 스냅숏을 버리고 다음 스냅숏까지 판단하지 않는데
 * 헬퍼는 바뀔 때만 쓰므로, 마지막 사유가 풀릴 때 헬퍼를 갈지 않으면 감지가 깜깜한 채로 남는다.
 */
export function createDetectionControl(deps: {
  detection: {
    suspend(reason: SuspendReason): void;
    resume(reason: SuspendReason): void;
    setEnabled(on: boolean): void;
    dispose(): void;
  };
  loop: WatchLoop;
}) {
  const { detection, loop } = deps;
  const suspended = new Set<SuspendReason>();
  let disposed = false;

  return {
    suspend(reason: SuspendReason): void {
      suspended.add(reason);
      detection.suspend(reason);
    },
    resume(reason: SuspendReason): void {
      if (!suspended.delete(reason)) return;
      detection.resume(reason);
      if (suspended.size === 0) loop.restart();
    },
    /** 꺼 둔 동안 루프는 멈춰 있으므로 켤 때의 start가 곧 새 헬퍼, 곧 전체 스냅숏이다. */
    setEnabled(on: boolean): void {
      if (disposed) return;
      detection.setEnabled(on);
      if (on) loop.start();
      else loop.stop();
    },
    dispose(): void {
      disposed = true;
      detection.dispose();
      loop.stop();
    },
  };
}

/**
 * 상태 기계가 렌더러에 거는 호출과 그 상한. `start`만 상한이 없다 — 사람이 권한 창에 답하는 시간이고 60초는
 * 상태 기계가 잰다. `run`은 렌더러가 없으면 거부해야 한다.
 */
export function createRendererCalls(deps: {
  /** 붙은 창의 렌더러 호출(windows/renderer-call). signal은 호출자가 포기하는 순간이다. */
  run(script: string, opts: { signal: AbortSignal; userGesture?: boolean }): Promise<unknown>;
  stopRecording(): Promise<{ stopped: boolean; reason?: string }>;
  reveal(): void;
  askTimeoutMs: number;
  handshakeTimeoutMs: number;
  log(line: string): void;
}): Pick<DetectionDeps, "start" | "cancelStart" | "stop" | "finish" | "snapshot" | "open"> {
  const { run, askTimeoutMs, log } = deps;

  const ask = (what: string, script: string) => {
    const ac = new AbortController();
    // 결과가 정해진 뒤에 거둔다 — onTimeout에서 거두면 그 거부가 상한의 결과를 앞지른다.
    return runWithin(() => run(script, { signal: ac.signal }), {
      timeoutMs: askTimeoutMs,
      onTimeout: () => log(`meeting-detection: ${what}에 ${askTimeoutMs}ms 안에 답이 없다`),
    }).finally(() => ac.abort());
  };
  // start에는 main 상한이 없다 — 사람이 권한 창에 답할 시간은 상태 기계(START_LIMIT_MS)가 잰다. 상태 기계가
  // 시작을 포기하는 길은 둘 다 cancelStart를 부르므로, 거기서 걸린 호출을 거둔다(#192).
  let startAbort: AbortController | null = null;

  return {
    start: () => {
      startAbort?.abort();
      const ac = new AbortController();
      startAbort = ac;
      return (run(START_SCRIPT, { signal: ac.signal, userGesture: true }) as ReturnType<DetectionDeps["start"]>).finally(
        () => {
          if (startAbort === ac) startAbort = null;
        },
      );
    },
    cancelStart: () => {
      startAbort?.abort();
      startAbort = null;
      return ask("cancelStart", CANCEL_SCRIPT);
    },
    async stop() {
      const result = await runHandshake(deps.stopRecording, { timeoutMs: deps.handshakeTimeoutMs });
      if (result.kind !== "stopped") {
        throw new Error(`녹음을 멈추지 못했다 (${result.kind === "failed" ? result.detail : result.kind})`);
      }
    },
    async finish() {
      const ac = new AbortController();
      let timer: NodeJS.Timeout | undefined;
      const expired = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`finish가 ${FINISH_TIMEOUT_MS}ms를 넘겼다`)), FINISH_TIMEOUT_MS);
      });
      try {
        await Promise.race([run(FINISH_SCRIPT, { signal: ac.signal }), expired]);
      } finally {
        clearTimeout(timer);
        ac.abort();
      }
    },
    snapshot: () => askSnapshot((signal) => run(SNAPSHOT_SCRIPT, { signal }), askTimeoutMs),
    open(meetingId) {
      deps.reveal();
      const script = `window.__damwha_desktop?.openMeeting?.(${JSON.stringify(meetingId)})`;
      ask("open", script).catch((e: unknown) => log(`meeting-detection: 회의를 열지 못했다 ${String(e)}`));
    },
  };
}
