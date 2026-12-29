import * as React from "react";

import { Button } from "@/shared/ui/button";

import { formatClock } from "../api/mappers";
import type { CaptureErrorCode, JsonError } from "../api/types";
import { BACKLOG_WARN_MS, type RecorderFailure } from "../lib/live-recorder";
import { Icon } from "./icons";

/**
 * 경과 시간은 이 탭이 캡처를 시작한 시각에서, 그 시각을 모르면(다른 탭·새로고침) API가 첫 청크를
 * 받을 때 찍은 recorded_at에서 센다. heartbeat(세션 job의
 * locked_at)가 STALE_MS 넘게 멈추면 "신호 끊김"으로 바뀐다 — reaper의 stale 창(30분)이
 * 닫히기 전까지 거짓 "녹음 중"을 보여주지 않기 위한 최소 장치다 (설계 §8).
 */

/**
 * 워커의 heartbeat 주기(`be/worker/damwha_worker/config.py`의
 * `heartbeat_interval_seconds`, 기본 30초)의 **3배**다.
 *
 * 임계값이 주기와 같으면 안 된다: 워커는 한 주기를 **기다린 뒤** 첫 박을 찍으므로
 * locked_at은 매 박 직전 정확히 주기만큼 늙는다. 여기에 1초 폴링 지연과 브라우저
 * 시계(Date.now)와 DB 시계의 오차가 얹혀, 건강한 녹음에서도 30초마다 빨간 "신호가
 * 끊겼어요"가 1초쯤 번쩍인다. 매번 늑대를 부르는 경고는 없느니만 못하다 — 이 배너는
 * 초록 상태를 믿게 하려고 있다. 3배면 박 하나를 통째로 놓쳐도(GC, 순간적인 DB 지연)
 * 조용하고, 진짜 죽음은 마지막 박동 뒤 90초(+폴링 지연)에 잡아 reaper의 30분보다 한참
 * 빠르다.
 */
const STALE_MS = 90_000;

export function isHeartbeatStale(
  heartbeatAt: string | null,
  nowMs: number,
  thresholdMs: number = STALE_MS,
): boolean {
  if (!heartbeatAt) return false;
  const t = new Date(heartbeatAt).getTime();
  if (Number.isNaN(t)) return false;
  return nowMs - t > thresholdMs;
}

function useTick(now: () => number, active: boolean): number {
  const [tick, setTick] = React.useState(() => now());
  React.useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setTick(now()), 1000);
    return () => window.clearInterval(id);
  }, [active, now]);
  return tick;
}

type LiveBannerProps = {
  recordedAtIso: string;
  /**
   * 세션 job의 stage. null이면 워커가 아직 캡처 단계를 찍지 않았다(claim 전이거나 직후).
   */
  stage: string | null;
  /**
   * 이 탭의 레코더가 실제로 캡처를 시작한 시각(`RecorderStatus.captureStartedAt`). 다른 탭이나
   * 새로고침 뒤에는 알 길이 없어 null이다. 워커보다 먼저 아는 녹음의 증거라, 있으면 stage가
   * null이어도 "녹음 중"과 경과 시계를 바로 보여 준다 (이슈 327).
   */
  captureStartedAtMs?: number | null;
  heartbeatAt: string | null;
  onStop: () => void;
  /**
   * 워커가 죽은 상태의 유일한 탈출구 — POST /meetings/:id/cancel.
   * running job에는 stop이 플래그만 찍으므로 그 job을 쥔 워커가 죽었으면 아무 일도
   * 일어나지 않는다.
   */
  onCancel: () => void;
  /**
   * 종료가 진행 중 — 요청이 아직 날아가는 중이거나(mutation pending), 이미 도착해
   * 워커가 마무리하는 중이다. 두 구간을 합쳐서 받는 이유는 버튼 입장에서 같기 때문이다:
   * 어느 쪽이든 다시 누를 것이 없다.
   */
  stopping: boolean;
  /**
   * 봉인이 끝나고 워커가 마무리하는 중(job.stop_requested_at이 non-null).
   *
   * 이 구간에도 회의는 'recording'이라 이 배너가 계속 서 있는다. 표시를 안 바꾸면
   * 이미 끝난 녹음을 두고 "녹음 중"과 올라가는 시계를 보여 주게 된다.
   */
  finishing?: boolean;
  cancelling?: boolean;
  now?: () => number;
  backlogMs?: number;
  /** LiveRecorder가 캡처를 멈췄으면 사유. */
  failed?: RecorderFailure | null;
};

/**
 * 레코더가 스스로 멈춘 사유의 배너 문구. live-session.ts의 토스트 문구와 같은 사실을
 * 말하지만 자리(배너 vs 토스트)가 달라 문장을 따로 둔다.
 */
