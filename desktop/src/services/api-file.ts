import * as fsp from "fs/promises";
import * as path from "path";
import { randomBytes } from "crypto";
import type { ProcessState, HealthState } from "./types";

/**
 * `<userData>/api.json` — `damwha` CLI가 앱의 API를 찾는 길이다 (spec 2026-10-20 §2.5). CLI는 `DAMWHA_API_URL`이
 * 있으면 이 파일을 읽지 않는다.
 *
 * instance는 기동마다 새로 뽑는 nonce이고 API가 /api/health에 그대로 되돌려 준다. CLI는 파일의 instance와
 * 헬스의 instance가 같을 때만 그 포트를 믿는다 — 앱이 죽어 파일이 남았고 그 포트를 다른 프로세스가 쥐어도
 * 엉뚱한 서버에 붙지 않는다.
 */
export interface ApiFile {
  port: number;
  app_pid: number;
  instance: string;
  version: string;
}

/** ApiFile의 필드 전부 — 계약 테스트가 CLI가 읽는 모양과 맞댄다. */
export const API_FILE_FIELDS = ["port", "app_pid", "instance", "version"] as const satisfies readonly (keyof ApiFile)[];

export const API_FILE_NAME = "api.json";

export interface ApiFileFs {
  writeFile(file: string, data: string, options: { mode: number }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  readFile(file: string, encoding: "utf8"): Promise<string>;
  unlink(file: string): Promise<void>;
}

/** 읽는 쪽이 반쯤 쓴 JSON을 보지 못한다. 포트는 비밀이 아니지만 0600이다. */
export async function writeApiFile(dir: string, data: ApiFile, fs: ApiFileFs = fsp): Promise<void> {
  const target = path.join(dir, API_FILE_NAME);
  const tmp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await fs.rename(tmp, target);
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

/**
 * 새 앱이 이미 덮어썼다면 옛 앱의 종료가 그 파일을 지워 CLI를 눈멀게 하지 않는다.
 */
export async function removeApiFileIfOwned(dir: string, instance: string, fs: ApiFileFs = fsp): Promise<void> {
  const target = path.join(dir, API_FILE_NAME);
  let current: unknown;
  try {
    current = JSON.parse(await fs.readFile(target, "utf8"));
  } catch {
    return;
  }
  if ((current as { instance?: unknown } | null)?.instance !== instance) return;
  await fs.unlink(target).catch(() => undefined);
}

export interface ApiLaunchInfo {
  origin: string;
  instance: string;
}

/**
 * 감독자 상태 → 파일의 쓰기·지우기 결정. app/status-feed.ts가 상태 변화(render)와 종료 경로(removeApiFile)에서
 * 이것만 부른다.
 *
 * - degraded(DB 끊김)는 프로세스가 살아 있으므로 파일을 둔다. 처음부터 degraded인 서버는 CLI가 받을 수 없다.
 * - status-feed.ts의 feedApiFile은 await하지 않아 호출이 겹친다 — 아래 chain이 그 때문에 있다.
 * - 쓰기에 실패하면 `retryMs` 뒤 **스스로** 다시 판정한다(#192). 감독자는 바뀐 것이 없으면 상태를 다시 내보내지
 *   않으므로 다음 갱신을 기다리면 건강한 API가 영영 파일 없이 남는다. 다시 판정할 때는 그사이 받은 마지막 상태를
 *   쓴다 — 실패 때의 상태를 그대로 쓰면 그사이 내려간 API의 파일을 쓴다.
 */
export function createApiFileSync(opts: {
  dir: string;
  pid: number;
  version: string;
  fs?: ApiFileFs;
  log?: (line: string) => void;
  retryMs?: number;
}) {
  const retryMs = opts.retryMs ?? 5_000;
  let published: string | null = null;
  let latest: { api: { process: ProcessState; health: HealthState }; launch: ApiLaunchInfo | null } | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  const cancelRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  };
  // removeNow가 내린 instance. 정지 중간 상태(아직 running/ok)가 같은 instance를 다시 쓰지 못하게 한다.
  let retired: string | null = null;
  let chain: Promise<void> = Promise.resolve();

  const enqueue = (job: () => Promise<void>): Promise<void> => {
    chain = chain.then(job, job);
    return chain;
  };
  const fail = (what: string, err: unknown) =>
    opts.log?.(`api.json ${what} 실패: ${err instanceof Error ? err.message : String(err)}`);
  const takeDown = async (instance: string) => {
    await removeApiFileIfOwned(opts.dir, instance, opts.fs).catch((err) => fail("삭제", err));
  };

  const sync = {
    update(
      api: { process: ProcessState; health: HealthState } | undefined,
      launch: ApiLaunchInfo | null,
    ): Promise<void> {
      if (api === undefined) return Promise.resolve();
      latest = { api, launch };
      return enqueue(async () => {
        if (api.process === "running" && api.health === "ok") {
          // 감독자는 정지 때 result를 먼저 비우므로 launch 없는 갱신이 정상으로 온다.
          if (launch === null || published === launch.instance || retired === launch.instance) return;
          const port = Number(new URL(launch.origin).port);
          published = launch.instance;
          await writeApiFile(
            opts.dir,
            { port, app_pid: opts.pid, instance: launch.instance, version: opts.version },
            opts.fs,
          ).catch((err) => {
            // 못 썼다. 남겨 두면 같은 instance의 다음 갱신이 다시 쓰지 않아, 정지가 비우거나 새 기동이 새
            // instance를 가져올 때까지 CLI가 이 API를 못 찾는다.
            published = null;
            fail("쓰기", err);
            if (retryTimer !== null) return;
            retryTimer = setTimeout(() => {
              retryTimer = null;
              if (latest !== null) void sync.update(latest.api, latest.launch);
            }, retryMs);
            retryTimer.unref?.();
          });
        } else if ((api.process === "stopped" || api.process === "failed") && published !== null) {
          const mine = published;
          published = null;
          await takeDown(mine);
        }
      });
    },
    /** 종료 경로용. */
    removeNow(): Promise<void> {
      // 부른 순간 본 instance다 — 큐에서 기다리는 동안 뒤에 들어온 새 기동의 instance로 바뀌면 그것을 퇴역시킨다.
      const seen = latest?.launch?.instance ?? null;
      return enqueue(async () => {
        // 큐 안에서 끈다 — 앞서 들어간 쓰기가 이 호출 뒤에 실패하며 재시도를 예약할 수 있다. 그 쓰기는 published를
        // 비웠으므로, 퇴역은 부른 순간 본 instance에도 건다. 안 그러면 정지 중 갱신이 파일을 되살린다.
        cancelRetry();
        retired = published ?? seen;
        if (published === null) return;
        const mine = published;
        published = null;
        await takeDown(mine);
      });
    },
  };
  return sync;
}
