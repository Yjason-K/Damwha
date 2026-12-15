/**
 * "이 호출이 아직 자식을 띄우고 화면을 건드려도 되는가" 판정.
 *
 * 이름은 **가장 비싼 소비자**에서 왔다. 이 술어가 틀렸을 때 잃는 것은 화면 한 장이 아니라,
 * `app.quit()` **뒤에** 뜬 서비스 자식들 — 아무도 정리하지 않는 프로세스다(이름을 지을 때는
 * `docker compose up -d` 하나와 detached 자식 둘이었다). 감독자가 선 뒤로는 감독자 자신의 stopping/pending이 그 일을 하므로,
 * 구멍은 `supervisor`가 아직 null인 구간 하나였고 Task 12가 Phase 1의 그 검사를 잃었다
 * (리뷰 Important-2).
 *
 * main.ts에 두면 어떤 테스트도 이것을 부를 수 없다(electron을 값으로 import하는 파일은
 * vitest가 못 불러온다 — windows/shell-window.ts처럼). electron 상태를 **읽는 일**은 부르는 쪽에
 * 남기고 판정만 여기로 옮긴다. app/service-lifecycle.ts의 activeWindow가 이 술어를 쓴다 — 같은
 * 규칙을 두 벌 적어 두면 한쪽만 고치는 사고가 나고, 그것이 activeWindow가 애초에 통합한 문제였다.
 */
export interface SpawnGate {
  /**
   * 종료가 되돌릴 수 없는 지점(beginQuit)을 지났는가 — before-quit 직후가 아니다(확인 대화상자에서
   * 취소하면 앱은 계속 산다, quit-coordinator.ts). 종료가 치운 것을 되살리면 안 된다.
   */
  quitting: boolean;
  generation: number;
  /** 이 호출이 시작될 때의 세대. 더 새 start()가 있으면 이 호출의 관찰은 이미 낡았다. */
  mine: number;
  hasWindow: boolean;
}

export function maySpawnServices(gate: SpawnGate): boolean {
  // 종료가 cancelRetry()를 이미 돌렸다. 여기서 자식을 띄우면 stopAll()은 그것을 못 본다.
  if (gate.quitting) return false;
  if (gate.mine !== gate.generation) return false;
  // 'closed'가 win을 null로 만들기 전에도 창은 파괴돼 있을 수 있다. 그 창에 loadFile을 부르면
  // 'Object has been destroyed'가 **동기로** 던져진다 — 읽는 쪽이 둘을 합쳐 넘긴다.
  return gate.hasWindow;
}
