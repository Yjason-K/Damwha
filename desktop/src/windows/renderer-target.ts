import { VITE_ORIGIN } from "../dev/vite-origin";
import { lastMeaningfulLine } from "../diagnostics/stderr";
import type { ProcessHandle } from "../process/handle";
import { READY_INTERVAL_MS, READY_TIMEOUT_MS, waitForReady, type ProbeResult } from "../process/readiness";

export interface RendererTargetDeps {
  packaged: boolean;
  /** packaged 화면의 고정 origin (APP_ORIGIN, 이슈 122). */
  appOrigin: string;
  /** 첫 화면 로드 전에 옛 origin의 화면 설정을 옮긴다 — 실행당 한 번, 거부하지 않는다. */
  migrateUi(): Promise<unknown>;
  repoRoot(): string | null;
  launchVite(cwd: string, apiBaseUrl: string): ProcessHandle;
  /** VITE_ORIGIN에 한 번 묻는다. fetch는 main.ts의 잎이다. */
  probe(): Promise<ProbeResult>;
  stopGraceMs: number;
}

/**
 * 렌더러가 볼 주소와 dev Vite 자식 (이슈 #177 4b단계 — main.ts의 rendererTarget·vite·viteApiBase에서 옮겼다).
 */
export function createRendererTarget(deps: RendererTargetDeps) {
  /** dev에서만 쓰인다. packaged는 API 자신의 origin을 로드하므로 Vite가 없다. */
  let vite: ProcessHandle | null = null;
  /**
   * 마지막으로 Vite에 준 API base. VITE_API_BASE_URL은 Vite 기동 시점에 고정되므로,
   * 포트 폴백으로 API origin이 바뀌면 이 값과 비교해 Vite를 재기동할지 정한다.
   */
  let viteApiBase: string | null = null;

  /**
   * dev에서 렌더러가 볼 주소. Vite를 이 시점에 띄우고 첫 서빙까지 기다린다.
   * Vite는 API 포트가 바뀌어도 살려 둔다 — 재시도마다 재기동하면 HMR이 끊긴다. 단,
   * API origin이 포트 폴백으로 바뀌면 VITE_API_BASE_URL이 낡으므로 그때만 재기동한다.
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
    /** 정지 경로가 Vite를 가져간다. 가져간 뒤 다음 target은 새로 띄운다. */
    takeVite(): ProcessHandle | null {
      const v = vite;
      vite = null;
      viteApiBase = null;
      return v;
    },
  };
}
