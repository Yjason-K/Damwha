export type StageState = 'pending' | 'queued' | 'running' | 'done' | 'failed' | 'skipped';
export interface Stages { process: StageState; summary: StageState; lens: StageState }

/** meeting.status — 마이그레이션의 meeting_status_check와 같다(test/structure.spec.ts). */
export const MEETING_STATUSES = ['recording', 'uploaded', 'processing', 'done', 'failed'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export interface StageInputs {
  meeting_status: MeetingStatus;
  /** 현재 processing_version의 요약 행 status. 행이 없으면 null. */
  summary_status: string | null;
  /** 현재 processing_version의 최신 lens_extraction_run status. 없으면 null. */
  lens_status: string | null;
}

function processStage(status: MeetingStatus): StageState {
  switch (status) {
    case 'done': return 'done';
    case 'failed': return 'failed';
    case 'processing': return 'running';
    case 'uploaded': return 'queued';
    case 'recording': return 'pending'; // 처리가 시작되지 않았다
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

// 후속 job(요약·렌즈)은 워커가 처리 완료와 같은 트랜잭션에서 만든다. 그래서 처리가 끝났는데
// 행이 없으면 지금은 기다릴 것이 없다(꺼졌거나 모델 없음. 미룬 것은 나중에 수동 실행으로 생긴다) — skipped. 처리가 실패한 회의도 같다:
// 후속 행을 만들 일이 없으므로 pending으로 두면 `--wait`가 영영 끝나지 않는다. `--wait`가 영영 오지 않을
// 단계를 기다리며 매달리지 않게 하는 구분이다.
function followupStage(rowStatus: string | null, processEnded: boolean): StageState {
  if (rowStatus === 'queued' || rowStatus === 'running' || rowStatus === 'done' || rowStatus === 'failed') {
    return rowStatus;
  }
  return processEnded ? 'skipped' : 'pending';
}

export function toStages(i: StageInputs): Stages {
  const process = processStage(i.meeting_status);
  const processEnded = process === 'done' || process === 'failed';
  return {
    process,
    summary: followupStage(i.summary_status, processEnded),
    lens: followupStage(i.lens_status, processEnded),
  };
}
