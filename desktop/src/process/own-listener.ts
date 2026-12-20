/**
 * 소유권 판정(스펙 §6.4, R1-11) 메커니즘 (b).
 *
 * 판정이 main.ts에 있는 동안 이 한 줄을 `true`로 바꾸는 변이가 259개 초록불 아래 살아남았다
 * (재리뷰 N4). 그 변이가 배포되면 남의 API가 3000을 쥐고 있어도 앱이 그것을 자기 자식으로
 * 보고 준비됐다고 판정한다 — 스펙이 정확히 금지하는 상태다. lsof/ps 왕복(process-tree.ts)과 배선(main.ts)은
 * 밖에 두고 판정만 여기로 옮긴다. services/worker-discovery.ts의 listExternalWorkers와 같은 분리다.
 */

export interface OwnListenerDeps {
  /** 그 포트에서 실제로 LISTEN 중인 pid들 (process-tree.ts의 listenerPids — lsof -sTCP:LISTEN). */
  listeners(port: number): Promise<number[]>;
  /** rootPid의 자손, root는 빼고 (process-tree.ts의 descendantPids). */
  descendants(rootPid: number): Promise<Set<number>>;
}

/**
 * `pid === childPid`를 함께 보는 이유는 descendants(root)가 root를 빼고 돌려주기 때문이다.
 * packaged에서는 자식(utilityProcess 헬퍼)이 리스너 **자신**이라 이 항이 없으면 우리가 띄운
 * API를 남의 것으로 보고 영영 준비되지 않는다. dev에서는 자식이 pnpm이고 실제 리스너는
 * 손자라 자손 집합 쪽이 답한다.
 */
export function isOwnListener(
  owners: readonly number[],
  childPid: number,
  descendants: ReadonlySet<number>,
): boolean {
  return owners.some((pid) => pid === childPid || descendants.has(pid));
}

/**
 * 배선까지 포함한 판정. lsof/ps가 실패할 때 true로 열면 조회가 실패하는 모든 환경에서
 * 남의 리스너가 우리 것으로 통과한다.
 */
export async function verifyOwnListener(
  deps: OwnListenerDeps,
  port: number,
  childPid: number | undefined,
): Promise<boolean> {
  if (childPid === undefined) return false;
  try {
    const [owners, descendants] = await Promise.all([
      deps.listeners(port),
      deps.descendants(childPid),
    ]);
    return isOwnListener(owners, childPid, descendants);
  } catch {
    return false;
  }
}
