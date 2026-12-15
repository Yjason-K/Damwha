import type { MicWatchEvent } from "../process/mic-watch";

/**
 * 회의 감지 상태 기계 (스펙 §3·§4.2·§4.7). vitest가 부를 수 있게 electron 밖에 둔다.
 * 시간·헬퍼 이벤트·잎 동작(카드 창, 렌더러 호출)은 전부 `DetectionDeps`로 주입받는다.
 *
 * 감시 상태는 `정상`/`불명` 둘이다. 첫 스냅숏 전, `error`·`exit`, 잠자기·종료 직전, 기능을 끈 동안은 `불명`이고,
 * `불명`을 "입력 없음"으로 읽지 않는다 — 새 카드도, 자동 종료도 없다. 이 인스턴스는 앱 실행 동안 하나다.
 */

export interface DetectionTarget {
  name: string;
  bundlePrefix: string;
  autoStop: boolean;
}

/**
 * T0 실측값. 접두사 일치라 helper 프로세스(`com.google.Chrome.helper` 등)도 잡는다.
 * 앞쪽이 우선이다 — 동시에 여럿이면 앞쪽이 카드의 대상이다. Teams는 첫 버전에 넣지 않는다.
 */
export const DETECTION_TARGETS: DetectionTarget[] = [
  { name: "Zoom", bundlePrefix: "us.zoom.xos", autoStop: true },
  { name: "Chrome", bundlePrefix: "com.google.Chrome", autoStop: true },
];

export type CardAction = "start" | "dismiss" | "stop" | "open";

export type CardView =
  | { kind: "prompt"; token: number }
  /** 녹음 중 기본 표시. 화면 가장자리의 알약이다. */
  | { kind: "pill"; token: number; startedAt: number; stopRetry: number }
  /** 녹음 중 경고(시스템 소리 끊김·정체·마이크 전환)를 펼친 카드. */
  | { kind: "recording"; token: number; micOnly: boolean; micSwitched: boolean; stalled: boolean }
  | {
      kind: "finished";
      token: number;
      variant: "done" | "interrupted" | "empty" | "lost" | "stopUnconfirmed" | "startFailed";
      meetingId: string | null;
    };

export interface RecordingSnapshot {
  phase: "idle" | "starting" | "recording" | "stopping" | "ended";
  meetingId: string | null;
  failed: boolean;
  systemAudioLost: boolean;
  /**
   * 시스템 오디오 바이트가 끊겼다(이슈 107 DCS-6, fe `live-session.ts`와 짝). 다시 오면 거짓이다. 이 필드가 없는 옛 화면의
   * 답은 정체가 아닌 것으로 읽는다.
   */
  systemAudioStalled?: boolean;
  micSwitched: boolean;
  end: "acked" | "discarded" | "sealed" | "failed" | null;
}

export interface DetectionDeps {
  targets: DetectionTarget[];
  now(): number;
  /** 돌려주는 함수가 취소다. */
  setTimer(fn: () => void, ms: number): () => void;
  /** 담화 화면이 붙어 있고 창이 있다. */
  ready(): boolean;
  show(view: CardView): void;
  hide(): void;
  start(): Promise<{ started: boolean; meetingId?: string; reason?: string }>;
  /** 시간 초과·suspend. 시작 중이면 무르고, 이미 붙었으면 멈춘다. */
  cancelStart(): Promise<unknown>;
  /** 녹음을 멈추지 못했으면 거부한다. */
  stop(): Promise<unknown>;
  finish(): Promise<unknown>;
  snapshot(): Promise<RecordingSnapshot | "timeout" | "gone">;
  open(meetingId: string): void;
  log(line: string): void;
}

export type SuspendReason = "quit" | "close" | "sleep";

