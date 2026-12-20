import { describe, expect, it, vi } from "vitest";

// 스폰에 닿는 케이스가 이 파일에는 없었다 — launch가 자식에게 건네는 값만 본다.
const { launched, packagedForks } = vi.hoisted(() => ({
  launched: [] as Array<{ instance: string; cliLauncher: string | null }>,
  packagedForks: [] as unknown[],
}));
vi.mock("../../src/services/api-process", () => ({
  launchDev: (o: { instance: string; cliLauncher: string | null }) => {
    launched.push({ instance: o.instance, cliLauncher: o.cliLauncher });
    return {};
  },
  launchPackaged: (o: { forkFn: unknown }) => {
    packagedForks.push(o.forkFn);
    return {};
  },
}));
import {
  MIGRATION_CHECK_SKIPPED_LOG,
  apiSpec,
  createMigrationCheckWatch,
  judgeAfterProbe,
  migrationCheckSkipped,
  pendingMigrations,
} from "../../src/services/api";
import type { ApiDeps } from "../../src/services/api";
import { CAUSES } from "../../src/diagnostics/causes";
import { ServiceFailure } from "../../src/services/failure";
import type { LaunchContext, ServiceHandle } from "../../src/services/types";

const WARN =
  "[Nest] 123  - 09/12/2026  WARN [DatabaseService] 3 pending migration(s): " +
  "022_x.sql, 023_y.sql, 024_z.sql — run `pnpm be:migrate`";

describe("pendingMigrations", () => {
  it("reads the count and the names from the API's own warning", () => {
    expect(pendingMigrations(WARN)).toEqual({
      count: 3,
      names: "022_x.sql, 023_y.sql, 024_z.sql",
    });
  });

  it("returns null when there is no such warning", () => {
    expect(pendingMigrations("[Nest] LOG listening on 127.0.0.1:3000")).toBeNull();
  });

  it("reads a single pending migration", () => {
    expect(
      pendingMigrations("WARN 1 pending migration(s): 024_z.sql — run `pnpm be:migrate`"),
    ).toEqual({ count: 1, names: "024_z.sql" });
  });

  it("survives ANSI colour from the Nest logger", () => {
    expect(pendingMigrations(`\x1b[33m${WARN}\x1b[39m`)?.count).toBe(3);
  });
});

describe("apiSpec shape", () => {
  it("keeps watching health after it is ready", () => {
    // 부팅 뒤 DB가 끊기면 API는 죽지 않고 503을 준다. 주기적 재확인이 없으면 그 전환을
    // 아무도 관찰하지 못해 running/ok로 영원히 남는다 — P2-C11을 판정할 수 없다.
    const spec = apiSpec({
      verifyOwnListener: async () => true,
      isPortOccupied: async () => false,
      onPendingMigrations: () => undefined,
      onMigrationCheckSkipped: () => undefined,
      forkFn: () => {
        throw new Error("packaged fork는 이 테스트에서 쓰지 않는다");
      },
    });
    expect(spec.healthIntervalMs).toBeGreaterThan(0);
  });
});

describe("migrationCheckSkipped", () => {
  it("detects the advisory skip", () => {
    // 검사가 돌지 않았다는 것과 통과했다는 것은 다른 사실이다 (스펙 §6.7).
    expect(migrationCheckSkipped("WARN pending migration check skipped: ENOENT")).toBe(true);
  });

  it("is false for a normal boot", () => {
    expect(migrationCheckSkipped("LOG listening on 127.0.0.1:3000")).toBe(false);
  });
});

/**
 * 진짜 API 자식을 흉내 낸 가짜 handle. stdout·stderr를 각자 독립적으로 조작할 수
 * 있어야 "게이트가 둘 중 어느 쪽을 읽는가"를 고정할 수 있다.
 */
function fakeHandle(streams: { stdout?: string; stderr?: string }): ServiceHandle {
  return {
    pid: 4242,
    alive: () => true,
    stderrTail: () => streams.stderr ?? "",
    stdoutTail: () => streams.stdout ?? "",
    exitCode: () => null,
    onExit: () => undefined,
    stop: async () => undefined,
  };
}

function fakeDeps(over: Partial<ApiDeps> = {}): ApiDeps {
  return {
    verifyOwnListener: async () => true,
    isPortOccupied: async () => false,
    onPendingMigrations: () => undefined,
    onMigrationCheckSkipped: () => undefined,
    forkFn: () => {
      throw new Error("packaged fork는 이 테스트에서 쓰지 않는다");
    },
    ...over,
  };
}

