import type { ServiceStatus } from "../services/types";

/**
 * 창을 **다시** 열었을 때의 순서 결정 — "사용자가 보는 것이 언제 무엇이 되는가". API가 떠 있으면
 * 다시 띄우지 않고 붙이고, 붙일 것이 없으면 자동 재시도가 허용될 때만 기동(=재시도)으로 간다.
 *
 * 이 순서가 판정인 이유: Task 12의 `activate`는 창을 만들고 곧바로 붙이기로 갔다. 그 사이
 * 창은 빈 흰 화면이고(dev에서 Vite가 죽어 있으면 rendererTarget이 재기동 + waitForReady
 * 30초를 통째로 그렇게 돈다), `loadURL`이 거부하면 로그 한 줄로 끝나 **빈 창에 영구히**
 * 머물렀다 — 기동 경로는 같은 거부를 실패 화면 + 재시도로 바꾸는데 이쪽만 그 안전망이
 * 없었다 (리뷰 Important-3, 완료 기준 P2-C12).
 *
 * 잎(loadFile·loadURL·대화상자)은 전부 electron이라 main.ts에 남는다. 그것들을 주입으로
 * 받는 이유는 **순서 자체가 프로덕션 코드**이기 때문이다 — main.ts에 두면 셸을 붙이기
 * 뒤로 옮기는 변이도, catch를 지우는 변이도 초록불로 살아남는다.
 */
export interface WindowFlowDeps {
  /** 셸(준비/실패) 화면을 건다. 래치도 함께 내려가 이후 상태 갱신이 이 창에 닿는다. */
  showShell(): Promise<void>;
  /**
   * 붙일 것이 있는가 — 게이트를 다 넘어 API가 떠 있는가 (main.ts: `gateUp(lifecycle.supervisor()?.statuses() ?? null)`).
   */
  readyToAttach(): boolean;
  /** 서비스를 (다시) 띄운다. 준비 화면은 그 경로가 스스로 건다 (app/service-lifecycle.ts의 start). */
  start(): Promise<void>;
  /**
   * 자동 재시도가 허용되는가 — 게이트 서비스의 실패가 manual이 아닌가
   * (main.ts: `mayAutoRetry(lifecycle.supervisor()?.statuses() ?? null, lifecycle.lastStartFailure() ?? undefined)`).
   * 감독자가 아직 없으면 감독자를 세우기 전에 던진 실패(`lastStartFailure`)의 부류를 본다 — 그것이
   * manual이면 false, 실패가 없거나 auto면 true다.
   *
   * manual 실패는 마이그레이션 게이트
   * 같은 사람 손이 필요한 실패라, 창을 여닫을 때마다 다시 걸면 20초 백오프가 아니라 창을 여는
   * 그 자리에서 게이트를 또 돌려 백업을 하나씩 쌓는다(스펙 §6.7). 셸은 이미 위에서 걸었으므로
   * 화면이 비지는 않는다 — 탈출구는 메뉴/화면의 "다시 시도" 버튼뿐이다.
   */
  autoRetryAllowed(): boolean;
  attach(): Promise<void>;
  /** 붙이기 실패를 화면과 재시도로 바꾼다 (app/service-lifecycle.ts의 reportFailure). */
  onFailure(e: unknown): Promise<void>;
}

/**
 * 여기서 onFailure의 거부를 삼키면 main.ts의
 * `.catch(…)` 한 줄이 죽고, 그 줄은 "붙이기도 실패했고 실패 처리도 실패했다"는 이중 실패의
 * 유일한 기록이다 — 하필 화면이 이미 잘못된 순간이라 로그가 가장 필요한 때다. 부르는 쪽이 void 프라미스로 띄우므로 거부를 잡지 않으면
 * Electron main의 uncaught exception이 되고, 그래서 main.ts가 반드시 .catch를 단다.
 */
