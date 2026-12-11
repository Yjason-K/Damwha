import type { ApiLaunchInfo } from "../services/api-file";
import type { ServiceStatus } from "../services/types";

/** api.json 동기화에서 이 모듈이 쓰는 면. 실제 것은 services/api-file.ts의 createApiFileSync. */
export interface ApiFileSyncLike {
  update(status: ServiceStatus | undefined, launch: ApiLaunchInfo | null): Promise<void>;
  removeNow(): Promise<void>;
}

export interface StatusFeedDeps<W> {
  log(line: string): void;
  /** 상태 창으로 보낸다 (statusWindow.onStatus). */
  toStatusWindow(statuses: ServiceStatus[]): void;
  /** 감독자 런타임의 api origin·instance. 둘 중 하나라도 없으면 null. */
  apiLaunch(): ApiLaunchInfo | null;
  /** 첫 render 때 한 번 부른다 — app이 준비된 뒤라 userData가 정해져 있다. */
  makeApiFile(): ApiFileSyncLike;
  /** 지금 세대의 메인 창 (수명주기의 activeWindow(generation)). */
  shellTarget(): W | null;
  /** 그 창에 준비 화면을 다시 그려도 되는가 (mayRenderShell — 렌더러가 붙었으면 false). */
  mayRender(target: W): boolean;
  showShell(target: W): Promise<void>;
}

/**
 * 감독자의 상태 변화를 세 곳으로 보낸다 — supervisor.log, 상태 창, 아직 준비 화면이 떠 있는
 * 동안의 메인 창. 그리고 CLI가 앱의 API를 찾는 api.json을 먹인다 (이슈 #177 4b단계 — main.ts의
 * renderStatus·feedApiFile에서 옮겼다).
 *
 * 렌더러가 이미 붙은 뒤에는 창을 건드리지 않는다. showStatus는 loadFile이라 앱을 쓰는
 * 중에 부르면 사용자가 보던 것을 준비 화면으로 갈아 끼운다. ready 이후의 사망은 감독자가
 * 백오프로 되살리는 중이므로(스펙 §6.8) 그 복구를 화면 전환으로 덮지 않는다.
 */
export function createStatusFeed<W>(deps: StatusFeedDeps<W>) {
  let lastStatusLine = "";
  /**
   * CLI가 앱의 API를 찾는 api.json (spec 2026-10-20 §2.5). 언제 쓰고 지울지의 판단은 services/api-file.ts에 있고
   * 여기는 상태를 먹이기만 한다. app이 준비된 뒤에 만들어야 userData가 정해져 있다.
   */
  let apiFileSync: ApiFileSyncLike | null = null;

  function feedApiFile(statuses: ServiceStatus[]): void {
    const launch = deps.apiLaunch();
    apiFileSync ??= deps.makeApiFile();
    void apiFileSync.update(statuses.find((s) => s.id === "api"), launch).catch(() => undefined);
  }

  function render(statuses: ServiceStatus[]): void {
    const line = statuses
      .map((s) => `${s.id}=${s.process}/${s.health}${s.owned ? "" : "(외부)"}`)
      .join(" ");
    if (line !== lastStatusLine) {
      lastStatusLine = line;
      deps.log(`상태 ${line}`);
    }
    // 메인 창 검사보다 **먼저** 보낸다. 상태 창은 메인 창을 닫은 뒤에도 떠 있을 수 있고, 그때
    // 아래 shellTarget은 null이다 — 뒤에 두면 창을 닫는 순간 상태 창이 얼어붙는다.
    deps.toStatusWindow(statuses);
    feedApiFile(statuses);
    const target = deps.shellTarget();
    if (target === null) return;
    if (!deps.mayRender(target)) return;
    void deps.showShell(target).catch(() => undefined);
  }

  return {
    render,
    /** 서비스를 내리기 전에 지운다 — 내려가는 동안 CLI가 죽어 가는 API에 붙지 않게. 아직 안 만들었으면 undefined. */
    removeApiFile: (): Promise<void> | undefined => apiFileSync?.removeNow().catch(() => undefined),
  };
}
