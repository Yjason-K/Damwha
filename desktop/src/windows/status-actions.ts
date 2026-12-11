import type { ServiceId } from "../services/types";
import { NO_SERVICES_YET, SERVICE_LABELS, type ServicesAction } from "./status-view";

export interface StatusActionsDeps {
  supervisor(): { restartService(id: ServiceId): Promise<void> } | null;
  /** 상태 창을 다시 그린다 (statusWindow.refresh). */
  refresh(): void;
  log(line: string): void;
  /** 오류를 사람이 읽을 한 줄로 (main.ts의 reasonOf). */
  describe(e: unknown): string;
}

/**
 * 상태 창에서 사람이 누른 것과 그 결과 한 줄 (§6.10 2층 "서비스 다시 시작", 이슈 #177 4b단계 —
 * main.ts의 handleServicesAction·restartFromStatusWindow·trackRestart·onAskFailed에서 옮겼다).
 */
export function createStatusActions(deps: StatusActionsDeps) {
  /** 지금 "서비스 다시 시작"이 도는 중인 서비스. 버튼이 죽은 것처럼 보이지 않게 화면이 진행을 보인다. */
  const restartingServices = new Set<ServiceId>();
  /** 상태 창에서 방금 누른 것의 결과 한 줄. 다음 동작이 덮는다. */
  let actionNotice: string | null = null;

  /**
   * 상태 창에서 사람이 누른 것 (§6.10 2층 "서비스 다시 시작").
   *
   * **던지지 않는다.** 이 호출이 거부되면 묻는 고리가 끊겨 그 뒤의 버튼이 전부 죽는다
   * (windows/status-window.ts의 ask). 실패는 화면의 한 줄과 supervisor.log로 바뀐다.
   */
  async function handle(action: ServicesAction): Promise<void> {
    try {
      await restartFromStatusWindow(action.service);
    } catch (e) {
      actionNotice = `요청을 처리하지 못했어요 — ${deps.describe(e)}`;
      deps.log(actionNotice);
    }
    deps.refresh();
  }

  /**
   * 한 서비스를 내렸다가 다시 띄운다 (2층). `retry()`가 아니다 — 그쪽은 살아 있는 서비스를 건너뛴다.
   *
   * 도는 동안 버튼이 진행을 보이게 `restartingServices`에 넣는다. 감독자의 `restartService`는 진행 중인
   * bring을 먼저 기다리므로 수십 초가 걸릴 수 있고, 그동안 버튼이 평범한 모습이면 죽은 것으로 읽힌다.
   */
  async function restartFromStatusWindow(id: ServiceId): Promise<void> {
    const sup = deps.supervisor();
    if (sup === null) {
      actionNotice = NO_SERVICES_YET;
      return;
    }
    await trackRestart(id, () => sup.restartService(id));
    actionNotice = `다시 시작 · ${SERVICE_LABELS[id]} — 끝났어요. 위 상태 줄을 확인해 주세요.`;
  }

  /** 진행 표시를 켜고 끄며 재시작 하나를 돌린다. 실패해도 표시는 반드시 꺼진다. */
  async function trackRestart(id: ServiceId, run: () => Promise<void>): Promise<void> {
    restartingServices.add(id);
    actionNotice = `다시 시작 · ${SERVICE_LABELS[id]} — 진행 중이에요.`;
    deps.refresh();
    try {
      await run();
    } finally {
      restartingServices.delete(id);
    }
  }

  return {
    handle,
    /**
     * 묻는 고리가 끝났다 — 창은 떠 있는데 버튼이 죽었다. 로그에만 적으면 사람은 그 사실을 알 길이
     * 없다. 화면이 마지막으로 그려질 때 이 줄을 얹는다.
     */
    askFailed(reason: string): void {
      actionNotice = reason;
      deps.log(reason);
      deps.refresh();
    },
    restarting: (): ServiceId[] => [...restartingServices],
    notice: () => actionNotice,
  };
}
