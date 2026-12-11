import { describe, expect, it, vi } from "vitest";
import {
  MIGRATED_KEYS,
  OLD_ORIGIN,
  createUiMigrationOnce,
  runUiOriginMigration,
  type OldRead,
  type UiOriginMigrationDeps,
} from "../../src/app/ui-origin-migration";

/** 이슈 122 — 옛 http://127.0.0.1:3000 origin의 화면 설정을 damwha://app으로 한 번 옮긴다 (스펙 2026-11-30 §7, §9 M). */
const OLD_VALUES = {
  "damwha:theme": "dark",
  "damwha:recent-meetings": '["mtg_1"]',
  "damwha:live-system-audio": "off",
  "damwha:new-meeting-source": "live",
  "damwha.demo-tour.v1": null,
};

function deps(over: Partial<UiOriginMigrationDeps> = {}) {
  const store: Record<string, string> = {};
  const lines: string[] = [];
  const d: UiOriginMigrationDeps & { store: Record<string, string>; lines: string[]; marker: boolean } = {
    store,
    lines,
    marker: false,
    readMarker: async () => d.marker,
    writeMarker: async () => {
      d.marker = true;
    },
    api: () => ({ origin: OLD_ORIGIN, instance: "inst-1" }),
    readOld: async (): Promise<OldRead> => ({ before: "inst-1", values: { ...OLD_VALUES }, after: "inst-1" }),
    writeNew: async (values) => {
      for (const [k, v] of Object.entries(values)) if (v !== null && store[k] === undefined) store[k] = v;
      return Object.fromEntries(MIGRATED_KEYS.map((k) => [k, store[k] ?? null]));
    },
    log: (line) => void lines.push(line),
    timeoutMs: 5_000,
    ...over,
  };
  return d;
}