describe("judgeAfterProbe — 게이트가 읽는 스트림 고정", () => {
  // 2026-09-12 실측: NestJS 기본 ConsoleLogger는 .error()만 stderr로 보내고 .warn()은
  // stdout에 쓴다. database.service.ts의 미적용 마이그레이션 경고는 .warn()이라 실전에는
  // 항상 stdout에만 있다 — stderrTail()만 보던 첫 구현은 이 테스트가 없어 회귀를 못 잡았다.
  it("stdout에 있는 경고를 읽어 게이트를 발화시킨다", async () => {
    const onPendingMigrations = vi.fn();
    const handle = fakeHandle({ stdout: WARN, stderr: "" });

    const result = await judgeAfterProbe(handle, "ready", 3000, fakeDeps({ onPendingMigrations }));

    expect(result.kind).toBe("failed");
    expect(onPendingMigrations).toHaveBeenCalledWith({
      count: 3,
      names: "022_x.sql, 023_y.sql, 024_z.sql",
    });
  });

  it("같은 경고가 stderr에만 있으면 (stdout이 비어 있으면) 게이트는 발화하지 않는다", async () => {
    const onPendingMigrations = vi.fn();
    // stdout은 비고, 경고는(실수로) stderr 쪽에 있는 상황을 뒤집어 확인한다 — 게이트가
    // 우연히 두 스트림을 다 보거나 stderr만 보는 퇴행이 생기면 이 테스트가 깨진다.
    const handle = fakeHandle({ stdout: "", stderr: WARN });

    const result = await judgeAfterProbe(handle, "ready", 3000, fakeDeps({ onPendingMigrations }));

    expect(result.kind).toBe("ready");
    expect(onPendingMigrations).not.toHaveBeenCalled();
  });

  it("stdout의 검사 건너뜀 경고도 잡는다 — stderr에 있으면 못 잡는다", async () => {
    const onMigrationCheckSkipped = vi.fn();
    const skipped = "WARN pending migration check skipped: ENOENT";

    const inStdout = fakeHandle({ stdout: skipped, stderr: "" });
    const r1 = await judgeAfterProbe(inStdout, "ready", 3000, fakeDeps({ onMigrationCheckSkipped }));
    expect(r1.kind).toBe("ready");
    expect(onMigrationCheckSkipped).toHaveBeenCalledOnce();
    // 어느 기동의 일인지 넘긴다 — 받는 쪽이 그것으로 한 기동에 한 번만 적는다.
    expect(onMigrationCheckSkipped).toHaveBeenCalledWith(inStdout);

    onMigrationCheckSkipped.mockClear();
    const inStderr = fakeHandle({ stdout: "", stderr: skipped });
    const r2 = await judgeAfterProbe(inStderr, "ready", 3000, fakeDeps({ onMigrationCheckSkipped }));
    expect(r2.kind).toBe("ready");
    expect(onMigrationCheckSkipped).not.toHaveBeenCalled();
  });
});

describe("judgeAfterProbe — 게이트는 health 200 뒤에만 본다", () => {
  // 200 전에 보면 경고가 아직 로그에 없어 게이트가 매번 통과한다. 경고가 이미 있어도 200 전에는 판정하지 않는다.
  it.each(["no-response", "db-unreachable"] as const)("probe가 %s이면 stdout의 경고가 있어도 게이트를 보지 않는다", async (probe) => {
    const onPendingMigrations = vi.fn();
    const onMigrationCheckSkipped = vi.fn();
    const handle = fakeHandle({ stdout: `${WARN}\nWARN pending migration check skipped: ENOENT`, stderr: "" });

    const result = await judgeAfterProbe(handle, probe, 3000, fakeDeps({ onPendingMigrations, onMigrationCheckSkipped }));

    expect(result.kind).toBe(probe === "no-response" ? "not-ready" : "degraded");
    expect(onPendingMigrations).not.toHaveBeenCalled();
    expect(onMigrationCheckSkipped).not.toHaveBeenCalled();
  });
});