export async function openWindowFlow(deps: WindowFlowDeps): Promise<void> {
  try {
    // 이 한 줄이 "빈 흰 창 최대 30초"와 "지금 서비스가 어떤 상태인지"를
    // 가른다.
    await deps.showShell();
  } catch {
    // 셸을 못 걸었다고 붙이기를 포기하지 않는다. 붙이기가 성공하면 그것이 곧 화면이고,
    // 실패하면 아래 onFailure가 다시 화면을 시도한다. 여기서 물러나면 창은 빈 채로 남는다.
  }
  if (!deps.readyToAttach()) {
    // 붙일 것이 없다. 세 경우다.
    //
    // (1) 게이트가 auto로 넘어진 채 창이 닫혔다 (Task 14). 창이 없으면 자동 재시도는 헛돌고(스폰
    // 가드가 창 없는 기동을 막는다) 걸려 있던 타이머도 다음을 걸지 못한다. 예전에는 여기서 붙이기로
    // 가 reattachWindow가 카운트다운 없는 실패 화면을 걸었다 — 거짓은 아니었지만 사용자가 돌아온
    // 순간 앱이 아무것도 하지 않았다. 기동으로 가면 재시도가 돌고, 또 넘어지면 **실제로 걸린**
    // 타이머의 초를 화면이 말한다. 화면의 카운트다운과 걸린 타이머가 늘 같은 자리(scheduleRetry)에서
    // 나온다.
    //
    // (2) 감독자가 아예 없다. 첫 기동이 감독자를 세우기 **전에** 접혔다는 뜻이고,
    // 그 길은 실제로 있다: 감독자 전의 대기(기동 전 고아 정리·데이터 가드) 중에 창을 닫으면(⌘Q가
    // 아니라 그냥 닫기 — 스펙 §6.10이 허용한다) 스폰 가드가 기동을 접는다. (이 경로를 찾았을 때는
    // resolveRepoRoot가 시간 상한 없는 폴더 선택 대화상자를 띄웠다 — 지금은 묻지 않는다.)
    // 그때 재시도 타이머는 걸리지 않는다(걸 자리가 없다). 여기서 start()를 부르지 않으면
    // 창을 다시 열어도 서비스 줄이 한 줄도 없는 빈 "준비 중" 화면에 영구히 선다 — 탈출구는
    // 메뉴의 "다시 시도"뿐이고 화면에는 그 안내가 없다 (재리뷰 §4-3). 접히기만 했고 던진 실패가
    // 없으면 autoRetryAllowed()가 true라 아래에서 걸리지 않는다. 감독자 전에 manual로 던졌으면
    // (lastStartFailure) false라 (3)처럼 물러난다.
    //
    // (3) 게이트가 manual로 넘어졌다 (Task 12 fix round 1, 스펙 §6.7). 창을 다시 열었다고
    // start()를 부르면 마이그레이션 게이트 같은 사람 손이 필요한 실패가 창을 여닫을 때마다
    // 다시 돌아 백업을 하나씩 쌓는다. 셸은 이미 위에서 걸었으므로 화면은 비지 않는다.
    if (!deps.autoRetryAllowed()) return;
    await deps.start();
    return;
  }
  try {
    await deps.attach();
  } catch (e) {
    await deps.onFailure(e);
  }
}

export interface MenuRetryGate {
  /** 종료가 되돌릴 수 없는 지점(beginQuit)을 지났다 — before-quit 직후가 아니다(spawn-guard.ts의 SpawnGate.quitting). */
  quitting: boolean;
  hasWindow: boolean;
}

/**
 * 메뉴의 "다시 시도"가 할 일.
 *
 * - `"ignore"` — 종료 중이다. 재시도가 세대 번호를 올리고 화면을 건드리는 것은 종료가 방금
 *   치운 것을 되살리는 길이다.
 * - `"start"` — 창이 있다. 기동 경로가 준비 화면부터 스스로 건다.
 * - `"open-window"` — 창이 **없다.** 창부터 열고 기동한다.
 *
 * 세 번째 갈래가 이 함수가 생긴 이유다. 창이 없을 때 앱은 자동 재시도를 하지 않는다 — 기동
 * 경로는 창에 준비·실패 화면을 거는 일과 한 몸이고, 스폰 가드(spawn-guard.ts)가 창 없는 기동을
 * 일부러 막는다(창을 닫은 사람 몰래 서비스 자식들을 띄우지 않는다). 그래서 걸려 있던
 * 재시도 타이머도 창이 닫히면 헛돈다. 그렇다면 **메뉴의 재시도가 유일한 복구**여야 하는데,
 * 예전에는 start() → startOnce()가 `win === null`에서 곧장 물러나 창을 닫고 누른 재시도가
 * 아무 일도 하지 않았다. macOS에서 창을 다 닫아도 메뉴 막대는 살아 있으므로 이것은 평범한 경로다.
 */
export function decideMenuRetry(gate: MenuRetryGate): "ignore" | "start" | "open-window" {
  if (gate.quitting) return "ignore";
  return gate.hasWindow ? "start" : "open-window";
}

/**
 * 게이트를 다 넘었는가 — API가 떠 있는가. 화면은 고정 origin(packaged `damwha://app`, dev Vite)에서 뜨지만
 * 데이터는 API에서 오므로 이것이 "붙일 수 있다"다.
 * degraded여도 떠 있다(DB가 끊겨도 API는 살아 503을 주고, 화면은 붙어 있어야 회복을 본다).
 *
 * 기동 경로(startServices)와 창 다시 열기(openWindowFlow)가 **같은 술어**를 쓴다. 둘이 따로 적혀
 * 있으면 한쪽은 "재시도 + 카운트다운"으로, 다른 쪽은 "붙이기"로 가는 어긋남이 생긴다.
 */
export function gateUp(statuses: readonly ServiceStatus[] | null): boolean {
  return statuses?.find((s) => s.id === "api")?.process === "running";
}
