import { env } from "@/shared/config/env";

/**
 * 데스크톱 앱의 API base (이슈 122, 스펙 2026-11-30 §6). 화면은 `damwha://app`에서 뜨고 API 포트는 재시작마다 바뀔 수 있어,
 * main이 주는 `damwha://app/__api`를 **계속** 본다 — 요청 실패에만 기대면 요청이 없는 화면(완료된 회의·목록)은 재시작을 모른다.
 * base나 instance가 바뀌면 `onChange`(쿼리 전체 무효화)를 한 번 부른다. 감시는 끝나지 않는다.
 */
export interface ApiInfoResponse {
  status: number;
  body: unknown;
}

export interface ApiBaseDeps {
  fetchInfo(): Promise<ApiInfoResponse>;
  isHidden(): boolean;
  /** base나 instance가 바뀌었다 — 첫 값을 받을 때는 부르지 않는다. */
  onChange(): void;
  /** 첫 값을 받기 전의 base. */
  fallbackBase: string;
}

export const NORMAL_MS = 5_000;
export const HIDDEN_MS = 30_000;
export const FAST_MIN_MS = 1_000;
export const FAST_MAX_MS = 5_000;
export const WAIT_LIMIT_MS = 30_000;

interface Info {
  base: string;
  instance: string;
}

function parseInfo(r: ApiInfoResponse): Info | null {
  if (r.status !== 200 || typeof r.body !== "object" || r.body === null)
    return null;
  const { base, instance } = r.body as Record<string, unknown>;
  return typeof base === "string" && typeof instance === "string"
    ? { base, instance }
    : null;
}

type Waiter = (info: Info) => void;

export function createApiBase(deps: ApiBaseDeps) {
  let info: Info | null = null;
  let reconnecting = false;
  let failures = 0;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** 걸려 있는 타이머가 터질 시각. 없으면 null. */
  let dueAt: number | null = null;
  let inflight: Promise<boolean> | null = null;
  const listeners = new Set<() => void>();
  const waiters = new Set<Waiter>();

  const setReconnecting = (on: boolean) => {
    if (reconnecting === on) return;
    reconnecting = on;
    for (const l of listeners) l();
  };

  const schedule = (ms: number) => {
    clearTimeout(timer);
    dueAt = null;
    if (!running) return;
    dueAt = Date.now() + ms;
    timer = setTimeout(() => {
      dueAt = null;
      void refresh();
    }, ms);
  };

  const nextDelay = () =>
    failures > 0
      ? Math.min(FAST_MIN_MS * 2 ** (failures - 1), FAST_MAX_MS)
      : deps.isHidden()
        ? HIDDEN_MS
        : NORMAL_MS;

  async function once(): Promise<boolean> {
    let next: Info | null;
    try {
      next = parseInfo(await deps.fetchInfo());
    } catch {
      next = null;
    }
    if (next === null) {
      failures += 1;
      setReconnecting(true);
      return false;
    }
    const changed =
      info !== null &&
      (info.base !== next.base || info.instance !== next.instance);
    info = next;
    failures = 0;
    setReconnecting(false);
    if (changed) deps.onChange();
    for (const w of [...waiters]) w(next);
    return true;
  }

  /** `__api`를 지금 한 번 본다. 겹친 호출(타이머·focus·visibilitychange)은 하나로 합친다. */
  function refresh(): Promise<boolean> {
    inflight ??= once().finally(() => {
      inflight = null;
      schedule(nextDelay());
    });
    return inflight;
  }

  return {
    current: (): string => info?.base ?? deps.fallbackBase,
    reconnecting: (): boolean => reconnecting,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh,

    /** 첫 요청 전에. 1초마다 다시 보고, 30초 안에 못 받으면 false. */
    async boot(): Promise<boolean> {
      const deadline = Date.now() + WAIT_LIMIT_MS;
      for (;;) {
        if (await once()) return true;
        if (Date.now() + FAST_MIN_MS > deadline) return false;
        await new Promise((r) => setTimeout(r, FAST_MIN_MS));
      }
    },

    start(): void {
      if (running) return;
      running = true;
      schedule(nextDelay());
    },

    stop(): void {
      running = false;
      clearTimeout(timer);
      dueAt = null;
    },

    /**
     * 응답 없는 요청 오류(연결 거부 등)를 봤다 — 빠른 모드로 1초 안에 다시 본다. 이미 더 일찍 터질 타이머가 있으면
     * 그대로 둔다 — 실패가 1초보다 촘촘히 이어질 때 확인을 계속 뒤로 미루면 새 base를 영영 못 받는다.
     */
    reportConnectionError(): void {
      setReconnecting(true);
      if (inflight !== null) return;
      if (dueAt !== null && dueAt <= Date.now() + FAST_MIN_MS) return;
      schedule(FAST_MIN_MS);
    },

    /**
     * 연결 오류가 난 GET·HEAD를 다시 보낼지. 그 요청이 쓴 base와 **다른** base를 받으면 true,
     * 같은 base에 instance만 바뀌었으면 false(무효화가 다시 받는다). 같은 base·instance의 200은 한 번은 넘긴다 — 감독자가
     * 죽음을 알아채기 전의 옛 값일 수 있다. 두 번째면 API는 멀쩡하고 이 요청만 끊긴 것이라 false. 상한 30초.
     */
    waitForNewBase(usedBase: string): Promise<boolean> {
      if (info !== null && info.base !== usedBase) return Promise.resolve(true);
      const startInstance = info?.instance ?? null;
      let unchanged = 0;
      return new Promise<boolean>((resolve) => {
        const done = (v: boolean) => {
          clearTimeout(limit);
          waiters.delete(waiter);
          resolve(v);
        };
        const waiter: Waiter = (next) => {
          if (next.base !== usedBase) done(true);
          else if (next.instance !== startInstance || ++unchanged >= 2)
            done(false);
        };
        const limit = setTimeout(() => done(false), WAIT_LIMIT_MS);
        waiters.add(waiter);
      });
    },
  };
}

export type ApiBase = ReturnType<typeof createApiBase>;

/** 앱 전체가 쓰는 하나. desktop 표식 빌드가 아니면 `start`·`boot`를 부르지 않아 늘 `env.apiBaseUrl`이다. */
const changeListeners = new Set<() => void>();
export function onApiBaseChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

export const apiBase = createApiBase({
  fetchInfo: async () => {
    // main 안의 응답이라 빠르다 — 끝나지 않으면 inflight가 풀리지 않아 감시 전체가 멈추므로 상한을 둔다.
    const r = await fetch("damwha://app/__api", {
      cache: "no-store",
      signal: AbortSignal.timeout(3_000),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  },
  isHidden: () =>
    typeof document !== "undefined" && document.visibilityState === "hidden",
  onChange: () => {
    for (const l of changeListeners) l();
  },
  fallbackBase: env.apiBaseUrl,
});

/** 감시를 켠다 — 타이머 하나와, 창이 다시 보이거나 포커스를 받을 때 즉시 한 번. */
export function startApiWatch(): void {
  apiBase.start();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void apiBase.refresh();
  });
  window.addEventListener("focus", () => void apiBase.refresh());
}