describe("judgeAfterProbe — 소유 증명이 게이트보다 먼저다", () => {
  // Phase 1 §6.4: health 200은 "그 포트에서 누군가 200을 줬다"는 뜻일 뿐, 우리 자식이
  // 준 200이라는 증거가 아니다 — 다른 프로세스가 같은 포트를 먼저 잡았을 수 있다.
  // verifyOwnListener가 그 증명이고, 이게 실패하면 아래의 마이그레이션 게이트는 아예
  // 평가돼서는 안 된다 — 남의 프로세스의 stdout을 우리 마이그레이션 판정에 쓰면 안 되니까.
  it("소유가 증명되지 않으면 not-ready로 돌아가고 게이트 콜백은 하나도 부르지 않는다", async () => {
    const onPendingMigrations = vi.fn();
    const onMigrationCheckSkipped = vi.fn();
    // stdout에 마이그레이션 경고를 일부러 채워 둔다 — 게이트가 소유 증명을 건너뛰고
    // 평가까지 가 버리면 이 콜백들이 불려서 드러난다.
    const handle = fakeHandle({ stdout: WARN, stderr: "" });
    const deps = fakeDeps({
      verifyOwnListener: async () => false,
      onPendingMigrations,
      onMigrationCheckSkipped,
    });

    const result = await judgeAfterProbe(handle, "ready", 3000, deps);

    expect(result).toEqual({ kind: "not-ready" });
    expect(onPendingMigrations).not.toHaveBeenCalled();
    expect(onMigrationCheckSkipped).not.toHaveBeenCalled();
  });
});

describe("judgeAfterProbe — db-unreachable은 degraded다", () => {
  // 스펙 §6.6: 부팅 뒤 DB가 끊겨도 API 프로세스는 죽지 않고 503을 준다. 여기서 failed를
  // 돌리면 감독자의 재시작 정책이 발화하는데, 재시작해도 DB가 돌아오지 않으므로 백오프
  // 예산만 태우고 끝난다 — degraded로만 표시하고 살려 둬야 DB가 돌아왔을 때 자동 회복된다.
  it("db-unreachable은 failed가 아니라 degraded로 간다", async () => {
    const handle = fakeHandle({});

    const result = await judgeAfterProbe(handle, "db-unreachable", 3000, fakeDeps());

    expect(result.kind).toBe("degraded");
  });
});

describe("judgeAfterProbe — 살아 있어도 startup failed면 실패다 (Task 14)", () => {
  // dev의 자식은 `nest start --watch`다. 안의 node가 fail-fast로 exit(1)해도 nest CLI는 파일 변경을
  // 기다리며 살아 있어서, alive()만 보면 준비 유예 60초를 다 채운 뒤 "준비 시간을 넘겼어요."로만
  // 끝났다 — zod 원인 블록은 한 줄도 화면에 오르지 않았다.
  it("fails with the whole block while the watcher is still alive", async () => {
    const handle = fakeHandle({
      stderr: 'ERROR [Bootstrap] startup failed: [\n  { "path": ["SUMMARY_LLM_MODEL"] }\n]\n',
    });
    const result = await judgeAfterProbe(handle, "no-response", 3000, fakeDeps());
    expect(result).toEqual({
      kind: "failed",
      detail: 'ERROR [Bootstrap] startup failed: [\n  { "path": ["SUMMARY_LLM_MODEL"] }\n]',
    });
  });

  it("still waits while a live process has not answered and has not failed", async () => {
    const handle = fakeHandle({ stderr: "[Nest] LOG compiling…\n" });
    expect(await judgeAfterProbe(handle, "no-response", 3000, fakeDeps())).toEqual({ kind: "not-ready" });
  });
});

