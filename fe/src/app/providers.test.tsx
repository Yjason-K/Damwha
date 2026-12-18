import { act, cleanup, render } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// 데스크톱 빌드에서 API base가 바뀌면 특정 키가 아니라 캐시 전체를 무효화해야 한다 —
// 상세·목록·미디어 URL이 모두 옛 base를 들고 있다(이슈 122).
// 구독은 진짜 api-base를 쓴다 — damwha://app/__api 응답만 바꿔 끼워 base 변경 알림이 provider까지
// 닿는지 본다.
const h = vi.hoisted(() => ({
  client: null as QueryClient | null,
  base: "http://127.0.0.1:4001",
}));

vi.mock("@/shared/config/env", async (orig) => {
  const mod = await orig<typeof import("@/shared/config/env")>();
  return {
    env: { ...mod.env, desktopApi: true, demoMode: false, demoTour: null },
  };
});
vi.mock("@/shared/api/query-client", () => ({
  createQueryClient: () => (h.client = new QueryClient()),
}));
vi.mock("@/app/router", async () => {
  const { createMemoryRouter } = await import("react-router");
  return { router: createMemoryRouter([{ path: "/", element: null }]) };
});
vi.mock("@/shared/ui/reconnect-banner", () => ({
  ReconnectBanner: () => null,
}));

import { AppProviders } from "@/app/providers";
import { apiBase } from "@/shared/api/api-base";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      status: 200,
      json: async () => ({ base: h.base, instance: "i1" }),
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("API base가 바뀌면 쿼리 캐시 전체를 무효화한다", async () => {
  render(<AppProviders />);
  const client = h.client!;
  client.setQueryData(["meetings"], []);
  client.setQueryData(["speakers"], []);
  client.setQueryData(["settings", "processing"], {});

  await act(async () => void (await apiBase.refresh()));
  for (const key of [["meetings"], ["speakers"], ["settings", "processing"]])
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);

  h.base = "http://127.0.0.1:4002";
  await act(async () => void (await apiBase.refresh()));

  for (const key of [["meetings"], ["speakers"], ["settings", "processing"]])
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});
