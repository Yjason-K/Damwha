import { describe, expect, it, vi } from "vitest";

type Contents = { getURL: () => string };
type Frame = { isMainFrame: boolean; requestingUrl?: string; mediaTypes?: ("audio" | "video")[] };
type CheckHandler = (contents: Contents | null, permission: string, requestingOrigin: string, details: Frame) => boolean;
type RequestHandler = (
  contents: Contents,
  permission: string,
  callback: (granted: boolean) => void,
  details: Frame,
) => void;

/** applyPermissionBoundary가 기본 세션에 거는 요청·조회 핸들러를 잡는다. */
const handlers: { request: RequestHandler | null; check: CheckHandler | null } = { request: null, check: null };
vi.mock("electron", () => ({
  session: {
    defaultSession: {
      setPermissionRequestHandler: (h: RequestHandler) => {
        handlers.request = h;
      },
      setPermissionCheckHandler: (h: CheckHandler) => {
        handlers.check = h;
      },
    },
  },
  shell: { openExternal: async () => undefined },
}));

import { applyPermissionBoundary } from "../../src/windows/permissions";

const ALLOWED = "http://localhost:5173/x";
const FOREIGN = "https://evil.example/x";
const at = (url: string): Contents => ({ getURL: () => url });

/** 조회 핸들러. 프레임을 주지 않으면 메인 프레임의 조회다. */
function check(): (contents: Contents | null, permission: string, requestingOrigin: string, frame?: Frame) => boolean {
  applyPermissionBoundary(() => ["http://localhost:5173"]);
  const h = handlers.check;
  if (h === null) throw new Error("조회 핸들러가 걸리지 않았다");
  return (contents, permission, origin, frame = { isMainFrame: true }) => h(contents, permission, origin, frame);
}

/** 요청 핸들러를 부르고 callback이 받은 값을 돌려준다 — callback을 안 부르면 undefined. */
function request(contents: Contents, permission: string, requestingUrl: string, isMainFrame = true): boolean | undefined {
  applyPermissionBoundary(() => ["http://localhost:5173"]);
  if (handlers.request === null) throw new Error("요청 핸들러가 걸리지 않았다");
  let granted: boolean | undefined;
  // 마이크 요청 — 장치 정보 없는 media 요청은 거부된다(origin.test.ts).
  handlers.request(contents, permission, (g) => (granted = g), { requestingUrl, isMainFrame, mediaTypes: ["audio"] });
  return granted;
}

describe("applyPermissionBoundary — permission check handler", () => {
  // 렌더러가 묻는 requestingOrigin은 끝에 슬래시가 붙어 온다(2026-09-11 실측). 원문 비교면
  // permissions.query가 늘 denied라 마이크 권한 표시가 거짓이 된다.
  it("grants a requesting origin that carries a trailing slash", () => {
    expect(check()(at(ALLOWED), "media", "http://localhost:5173/")).toBe(true);
  });

  it("refuses a foreign origin", () => {
    expect(check()(at(ALLOWED), "media", "https://evil.example/")).toBe(false);
  });

  // 페이지가 커밋되기 전의 내부 호출은 requestingOrigin을 빈 문자열로 보낸다(실측) — 그때는 contents의 URL로 판정한다.
  it("falls back to the contents URL when the requesting origin is empty", () => {
    expect(check()(at(ALLOWED), "media", "")).toBe(true);
    expect(check()(at(FOREIGN), "media", "")).toBe(false);
    expect(check()(null, "media", "")).toBe(false);
    // 하위 프레임의 빈 origin은 창으로 갈음하지 않는다 (#189-21).
    expect(check()(at(ALLOWED), "media", "", { isMainFrame: false })).toBe(false);
  });
});

describe("applyPermissionBoundary — permission request handler", () => {
  it("grants media to an allowed contents URL", () => {
    expect(request(at(ALLOWED), "media", ALLOWED)).toBe(true);
  });

  it("refuses a foreign contents URL", () => {
    expect(request(at(FOREIGN), "media", FOREIGN)).toBe(false);
  });

  // 창과 요청한 프레임이 둘 다 허용 origin이어야 한다 — 허용 창 안의 외부 iframe은 마이크를 받지 못한다 (#189-21).
  it("judges by both the contents URL and the requesting frame", () => {
    expect(request(at(ALLOWED), "media", "")).toBe(true);
    expect(request(at(FOREIGN), "media", "")).toBe(false);
    expect(request(at(FOREIGN), "media", ALLOWED)).toBe(false);
    expect(request(at(ALLOWED), "media", FOREIGN, false)).toBe(false);
    expect(request(at(ALLOWED), "media", "", false)).toBe(false);
  });
});
