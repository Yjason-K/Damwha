import axios from "axios";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { describe, expect, it, vi } from "vitest";
import {
  installDesktopApiBase,
  type ApiBaseLike,
} from "@/shared/api/desktop-api-base";

/** 이슈 122 — 공통 인터셉터: 매 요청 현재 base, 연결 오류 난 GET·HEAD만 새 base로 한 번 재전송 (스펙 §6). */
function fakeBase(initial: string, next: boolean) {
  let base = initial;
  const report = vi.fn<() => void>();
  const b = {
    current: () => base,
    report,
    reportConnectionError: () => report(),
    waitForNewBase: vi.fn<(used: string) => Promise<boolean>>(async () => {
      if (next) base = "http://127.0.0.1:51469/api";
      return next;
    }),
  } satisfies ApiBaseLike & { report: unknown };
  return b;
}

function networkError(config: InternalAxiosRequestConfig) {
  return Promise.reject(
    Object.assign(
      new axios.AxiosError("Network Error", "ERR_NETWORK", config),
      { response: undefined },
    ),
  );
}

function client(base: ApiBaseLike, adapter: AxiosAdapter) {
  const c = axios.create({ baseURL: "desktop", adapter });
  installDesktopApiBase(c, base);
  return c;
}

describe("installDesktopApiBase", () => {
  it("매 요청의 baseURL은 그때의 current()", async () => {
    const seen: string[] = [];
    const c = client(
      fakeBase("http://127.0.0.1:3000/api", false),
      async (config) => {
        seen.push(`${config.baseURL}${config.url}`);
        return { data: {}, status: 200, statusText: "OK", headers: {}, config };
      },
    );
    await c.get("/meetings");
    expect(seen).toEqual(["http://127.0.0.1:3000/api/meetings"]);
  });

  it("연결 오류 난 GET은 base가 바뀌면 한 번 다시 보낸다", async () => {
    const b = fakeBase("http://127.0.0.1:3000/api", true);
    const seen: string[] = [];
    const c = client(b, async (config) => {
      seen.push(config.baseURL!);
      if (config.baseURL === "http://127.0.0.1:3000/api")
        return networkError(config);
      return {
        data: { ok: 1 },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    });
    const r = await c.get("/meetings/m1");
    expect(r.data).toEqual({ ok: 1 });
    expect(seen).toEqual([
      "http://127.0.0.1:3000/api",
      "http://127.0.0.1:51469/api",
    ]);
    expect(b.report).toHaveBeenCalledTimes(1);
    expect(b.waitForNewBase).toHaveBeenCalledWith("http://127.0.0.1:3000/api");
  });

  it("base가 안 바뀌면 다시 보내지 않고 원래 오류", async () => {
    const b = fakeBase("http://127.0.0.1:3000/api", false);
    const adapter = vi.fn(networkError);
    await expect(client(b, adapter).get("/x")).rejects.toMatchObject({
      code: "ERR_NETWORK",
    });
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it("재전송은 한 번뿐", async () => {
    const b = fakeBase("http://127.0.0.1:3000/api", true);
    const adapter = vi.fn(networkError);
    await expect(client(b, adapter).head("/x")).rejects.toMatchObject({
      code: "ERR_NETWORK",
    });
    expect(adapter).toHaveBeenCalledTimes(2);
  });

  it.each(["post", "put", "patch", "delete"] as const)(
    "%s는 다시 보내지 않는다 — 빠른 모드만 켠다",
    async (m) => {
      const b = fakeBase("http://127.0.0.1:3000/api", true);
      const adapter = vi.fn(networkError);
      await expect(client(b, adapter)[m]("/x")).rejects.toMatchObject({
        code: "ERR_NETWORK",
      });
      expect(adapter).toHaveBeenCalledTimes(1);
      expect(b.report).toHaveBeenCalledTimes(1);
      expect(b.waitForNewBase).not.toHaveBeenCalled();
    },
  );

  it("응답이 있는 오류와 취소는 빠른 모드도 켜지 않는다", async () => {
    const b = fakeBase("http://127.0.0.1:3000/api", true);
    const c = client(b, async (config) =>
      Promise.reject(
        new axios.AxiosError("bad", "ERR_BAD_RESPONSE", config, null, {
          data: {},
          status: 500,
          statusText: "x",
          headers: {},
          config,
        }),
      ),
    );
    await expect(c.get("/x")).rejects.toBeDefined();
    const ac = new AbortController();
    ac.abort();
    await expect(
      client(b, async () => ({}) as never).get("/x", { signal: ac.signal }),
    ).rejects.toBeDefined();
    expect(b.report).not.toHaveBeenCalled();
  });
});
