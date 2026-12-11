import { describe, expect, it, vi } from "vitest";
import { createRendererTarget } from "../../src/windows/renderer-target";
import { VITE_ORIGIN } from "../../src/dev/vite-origin";
import type { ProcessHandle } from "../../src/process/handle";
import type { ProbeResult } from "../../src/process/readiness";

type FakeVite = ProcessHandle & { dead: boolean; stop: ReturnType<typeof vi.fn> };

function fakeVite(stderr = ""): FakeVite {
  const v = {
    pid: 1,
    dead: false,
    alive: () => !v.dead,
    stderrTail: () => stderr,
    stdoutTail: () => "",
    exitCode: () => null,
    onExit: () => undefined,
    stop: vi.fn(async () => {
      v.dead = true;
    }),
  };
  return v as unknown as FakeVite;
}

function setup(over: Partial<Parameters<typeof createRendererTarget>[0]> = {}) {
  const launched: FakeVite[] = [];
  const deps = {
    packaged: false,
    appOrigin: "damwha://app",
    migrateUi: vi.fn(async () => undefined),
    repoRoot: vi.fn((): string | null => "/repo"),
    launchVite: vi.fn((_cwd: string, _base: string) => {
      const v = fakeVite();
      launched.push(v);
      return v;
    }),
    probe: vi.fn(async (): Promise<ProbeResult> => "ready"),
    stopGraceMs: 5_000,
    ...over,
  };
  return { renderer: createRendererTarget(deps), deps, launched };
}

describe("createRendererTarget", () => {
  it("packaged waits for the migration and serves the app origin", async () => {
    let release!: () => void;
    const { renderer, deps } = setup({ packaged: true, migrateUi: vi.fn(() => new Promise<void>((r) => (release = r))) });
    let settled = false;
    const result = renderer.target("http://127.0.0.1:3000").then((r) => {
      settled = true;
      return r;
    });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(settled).toBe(false);
    release();
    await expect(result).resolves.toEqual({ url: "damwha://app/" });
    expect(deps.migrateUi).toHaveBeenCalledTimes(1);
    expect(deps.launchVite).not.toHaveBeenCalled();
  });

  it("dev without a repo root says so", async () => {
    const { renderer } = setup({ repoRoot: vi.fn(() => null) });
    await expect(renderer.target("http://127.0.0.1:3000")).resolves.toEqual({
      error: "저장소 폴더를 확인하지 못해 개발 서버를 띄울 수 없어요.",
    });
  });

  it("launches Vite once and reuses it", async () => {
    const { renderer, deps } = setup();
    await expect(renderer.target("http://127.0.0.1:3000")).resolves.toEqual({ url: VITE_ORIGIN });
    await renderer.target("http://127.0.0.1:3000");
    expect(deps.launchVite).toHaveBeenCalledTimes(1);
    expect(deps.launchVite).toHaveBeenCalledWith("/repo", "http://127.0.0.1:3000/api");
  });

  it("relaunches when the API base changes", async () => {
    const { renderer, deps, launched } = setup();
    await renderer.target("http://127.0.0.1:3000");
    await renderer.target("http://127.0.0.1:3001");
    expect(launched[0]?.stop).toHaveBeenCalledWith(5_000);
    expect(deps.launchVite).toHaveBeenLastCalledWith("/repo", "http://127.0.0.1:3001/api");
  });

  it("waits for the old Vite to stop before relaunching", async () => {
    const { renderer, deps, launched } = setup();
    await renderer.target("http://127.0.0.1:3000");
    let release!: () => void;
    launched[0]!.stop.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const next = renderer.target("http://127.0.0.1:3001");
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(deps.launchVite).toHaveBeenCalledTimes(1);
    release();
    await next;
    expect(deps.launchVite).toHaveBeenCalledTimes(2);
  });

  it("relaunches a dead Vite", async () => {
    const { renderer, deps, launched } = setup();
    await renderer.target("http://127.0.0.1:3000");
    launched[0]!.dead = true;
    await renderer.target("http://127.0.0.1:3000");
    expect(deps.launchVite).toHaveBeenCalledTimes(2);
  });

  it("reports the last stderr line when Vite never comes up", async () => {
    const { renderer } = setup({
      launchVite: vi.fn(() => {
        const v = fakeVite("first\nEADDRINUSE 5173\n");
        v.dead = true;
        return v;
      }),
      probe: vi.fn(async (): Promise<ProbeResult> => "no-response"),
    });
    await expect(renderer.target("http://127.0.0.1:3000")).resolves.toEqual({
      error: "Vite를 띄우지 못했어요: EADDRINUSE 5173",
    });
  });

  it("takeVite hands over and clears", async () => {
    const { renderer, deps, launched } = setup();
    expect(renderer.takeVite()).toBeNull();
    await renderer.target("http://127.0.0.1:3000");
    expect(renderer.takeVite()).toBe(launched[0]);
    expect(renderer.takeVite()).toBeNull();
    await renderer.target("http://127.0.0.1:3000");
    expect(deps.launchVite).toHaveBeenCalledTimes(2);
  });
});