const RECORDER_FAILURE_MESSAGE: Record<RecorderFailure, string> = {
  buffer_overflow: "업로드가 너무 밀려 더 버틸 수 없었어요.",
  device_ended: "마이크 연결이 끊겼어요.",
  upload_failed: "업로드에 실패했어요.",
  capture_flush_failed: "마지막 오디오를 받아 오지 못했어요.",
};

export function LiveBanner({
  recordedAtIso,
  stage,
  captureStartedAtMs = null,
  heartbeatAt,
  onStop,
  onCancel,
  stopping,
  finishing = false,
  cancelling = false,
  now = Date.now,
  backlogMs = 0,
  failed = null,
}: LiveBannerProps) {
  const captured = captureStartedAtMs !== null;
  // 녹음의 증거가 아직 없다: 워커는 캡처 단계를 찍지 않았고 이 탭이 잡고 있는 캡처도 없다.
  // 시작 ACK를 기다리는 중이거나 다른 탭·새로고침 뒤가 여기다 — 녹음 중이라고 말하지 않는다.
  const waiting = stage === null && !captured;
  // 녹음은 흐르는데 워커가 아직 붙지 않았다. 기다리는 것은 녹음이 아니라 실시간 자막이다.
  const preparingTranscript =
    stage === null && captured && !stopping && !finishing;
  // 마무리 중에도 틱은 계속 돈다. 아래 stale 판정이 이 값을 쓰므로 여기서 멈추면
  // 마무리 도중 워커가 죽어도 "신호 끊김" 배너가 영영 뜨지 않아, 유일한 탈출구인
  // 녹음 취소에 닿지 못한 채 reaper의 30분을 기다리게 된다.
  const nowMs = useTick(now, !waiting);
  const stale = stage !== null && isHeartbeatStale(heartbeatAt, nowMs);
  // 워커가 붙은 뒤에도 같은 기준을 쓴다. recorded_at은 첫 청크가 닿을 때 다시 찍혀, 그쪽으로
  // 갈아타면 시계가 한 번 뒤로 간다.
  const started = captureStartedAtMs ?? new Date(recordedAtIso).getTime();
  const elapsed = Number.isNaN(started) ? 0 : Math.max(0, nowMs - started);

  // 레코더가 스스로 멈춘 경우(버퍼 폭주·장치 끊김) — 워커 heartbeat는 여전히 정상일 수
  // 있으므로 stale보다 먼저 본다.
  // 서버엔 이미 그때까지의 녹음이 있으니 종료(stop)가 여전히 맞는 동작이다 — 미전송 청크가
  // 남았으면 꼬리 없이 확정분만 봉인한다. 단, 종료가 이미 닿은 뒤(finishing) 워커가 죽으면
  // 종료 버튼은 잠겨 있고 남은 길은 녹음 취소뿐이라 stale 배너에 넘긴다.
  if (failed && !(finishing && stale)) {
    return (
      <div
        role="alert"
        className="flex items-center gap-2.5 border-b border-[color:var(--red-9)] bg-[var(--red-bg)] px-7 py-2.5 text-sm"
      >
        <Icon
          name="mic"
          size={15}
          className="shrink-0 text-[color:var(--red-text)]"
        />
        <span className="font-semibold text-[color:var(--red-text)]">
          녹음이 중단됐어요
        </span>
        <span className="text-[color:var(--text-secondary)]">
          {RECORDER_FAILURE_MESSAGE[failed]} 지금까지 녹음된 내용은 남아 있어요.
        </span>
        <Button
          variant="secondary"
          size="sm"
          className="ml-auto shrink-0"
          loading={stopping}
          disabled={stopping}
          onClick={onStop}
        >
          {stopping ? "종료 중…" : "종료"}
        </Button>
      </div>
    );
  }

  if (stale) {
    return (
      <div
        role="alert"
        className="flex items-center gap-2.5 border-b border-[color:var(--red-9)] bg-[var(--red-bg)] px-7 py-2.5 text-sm"
      >
        <Icon
          name="mic"
          size={15}
          className="shrink-0 text-[color:var(--red-text)]"
        />
        <span className="font-semibold text-[color:var(--red-text)]">
          작업 처리기 신호가 끊겼어요
        </span>
        <span className="text-[color:var(--text-secondary)]">
          녹음 파일은 디스크에 남아 있어요. 지금 취소하면 파일을 그대로 둔 채
          회의를 닫고, 재처리로 그 파일을 처리할 수 있어요.
        </span>
        {/* 여기서 '종료'를 부르면 안 된다 — stop은 job에 stop_requested_at을 찍고
            워커가 읽어 주기를 기다리는 신호인데, 그 워커가 없어서 이 상태다.
            회의는 reaper의 stale 창(30분)까지 recording으로 남고, 그동안
            meeting_single_recording_idx가 새 녹음을 막는다. cancel은 워커 없이
            job과 회의를 그 자리에서 닫는다 (설계 §2.5, §8의 'API cancel' 행). */}
        <Button
          variant="secondary"
          size="sm"
          className="ml-auto shrink-0"
          loading={cancelling}
          disabled={cancelling}
          onClick={onCancel}
        >
          {cancelling ? "취소 중…" : "녹음 취소"}
        </Button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-label="녹음 상태"
      aria-busy="true"
      className="flex items-center gap-2.5 border-b border-[color:var(--accent-6)] bg-[var(--accent-1)] px-7 py-2.5 text-sm"
    >
      <span
        aria-hidden="true"
        className={
          waiting || finishing
            ? "size-2.5 shrink-0 rounded-full bg-[var(--text-faint)]"
            : "size-2.5 shrink-0 animate-pulse rounded-full bg-[var(--red-9)] motion-reduce:animate-none"
        }
      />
      <span className="font-semibold text-[color:var(--accent-text)]">
        {finishing
          ? "녹음을 마무리하는 중"
          : waiting
            ? "작업 처리기를 기다리는 중"
            : "녹음 중"}
      </span>
      {/* 마무리 중에는 경과 시계를 아예 지운다. 녹음은 이미 봉인돼 길이가 정해졌는데
          시작 시각에서 센 이 값은 계속 자란다 — 얼려서 보여 줄 수도 있지만, 그러면
          "봉인 시각"인 척하는 틀린 숫자가 된다. 그 자리에 무슨 일이 일어나는 중인지를
          쓰는 편이 기다림을 설명한다. 시계에는 tabular-nums — 1초마다 바뀌는 자리수가
          폭을 흔들면 옆 문구까지 같이 떤다. */}
      <span
        className={
          finishing
            ? "text-[color:var(--text-secondary)]"
            : "tabular-nums text-[color:var(--text-secondary)]"
        }
      >
        {finishing
          ? "마지막 오디오를 저장하고 있어요. 곧 처리로 넘어가요."
          : waiting
            ? "작업 처리기가 준비되면 실시간 자막이 나타나요."
            : formatClock(elapsed)}
      </span>
      {preparingTranscript ? (
        <span className="text-[color:var(--text-secondary)]">
          실시간 자막을 준비하고 있어요
        </span>
      ) : null}
      {!waiting && !finishing && backlogMs > BACKLOG_WARN_MS ? (
        <span className="text-[color:var(--red-text)]">
          업로드가 밀리고 있어요
        </span>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        className="ml-auto shrink-0"
        loading={stopping}
        disabled={stopping}
        onClick={onStop}
      >
        {stopping ? "종료 중…" : waiting ? "취소" : "종료"}
      </Button>
    </div>
  );
}

/**
 * 캡처 이력 문구. 전부 "이 녹음을 어떻게 얻었는가"를 말한다 — 이 배너가 뜨는 시점엔 이미
 * 정본이 저장돼 있고 최종 처리도 보통 성공한다. 문구는 최종 처리의 성패와 따로, 캡처나
 * 미리보기에 어떤 한계가 있었는지(빠진 구간, 끊긴 장치, 잃은 미리보기)를 알린다.
 *
 * 코드가 어디서 오는지는 `api/types.ts`의 `CaptureErrorCode`에 적혀 있다.
 *
 * 선언 타입이 `Record<string, string>`인 것은 서버가 아직 모르는 코드를 보내도 조회가
 * 되어야 해서다.
 */
const CAPTURE_ERROR_MESSAGE: Record<string, string> = {
  producer_abandoned: "녹음하던 화면과 연결이 끊겨 여기까지 녹음됐어요.",
  device_ended: "마이크 연결이 끊겨 여기까지 녹음됐어요.",
  buffer_overflow: "업로드가 너무 밀려 여기까지만 녹음됐어요.",
  upload_failed: "업로드가 거절돼 여기까지만 녹음됐어요.",
  capture_flush_failed:
    "마지막 오디오를 받아 오지 못해 끝부분이 짧을 수 있어요.",
  capture_failed: "녹음이 중간에 멈춰 여기까지만 녹음됐어요.",
  capture_gap: "녹음 중 일부 구간이 기록되지 않았어요.",
  preview_worker_lost:
    "실시간 자막 처리가 멈춰 자막 없이 녹음됐어요. 녹음 자체는 온전해요.",
} satisfies Record<CaptureErrorCode, string>;

/**
 * captureError를 error(회의 처리 실패)와 나눈 이유는 회의가 done이 된 뒤에도 보여야
 * 해서다.
 */
export function CaptureErrorNotice({
  error,
}: {
  error: JsonError | null | undefined;
}) {
  const message = error?.code ? CAPTURE_ERROR_MESSAGE[error.code] : undefined;
  if (!message) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2.5 border-b border-[color:var(--border-subtle)] bg-[var(--surface-panel)] px-7 py-2.5 text-sm"
    >
      <Icon
        name="mic"
        size={15}
        className="shrink-0 text-[color:var(--text-faint)]"
      />
      <span className="text-[color:var(--text-secondary)]">{message}</span>
    </div>
  );
}
