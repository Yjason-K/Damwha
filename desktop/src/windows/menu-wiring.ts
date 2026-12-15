import type { UiLanguage } from "../i18n/locale";
import type { MenuHandlers } from "./menu-template";

/**
 * 앱 메뉴의 배선 — 핸들러와 다시 그리기를 소유한다 (이슈 #177 3단계).
 * 핸들러는 whenReady 안에서 넣지만, 다시 그리기(데이터 가드의 finally, 감지 저장소의 onChange)는 그 전에도 불린다.
 * 되돌리기 허용 여부는 가드 뒤에 바뀐다.
 *
 * installMenu와 상태 조회는 main.ts가 deps로 준다.
 */
export interface MenuState {
  restoreEnabled: boolean;
  language?: UiLanguage;
  meetingDetection?: boolean;
}

export interface MenuWiringDeps {
  install(handlers: MenuHandlers, state: MenuState): void;
  state(): MenuState;
}

export interface MenuWiring {
  setHandlers(handlers: MenuHandlers): void;
  refresh(): void;
}

export function createMenuWiring(deps: MenuWiringDeps): MenuWiring {
  let handlers: MenuHandlers | null = null;
  return {
    setHandlers: (h) => {
      handlers = h;
    },
    refresh: () => {
      if (handlers === null) return;
      deps.install(handlers, deps.state());
    },
  };
}
