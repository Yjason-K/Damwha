import { describe, expect, it, vi } from "vitest";

type CheckHandler = (contents: { getURL: () => string } | null, permission: string, requestingOrigin: string) => boolean;

/** applyPermissionBoundary가 기본 세션에 거는 조회 핸들러를 잡는다. */
const handlers: { check: CheckHandler | null } = { check: null };
vi.mock("electron", () => ({
  session: {
    defaultSession: {
      setPermissionRequestHandler: () => undefined,
      setPermissionCheckHandler: (h: CheckHandler) => {
        handlers.check = h;
      },
    },
  },
  shell: { openExternal: async () => undefined },
}));

import { applyPermissionBoundary } from "../../src/windows/permissions";

function check(): CheckHandler {
  applyPermissionBoundary(() => ["http://localhost:5173"]);
  if (handlers.check === null) throw new Error("조회 핸들러가 걸리지 않았다");
  return handlers.check;
}

describe("applyPermissionBoundary — permission check handler", () => {
  // 렌더러가 묻는 requestingOrigin은 끝에 슬래시가 붙어 온다(2026-09-11 실측). 원문 비교면
  // permissions.query가 늘 denied라 마이크 권한 표시가 거짓이 된다.
  it("grants a requesting origin that carries a trailing slash", () => {
    expect(check()({ getURL: () => "http://localhost:5173/x" }, "media", "http://localhost:5173/")).toBe(true);
  });

  // 페이지가 커밋되기 전의 내부 호출은 requestingOrigin을 빈 문자열로 보낸다(실측).
  it("falls back to the contents URL when the requesting origin is empty", () => {
    expect(check()({ getURL: () => "http://localhost:5173/x" }, "media", "")).toBe(true);
  });

  it("still refuses a foreign origin", () => {
    expect(check()({ getURL: () => "http://localhost:5173/x" }, "media", "https://evil.example/")).toBe(false);
  });
});
