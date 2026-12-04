import * as React from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";

import { Button } from "@/shared/ui/button";
import { toast as showToast, useToast } from "@/shared/ui/use-toast";

import {
  useCancelExtraction,
  useDismissLens,
  useRetryExtraction,
  useSetLensCompletion,
} from "@/features/lens/api/lenses";
import { useLiveUtterances, useStopLive } from "@/features/meeting/api/live";
import { useMeetingLenses } from "@/features/meeting/api/lenses";
import { formatClock, mapMeetingLenses } from "@/features/meeting/api/mappers";
import {
  useCancelSummary,
  useGenerateSummary,
  useMeeting,
  useMeetingStatus,
  useCancelProcessing,
  useReindexMeeting,
  useSyncSummaryStatus,
} from "@/features/meeting/api/meetings";
import type {
  MeetingStatusResponse,
  SearchIndexStatus,
} from "@/features/meeting/api/types";
import type { RecorderStatus } from "@/features/meeting/lib/live-recorder";
import { recentMeetings } from "@/features/meeting/lib/recent-meetings";
import {
  clearLiveCapture,
  getLiveRecorder,
  stopLiveCapture,
  subscribeLiveStatus,
} from "@/features/meeting/lib/live-session";
import type { Meeting } from "@/features/meeting/model/types";
import { CenterState, Spinner } from "@/features/meeting/ui/center-state";
import { Icon } from "@/features/meeting/ui/icons";
import { InsightPane } from "@/features/meeting/ui/insight-pane";
import {
  CaptureErrorNotice,
  LiveBanner,
} from "@/features/meeting/ui/live-banner";
import { LiveTranscript } from "@/features/meeting/ui/live-transcript";
import {
  adjacentUtterance,
  currentUtterance,
} from "@/features/meeting/model/navigate";
import { createPlaybackGuard } from "@/features/meeting/lib/playback-guard";
import { PlayerBar } from "@/features/meeting/ui/player-bar";
import { TranscriptPane } from "@/features/meeting/ui/transcript-pane";
import { useProcessingSettings } from "@/features/settings/api/settings";
import {
  downloadingNow,
  modelProgressLabel,
} from "@/features/settings/lib/model-readiness";
import type { SummaryModel } from "@/features/settings/api/types";

/**
 * `/meetings/:meetingId` — 셸(AppShell) 안의 회의 뷰. 전사 + 인사이트 + 실제
 * 오디오 플레이어를 그리고, 하이라이트할 발언은 `?u=` 쿼리로 받는다.
 */

/** 처리 단계(stage) → 한국어 표기. */
const STAGE_LABELS: Record<string, string> = {
  vad: "음성 구간 감지",
  diarize: "화자 분리",
  identify: "화자 식별",
  stt: "받아쓰기",
  align: "정렬",
  persist: "저장",
  embed: "색인",
};

/** 같은 단계가 이만큼 이어지면 배너에 경과 시간을 붙인다. */
const STAGE_ELAPSED_SHOW_MS = 60_000;
/** 같은 단계가 이만큼 이어지면 "오래 걸릴 수 있다"는 안내를 붙인다. */
const LONG_STAGE_MS = 180_000;

/**
 * 같은 `key`(단계)가 이어진 시간. 워커는 vad·diarize·identify 안에서 진행률을 움직이지 않아
 * 긴 대화는 몇 분씩 같은 %에 머문다 — 숫자가 멈춰 있어도 시간이 흘러야 "멈췄다"로 읽히지 않는다.
 *
 * `now`는 status가 도착한 순간(dataUpdatedAt)이다 — 렌더에서 Date.now()를 부르지 않는다
 * (react-hooks/purity). 화면을 연 순간부터 센다: 이미 진행 중이던 단계에 들어오면 실제보다
 * 짧게 보인다. 길게 보이는 쪽보다 낫다.
 */
function useStageElapsed(key: string, now: number): number {
  const [since, setSince] = React.useState({ key, at: now });
  if (since.key !== key) {
    setSince({ key, at: now });
    return 0;
  }
  return Math.max(0, now - since.at);
}

