import { parseModelReadiness, type ReadinessEntry } from "../services/model-readiness";
import { DEFAULT_READINESS_POLL_MS } from "../services/supervisor";

/** 모델 준비 행을 다시 읽는 간격 — 감독자의 폴링과 같은 값이다. */
export const READINESS_REFRESH_MS = DEFAULT_READINESS_POLL_MS;

export interface ReadinessWatchDeps {
  isQuitting(): boolean;
  /** 상태 창이 떠 있는가 (statusWindow.isOpen). */
  isOpen(): boolean;
  /** 상태 창을 다시 그린다 (statusWindow.refresh). */
  refresh(): void;
  /** 주기 타이머. main.ts는 setInterval + unref로 만든다. */
  every(fn: () => void, ms: number): { cancel(): void };
}

/**
 * 상태 창이 그리는 `app_setting.model_readiness`의 마지막 스냅숏과 그것을 다시 읽는 주기 (스펙 §6.9,
 * 이슈 #177 4b단계 — main.ts의 modelReadiness·readModelReadiness·readinessTimer·refreshReadiness에서 옮겼다).
 *
 * 감독자의 준비 유예가 쓰는 것과 **같은 리더·같은 해석**이다 — 화면이 두 번째 경로로 읽으면 "화면에는
 * 받는 중인데 감독자는 실패로 적었다"가 생긴다. 창이 떠 있는 동안에만 새로 읽는다(refresh).
 *
 * 타이머는 팩토리를 부를 때 건다. main.ts는 옛 모듈 최상위 setInterval 자리에서 부른다.
 */
export function createReadinessWatch(deps: ReadinessWatchDeps) {
  let modelReadiness: readonly ReadinessEntry[] = [];
  /** 그 행을 읽는 방법. 감독자를 세울 때(assembleParts) 채운다. 외부 DB 모드에서는 null이다(그 모드는 이 행이 없다). */
  let readModelReadiness: (() => Promise<unknown>) | null = null;

  /**
   * 상태 창이 떠 있는 동안에만 `model_readiness`를 다시 읽는다 (스펙 §6.9 — "상태 창과 FE가 같은 값을
   * 본다"). 리더가 psql 프로세스 하나라 닫힌 창을 위해 2초마다 띄우지 않는다.
   *
   * 값이 그대로면 다시 그리지 않는다 — 갱신 시각만 바뀌는 렌더는 사람에게 아무것도 알리지 않는다.
   */
  async function refresh(): Promise<void> {
    const reader = readModelReadiness;
    // 종료가 시작되면(beginQuit) 더는 묻지 않는다. 이 리더는 **번들 psql 프로세스**를 새로 띄우고,
    // ⌘Q 뒤에 뜬 psql은 stopAll이 postgres에 fast-shutdown을 건 것과 겹쳐 돌다가 종료 후 `ps`
    // 훑기에 남은 프로세스로 잡힌다 (P4-C17·C19). 아래에서 타이머 자체도 끄지만, 이 줄은 이미
    // 깨어나 여기 닿은 한 번을 막는다 — cancelRetry와 scheduleRetry의 quitting 가드와 같은 짝이다.
    if (reader === null || deps.isQuitting() || !deps.isOpen()) return;
    let raw: unknown;
    try {
      raw = await reader();
    } catch {
      return; // 못 읽는 것은 화면이 멈출 이유가 아니다 — 다음 주기에 다시 읽는다.
    }
    const next = parseModelReadiness(raw);
    if (JSON.stringify(next) === JSON.stringify(modelReadiness)) return;
    modelReadiness = next;
    deps.refresh();
  }

  /**
   * unref: 이 타이머 하나 때문에 이벤트 루프가 살아 있지 않게 한다 (종료가 이것을 기다리지 않는다).
   *
   * **unref는 멈추는 것이 아니다** — 루프를 붙잡지 않을 뿐 프로세스가 사는 동안 2초마다 계속 깨어난다.
   * 그래서 종료의 되돌릴 수 없는 지점(beginQuit)이 이것을 dispose()로 끈다.
   */
  const timer = deps.every(() => void refresh(), READINESS_REFRESH_MS);

  return {
    setReader(reader: (() => Promise<unknown>) | null): void {
      readModelReadiness = reader;
      if (readModelReadiness === null) modelReadiness = [];
    },
    reader: () => readModelReadiness,
    entries: () => modelReadiness,
    refresh,
    dispose: () => timer.cancel(),
  };
}
