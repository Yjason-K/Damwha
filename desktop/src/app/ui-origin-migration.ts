/**
 * 옛 화면 origin(`http://127.0.0.1:3000`)의 localStorage 설정을 `damwha://app`으로 한 번 옮긴다 (이슈 122, 스펙 2026-11-30 §7).
 * 판단은 여기, 숨은 창을 여는 일은 deps(main.ts)가 한다. 표시가 없으면 다음 기동에 다시 시도한다.
 */
export const OLD_ORIGIN = "http://127.0.0.1:3000";

/** 옮기는 키(고정). `damwha:ui-language`는 없다 — 데스크톱 언어 원본은 main 저장소다. */
export const MIGRATED_KEYS = [
  "damwha:theme",
  "damwha:recent-meetings",
  "damwha:live-system-audio",
  "damwha:new-meeting-source",
  "damwha.demo-tour.v1",
] as const;

export type MigratedValues = Record<string, string | null>;

export interface OldRead {
  /** 읽기 전 그 페이지의 `/api/health` instance. 우리 API가 아니면 null. */
  before: string | null;
  values: MigratedValues;
  /** 읽은 뒤 다시 본 instance. */
  after: string | null;
}

export interface UiOriginMigrationDeps {
  readMarker(): Promise<boolean>;
  writeMarker(): Promise<void>;
  /** 앱이 소유한 api가 running일 때 그 origin과 instance. */
  api(): { origin: string; instance: string } | null;
  /** 옛 origin 숨은 창에서 키를 읽는다. */
  readOld(signal: AbortSignal): Promise<OldRead>;
  /** 새 origin 숨은 창에서 **없는 키만** 쓰고, 다섯 키를 다시 읽어 돌려준다. */
  writeNew(values: MigratedValues, signal: AbortSignal): Promise<MigratedValues>;
  log(line: string): void;
  timeoutMs: number;
}

export type MigrationOutcome = "already" | "deferred" | "done" | "failed";

async function migrate(d: UiOriginMigrationDeps, instance: string, signal: AbortSignal): Promise<void> {
  const old = await d.readOld(signal);
  if (old.before !== instance || old.after !== instance) {
    throw new Error(`3000의 API가 이번 실행의 것이 아님(before=${old.before}, after=${old.after})`);
  }
  const values: MigratedValues = Object.fromEntries(MIGRATED_KEYS.map((k) => [k, old.values[k] ?? null]));
  if (MIGRATED_KEYS.some((k) => values[k] !== null)) {
    const back = await d.writeNew(values, signal);
    // 늦은 이전이면 새 값이 이미 있을 수 있다 — 옛 값과 같을 필요는 없고, 비어 있지만 않으면 된다.
    const missing = MIGRATED_KEYS.filter((k) => values[k] !== null && (back[k] ?? null) === null);
    if (missing.length > 0) throw new Error(`다시 읽은 새 저장소에 없음: ${missing.join(", ")}`);
  }
  await d.writeMarker();
}

export async function runUiOriginMigration(d: UiOriginMigrationDeps): Promise<MigrationOutcome> {
  if (await d.readMarker().catch(() => false)) return "already";
  const api = d.api();
  if (api === null || api.origin !== OLD_ORIGIN) return "deferred";

  const ac = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${d.timeoutMs}ms 초과`)), d.timeoutMs);
  });
  try {
    await Promise.race([migrate(d, api.instance, ac.signal), timeout]);
    d.log("화면 설정 이전 완료");
    return "done";
  } catch (err) {
    d.log(`화면 설정 이전 실패 — 다음 기동에 다시: ${err instanceof Error ? err.message : String(err)}`);
    return "failed";
  } finally {
    clearTimeout(timer);
    ac.abort();
  }
}

/**
 * 실행당 한 번 도는 이전과 그 진행 여부 (이슈 #177 4b단계 — main.ts의 uiMigrating·uiMigration에서 옮겼다).
 * 첫 화면 로드 전에 끝까지 기다린다(실패해도 화면은 띄운다 — 거부를 삼킨다).
 */
export function createUiMigrationOnce(start: (setMigrating: (on: boolean) => void) => Promise<unknown>) {
  /** 옛 origin의 화면 설정을 옮기는 동안만 `__migrate`를 연다. */
  let uiMigrating = false;
  /** 이번 실행에서 한 번만. */
  let uiMigration: Promise<unknown> | null = null;
  return {
    run(): Promise<unknown> {
      uiMigration ??= start((on) => (uiMigrating = on)).catch(() => undefined);
      return uiMigration;
    },
    migrating: () => uiMigrating,
  };
}
