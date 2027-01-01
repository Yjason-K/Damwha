import type { MeetingActivity, MeetingSummary } from "../model/types";

/** 워커 단계(`job.stage`)와 그 앞의 준비 구간(이슈 327). 전사 뒤의 summary·lens는 배지가 말한다. */
const STEP_LABELS: Record<string, string> = {
  preparing: "모델 준비",
  normalizing: "오디오 변환",
  vad: "음성 구간 감지",
  diarize: "화자 분리",
  identify: "화자 식별",
  stt: "받아쓰기",
  align: "정렬",
  persist: "저장",
  embed: "색인",
};

export const stepLabel = (step: string) => STEP_LABELS[step] ?? "처리 중";

/** 처리 중인 단계와 진행률. 단계가 없는 상태(대기·녹음)와 전사 뒤 작업은 배지로 충분해 null이다. */
export function activityDetail(activity: MeetingActivity | null) {
  if (
    activity?.state !== "running" ||
    activity.step === null ||
    activity.step === "summary" ||
    activity.step === "lens"
  )
    return null;
  const label = stepLabel(activity.step);
  return {
    label,
    progress: activity.progress,
    text:
      activity.progress === null ? label : `${label} · ${activity.progress}%`,
  };
}

const STATE_ORDER: Record<MeetingActivity["state"], number> = {
  recording: 0,
  running: 1,
  retrying: 2,
  queued: 2,
};

/** 진행 중인 회의만, 녹음 → 실행 → 대기 순. 서버 목록이 최근 등록순이라 뒤집으면 먼저 등록한 것이 위다. */
export function activeMeetings(meetings: MeetingSummary[]): MeetingSummary[] {
  return meetings
    .flatMap((m) =>
      m.activity ? [{ m, order: STATE_ORDER[m.activity.state] }] : [],
    )
    .reverse()
    .sort((a, b) => a.order - b.order)
    .map(({ m }) => m);
}