describe("createMigrationCheckWatch — 스스로 꺼진 게이트를 기동 단위로 든다 (Task 14 fix 1-3)", () => {
  const SKIPPED = "WARN [DatabaseService] pending migration check skipped: ENOENT dist/database/migrations";

  it("logs once per API launch even though every 10-second health probe reports it again", async () => {
    const logs: string[] = [];
    const watch = createMigrationCheckWatch((l) => logs.push(l));
    const handle = fakeHandle({ stdout: SKIPPED });
    const deps = fakeDeps({ onMigrationCheckSkipped: watch.skipped });
    for (let i = 0; i < 5; i += 1) await judgeAfterProbe(handle, "ready", 3000, deps);
    expect(logs).toEqual([MIGRATION_CHECK_SKIPPED_LOG]);
    expect(watch.skippedFor(handle)).toBe(true);
  });

  it("stays skipped after the warning rolls out of the 8 KB stdout tail — the check still did not run", async () => {
    const watch = createMigrationCheckWatch(() => undefined);
    let stdout = SKIPPED;
    const handle = fakeHandle({});
    handle.stdoutTail = () => stdout;
    const deps = fakeDeps({ onMigrationCheckSkipped: watch.skipped });
    await judgeAfterProbe(handle, "ready", 3000, deps);
    stdout = "[Nest] LOG GET /api/meetings 200".repeat(300);
    await judgeAfterProbe(handle, "ready", 3000, deps);
    expect(watch.skippedFor(handle)).toBe(true);
  });

  it("starts clean for a new API launch, and logs again if that one skips too", async () => {
    const logs: string[] = [];
    const watch = createMigrationCheckWatch((l) => logs.push(l));
    const first = fakeHandle({ stdout: SKIPPED });
    const second = fakeHandle({ stdout: "LOG 0 pending migrations" });
    const third = fakeHandle({ stdout: SKIPPED });
    const deps = fakeDeps({ onMigrationCheckSkipped: watch.skipped });
    await judgeAfterProbe(first, "ready", 3000, deps);
    await judgeAfterProbe(second, "ready", 3000, deps);
    expect(watch.skippedFor(second)).toBe(false);
    await judgeAfterProbe(third, "ready", 3000, deps);
    expect(watch.skippedFor(third)).toBe(true);
    expect(logs).toEqual([MIGRATION_CHECK_SKIPPED_LOG, MIGRATION_CHECK_SKIPPED_LOG]);
  });

  it("is not skipped when there is no API handle", () => {
    const watch = createMigrationCheckWatch(() => undefined);
    expect(watch.skippedFor(null)).toBe(false);
    expect(watch.skippedFor(undefined)).toBe(false);
  });
});

describe("apiSpec — migration gate (Phase 3)", () => {
  const baseDeps = (over: Partial<ApiDeps> = {}): ApiDeps => ({
    verifyOwnListener: async () => true,
    isPortOccupied: async () => true,
    onPendingMigrations: () => undefined,
    onMigrationCheckSkipped: () => undefined,
    forkFn: () => {
      throw new Error("packaged fork는 이 테스트에서 쓰지 않는다");
    },
    ...over,
  });
  const ctx = (): LaunchContext => ({
    repoRoot: "/r",
    userData: "/u",
    packaged: false,
    databaseMode: "embedded",
    env: { PORT: "3000" },
    bins: { python: "/b/python/bin/python3.12", ffmpeg: "/b/ffmpeg/bin/ffmpeg", ffprobe: "/b/ffmpeg/bin/ffprobe" },
    diarizationModelDir: "/b/models/pyannote-speaker-diarization-community-1",
    runId: "desktop-test",
    searchDirs: [],
    logFile: () => "/u/logs/api.log",
    signal: new AbortController().signal,
  });

  it("runs the gate before looking for a port, with the launch signal", async () => {
    const order: string[] = [];
    const c = ctx();
    let seen: AbortSignal | undefined;
    const spec = apiSpec(
      baseDeps({
        migrationGate: async (signal) => {
          order.push("gate");
          seen = signal;
        },
        isPortOccupied: async () => {
          order.push("port");
          return true; // 모든 포트가 막혀 스폰까지 가지 않는다
        },
      }),
    );
    await expect(spec.launch(c)).rejects.toThrow(/포트/);
    expect(order[0]).toBe("gate");
    expect(order[1]).toBe("port");
    expect(seen).toBe(c.signal);
  });

  it("names the missing repo in dev before the gate, the port search or any path is built (Phase 4 스펙 §6.3)", async () => {
    // packaged의 repoRoot는 항상 null이고 dev만 저장소를 쓴다. dev인데 null이면 path.join(null, …)의 TypeError가
    // 아니라 원인이 화면에 올라야 한다. 게이트(dev 러너도 저장소에서 pnpm을 부른다)보다 먼저다.
    const migrationGate = vi.fn(async () => undefined);
    const isPortOccupied = vi.fn(async () => false);
    const spec = apiSpec(baseDeps({ migrationGate, isPortOccupied }));
    await expect(spec.launch({ ...ctx(), repoRoot: null })).rejects.toThrow(CAUSES.repoRootMissing.text);
    expect(migrationGate).not.toHaveBeenCalled();
    expect(isPortOccupied).not.toHaveBeenCalled();
  });

  it("does not spawn the API when the gate refuses, and keeps the manual class", async () => {
    const isPortOccupied = vi.fn(async () => false);
    const spec = apiSpec(
      baseDeps({
        isPortOccupied,
        migrationGate: async () => {
          throw new ServiceFailure("마이그레이션을 적용하지 못했어요.", "manual");
        },
      }),
    );
    await expect(spec.launch(ctx())).rejects.toMatchObject({ recovery: "manual" });
    expect(isPortOccupied).not.toHaveBeenCalled();
  });

  it("wraps a gate that throws a plain Error as manual too — the call site does not trust the gate's own wiring", async () => {
    const isPortOccupied = vi.fn(async () => false);
    const verifyOwnListener = vi.fn(async () => true);
    const spec = apiSpec(
      baseDeps({
        isPortOccupied,
        verifyOwnListener,
        migrationGate: async () => {
          throw new Error("x");
        },
      }),
    );
    await expect(spec.launch(ctx())).rejects.toMatchObject({ recovery: "manual" });
    expect(isPortOccupied).not.toHaveBeenCalled();
    expect(verifyOwnListener).not.toHaveBeenCalled();
  });

  it("reports pending migrations after a gate as a manual mismatch, not as `pnpm be:migrate`", async () => {
    const handle = {
      pid: 1,
      alive: () => true,
      stderrTail: () => "",
      stdoutTail: () => WARN,
      exitCode: () => null,
      onExit: () => undefined,
      stop: async () => undefined,
    } as ServiceHandle;
    const withGate = await judgeAfterProbe(handle, "ready", 3000, baseDeps({ migrationGate: async () => undefined }));
    expect(withGate).toMatchObject({ kind: "failed", recovery: "manual", detail: expect.stringMatching(/여전히 적용되지 않았어요/) });
    const withoutGate = await judgeAfterProbe(handle, "ready", 3000, baseDeps());
    expect(withoutGate).toMatchObject({ kind: "failed", detail: expect.stringMatching(/적용되지 않은 마이그레이션이 3개/) });
    expect((withoutGate as { recovery?: string }).recovery).toBeUndefined();
  });
});

