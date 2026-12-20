import { VITE_ORIGIN } from "../dev/vite-origin";
import { lastMeaningfulLine } from "../diagnostics/stderr";
import type { ProcessHandle } from "../process/handle";
import { READY_INTERVAL_MS, READY_TIMEOUT_MS, waitForReady, type ProbeResult } from "../process/readiness";

export interface RendererTargetDeps {
  packaged: boolean;
  appOrigin: string;
  migrateUi(): Promise<unknown>;
  repoRoot(): string | null;
  launchVite(cwd: string, apiBaseUrl: string): ProcessHandle;
  probe(): Promise<ProbeResult>;
  stopGraceMs: number;
}

export function createRendererTarget(deps: RendererTargetDeps) {
  /** dev에서만 쓰인다. packaged는 API 포트와 무관한 고정 origin(appOrigin, damwha://app)을 로드하므로 Vite가 없다. */
  let vite: ProcessHandle | null = null;
  /** 마지막으로 Vite에 준 API base. VITE_API_BASE_URL은 Vite 기동 시점에 고정된다. */
  let viteApiBase: string | null = null;

  /**
   * dev에서 렌더러가 볼 주소. Vite를 이 시점에 띄우고 첫 서빙까지 기다린다.
   * 재시도마다 Vite를 재기동하면 HMR이 끊긴다.
   */
  async function target(apiBase: string): Promise<{ url: string } | { error: string }> {
    if (deps.packaged) {
      await deps.migrateUi();
      return { url: `${deps.appOrigin}/` };
    }
    const repoRoot = deps.repoRoot();
    if (repoRoot === null) return { error: "저장소 폴더를 확인하지 못해 개발 서버를 띄울 수 없어요." };

    const wanted = `${apiBase}/api`;
    if (vite === null || !vite.alive() || viteApiBase !== wanted) {
      if (vite !== null) await vite.stop(deps.stopGraceMs);
      vite = deps.launchVite(repoRoot, wanted);
      viteApiBase = wanted;
    }

    const up = await waitForReady({
      probe: deps.probe,
      isAlive: () => vite?.alive() ?? false,
      timeoutMs: READY_TIMEOUT_MS,
      intervalMs: READY_INTERVAL_MS,
    });
    if (up.kind !== "ready") {
      return { error: `Vite를 띄우지 못했어요: ${lastMeaningfulLine(vite?.stderrTail() ?? "")}` };
    }
    return { url: VITE_ORIGIN };
  }

  return {
    target,
    /** 정지 경로가 Vite를 가져간다. */
    takeVite(): ProcessHandle | null {
      const v = vite;
      vite = null;
      viteApiBase = null;
      return v;
    },
  };
}