function ProcessingBanner({
  meeting,
  status,
  statusUpdatedAt,
}: {
  meeting: Meeting;
  status: MeetingStatusResponse | undefined;
  statusUpdatedAt: number;
}) {
  const cancel = useCancelProcessing();
  // 처리 중에는 이 응답을 계속 다시 읽는다(watch) — 워커는 배너가 뜨고 나서 받기를 시작한다.
  // 무진행 판정의 기준 시각은 `dataUpdatedAt` — **이 값이 도착한 순간**이다. 렌더에서 Date.now()를
  // 부르면 같은 데이터가 리렌더마다 다른 답을 내고(React Compiler가 그것을 막는다), 폴링이
  // 멈춘 동안 시계만 흘러 멀쩡한 진행이 조용히 사라진다.
  const settings = useProcessingSettings({
    watch: meeting.status !== "failed",
  });
  const downloading = downloadingNow(
    settings.data?.modelReadiness,
    settings.dataUpdatedAt,
  );

  // 백오프가 30초·90초·210초·450초로 길어졌다 (Phase 5 스펙 §5). 그동안 "대기 중"만 쓰면
  // 정상 재시도와 worker 미기동·DB 장애가 한 얼굴이 된다.
  // 기준 시각은 status가 도착한 순간(statusUpdatedAt) — 위 downloading과 같은 이유로
  // 렌더에서 Date.now()를 부르면 안 된다(react-hooks/purity, 같은 함수 안의 downloadingNow 호출 참고).
  const retryAt = status?.retry?.next_attempt_at ?? null;
  const retryMs =
    retryAt === null ? null : new Date(retryAt).getTime() - statusUpdatedAt;
  // 다운로드 문구가 이긴다. 그쪽은 stageLabel과 **독립된 span**이라(아래 downloading 분기),
  // 여기서 막지 않으면 "재시도 대기"와 "모델을 받는 중"이 같이 뜬다.
  const showRetry = downloading.length === 0 && retryMs !== null && retryMs > 0;
  // 훅은 아래 failed 분기보다 앞에 있어야 한다. 재시도 대기는 따로 센다 — 같은 stage로 돌아와도
  // 대기 시간이 그 단계의 경과에 섞이지 않게.
  const stageElapsedMs = useStageElapsed(
    status === undefined
      ? "loading"
      : showRetry
        ? "retry"
        : (status.stage ?? "queued"),
    statusUpdatedAt,
  );

  if (meeting.status === "failed") {
    // 운영자 취소도 failed로 저장된다(reprocess 가드를 그대로 타기 위해) — 문구만 가른다.
    const cancelled = meeting.error?.code === "cancelled";
    const noMic = meeting.error?.code === "audio_device_failed";
    // 앱에 실린 화자 분리 모델이 불완전하다 (worker errors.DIARIZATION_BUNDLE_MISSING, 스펙 2026-09-30 §5.2)
    const bundleMissing = meeting.error?.code === "diarization_bundle_missing";
    // 처리 중 worker 자식 프로세스가 죽었다 (worker describe_exit, 이슈 104). SIGKILL만으로 OOM을 단정할 수
    // 없어 가능성으로만 말한다.
    const crashed = meeting.error?.code === "worker_crashed";
    // 토큰 시절(0.4.x) 화자 분리 실패. 이제 모델은 앱에 들어 있어 재처리만 하면 풀린다 — 토큰 이야기는 하지 않는다.
    const legacyToken =
      meeting.error?.code === "hf_token_invalid" ||
      meeting.error?.code === "hf_gate_not_accepted";
    return (
      <div
        role="alert"
        className="flex items-center gap-2.5 border-b border-[color:var(--red-9)] bg-[var(--red-bg)] px-7 py-2.5 text-sm"
      >
        <Icon
          name="clock"
          size={15}
          className="shrink-0 text-[color:var(--red-text)]"
        />
        <span className="font-semibold text-[color:var(--red-text)]">
          {cancelled
            ? "처리를 취소했어요"
            : bundleMissing
              ? "앱에 포함된 화자 분리 모델을 찾을 수 없어요"
              : noMic
                ? "마이크를 열지 못했어요"
                : crashed
                  ? "처리 중 작업이 중단됐어요"
                  : "처리에 실패했어요"}
        </span>
        <span className="text-[color:var(--text-secondary)]">
          {cancelled
            ? "재처리로 다시 시작할 수 있어요."
            : bundleMissing
              ? "앱을 다시 설치해 주세요."
              : noMic
                ? "시스템 설정 › 개인정보 보호 및 보안 › 마이크에서 담화를 허용한 뒤 다시 녹음해 주세요."
                : legacyToken
                  ? "재처리하면 앱에 포함된 모델로 다시 처리해요."
                  : crashed
                    ? "메모리가 부족했을 수 있어요. 더 가벼운 프리셋으로 재처리해 보세요."
                    : "다시 업로드하거나 잠시 후 시도해 주세요."}
        </span>
      </div>
    );
  }

  // 마지막 시도가 남긴 **job의** 오류 코드 (스펙 §6 — "마지막 오류 요약"). meeting.error는
  // 재시도 대기 중에 null이라 대신 쓸 수 없다. 코드 한 토큰만 붙인다 — 배너는 한 줄이다.
  const retryErrorCode = status?.retry?.error?.code ?? null;
  const retryInterruptions = status?.retry?.interruptions ?? 0;
  // 재시도 대기가 stage보다 앞선다 (Phase 6b-3 스펙 §6.2). requeue는 stage를 지우지 않으므로
  // stage를 먼저 쓰면 전사 도중의 일시 실패가 재시도 대기 내내 "전사 중"으로 보였다.
  // 다운로드 문구는 여전히 이긴다 — showRetry가 이미 그 조건을 담고 있다.
  const stageLabel = showRetry
    ? `재시도 대기 · ${status!.retry!.failures}/${status!.retry!.max_attempts}회차 · 약 ${Math.max(1, Math.round(retryMs! / 60000))}분 뒤${retryErrorCode ? ` · 마지막 오류: ${retryErrorCode}` : ""}${retryInterruptions > 0 ? ` · 중단 ${retryInterruptions}회` : ""}`
    : status?.stage
      ? (STAGE_LABELS[status.stage] ?? "처리 중")
      : "대기 중";
  const raw = status?.progress ?? null;
  const pct = raw == null ? null : Math.round(raw <= 1 ? raw * 100 : raw);
  const elapsedLabel =
    !showRetry && stageElapsedMs >= STAGE_ELAPSED_SHOW_MS
      ? ` · ${Math.floor(stageElapsedMs / 60_000)}분째`
      : "";
  // 단계 안에서 진행률이 멈춰 있는 것이 정상이라는 것을 말해 둔다. 받는 중이면 그쪽이 이유다.
  const showLongStage =
    !showRetry &&
    downloading.length === 0 &&
    !!status?.stage &&
    stageElapsedMs >= LONG_STAGE_MS;

  return (
    <div
      role="status"
      aria-busy="true"
      data-tour="processing-banner"
      className="flex items-center gap-2.5 border-b border-[color:var(--accent-6)] bg-[var(--accent-1)] px-7 py-2.5 text-sm"
    >
      <span
        aria-hidden="true"
        className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-[color:var(--accent-solid)] border-r-transparent"
      />
      <span className="font-semibold text-[color:var(--accent-text)]">
        회의를 처리하고 있어요
      </span>
      <span className="text-[color:var(--text-secondary)]">
        {stageLabel}
        {/* requeue는 progress를 지우지 않는다 — 재시도 대기 문구가 이겼으면 옛 진행률을 덧붙이지 않는다. */}
        {!showRetry && pct != null ? ` · ${pct}%` : ""}
        {elapsedLabel}
      </span>
      {showLongStage ? (
        <span className="min-w-0 truncate text-[color:var(--text-muted)]">
          긴 대화는 이 단계가 오래 걸릴 수 있어요
        </span>
      ) : null}
      {/* 첫 처리는 모델을 받느라 한참 멈춘 것처럼 보인다 (Phase 4 스펙 §6.9, 완료 기준 P4-C6).
          이유를 말하지 않으면 멈춘 것으로 읽히고, 사람이 취소를 누른다. */}
      {downloading.length > 0 ? (
        <span className="min-w-0 truncate text-[color:var(--text-muted)]">
          모델을 받는 중 · {downloading.map(modelProgressLabel).join(", ")}
        </span>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        className="ml-auto shrink-0"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate(meeting.id)}
      >
        취소
      </Button>
    </div>
  );
}

/**
 * 색인 실패 배너 — 회의 처리(done)는 끝났지만 검색 색인 job이 실패한 상태.
 * 회의 열람은 문제없고 검색에서만 빠지므로 ProcessingBanner와 분리해 그린다.
 * 원본 에러는 워커 로그 덤프라 길다 — 본문에는 안내 문구만 쓰고 message는
 * title(hover)로만 노출한다.
 */
function IndexFailedBanner({
  meetingId,
  searchIndex,
}: {
  meetingId: string;
  searchIndex: SearchIndexStatus;
}) {
  const reindex = useReindexMeeting();
  return (
    <div
      role="alert"
      className="flex items-center gap-2.5 border-b border-[color:var(--red-9)] bg-[var(--red-bg)] px-7 py-2.5 text-sm"
    >
      <Icon
        name="search"
        size={15}
        className="shrink-0 text-[color:var(--red-text)]"
      />
      <span className="font-semibold text-[color:var(--red-text)]">
        검색 색인에 실패했어요
      </span>
      <span
        className="min-w-0 truncate text-[color:var(--text-secondary)]"
        title={searchIndex.error?.message}
      >
        이 회의가 검색 결과에 나오지 않을 수 있어요.
        {searchIndex.error?.code ? ` (${searchIndex.error.code})` : ""}
      </span>
      <Button
        variant="secondary"
        size="sm"
        className="ml-auto shrink-0"
        disabled={reindex.isPending}
        onClick={() => reindex.mutate(meetingId)}
      >
        다시 색인
      </Button>
    </div>
  );
}

/**
 * 회의 뷰의 라우트 엘리먼트. `MeetingView`는 회의마다 리마운트되므로(key),
 * 리마운트를 건너 살아 있어야 하는 상태는 이 부모가 소유한다 — 회의를 오갈 때
 * 되살아나면 안 되는 것(AI 안내 배너 확인)과, 반대로 회의를 바꿔도 이어져야
 * 하는 것(재생 배속: 전사를 훑는 동안 유지되는 작업 모드다) 둘 다.
 */
export function MeetingRoute() {
  const { meetingId = "" } = useParams();
  const [speed, setSpeed] = React.useState(1);

  return (
    <MeetingView
      key={meetingId}
      meetingId={meetingId}
      speed={speed}
      onSpeed={setSpeed}
    />
  );
}

type MeetingViewProps = {
  meetingId: string;
  speed: number;
  onSpeed: (speed: number) => void;
};

function MeetingView({ meetingId, speed, onSpeed }: MeetingViewProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeId = searchParams.get("u") ?? "";

  const [tab, setTab] = React.useState("summary");
  const [playing, setPlaying] = React.useState(false);
  const [pos, setPos] = React.useState(0);
  // 재생 시각(ms). pos는 <audio>.duration 기준 비율이라 매핑된 totalSeconds로
  // 되돌리면 소수점 차이만큼 밀린다 — 발언 블록 판정은 이 값으로만 한다.
  const [timeMs, setTimeMs] = React.useState(0);
  const [audioDuration, setAudioDuration] = React.useState(0);
  const [metaReady, setMetaReady] = React.useState(false);

  const audioRef = React.useRef<HTMLAudioElement>(null);
  // 재생 실패를 현재 시도에 한 번만 알린다 — 옛 시도·엘리먼트의 늦은 거절은 버린다 (이슈 100).
  const [playbackGuard] = React.useState(() =>
    createPlaybackGuard(() => {
      setPlaying(false);
      showToast({
        variant: "error",
        title: "오디오를 재생하지 못했어요.",
        description: "잠시 후 다시 재생해 주세요.",
      });
    }),
  );

  const {
    data: meeting,
    isError: meetingError,
    isFetching: meetingFetching,
    refetch: refetchMeeting,
  } = useMeeting(meetingId);

  // 상세를 받은 회의만 최근 본 회의에 올린다 — 없는 id로 들어온 404는 남기지 않는다.
  const loadedId = meeting?.id;
  React.useEffect(() => {
    if (loadedId) recentMeetings.visit(loadedId);
  }, [loadedId]);

  // <audio>는 status를 key로 리마운트된다(아래 JSX 참고). 새 엘리먼트는 아직
  // 메타데이터가 없으므로 준비 상태도 함께 되돌려, 배속·seek effect가 새
  // 엘리먼트의 loadedmetadata 뒤에 다시 돌게 한다.
  const meetingStatus = meeting?.status;
  React.useEffect(() => {
    // 리마운트에 맞춰 준비 상태를 초기화하는 의도된 effect다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMetaReady(false);
    setPlaying(false);
    playbackGuard.stop();
  }, [meetingStatus, playbackGuard]);

  const { data: meetingLensData } = useMeetingLenses(
    meetingId,
    meeting?.status,
  );
  const setLensCompletion = useSetLensCompletion();
  const dismissLens = useDismissLens();
  const extractLenses = useRetryExtraction();
  const cancelExtraction = useCancelExtraction();
  const cancelSummary = useCancelSummary();
  const generateSummary = useGenerateSummary();
  const processingSettings = useProcessingSettings();
  const [summaryModel, setSummaryModel] = React.useState<
    SummaryModel | undefined
  >(undefined);
  // 선택 전 기본값은 전역 설정값 — 서버도 body가 없으면 같은 값을 쓴다.
  const effectiveSummaryModel =
    summaryModel ?? processingSettings.data?.summary_model;
  const meetingLenses = React.useMemo(
    () =>
      meeting
        ? mapMeetingLenses(meetingLensData?.items ?? [], meeting.speakers)
        : {},
    [meetingLensData, meeting],
  );

  const summaryPending =
    meeting?.summaryStatus === "queued" ||
    meeting?.summaryStatus === "running" ||
    generateSummary.isPending;

  // done 회의도 색인 실패를 봐야 하므로 meeting이 있으면 조회한다 —
  // 폴링 지속 여부는 useMeetingStatus의 refetchInterval이 상태를 보고 결정.
  const statusEnabled = !!meeting || summaryPending;
  const { data: procStatus, dataUpdatedAt: procStatusUpdatedAt } =
    useMeetingStatus(meetingId, statusEnabled);

  // 라이브 미리보기 — recording에서는 1초, 처리 중엔 3초, failed는 한 번, done은 안 본다.
  const { data: liveState } = useLiveUtterances(meetingId, meeting?.status);
  const stopLive = useStopLive();
  // 워커 신호가 끊긴 배너의 탈출구 — ProcessingBanner의 취소와 같은 엔드포인트다.
  const cancelLive = useCancelProcessing();
  const liveItems = liveState?.items ?? [];
  /**
   * 종료 요청이 서버에 닿았고 워커가 마무리하는 중이다.
   *
   * stopLive.isPending만으로는 부족하다 — POST /live/stop은 봉인만 하고 200을 돌려주며,
   * 마무리(전사 꼬리 + finalize)는 워커가 자기 폴링 주기에 한다. 그동안 회의는 여전히
   * 'recording'이라 이 배너가 서 있는데, isPending은 이미 false로 돌아가 종료 버튼이
   * 되살아난다. 그 버튼을 다시 누르면 레코더가 이미 정리된 뒤라(clearLiveCapture)
   * "이 화면에서는 종료할 수 없어요" 토스트만 뜬다.
   *
   * 서버가 내려주는 값이라 새로고침이나 다른 탭에서도 같은 판단이 선다 — 로컬 state로
   * 막으면 새로고침 한 번에 되살아난 버튼이 다시 보인다.
   */
  const finishingLive = liveState?.stopRequestedAt != null;

  // 이 탭이 다이얼로그에서 시작한 브라우저 레코더 — 상태를 배너에 잇고, 종료가
  // recorder.stop()을 부를 수 있게 한다. 회의를 만들지 않고 이 화면에 바로 들어왔거나
  // (새로고침 등) 다른 탭에서 시작한 녹음이면 없다. recorder.onStatus 자체는 여기서
  // 건드리지 않는다 — 그 슬롯은 live-session.ts가 실패 토스트용으로 쓰고 있어서,
  // 이 화면이 마운트돼 있지 않을 때도(다른 회의를 보는 중) 실패가 계속 보고돼야 한다.
  // subscribeLiveStatus로 별도 구독만 걸고 뗀다.
  const [recorderStatus, setRecorderStatus] =
    React.useState<RecorderStatus | null>(null);
  React.useEffect(() => {
    if (meeting?.status !== "recording") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRecorderStatus(null);
      return;
    }
    const live = getLiveRecorder(meeting.id);
    if (!live) {
      setRecorderStatus(null);
      return;
    }
    subscribeLiveStatus(meeting.id, setRecorderStatus);
    setRecorderStatus(live.recorder.status);
    return () => {
      subscribeLiveStatus(meeting.id, null);
    };
  }, [meeting?.id, meeting?.status]);

  useSyncSummaryStatus(
    meetingId,
    meeting?.summaryStatus,
    procStatus?.summary?.status,
  );

  const { toast } = useToast();

  const handleStopLive = () => {
    if (!meeting) return;
    const live = getLiveRecorder(meeting.id);
    if (!live) {
      // 이 탭에서 시작한 녹음이 아니면(새로고침 등) 꼬리를 보낼 방법이 없다 — 오프셋을
      // 아는 쪽은 그 레코더뿐이다. 여기선 강제로 취소(파괴적)하는 대신 안내만 한다;
      // 연결이 끊기면 orphan sweep이 90초 안에 정상 finalize한다(설계 §4.7).
      toast({
        variant: "error",
        title: "이 화면에서는 종료할 수 없어요",
        description:
          "녹음을 시작한 화면이 새로 고쳐져 여기서는 종료할 수 없어요. 연결이 끊긴 녹음은 잠시 뒤 자동으로 정리돼요.",
      });
      return;
    }
    stopLive.mutate(
      {
        id: meeting.id,
        stop: async () => {
          await stopLiveCapture(live);
          return live.stopOutcome.current;
        },
      },
      {
        onSuccess: (r) => {
          if (!r) return;
          clearLiveCapture(meeting.id);
          if (r.outcome === "discarded") navigate("/", { replace: true });
        },
      },
    );
  };

  // Real audio transport: keep the element in sync with speed / play state.
  // metaReady를 deps에 두는 이유: 첫 렌더에는 meeting이 없어 <audio>도 없고,
  // 배속은 회의를 건너 유지되므로(부모 소유) 1×가 아닌 값으로 새 회의에 들어올
  // 수 있다. speed만 보면 값이 그대로라 effect가 다시 돌지 않아 새 엘리먼트에
  // 반영되지 않는다 — 엘리먼트가 준비되는 시점을 뜻하는 metaReady가 뒤집힐 때
  // 한 번 더 돌게 한다.
  React.useEffect(() => {
    const a = audioRef.current;
    if (a) a.playbackRate = speed;
  }, [speed, metaReady]);

  React.useEffect(() => {
    const a = audioRef.current;
    if (!a) return;
    if (playing) {
      const attempt = playbackGuard.start();
      a.play().catch((e: unknown) => playbackGuard.rejected(attempt, e));
    } else {
      playbackGuard.stop();
      a.pause();
    }
    // 화면을 떠나면(언마운트) 걸려 있던 시도를 끝낸다 — 옛 엘리먼트의 늦은 거절이
    // 다음 화면에 토스트로 뜨지 않게 (Codex 리뷰).
    return () => playbackGuard.stop();
  }, [playing, playbackGuard]);

  // 매핑된 duration이 없으면(=null → 0) 실제 <audio>의 loadedmetadata duration으로
  // 대체해, duration_ms가 null인 회의도 플레이어를 렌더할 수 있게 한다.
  const mappedTotal = meeting?.totalSeconds ?? 0;
  const totalSeconds = mappedTotal > 0 ? mappedTotal : audioDuration;

  const seek = (fraction: number) => {
    const a = audioRef.current;
    const total =
      a && Number.isFinite(a.duration) && a.duration > 0
        ? a.duration
        : totalSeconds;
    if (a && total > 0) a.currentTime = fraction * total;
    setPos(fraction);
    setTimeMs(fraction * total * 1000);
  };

  // 하이라이트 대상 발언의 시작 시각. 폴링 재조회로 meeting 객체가 새로 와도
  // 값이 같으면 identity가 유지되어 아래 effect가 헛돌지 않는다.
  const targetStartMs = React.useMemo(() => {
    if (!activeId || !meeting) return null;
    const source = meeting.utterances
      .flatMap((x) => x.sources)
      .find((s) => s.id === activeId);
    return source ? source.startMs : null;
  }, [activeId, meeting]);

  // seek은 오디오 준비 여부와 대상 시각이 모두 갖춰졌을 때 판정한다. 이미 열린
  // 회의에서 `?u=`만 바뀌는 경로(검색·전사 클릭)는 오디오가 재로드되지 않으므로
  // onLoadedMetadata만으로는 놓친다.
  React.useEffect(() => {
    if (targetStartMs == null || !metaReady || totalSeconds <= 0) return;
    const fraction = Math.min(1, targetStartMs / 1000 / totalSeconds);
    const a = audioRef.current;
    if (a) a.currentTime = fraction * totalSeconds;
    // 외부 신호(?u=)를 재생 위치에 반영하는 의도된 effect다.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPos(fraction);
    setTimeMs(targetStartMs);
  }, [targetStartMs, metaReady, totalSeconds]);

  // historical 가드: 재처리 등으로 회의가 로드된 뒤에도 `?u=`가 가리키는
  // 발언(원본 발화 id 포함)을 찾을 수 없으면 안내 토스트를 띄우고 u를 없앤다.
  // 캐시된 meeting이 stale한 채 백그라운드 재조회가 진행 중일 때 false
  // negative(아직 갱신 전 데이터로 오판)를 막기 위해 isFetching이 꺼졌을 때만
  // 판정한다. 히스토리에 남기면 뒤로가기로 무효한 u가 되살아나 토스트가
  // 반복되므로 replace로 지운다.
  React.useEffect(() => {
    if (!activeId || !meeting || meetingFetching) return;
    const found = meeting.utterances.some(
      (u) => u.id === activeId || u.sources.some((s) => s.id === activeId),
    );
    if (!found) {
      toast({
        description: "재처리로 근거 발언을 현재 버전에서 찾을 수 없어요.",
      });
      setSearchParams({}, { replace: true });
    }
  }, [activeId, meeting, meetingFetching, toast, setSearchParams]);

  // 회의 안에서의 발언 점프. 두 가지를 함께 처리한다.
  // 1) 이미 활성인 발언을 다시 누르면 `?u=`가 그대로라 위 seek effect의 deps가
  //    바뀌지 않아 아무 일도 일어나지 않는다. "여기서 다시 듣기"가 죽지 않도록
  //    이 경우만 재생 위치를 직접 옮긴다(리렌더 없이 오디오만 건드린다).
  // 2) 새 발언으로의 이동은 replace다. 하이라이트는 회의 안의 일시적 상태라
  //    히스토리 단위가 아니고, push하면 점프 횟수만큼 뒤로가기를 눌러야 회의를
  //    벗어난다(같은 URL이 쌓여 뒤로가기가 고장 난 것처럼 보인다).
  const jumpTo = (uid: string) => {
    if (uid === activeId) {
      if (targetStartMs != null && totalSeconds > 0)
        seek(Math.min(1, targetStartMs / 1000 / totalSeconds));
      return;
    }
    setSearchParams({ u: uid }, { replace: true });
  };

  // 플레이바의 이전/다음 발언. 현재 재생 시각 기준으로 블록을 고르고 jumpTo로
  // 넘겨 하이라이트·seek·히스토리(replace)를 한 경로로 처리한다. 대상이 없으면
  // null → 버튼 비활성.
  const playingId = meeting
    ? currentUtterance(meeting.utterances, timeMs)
    : null;
  const prevUid = meeting
    ? adjacentUtterance(meeting.utterances, timeMs, "prev")
    : null;
  const nextUid = meeting
    ? adjacentUtterance(meeting.utterances, timeMs, "next")
    : null;

  // 재생 단축키: Space 재생/정지, ←/→ 10초 이동. 플레이바가 떠 있을 때만 받는다.
  // 입력란·버튼 같은 조작 요소에 포커스가 있으면 양보한다 — 버튼 위 Space는
  // 그 버튼을 누르므로 여기서 또 토글하면 두 번 뒤집힌다. 모달이 열려 있어도
  // 가로채지 않는다(N·⌘F와 같은 규칙).
  const playerReady = Boolean(
    meeting && meeting.tracks.length > 0 && totalSeconds > 0,
  );
  const onPlayerKey = React.useEffectEvent((e: KeyboardEvent) => {
    if (!playerReady) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing)
      return;
    if (e.key !== " " && e.key !== "ArrowLeft" && e.key !== "ArrowRight")
      return;
    const t = e.target;
    if (
      t instanceof HTMLElement &&
      (t.isContentEditable ||
        t.closest(
          'input, textarea, select, button, a[href], [role="button"], [role="slider"], [role="tab"], [role="option"], [role="menuitem"], [role="checkbox"], [role="switch"], [role="combobox"]',
        ))
    )
      return;
    if (document.querySelector('[role="dialog"][data-state="open"]')) return;
    e.preventDefault();
    if (e.key === " ") {
      setPlaying((p) => !p);
      return;
    }
    const step = 10 / totalSeconds;
    seek(
      e.key === "ArrowLeft" ? Math.max(0, pos - step) : Math.min(1, pos + step),
    );
  });
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => onPlayerKey(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleDeleted = () => {
    navigate("/", { replace: true });
  };

  const renderCenter = () => {
    // 렌더 가능한 상세가 있으면 최우선으로 그린다 — 배경 재조회 실패가 렌더 가능한
    // 전사를 에러 화면으로 덮지 않도록. 그 다음이 에러, 마지막이 로딩.
    if (!meeting) {
      if (meetingError) {
        return (
          <CenterState>
            <Icon
              name="inbox"
              size={22}
              className="text-[color:var(--text-faint)]"
            />
            <p className="text-sm text-[color:var(--text-muted)]">
              회의를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.
            </p>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => refetchMeeting()}
            >
              다시 시도
            </Button>
          </CenterState>
        );
      }
      return (
        <CenterState busy>
          <Spinner />
          <p className="text-sm text-[color:var(--text-muted)]">
            회의를 불러오는 중…
          </p>
        </CenterState>
      );
    }
    if (meeting.status === "recording") {
      return (
        <>
          <LiveTranscript items={liveItems} />
          <aside
            aria-label="인사이트"
            className="flex w-[var(--rail-insight)] shrink-0 flex-col items-center justify-center border-l border-border bg-[var(--surface-panel)] px-6 text-center"
          >
            <Icon
              name="sparkles"
              size={20}
              className="text-[color:var(--text-faint)]"
            />
            <p className="mt-2 text-sm text-[color:var(--text-muted)]">
              녹음이 끝나면 요약과 렌즈가 만들어져요
            </p>
          </aside>
        </>
      );
    }
    return (
      <>
        <TranscriptPane
          meeting={meeting}
          activeId={activeId}
          playingId={playingId}
          playing={playing}
          onJump={jumpTo}
          onDeleted={handleDeleted}
          livePreview={meeting.status !== "done" ? liveItems : undefined}
        />
        <InsightPane
          meeting={meeting}
          lenses={meetingLenses}
          tab={tab}
          onTab={setTab}
          onToggle={(id, doneVal) =>
            setLensCompletion.mutate({ id, done: doneVal })
          }
          onDismiss={(id) => dismissLens.mutate(id)}
          onOpenLens={(k) => navigate(`/lenses/${k}`)}
          onJumpSegment={jumpTo}
          onRegenerateSummary={() =>
            generateSummary.mutate({
              id: meeting.id,
              summary_model: effectiveSummaryModel,
            })
          }
          summaryModel={effectiveSummaryModel}
          onSummaryModelChange={setSummaryModel}
          regenerating={generateSummary.isPending}
          lensExtractionStatus={meetingLensData?.extractionStatus ?? null}
          onExtractLenses={() => extractLenses.mutate(meeting.id)}
          extracting={extractLenses.isPending}
          onCancelSummary={() => cancelSummary.mutate(meeting.id)}
          onCancelLenses={() => cancelExtraction.mutate(meeting.id)}
        />
      </>
    );
  };

  return (
    <>
      <div className="col-start-2 flex min-w-0 flex-col">
        {meeting && meeting.status === "recording" ? (
          <LiveBanner
            recordedAtIso={meeting.recordedAtIso}
            stage={liveState?.stage ?? null}
            heartbeatAt={liveState?.heartbeatAt ?? null}
            onStop={handleStopLive}
            onCancel={() => cancelLive.mutate(meeting.id)}
            stopping={stopLive.isPending || finishingLive}
            finishing={finishingLive}
            cancelling={cancelLive.isPending}
            backlogMs={recorderStatus?.backlogMs}
            failed={recorderStatus?.failed}
          />
        ) : meeting && meeting.status !== "done" ? (
          <ProcessingBanner
            meeting={meeting}
            status={procStatus}
            statusUpdatedAt={procStatusUpdatedAt}
          />
        ) : null}
        {meeting && meeting.status === "done" ? (
          <CaptureErrorNotice error={meeting.captureError} />
        ) : null}
        {meeting &&
        meeting.status === "done" &&
        procStatus?.search_index?.status === "failed" ? (
          <IndexFailedBanner
            meetingId={meeting.id}
            searchIndex={procStatus.search_index}
          />
        ) : null}
        <div className="flex min-h-0 flex-1">{renderCenter()}</div>
      </div>

      {/* 타임라인에 그릴 화자 레인이 없으면(업로드/처리 중, 전사 없는 실패)
          플레이바를 숨긴다 — 점프할 대상이 없는 빈 눈금자만 남기 때문이다.
          status가 아니라 tracks로 판정해야 재처리 실패로 status는 failed지만
          이전 전사가 남아 있는 회의에서 재생이 사라지지 않는다. */}
      {meeting && meeting.tracks.length > 0 && totalSeconds > 0 ? (
        <PlayerBar
          className="col-span-2"
          tracks={meeting.tracks}
          playing={playing}
          pos={pos}
          totalSeconds={totalSeconds}
          durLabel={
            mappedTotal > 0 ? meeting.dur : formatClock(totalSeconds * 1000)
          }
          speed={speed}
          onSpeed={onSpeed}
          onToggle={() => setPlaying((p) => !p)}
          onSeek={seek}
          onPrevUtterance={prevUid ? () => jumpTo(prevUid) : null}
          onNextUtterance={nextUid ? () => jumpTo(nextUid) : null}
        />
      ) : null}

      {meeting ? (
        // key에 status를 두는 이유: /audio URL은 회의 내내 같지만, 워커가
        // normalized.flac을 쓰고 나면 그 URL이 다른 파일(크기·타입 모두)을
        // 내려준다. 업로드 직후 원본 기준으로 붙은 <audio>는 src가 그대로라
        // 재로드하지 않아 완료 후 재생이 안 되고, 새로고침해야만 살아났다.
        // 상태 전이마다 엘리먼트를 새로 만들어 강제로 다시 로드한다.
        <audio
          key={meeting.status}
          ref={audioRef}
          src={meeting.audioUrl}
          // dev는 API가 다른 origin이다(:5173 → :3000). CORS 모드여야 브라우저가 Origin을 싣고, API의 접근 제어가
          // 허용 Origin으로 통과시킨다 — no-cors면 Sec-Fetch-Site만 보고 403이다(spec 2026-10-08 §3.7).
          crossOrigin="anonymous"
          preload="metadata"
          className="hidden"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setAudioDuration(d);
            setMetaReady(true);
          }}
          onTimeUpdate={(e) => {
            const a = e.currentTarget;
            const total =
              Number.isFinite(a.duration) && a.duration > 0
                ? a.duration
                : totalSeconds;
            if (total > 0) setPos(Math.min(1, a.currentTime / total));
            setTimeMs(a.currentTime * 1000);
          }}
          onEnded={() => setPlaying(false)}
          onError={() => playbackGuard.mediaError()}
        />
      ) : null}
    </>
  );
}