describe("runUiOriginMigration", () => {
  it("옮기는 키는 다섯이고 언어는 없다 — 언어 원본은 main 저장소다", () => {
    expect([...MIGRATED_KEYS].sort()).toEqual(
      ["damwha.demo-tour.v1", "damwha:live-system-audio", "damwha:new-meeting-source", "damwha:recent-meetings", "damwha:theme"].sort(),
    );
    expect(MIGRATED_KEYS).not.toContain("damwha:ui-language");
  });

  it("성공: 값이 있는 키를 옮기고 표시를 남긴다", async () => {
    const d = deps();
    expect(await runUiOriginMigration(d)).toBe("done");
    expect(d.store).toEqual({
      "damwha:theme": "dark",
      "damwha:recent-meetings": '["mtg_1"]',
      "damwha:live-system-audio": "off",
      "damwha:new-meeting-source": "live",
    });
    expect(d.marker).toBe(true);
  });

  it("표시가 있으면 아무것도 열지 않는다", async () => {
    const readOld = vi.fn();
    const d = deps({ readOld });
    d.marker = true;
    expect(await runUiOriginMigration(d)).toBe("already");
    expect(readOld).not.toHaveBeenCalled();
  });

  it("API가 3000이 아니면 이번엔 건너뛰고 표시를 남기지 않는다", async () => {
    const readOld = vi.fn();
    const d = deps({ readOld, api: () => ({ origin: "http://127.0.0.1:51406", instance: "inst-1" }) });
    expect(await runUiOriginMigration(d)).toBe("deferred");
    expect(readOld).not.toHaveBeenCalled();
    expect(d.marker).toBe(false);
  });

  it("API가 아직 없으면 건너뛴다", async () => {
    expect(await runUiOriginMigration(deps({ api: () => null }))).toBe("deferred");
  });

  it("늦은 이전: 새 화면에서 이미 바꾼 키는 건너뛴다 — 사용자의 새 선택이 남는다", async () => {
    const d = deps();
    d.store["damwha:theme"] = "light";
    expect(await runUiOriginMigration(d)).toBe("done");
    expect(d.store["damwha:theme"]).toBe("light");
    expect(d.store["damwha:live-system-audio"]).toBe("off");
  });

  it.each<[string, Partial<UiOriginMigrationDeps>]>([
    ["읽는 동안 API가 바뀜", { readOld: async () => ({ before: "inst-1", values: { ...OLD_VALUES }, after: "inst-2" }) }],
    ["3000의 응답이 우리 API가 아님", { readOld: async () => ({ before: null, values: { ...OLD_VALUES }, after: null }) }],
    ["읽기 실패", { readOld: async () => Promise.reject(new Error("ERR_FAILED")) }],
    ["쓰기 실패", { writeNew: async () => Promise.reject(new Error("destroyed")) }],
    ["표시 파일 쓰기 실패", { writeMarker: async () => Promise.reject(new Error("EACCES")) }],
  ])("실패(%s): 표시 없음, 다음 기동에 다시", async (_name, over) => {
    const d = deps(over);
    expect(await runUiOriginMigration(d)).toBe("failed");
    expect(d.marker).toBe(false);
    expect(d.lines.join("\n")).toMatch(/화면 설정 이전 실패/);
  });

  it("instance가 바뀌었으면 새 저장소에 아무것도 쓰지 않는다", async () => {
    const writeNew = vi.fn();
    const d = deps({ writeNew, readOld: async () => ({ before: "inst-1", values: { ...OLD_VALUES }, after: "inst-9" }) });
    await runUiOriginMigration(d);
    expect(writeNew).not.toHaveBeenCalled();
  });

  it("일부만 쓰인 뒤 실패해도 다음 시도가 남은 키만 채운다", async () => {
    const d = deps();
    let first = true;
    const real = d.writeNew;
    d.writeNew = async (values, signal) => {
      if (first) {
        first = false;
        d.store["damwha:theme"] = values["damwha:theme"] as string;
        throw new Error("crash after one key");
      }
      return real(values, signal);
    };
    expect(await runUiOriginMigration(d)).toBe("failed");
    expect(d.marker).toBe(false);
    expect(await runUiOriginMigration(d)).toBe("done");
    expect(d.store["damwha:live-system-audio"]).toBe("off");
    expect(d.marker).toBe(true);
  });

  it("다시 읽어 확인한 값이 옛 값과 다르면 실패 — 표시를 남기지 않는다", async () => {
    const d = deps({ writeNew: async () => Object.fromEntries(MIGRATED_KEYS.map((k) => [k, null])) });
    expect(await runUiOriginMigration(d)).toBe("failed");
    expect(d.marker).toBe(false);
  });

  it("상한을 넘기면 실패하고 열린 작업에 abort를 알린다", async () => {
    let signal: AbortSignal | undefined;
    const d = deps({
      timeoutMs: 20,
      readOld: (s) => {
        signal = s;
        return new Promise(() => undefined);
      },
    });
    expect(await runUiOriginMigration(d)).toBe("failed");
    expect(signal?.aborted).toBe(true);
    expect(d.marker).toBe(false);
  });

  it("옛 저장소가 비어 있으면 옮길 것 없이 표시만 남긴다", async () => {
    const d = deps({ readOld: async () => ({ before: "inst-1", values: Object.fromEntries(MIGRATED_KEYS.map((k) => [k, null])), after: "inst-1" }) });
    expect(await runUiOriginMigration(d)).toBe("done");
    expect(d.store).toEqual({});
    expect(d.marker).toBe(true);
  });
});

describe("createUiMigrationOnce", () => {
  it("starts once and returns the same promise", async () => {
    const start = vi.fn(async () => "done");
    const once = createUiMigrationOnce(start);
    const a = once.run();
    const b = once.run();
    expect(a).toBe(b);
    await a;
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("migrating follows the setter", async () => {
    let release!: () => void;
    const once = createUiMigrationOnce((setMigrating) => {
      setMigrating(true);
      return new Promise<void>((r) => (release = r)).then(() => setMigrating(false));
    });
    expect(once.migrating()).toBe(false);
    const p = once.run();
    expect(once.migrating()).toBe(true);
    release();
    await p;
    expect(once.migrating()).toBe(false);
  });

  it("swallows a rejection", async () => {
    const once = createUiMigrationOnce(async () => Promise.reject(new Error("timeout")));
    await expect(once.run()).resolves.toBeUndefined();
  });
});