/** 입력이 이만큼 이어져야 카드를 띄운다 (음성 검색 같은 찰나의 사용을 거른다). */
const SETTLE_MS = 2_000;
/** 카드 전 스냅숏이 연달아 늦을 때 다시 묻는 간격의 상한. 늦은 호출의 리스너는 renderer-call이 120초 쥔다 (#189-9). */
const SETTLE_RETRY_MAX_MS = 60_000;
/** 카드를 이만큼 두고 응답이 없으면 닫기와 같다. */
const PROMPT_MS = 30_000;
/** 시작 상한. 사람이 권한 창에 답할 시간이다. */
export const START_LIMIT_MS = 60_000;
/** 대상 앱 입력이 이만큼 연속으로 꺼져야 닫기 억제가 풀린다. */
const SUPPRESS_MS = 60_000;
/** 모든 대상 입력이 이만큼 연속으로 꺼지면 자동으로 멈춘다. */
const AUTO_STOP_MS = 10_000;
const FINISHED_MS = 10_000;
/** 경고 카드를 펼쳐 두는 시간. 지나면 알약으로 돌아온다. */
const CARD_RETURN_MS = 10_000;
const POLL_MS = 2_000;
/** 응답 없음이 이만큼 연속이면 끊긴 것으로 본다 (§4.7). */
const TIMEOUT_LIMIT = 3;
/**
 * finish가 끝난 뒤 end가 이만큼 연속 null이면 중단으로 닫는다. finish는 결과를 돌려주지 않아 다음 폴링들로 end를 읽는다 —
 * 정책이다(#192): 결과를 직접 받으려면 fe `finishRecording()`의 반환형을 바꾸는 계약 변경이 필요하고, 지금의 비용은
 * 최대 세 번(약 6초) 늦은 끝 카드뿐이다.
 */
const FINISH_POLL_LIMIT = 3;
/** 확인하지 못한 stop 뒤에 묻는 간격의 상한. 멈춘 렌더러를 2초마다 두드리지 않으면서 회복은 1분 안에 본다. */
const UNCONFIRMED_POLL_MAX_MS = 60_000;

type Phase =
  | "idle"
  | "settling"
  | "prompting"
  | "starting"
  | "recording"
  | "abandoning"
  /** abandon의 stop이 실패했다 — 녹음이 아직 돌 수 있어 간격을 늘려 가며 계속 묻는다 (#189-22). */
  | "unconfirmed"
  | "external"
  | "finished";

