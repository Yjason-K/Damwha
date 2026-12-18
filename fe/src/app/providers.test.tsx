import { act, cleanup, render } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";

// 데스크톱 빌드에서 API base가 바뀌면 특정 키가 아니라 캐시 전체를 무효화해야 한다 —
// 상세·목록·미디어 URL이 모두 옛 base를 들고 있다(이슈 122).
const h = vi.hoisted(() => ({
  listener: null as (() => void) | null,
  client: null as QueryClient | null,
}));

vi.mock("@/shared/config/env", async (orig) => {
  const mod = await orig<typeof import("@/shared/config/env")>();
  return {
    env: { ...mod.env, desktopApi: true, demoMode: false, demoTour: null },
  };
});
vi.mock("@/shared/api/api-base", async (orig) => ({
  ...(await orig<typeof import("@/shared/api/api-base")>()),
  onApiBaseChange: (l: () => void) => {
    h.listener = l;
    return () => {
      h.listener = null;
    };
  },
}));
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

afterEach(cleanup);

test("API base가 바뀌면 쿼리 캐시 전체를 무효화한다", async () => {
  render(<AppProviders />);
  const client = h.client!;
  client.setQueryData(["meetings"], []);
  client.setQueryData(["speakers"], []);
  client.setQueryData(["settings", "processing"], {});

  expect(h.listener).not.toBeNull();
  await act(async () => h.listener!());

  for (const key of [["meetings"], ["speakers"], ["settings", "processing"]])
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
});
