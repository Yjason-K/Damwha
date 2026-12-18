import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApiBase, type ApiBaseDeps } from "@/shared/api/api-base";

/** 이슈 122 — 데스크톱 화면이 damwha://app/__api를 계속 보며 API base를 따라간다 (스펙 2026-11-30 §6). */
type Answer =
  | { status: 200; base: string; instance: string }
  | { status: 503 }
  | "error";

function setup(first: Answer) {
  let answer: Answer = first;
  let hidden = false;
  const calls: number[] = [];
  const onChange = vi.fn();
  const deps: ApiBaseDeps = {
    fetchInfo: async () => {
      calls.push(Date.now());
      const a = answer;
      if (a === "error") throw new TypeError("Failed to fetch");
      if (a.status === 503)
        return { status: 503, body: { code: "API_NOT_READY" } };
      return { status: 200, body: { base: a.base, instance: a.instance } };
    },
    isHidden: () => hidden,
    onChange,
    fallbackBase: "http://localhost:3000/api",
  };
  const api = createApiBase(deps);
  return {
    api,
    onChange,
    calls,
    set: (a: Answer) => (answer = a),
    hide: (h: boolean) => (hidden = h),
  };
}

const A: Answer = {
  status: 200,
  base: "http://127.0.0.1:3000/api",
  instance: "i1",
};
const B: Answer = {
  status: 200,
  base: "http://127.0.0.1:51469/api",
  instance: "i2",
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("boot", () => {
  it("첫 200의 base를 쓴다 — 무효화는 없다", async () => {
    const t = setup(A);
    expect(await t.api.boot()).toBe(true);
    expect(t.api.current()).toBe("http://127.0.0.1:3000/api");
    expect(t.onChange).not.toHaveBeenCalled();
    t.api.stop();
  });

  it("503이면 1초마다 다시, 준비되면 통과", async () => {
    const t = setup({ status: 503 });
    const p = t.api.boot();
    await vi.advanceTimersByTimeAsync(2_500);
    t.set(A);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await p).toBe(true);
    t.api.stop();
  });

  it("30초 넘게 안 되면 false", async () => {
    const t = setup({ status: 503 });
    const p = t.api.boot();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await p).toBe(false);
    t.api.stop();
  });

  it("1초 간격으로 다시 보고, 30초가 차기 전에는 포기하지 않는다", async () => {
    const t = setup({ status: 503 });
    let settled = false;
    const p = t.api.boot().then((v) => {
      settled = true;
      return v;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(t.calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.calls.length).toBe(2);
    await vi.advanceTimersByTimeAsync(28_500); // 29.5초
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(await p).toBe(false);
    t.api.stop();
  });

  it("표식 빌드가 아니면 고정 base", () => {
    const t = setup(A);
    expect(t.api.current()).toBe("http://localhost:3000/api");
  });
});

describe("감시", () => {
  it("요청이 없어도 5초마다 보고, instance가 바뀌면 한 번 무효화", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.set(B);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.api.current()).toBe("http://127.0.0.1:51469/api");
    expect(t.onChange).toHaveBeenCalledTimes(1);
    // 같은 instance가 이어지면 다시 무효화하지 않는다
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.onChange).toHaveBeenCalledTimes(1);
    t.api.stop();
  });

  it("같은 포트로 재시작(instance만 바뀜)도 무효화", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.set({ status: 200, base: "http://127.0.0.1:3000/api", instance: "i9" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.onChange).toHaveBeenCalledTimes(1);
    t.api.stop();
  });

  it("503이면 재연결 안내를 올리고 빠른 모드(1초부터 5초까지), 200이면 내리고 평상시", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.set({ status: 503 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.api.reconnecting()).toBe(true);
    const n = t.calls.length;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.calls.length).toBe(n + 1);
    await vi.advanceTimersByTimeAsync(30_000);
    const gaps = t.calls
      .slice(-3)
      .map((c, i, a) => (i ? c - a[i - 1]! : 0))
      .slice(1);
    expect(gaps.every((g) => g === 5_000)).toBe(true);
    t.set(B);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.api.reconnecting()).toBe(false);
    expect(t.onChange).toHaveBeenCalledTimes(1);
    t.api.stop();
  });

  it("빠른 모드를 같은 instance로 나온 직후 재시작해도 다음 주기가 잡는다", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.api.reportConnectionError();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.api.reconnecting()).toBe(false);
    expect(t.onChange).not.toHaveBeenCalled();
    t.set(B);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.onChange).toHaveBeenCalledTimes(1);
    t.api.stop();
  });

  it("실패 보고가 1초보다 촘촘해도 확인이 밀리지 않는다", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.set({ status: 503 });
    const n = t.calls.length;
    for (let i = 0; i < 5; i++) {
      t.api.reportConnectionError();
      await vi.advanceTimersByTimeAsync(900);
    }
    expect(t.calls.length).toBeGreaterThan(n);
    t.api.stop();
  });

  it("숨겨져 있으면 30초마다, 다시 보이면 즉시 한 번 — 겹친 호출은 하나로", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.hide(true);
    await vi.advanceTimersByTimeAsync(5_000); // 이번 주기가 돌고 다음은 30초 뒤
    const n = t.calls.length;
    await vi.advanceTimersByTimeAsync(29_000);
    expect(t.calls.length).toBe(n);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.calls.length).toBe(n + 1);
    t.hide(false);
    void t.api.refresh();
    void t.api.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls.length).toBe(n + 2);
    t.api.stop();
  });
});

describe("waitForNewBase — GET·HEAD 재전송 판단", () => {
  it("base가 바뀌면 true", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.set({ status: 503 });
    const p = t.api.waitForNewBase("http://127.0.0.1:3000/api");
    await vi.advanceTimersByTimeAsync(2_000);
    t.set(B);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await p).toBe(true);
    t.api.stop();
  });

  it("옛 instance의 200이 먼저 와도 기다림을 이어간다", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    const p = t.api.waitForNewBase("http://127.0.0.1:3000/api");
    await vi.advanceTimersByTimeAsync(1_000); // 옛 200
    let settled = false;
    void p.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    t.set(B);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await p).toBe(true);
    t.api.stop();
  });

  it("같은 base·instance의 200을 두 번 받으면 false — API는 멀쩡하고 그 요청만 끊겼다", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.api.reportConnectionError();
    const p = t.api.waitForNewBase("http://127.0.0.1:3000/api");
    let settled = false;
    void p.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(1_000); // 첫 200 — 아직 옛 값일 수 있다
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000); // 두 번째 200
    expect(await p).toBe(false);
    t.api.stop();
  });

  it("같은 base에 instance만 바뀌면 false — 재전송 없이 무효화가 다시 받는다", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    const p = t.api.waitForNewBase("http://127.0.0.1:3000/api");
    t.set({ status: 200, base: "http://127.0.0.1:3000/api", instance: "i9" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await p).toBe(false);
    t.api.stop();
  });

  it("30초 안에 안 바뀌면 false", async () => {
    const t = setup(A);
    await t.api.boot();
    t.api.start();
    t.set({ status: 503 });
    let settled = false;
    const p = t.api.waitForNewBase("http://127.0.0.1:3000/api").then((v) => {
      settled = true;
      return v;
    });
    await vi.advanceTimersByTimeAsync(29_900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await p).toBe(false);
    t.api.stop();
  });
});
