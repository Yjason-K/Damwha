import { afterEach, beforeEach, expect, test, vi } from "vitest";

// 진입점: desktop 표식 빌드만 API base를 기다리고(boot) 감시를 켠다. 브라우저 빌드가 이걸
// 부르면 없는 damwha://app/__api를 기다리느라 앱이 뜨지 않는다.
const h = vi.hoisted(() => ({
  desktopApi: false,
  boot: vi.fn<() => Promise<boolean>>(async () => true),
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
// 시작 부수효과(창 bridge·storage 리스너·<html lang>)는 모듈을 다시 불러도 jsdom 창에 남는다 —
// 분기와 무관하니 막아 케이스끼리 새지 않게 한다.
vi.mock("@/features/meeting/lib/desktop-bridge", () => ({
  installDesktopBridge: vi.fn(),
}));
vi.mock("@/shared/lib/theme", () => ({ themeStore: { start: vi.fn() } }));
vi.mock("@/shared/i18n", () => ({
  i18n: { t: (k: string) => k },
  languageStore: { start: vi.fn() },
}));
vi.mock("@/app/providers", () => ({ AppProviders: () => null }));
// jsdom이 Tailwind CSS를 못 읽어 경고를 쏟는다 — 이 테스트와 무관하다.
vi.mock("@/index.css", () => ({}));
vi.mock("@damwha/share-view/styles.css", () => ({}));

beforeEach(() => {
  vi.resetModules();
  h.boot.mockReset();
  h.boot.mockResolvedValue(true);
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

function deferred() {
  let resolve!: (v: boolean) => void;
  const promise = new Promise<boolean>((r) => (resolve = r));
  return { promise, resolve };
}

test("desktop 빌드는 boot가 끝나기 전에는 감시도 화면도 시작하지 않는다", async () => {
  h.desktopApi = true;
  const d = deferred();
  h.boot.mockReturnValueOnce(d.promise);
  await import("@/main");
  await vi.waitFor(() => expect(h.boot).toHaveBeenCalledTimes(1));
  await new Promise((r) => setTimeout(r, 0));
  expect(h.startApiWatch).not.toHaveBeenCalled();
  expect(h.render).not.toHaveBeenCalled();

  d.resolve(true);
  await vi.waitFor(() => expect(h.render).toHaveBeenCalledTimes(1));
  expect(h.startApiWatch).toHaveBeenCalledTimes(1);
});

test("desktop 빌드는 boot가 실패하면 안내를 띄우고 다시 기다렸다가 이어서 그린다", async () => {
  h.desktopApi = true;
  const first = deferred();
  const second = deferred();
  h.boot.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await import("@/main");

  first.resolve(false);
  await vi.waitFor(() => expect(h.boot).toHaveBeenCalledTimes(2));
  expect(h.render).toHaveBeenCalledTimes(1);
  expect(h.startApiWatch).not.toHaveBeenCalled();

  second.resolve(true);
  await vi.waitFor(() => expect(h.render).toHaveBeenCalledTimes(2));
  expect(h.startApiWatch).toHaveBeenCalledTimes(1);
  expect(h.startApiWatch.mock.invocationCallOrder[0]).toBeLessThan(
    h.render.mock.invocationCallOrder[1],
  );
});