describe("apiSpec — instance nonce", () => {
  const ctx = (): LaunchContext => ({
    repoRoot: "/r",
    userData: "/u",
    packaged: false,
    databaseMode: "embedded",
    env: { PORT: "3000" },
    bins: { python: "/p", ffmpeg: "/f", ffprobe: "/fp" },
    diarizationModelDir: "/m",
    runId: "desktop-test",
    searchDirs: [],
    logFile: () => "/u/logs/api.log",
    signal: new AbortController().signal,
  });

  it("each launch gets a new instance, and the result carries the one the child got", async () => {
    launched.length = 0;
    const spec = apiSpec({ ...fakeDeps(), cliLauncher: () => "/x/cli/damwha" });
    const a = await spec.launch(ctx());
    const b = await spec.launch(ctx());
    expect(a.api?.instance).toBeTruthy();
    expect(b.api?.instance).not.toBe(a.api?.instance);
    expect(launched).toEqual([
      { instance: a.api?.instance, cliLauncher: "/x/cli/damwha" },
      { instance: b.api?.instance, cliLauncher: "/x/cli/damwha" },
    ]);
  });

  it("passes no launcher when the app has none", async () => {
    launched.length = 0;
    await apiSpec(fakeDeps()).launch(ctx());
    expect(launched[0].cliLauncher).toBeNull();
  });
});

describe("apiSpec — packaged fork", () => {
  const ctx = (): LaunchContext => ({
    repoRoot: null,
    userData: "/u",
    packaged: true,
    databaseMode: "embedded",
    env: { PORT: "3000" },
    bins: { python: "/p", ffmpeg: "/f", ffprobe: "/fp" },
    diarizationModelDir: "/m",
    runId: "desktop-test",
    searchDirs: [],
    logFile: () => "/u/logs/api.log",
    signal: new AbortController().signal,
  });

  it("packaged에서는 deps가 준 forkFn으로 번들 API를 띄운다", async () => {
    packagedForks.length = 0;
    const forkFn = vi.fn();
    const resources = (process as { resourcesPath?: string }).resourcesPath;
    (process as { resourcesPath?: string }).resourcesPath = "/app/Resources";
    try {
      await apiSpec({ ...fakeDeps(), forkFn }).launch(ctx());
    } finally {
      (process as { resourcesPath?: string }).resourcesPath = resources;
    }
    expect(packagedForks).toEqual([forkFn]);
  });
});
