import { env } from "@/shared/config/env";

/**
 * 데스크톱 앱의 API base (이슈 122, `docs/superpowers/specs/2026-11-30-issue-122-stable-ui-origin-design.md` §6). 화면은 `damwha://app`에서 뜨고 API 포트는 재시작마다 바뀔 수 있어,
 * main이 주는 `damwha://app/__api`를 **계속** 본다 — 요청 실패에만 기대면 요청이 없는 화면(완료된 회의·목록)은 재시작을 모른다.
 */
export interface ApiInfoResponse {
  status: number;
  body: unknown;
}

export interface ApiBaseDeps {
  fetchInfo(): Promise<ApiInfoResponse>;
  isHidden(): boolean;
  /** base나 instance가 바뀌었다. */
  onChange(): void;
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

    /** 첫 요청 전에 부른다. */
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
     * 이미 더 일찍 터질 타이머가 있으면 그대로 둔다 — 실패가 1초보다 촘촘히 이어질 때
     * 확인을 계속 뒤로 미루면 새 base를 영영 못 받는다.
     */
    reportConnectionError(): void {
      setReconnecting(true);
      if (inflight !== null) return;
      if (dueAt !== null && dueAt <= Date.now() + FAST_MIN_MS) return;
      schedule(FAST_MIN_MS);
    },

    /**
     * 연결 오류가 난 GET·HEAD를 다시 보낼지. 같은 base·instance의 200을 한 번 넘기는 것은
     * 감독자의 늦은 장애 감지를 응답 횟수로 추정하는 우회다(이슈 240).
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

export function startApiWatch(): void {
  apiBase.start();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void apiBase.refresh();
  });
  window.addEventListener("focus", () => void apiBase.refresh());
}
