import { Badge } from "@/shared/ui/badge";

import type { MeetingActivity, MeetingSummary } from "../model/types";
import { Icon } from "./icons";

/** 전사 뒤 작업은 무엇을 하는 중인지로, 그 밖에는 회의 처리 전체로 말한다. */
function activityLabel({ state, step }: MeetingActivity): string {
  if (state === "recording") return "녹음 중";
  if (state === "retrying") return "재시도 대기";
  const waiting = state === "queued";
  if (step === "summary") return waiting ? "요약 대기" : "요약 중";
  if (step === "lens") return waiting ? "할 일 찾기 대기" : "할 일 찾는 중";
  return waiting ? "대기 중" : "처리 중";
}

/** 남은 일이 있거나 실패한 회의에 붙는 상태 배지. 다 끝난 회의에는 아무것도 그리지 않는다. */
export function MeetingStatusBadge({
  meeting: { status, activity },
}: {
  meeting: Pick<MeetingSummary, "status" | "activity">;
}) {
  if (status === "failed")
    return (
      <Badge variant="danger" dot>
        실패
      </Badge>
    );
  if (!activity) return null;
  const label = activityLabel(activity);
  switch (activity.state) {
    case "recording":
      return (
        <Badge variant="accent" dot>
          {label}
        </Badge>
      );
    case "running":
      return (
        <Badge variant="warning" dot>
          {label}
        </Badge>
      );
    case "retrying":
      return (
        <Badge variant="warning" icon={<Icon name="rotateCw" size={12} />}>
          {label}
        </Badge>
      );
    case "queued":
      return <Badge icon={<Icon name="clock" size={12} />}>{label}</Badge>;
  }
}
