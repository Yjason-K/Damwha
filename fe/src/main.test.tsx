import { afterEach, beforeEach, expect, test, vi } from "vitest";

// 진입점: desktop 표식 빌드만 API base를 기다리고(boot) 감시를 켠다. 브라우저 빌드가 이걸
// 부르면 없는 damwha://app/__api를 기다리느라 앱이 뜨지 않는다.
const h = vi.hoisted(() => ({
  desktopApi: false,
  boot: vi.fn(async () => true),
  startApiWatch: vi.fn(),
  render: vi.fn(),
}));

vi.mock("@/shared/config/env", async (orig) => {
  const mod = await orig<typeof import("@/shared/config/env")>();
  return {
    env: new Proxy(mod.env, {
      get: (t, k) => (k === "desktopApi" ? h.desktopApi : Reflect.get(t, k)),
    }),
  };
});
vi.mock("@/shared/api/api-base", () => ({
  apiBase: { boot: h.boot },
  startApiWatch: h.startApiWatch,
}));
vi.mock("react-dom/client", () => ({
  createRoot: () => ({ render: h.render }),
}));
vi.mock("@/app/providers", () => ({ AppProviders: () => null }));
// jsdom이 Tailwind CSS를 못 읽어 경고를 쏟는다 — 이 테스트와 무관하다.
vi.mock("@/index.css", () => ({}));
vi.mock("@damwha/share-view/styles.css", () => ({}));

beforeEach(() => {
  vi.resetModules();
  h.boot.mockClear();
  h.startApiWatch.mockClear();
  h.render.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => {
  document.body.innerHTML = "";
});

test("브라우저 빌드는 API base를 기다리지 않고 바로 그린다", async () => {
  h.desktopApi = false;
  await import("@/main");
  await vi.waitFor(() => expect(h.render).toHaveBeenCalled());
  expect(h.boot).not.toHaveBeenCalled();
  expect(h.startApiWatch).not.toHaveBeenCalled();
});

test("desktop 빌드는 boot를 마친 뒤 감시를 켜고 그린다", async () => {
  h.desktopApi = true;
  await import("@/main");
  await vi.waitFor(() => expect(h.render).toHaveBeenCalled());
  expect(h.boot).toHaveBeenCalledTimes(1);
  expect(h.startApiWatch).toHaveBeenCalledTimes(1);
});