export function createMeetingDetection(deps: DetectionDeps) {
  const { targets } = deps;

  let phase: Phase = "idle";
  let enabled = true;
  let disposed = false;
  const suspended = new Set<SuspendReason>();

  let watchOk = false;
  let active = new Set<string>();

  /** 억제: 대상 이름 → 해제 타이머(입력이 켜져 있거나 불명이면 null). */
  const suppressed = new Map<string, (() => void) | null>();

  let current: DetectionTarget | null = null;
  /** 비동기 응답이 낡았는지 보는 세대. 상태가 바뀌어 응답을 버려야 할 때마다 올린다(카드의 token과 별개). */
  let gen = 0;
  let token = 0;
  let view: CardView | null = null;
  let micOnly = false;
  let micSwitched = false;
  let stalled = false;
  let meetingId: string | null = null;
  let startedAt = 0;
  let finishCalled = false;
  /** 진행 중인 stop. 어떤 결과로 끝나든 풀린다 — 끝났는지는 poll이 판단한다. */
  /** 카드 전 스냅숏이 연달아 늦은 횟수 — 다시 묻는 간격을 정한다. */
  let snapshotMisses = 0;
  /** 결과는 stop이 성공했는가. 거부하지 않는다. */
  let stopInFlight: Promise<boolean> | null = null;
  /** 실패한 stop의 수. 알약의 같은 view를 다시 그리게 해 눌린 중지를 푼다. */
  let stopRetry = 0;
  let finishSettledPolls: number | null = null;
  let timeouts = 0;
  /** unconfirmed에서 물은 횟수 — 다음 간격을 정한다. */
  let unconfirmedPolls = 0;
  /** 녹음 세션 번호 — beginStart마다 오른다. gen과 달리 abandon·되살리기를 건너도 같은 녹음이면 같다. */
  let session = 0;

  let settleCancel: (() => void) | null = null;
  let promptCancel: (() => void) | null = null;
  let startCancel: (() => void) | null = null;
  let countdownCancel: (() => void) | null = null;
  let finishedCancel: (() => void) | null = null;
  let returnCancel: (() => void) | null = null;
  let pollCancel: (() => void) | null = null;
  let pollGen = 0;

  const clear = (c: (() => void) | null): null => {
    c?.();
    return null;
  };

  function present(v: CardView): void {
    view = v;
    deps.show(v);
  }

  function presentPill(): void {
    present({ kind: "pill", token, startedAt, stopRetry });
  }

  function closeCard(): void {
    view = null;
    deps.hide();
  }

  function canJudge(): boolean {
    return enabled && suspended.size === 0 && watchOk && !disposed;
  }

  function syncSuppression(): void {
    for (const [name, cancel] of suppressed) {
      if (!watchOk || active.has(name)) {
        suppressed.set(name, clear(cancel));
      } else if (!cancel) {
        suppressed.set(
          name,
          deps.setTimer(() => {
            suppressed.delete(name);
            consider();
          }, SUPPRESS_MS),
        );
      }
    }
  }

  function suppress(name: string): void {
    suppressed.set(name, suppressed.get(name) ?? null);
    syncSuppression();
  }

  function consider(): void {
    if (phase !== "idle" || !canJudge()) return;
    const t = targets.find((x) => active.has(x.name) && !suppressed.has(x.name));
    if (!t) return;
    current = t;
    phase = "settling";
    const g = ++gen;
    const delay = Math.min(SETTLE_MS * 2 ** Math.max(0, snapshotMisses - 1), SETTLE_RETRY_MAX_MS);
    settleCancel = deps.setTimer(() => void settled(g), delay);
  }

  function backToIdle(): void {
    phase = "idle";
    snapshotMisses = 0;
    gen++;
    settleCancel = clear(settleCancel);
    promptCancel = clear(promptCancel);
    startCancel = clear(startCancel);
    finishedCancel = clear(finishedCancel);
    returnCancel = clear(returnCancel);
  }

  async function settled(g: number): Promise<void> {
    if (g !== gen) return;
    settleCancel = null;
    if (!deps.ready()) {
      // reevaluate가 다시 잰다. 늘어난 간격은 내려간 렌더러의 것이라 물려주지 않는다.
      phase = "idle";
      snapshotMisses = 0;
      return;
    }
    let snap: RecordingSnapshot | "timeout" | "gone";
    try {
      snap = await deps.snapshot();
    } catch {
      snap = "timeout";
    }
    if (g !== gen || !current) return;
    if (snap === "timeout" && deps.ready()) {
      // 헬퍼는 바뀔 때만 쓴다 — 여기서 그냥 idle로 두면 마이크가 그대로인 회의 내내 다시 묻지 않는다.
      // consider가 아직 입력 중인지·억제됐는지를 다시 보고 다시 묻는다 — 연달아 늦으면 간격을 두 배씩 늘린다 (#189-9).
      phase = "idle";
      snapshotMisses++;
      consider();
      return;
    }
    snapshotMisses = 0;
    if (snap === "timeout" || snap === "gone" || !deps.ready()) {
      phase = "idle";
      return;
    }
    if (snap.phase === "recording" || snap.phase === "starting" || snap.phase === "stopping") {
      // 모달 등 다른 경로가 이미 녹음 중이다. 카드 없이 끝날 때까지 지켜보고 그때 억제한다.
      deps.log(`meeting-detection: ${current.name} 입력, 이미 녹음 중 — 카드 없음`);
      enterExternal();
      return;
    }
    token++;
    phase = "prompting";
    present({ kind: "prompt", token });
    promptCancel = deps.setTimer(() => {
      if (phase === "prompting") dismissPrompt();
    }, PROMPT_MS);
  }

  function dismissPrompt(): void {
    if (current) suppress(current.name);
    closeCard();
    backToIdle();
    consider(); // 동시에 입력 중인 다른 대상이 있으면 그 차례다
  }

  function enterExternal(): void {
    phase = "external";
    gen++;
    closeCard();
    timeouts = 0;
    schedulePoll();
  }

  function beginStart(): void {
    if (!current) return;
    phase = "starting";
    promptCancel = clear(promptCancel);
    const g = ++gen;
    const target = current;
    session++;
    finishCalled = false;
    stopInFlight = null;
    finishSettledPolls = null;
    meetingId = null;
    micOnly = false;
    micSwitched = false;
    stalled = false;
    startCancel = deps.setTimer(() => {
      if (g !== gen) return;
      startCancel = null;
      gen++;
      deps.log(`meeting-detection: 시작 ${START_LIMIT_MS / 1000}초 초과 — 취소`);
      void deps.cancelStart().catch((e) => deps.log(`meeting-detection: cancelStart 실패 ${String(e)}`));
      showFinished("startFailed", null, target);
    }, START_LIMIT_MS);
    deps
      .start()
      .then(
        (r) => r,
        (e): Awaited<ReturnType<DetectionDeps["start"]>> => ({ started: false, reason: String(e) }),
      )
      .then((r) => {
        if (g !== gen) return; // 초과·suspend·꺼짐으로 이미 정리됐다.
        startCancel = clear(startCancel);
        if (r.started) {
          phase = "recording";
          meetingId = r.meetingId ?? null;
          timeouts = 0;
          token++;
          startedAt = deps.now();
          presentPill();
          schedulePoll();
          syncCountdown();
        } else if (r.reason === "busy") {
          // 조회 뒤에 모달이 먼저 시작했다. 카드를 닫고 남의 녹음으로 지켜본다.
          deps.log("meeting-detection: 시작이 busy — external");
          enterExternal();
        } else {
          deps.log(`meeting-detection: 시작 실패 ${r.reason ?? ""}`);
          // 시스템 오디오 권한 창은 헬퍼의 5초 상한보다 오래 뜬다. 허용한 뒤 같은 회의에서 카드가 돌아와야 한다.
          showFinished("startFailed", null, target, r.reason !== "system_audio");
        }
      });
  }

  function schedulePoll(): void {
    cancelPoll();
    if (suspended.size > 0) return;
    const ms = phase === "unconfirmed" ? Math.min(POLL_MS * 2 ** unconfirmedPolls, UNCONFIRMED_POLL_MAX_MS) : POLL_MS;
    pollCancel = deps.setTimer(() => void poll(), ms);
  }

  function cancelPoll(): void {
    pollCancel = clear(pollCancel);
    pollGen++;
  }

  async function poll(): Promise<void> {
    pollCancel = null;
    const g = pollGen;
    let r: RecordingSnapshot | "timeout" | "gone";
    try {
      r = await deps.snapshot();
    } catch {
      r = "timeout";
    }
    if (g !== pollGen || disposed) return;
    if (phase === "recording") judgeRecording(r);
    else if (phase === "external") judgeExternal(r);
    else if (phase === "unconfirmed") judgeUnconfirmed(r);
    if (g === pollGen && (phase === "recording" || phase === "external" || phase === "unconfirmed")) schedulePoll();
  }

  /** 끝난 방식별 카드 (§4.7). */
  function judgeRecording(r: RecordingSnapshot | "timeout" | "gone"): void {
    const t = current;
    if (!t) return;
    if (r === "gone") return showFinished("lost", null, t);
    if (r === "timeout") {
      if (++timeouts >= TIMEOUT_LIMIT) abandon(t);
      return;
    }
    timeouts = 0;
    // 다른 id는 다른 세션이다 — 카드의 세션은 이미 끝났다.
    if (r.meetingId !== null && r.meetingId !== meetingId) return showFinished("lost", null, t);
    if (r.end === "discarded") return showFinished("empty", null, t);
    if (r.end !== null) {
      const broken = r.failed || r.end === "failed";
      return showFinished(broken ? "interrupted" : "done", meetingId, t);
    }
    if (r.meetingId === null) return showFinished("lost", null, t);
    if (r.failed) {
      if (!finishCalled) {
        // 레코더가 실패해 서버 stop이 안 갔을 수 있다. 마감을 한 번 부르고 end가 나올 때까지 기다린다.
        finishCalled = true;
        const g = gen;
        // 결과는 세대가 아니라 세션에 묶는다 — abandon이 세대를 올려도 같은 녹음을 되살리면 그 결과가 필요하다(#189-22).
        const s = session;
        const settle = () => {
          if (s === session && finishSettledPolls === null) finishSettledPolls = 0;
        };
        deps.finish().then(settle, (e) => {
          deps.log(`meeting-detection: finish 실패 ${String(e)}`);
          if (g === gen && phase === "recording") showFinished("interrupted", meetingId, t);
          else settle(); // 지금 끝 카드를 띄울 자리가 아니다 — 되살아나면 끝이 안 나오는 대로 몇 번 뒤 interrupted로 간다.
        });
      } else if (finishSettledPolls !== null && ++finishSettledPolls >= FINISH_POLL_LIMIT) {
        // finish가 끝났는데도 end가 안 나온다 — 더 기다려도 회의를 마감할 길이 없다.
        return showFinished("interrupted", meetingId, t);
      }
    }
    // 끊김(lost)이 정체보다 앞선다 — 끊긴 스트림은 돌아오지 않으므로 "들어오지 않아요"보다 "마이크만"이 참이다.
    const stalledNow = r.systemAudioStalled === true && !r.systemAudioLost;
    if ((r.systemAudioLost && !micOnly) || (r.micSwitched && !micSwitched) || (stalledNow && !stalled)) {
      micOnly = r.systemAudioLost;
      micSwitched = r.micSwitched;
      stalled = stalledNow;
      present({ kind: "recording", token, micOnly, micSwitched, stalled });
      returnCancel = clear(returnCancel);
      returnCancel = deps.setTimer(() => {
        returnCancel = null;
        if (phase === "recording") presentPill();
      }, CARD_RETURN_MS);
    } else if (stalled && !stalledNow) {
      // 회복했다. 펼친 카드에 남은 정체 표시만 지운다 — 접힌 알약은 다시 그리지 않는다. 다음 정체는 다시 펼친다.
      stalled = false;
      if (returnCancel !== null) present({ kind: "recording", token, micOnly, micSwitched, stalled });
    }
  }

  /** 바쁜 렌더러는 답이 없어도 마이크를 쥐고 있을 수 있다. 멈춰 본 뒤에 lost를 보여 카드의 말을 참으로 만든다. */
  function abandon(t: DetectionTarget): void {
    cancelPoll();
    countdownCancel = clear(countdownCancel);
    returnCancel = clear(returnCancel);
    phase = "abandoning";
    const stopped = requestStop();
    const g = ++gen;
    // 멈추지 못했으면 "끊겼어요"는 거짓이다 — 렌더러가 아직 녹음 중일 수 있다 (#189-13).
    void stopped.then((ok) => {
      if (g !== gen) return;
      // ++gen 때문에 requestStop의 done()이 이 래치를 풀지 못했다 — 남으면 되살린 알약의 중지가 낡은 결과에 얹힌다.
      stopInFlight = null;
      if (ok) showFinished("lost", null, t);
      else enterUnconfirmed();
    });
  }

  /**
   * 멈췄는지 모른다고 알리되 감시는 놓지 않는다 (#189-22). stop은 다시 보내지 않고 간격을 늘려 가며 묻는다 — 같은 회의가
   * 아직 녹음 중이면 알약과 자동 정지를 되살리고, 끝났거나 사라졌으면 평소의 끝 카드로 간다. 카드는 10초 뒤 닫는다.
   */
  function enterUnconfirmed(): void {
    phase = "unconfirmed";
    gen++;
    unconfirmedPolls = 0;
    token++;
    present({ kind: "finished", token, variant: "stopUnconfirmed", meetingId: null });
    finishedCancel = clear(finishedCancel);
    finishedCancel = deps.setTimer(() => {
      finishedCancel = null;
      if (phase === "unconfirmed" && view?.kind === "finished") closeCard();
    }, FINISHED_MS);
    schedulePoll();
  }

  function judgeUnconfirmed(r: RecordingSnapshot | "timeout" | "gone"): void {
    // 같은 회의가 멈추는 중이면 처음의 stop이 아직 끝나는 중이다 — 되살리면 자동 정지가 stop을 다시 건다. 끝을 기다린다.
    const stopping = r !== "timeout" && r !== "gone" && r.phase === "stopping" && r.end === null && r.meetingId === meetingId;
    if (r === "timeout" || stopping) {
      unconfirmedPolls++;
      return;
    }
    finishedCancel = clear(finishedCancel);
    phase = "recording";
    timeouts = 0;
    judgeRecording(r);
    if (phase !== "recording") return; // 끝났거나 사라졌다 — judgeRecording이 끝 카드를 띄웠다.
    deps.log("meeting-detection: 확인 못 한 녹음이 아직 돈다 — 알약을 되살린다");
    if (view?.kind !== "recording") {
      token++;
      presentPill();
    }
    syncCountdown();
  }

  function judgeExternal(r: RecordingSnapshot | "timeout" | "gone"): void {
    const t = current;
    if (r === "timeout") {
      if (++timeouts < TIMEOUT_LIMIT) return;
    } else if (r !== "gone") {
      timeouts = 0;
      if (r.phase === "recording" || r.phase === "starting" || r.phase === "stopping") return;
    }
    cancelPoll();
    if (t) suppress(t.name);
    backToIdle();
    consider();
  }

  function showFinished(
    variant: Extract<CardView, { kind: "finished" }>["variant"],
    id: string | null,
    t: DetectionTarget,
    suppressTarget = true,
  ): void {
    cancelPoll();
    countdownCancel = clear(countdownCancel);
    returnCancel = clear(returnCancel);
    startCancel = clear(startCancel);
    promptCancel = clear(promptCancel);
    phase = "finished";
    gen++;
    // 끝난 뒤·시작 실패 뒤에도 같은 억제를 건다 — 없으면 회의가 이어지는 동안 카드가 반복해서 뜬다.
    if (suppressTarget) suppress(t.name);
    token++;
    present({ kind: "finished", token, variant, meetingId: id });
    finishedCancel = deps.setTimer(() => {
      if (phase !== "finished") return;
      closeCard();
      backToIdle();
      consider();
    }, FINISHED_MS);
  }

  function syncCountdown(): void {
    const armed =
      phase === "recording" &&
      canJudge() &&
      current?.autoStop === true &&
      !stopInFlight &&
      active.size === 0;
    if (!armed) {
      countdownCancel = clear(countdownCancel);
      return;
    }
    if (countdownCancel) return;
    countdownCancel = deps.setTimer(() => {
      countdownCancel = null;
      if (phase !== "recording" || !canJudge() || active.size > 0) return;
      deps.log("meeting-detection: 입력 꺼짐 — 자동 종료");
      void requestStop();
    }, AUTO_STOP_MS);
  }

  /**
   * stop을 한 번에 하나만 건다. 결과가 무엇이든 settle하면 풀고, 입력이 여전히 꺼져 있으면 카운트다운을 다시 세운다.
   * 돌려주는 프라미스는 거부하지 않는다. 실패했는데 녹음이 이어지면 지금 표시를 다시 보내 눌린 중지를 푼다 —
   * 자동 종료의 실패도 그렇다. 사람이 누른 중지가 진행 중인 그 stop에 얹혀 있을 수 있다.
   */
  function requestStop(): Promise<boolean> {
    if (stopInFlight) return stopInFlight;
    const g = gen;
    const done = () => {
      if (g !== gen) return;
      stopInFlight = null;
      syncCountdown();
    };
    stopInFlight = deps.stop().then(
      () => {
        done();
        return true;
      },
      (e) => {
        deps.log(`meeting-detection: stop 실패 ${String(e)}`);
        const live = g === gen && phase === "recording";
        done();
        if (live) {
          stopRetry++;
          if (view?.kind === "recording") present(view);
          else presentPill();
        }
        return false;
      },
    );
    return stopInFlight;
  }

  function onWatch(e: MicWatchEvent): void {
    if (disposed || !enabled) return;
    // 잠든 동안 온 스냅숏은 낡을 수 있다 — 돌아온 뒤 헬퍼를 다시 띄워 받는 전체 스냅숏만 믿는다.
    if (e.kind === "snapshot" && suspended.size > 0) return;
    if (e.kind !== "snapshot") {
      deps.log(`meeting-detection: 감시 불명 (${e.kind === "error" ? e.detail : "exit"})`);
      goUnknown();
      return;
    }
    watchOk = true;
    active = new Set(targets.filter((t) => e.input.some((b) => b.startsWith(t.bundlePrefix))).map((t) => t.name));
    syncSuppression();
    if (phase === "settling" && current && !active.has(current.name)) backToIdle();
    syncCountdown();
    consider();
  }

  /** 불명으로 간다: 카운트다운·억제 해제 타이머·2초 재기를 모두 취소한다. 녹음은 멈추지 않는다. */
  function goUnknown(): void {
    watchOk = false;
    active = new Set();
    countdownCancel = clear(countdownCancel);
    syncSuppression();
    if (phase === "settling") backToIdle();
  }

  function onCard(t: number, action: CardAction): void {
    if (disposed || t !== token || !view) return;
    if (phase === "prompting" && action === "start") {
      beginStart();
    } else if (phase === "prompting" && action === "dismiss") {
      dismissPrompt();
    } else if (phase === "recording" && action === "stop") {
      void requestStop();
    } else if (phase === "recording" && action === "open") {
      if (meetingId) deps.open(meetingId);
      else deps.log("meeting-detection: 녹음 중 open — meetingId 없음");
    } else if (phase === "finished" && action === "open") {
      const id = view.kind === "finished" ? view.meetingId : null;
      if (id) deps.open(id);
      closeCard();
      backToIdle();
      consider();
    } else if (phase === "unconfirmed" && (action === "dismiss" || action === "open")) {
      // 카드만 닫는다 — 녹음이 아직 돌 수 있으니 감시는 이어간다. 이 카드에는 열 회의가 없다.
      finishedCancel = clear(finishedCancel);
      closeCard();
    } else if (phase === "finished" && action === "dismiss") {
      closeCard();
      backToIdle();
      consider();
    }
  }

  function reevaluate(): void {
    // 새 렌더러가 붙었다 — 늦던 렌더러 때문에 늘어난 재시도 간격을 기다리지 않고 처음처럼 2초 뒤 묻는다.
    if (phase === "settling" && snapshotMisses > 0) backToIdle();
    consider();
  }

  /** 뜨기 전 단계(2초·카드·시작)를 걷는다. 녹음·끝 카드는 건드리지 않는다. */
  function abandonPending(): void {
    if (phase === "starting") {
      void deps.cancelStart().catch((e) => deps.log(`meeting-detection: cancelStart 실패 ${String(e)}`));
    }
    if (phase === "settling" || phase === "prompting" || phase === "starting") {
      closeCard();
      backToIdle();
    }
  }

  function setEnabled(on: boolean): void {
    if (disposed || on === enabled) return;
    enabled = on;
    if (on) return; // 헬퍼를 다시 띄우는 것은 main의 일 — 첫 스냅숏 뒤에야 판단한다.
    // 시작 중인 녹음은 사람이 누른 것이라 그대로 두고, 아직 안 시작된 것만 걷는다.
    if (phase === "settling" || phase === "prompting") {
      closeCard();
      backToIdle();
    }
    goUnknown();
  }

  function suspend(reason: SuspendReason): void {
    if (disposed) return;
    suspended.add(reason);
    countdownCancel = clear(countdownCancel);
    abandonPending();
    // 녹음 표시는 유지하되 렌더러를 묻지 않고, 돌아온 뒤 첫 스냅숏 전에는 판단하지 않는다.
    cancelPoll();
    goUnknown();
  }

  function resume(reason: SuspendReason): void {
    if (disposed || !suspended.delete(reason) || suspended.size > 0) return;
    if (phase === "recording" || phase === "external" || phase === "unconfirmed") schedulePoll();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const c of [settleCancel, promptCancel, startCancel, countdownCancel, finishedCancel, returnCancel, pollCancel]) c?.();
    for (const c of suppressed.values()) c?.();
    suppressed.clear();
    gen++;
    pollGen++;
  }

  return { onWatch, onCard, reevaluate, setEnabled, suspend, resume, dispose };
}
