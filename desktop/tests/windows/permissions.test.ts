import { describe, expect, it, vi } from "vitest";

type Contents = { getURL: () => string };
type CheckHandler = (contents: Contents | null, permission: string, requestingOrigin: string) => boolean;
type RequestHandler = (
  contents: Contents,
  permission: string,
  callback: (granted: boolean) => void,
  details: { requestingUrl: string },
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

function check(): CheckHandler {
  applyPermissionBoundary(() => ["http://localhost:5173"]);
  if (handlers.check === null) throw new Error("조회 핸들러가 걸리지 않았다");
  return handlers.check;
}

/** 요청 핸들러를 부르고 callback이 받은 값을 돌려준다 — callback을 안 부르면 undefined. */
function request(contents: Contents, permission: string, requestingUrl: string): boolean | undefined {
  applyPermissionBoundary(() => ["http://localhost:5173"]);
  if (handlers.request === null) throw new Error("요청 핸들러가 걸리지 않았다");
  let granted: boolean | undefined;
  handlers.request(contents, permission, (g) => (granted = g), { requestingUrl });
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
  });
});

describe("applyPermissionBoundary — permission request handler", () => {
  it("grants media to an allowed contents URL", () => {
    expect(request(at(ALLOWED), "media", ALLOWED)).toBe(true);
  });

  it("refuses a foreign contents URL", () => {
    expect(request(at(FOREIGN), "media", FOREIGN)).toBe(false);
  });

  // 요청 핸들러는 details가 아니라 contents의 URL로 판정한다 — details가 비었거나 허용 origin을 대도 contents가 기준이다.
  it("judges by the contents URL even when details carry no or another URL", () => {
    expect(request(at(ALLOWED), "media", "")).toBe(true);
    expect(request(at(FOREIGN), "media", "")).toBe(false);
    expect(request(at(FOREIGN), "media", ALLOWED)).toBe(false);
  });
});
