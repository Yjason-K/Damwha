import type { UpdateScheduler } from "./scheduler";
import type { UpdateFlow } from "./update-flow";

/**
 * 새 버전 알림의 배선 — 플로우와 스케줄러를 소유한다 (Phase 6b-1 스펙 §4.4, 이슈 #177 3단계).
 * 둘 다 단일 인스턴스 분기 안(whenReady)에서 한 번 만든다 — 업데이트 상태 저장소가 userData를 쓰기 때문이다.
 * 만들기 전의 호출(부착·종료 정리·메뉴의 수동 확인)은 무동작이다.
 *
 * electron을 import하지 않는다. 플로우·스케줄러를 만드는 잎은 main.ts가 deps로 준다.
 */
export interface UpdateWiringDeps {
  /** whenReady 안에서 한 번. 플로우가 스케줄러보다 먼저 만들어진다. */
  createFlow(): UpdateFlow;
  createScheduler(run: () => void): UpdateScheduler;
  log(line: string): void;
}

export interface UpdateWiring {
  init(): void;
  /** 담화 화면이 실제로 붙었다 (loadURL 성공 뒤). */
  onAttached(): void;
  /**
   * 업데이트 확인 타이머를 끈다. 종료의 되돌릴 수 없는 지점(beginQuit)에서만 부른다 — before-quit이 아니다.
   * 종료 확인에서 "취소"하면 앱은 계속 살고, 그때 타이머가 죽어 있으면 자동 확인이 영영 돌지 않는다 (Phase 6b-1 스펙 §3-7).
   */
  dispose(): void;
  /** 메뉴 "업데이트 확인…". */
  manualCheck(): void;
}

function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function createUpdateWiring(deps: UpdateWiringDeps): UpdateWiring {
  let flow: UpdateFlow | null = null;
  let scheduler: UpdateScheduler | null = null;
  return {
    init: () => {
      flow = deps.createFlow();
      scheduler = deps.createScheduler(() => {
        void flow?.autoCheck().catch((e: unknown) => {
          deps.log(`자동 업데이트 확인 중 예외 — ${reasonOf(e)}`);
        });
      });
    },
    onAttached: () => scheduler?.onAttached(),
    dispose: () => scheduler?.dispose(),
    manualCheck: () => {
      void flow?.manualCheck().catch((e: unknown) => {
        deps.log(`업데이트 확인 중 예외 — ${reasonOf(e)}`);
      });
    },
  };
}
