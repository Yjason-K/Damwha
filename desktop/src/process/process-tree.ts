import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

type Run = (file: string, args: string[], opts: { timeout: number }) => Promise<{ stdout: string }>;

/**
 * `lsof -sTCP:LISTEN`으로 그 포트에서 실제로 LISTEN 중인 pid들을 얻는다. 매치가 없으면 lsof가 exit 1을 내는데,
 * 이는 "리스너 없음"과 같은 뜻이라 빈 배열로 다룬다. 시간 초과·실행 실패·그 밖의 종료 코드는 **거부**로 올린다 —
 * 빈 배열로 삼키면 부르는 쪽(embed 채택)이 주인을 읽지 못한 리스너를 "아무도 없음"으로 본다(#189-3).
 */
export async function listenerPids(port: number, run: Run = execFileAsync): Promise<number[]> {
  let stdout: string;
  try {
    ({ stdout } = await run("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { timeout: 1_000 }));
  } catch (e) {
    // -t는 경고를 끈다 — exit 1이어도 stderr가 있으면 실행 오류다. pid를 일부라도 썼다면 "없음"이 아니다.
    const err = e as { code?: unknown; killed?: boolean; stdout?: unknown; stderr?: unknown };
    const said = (v: unknown) => typeof v === "string" && v.trim() !== "";
    if (err.code !== 1 || err.killed === true || said(err.stderr) || said(err.stdout)) throw e;
    return [];
  }
  return stdout
    .split("\n")
    .map((line) => Number(line.trim()))
    .filter((pid) => Number.isInteger(pid) && pid > 0);
}

/**
 * 모든 프로세스의 `pid args` 목록 (Phase 4 스펙 §6.5의 판독 입력 — process/orphans.ts).
 *
 * `-ww`로 폭 제한을 끈다. 2026-09-18 실측으로는 파이프로 받으면 `-ww` 없이도 잘리지 않았지만(가장 긴 줄
 * 1,463자), 잘림은 판독에서 run-id를 잘라 이번 실행의 프로세스를 고아로 보이게 하는 결함이라 그 실측에
 * 기대지 않는다. 비영 종료·시간 초과는 거부로 올라온다 — 부르는 쪽이 "고아 없음"과 구별한다.
 */
export async function psArgs(): Promise<string> {
  const { stdout } = await execFileAsync("/bin/ps", ["-axwwo", "pid,args"], {
    timeout: 5_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

/**
 * rootPid의 모든 자손 pid를 `ps`의 pid/ppid 목록에서 BFS로 모은다. 개발 모드의 자식은
 * pnpm → nest(CLI) → node(dist/main) 체인이라, 실제로 포트를 bind하는 것은 추적 중인
 * pid의 손자다 — 직계 비교만으로는 dev를 오판한다(실측: Fix round 1 보고서).
 */
export async function descendantPids(rootPid: number): Promise<Set<number>> {
  const { stdout } = await execFileAsync("/bin/ps", ["-axo", "pid,ppid"], { timeout: 1_000 });
  return descendantsIn(stdout, rootPid);
}

/** `ps -axo pid,ppid` 출력(첫 줄은 머리)에서 root의 자손 — root는 빼고, BFS 순서. */
export function descendantsIn(psText: string, rootPid: number): Set<number> {
  const rows = psText
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((row): row is [number, number] => row.length === 2 && row.every(Number.isInteger));

  const result = new Set<number>();
  let frontier = [rootPid];
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const [pid, ppid] of rows) {
      if (frontier.includes(ppid) && !result.has(pid)) {
        result.add(pid);
        next.push(pid);
      }
    }
    frontier = next;
  }
  return result;
}
