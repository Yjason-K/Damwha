import { promises as fsp } from "fs";
import * as path from "path";

/**
 * 패키지된 앱의 화면 스킴 `damwha://app` (이슈 122, 스펙 2026-11-30 §5.2). 화면을 API 포트와 무관한 origin에 올려,
 * 포트가 바뀌어도 localStorage가 갈리지 않게 한다. API는 화면이 http로 **직접** 부른다 — 이 스킴은 요청을 넘기지 않는다
 * (프록시는 Electron 44.3에서 취소·호출자 판별·메모리가 성립하지 않았다, 스펙 §2).
 *
 * 경로 셋:
 * - 정적 서빙: be가 서빙하던 SPA 산출물(`Resources/api/dist/public`). 규칙은 be의 configure-http.ts:30-37을 따르되,
 *   없는 경로의 HEAD에도 답하고 캐시 헤더를 준다(의도적 차이 둘).
 * - `__api`: 지금 API의 base와 기동 nonce. 렌더러가 main을 읽는 두 번째 예외다(첫째는 시스템 오디오 스킴) — 읽기 전용이고
 *   본문을 받지 않는다. 같은 맥의 로컬 프로세스는 이미 `api.json`에서 같은 값을 읽는다.
 * - `__migrate`: 옛 origin 설정을 옮기는 동안만 빈 문서(§7).
 */
export interface ApiTarget {
  base: string;
  instance: string;
}

export interface AppProtocolDeps {
  /** SPA 산출물 디렉터리(절대 경로). */
  root: string;
  /** API가 running이고 origin·instance를 알 때만 값. */
  apiTarget(): ApiTarget | null;
  /** 옛 origin 설정을 옮기는 중인가. */
  migrating(): boolean;
}

const FRAME_HEADERS = { "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY" };

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

/** be가 API·문서로 쓰는 경로. 이 스킴에서는 서빙하지 않는다. */
const SERVER_ONLY = /^\/(api|docs)(\/|$)|^\/docs-json$/i;

function plain(status: number, body: string): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...FRAME_HEADERS } });
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...FRAME_HEADERS },
  });
}

/** 디코드한 요청 경로. 루트 밖으로 나갈 수 있는 모양이면 null. */
function safePath(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;
  if (decoded.split("/").includes("..")) return null;
  return decoded;
}

export function createAppProtocol(deps: AppProtocolDeps): { handle(request: Request): Promise<Response> } {
  const root = path.resolve(deps.root);

  async function file(abs: string, head: boolean, cache: string): Promise<Response | null> {
    let body: Buffer;
    try {
      const st = await fsp.stat(abs);
      if (!st.isFile()) return null;
      body = await fsp.readFile(abs);
    } catch {
      return null;
    }
    const headers = {
      "Content-Type": MIME[path.extname(abs).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": String(body.length),
      "Cache-Control": cache,
      ...FRAME_HEADERS,
    };
    return new Response(head ? null : new Uint8Array(body), { status: 200, headers });
  }

  return {
    async handle(request) {
      const url = new URL(request.url);
      if (url.host !== "app") return plain(404, "not found");

      if (url.pathname === "/__api") {
        if (request.method !== "GET") return plain(405, "method not allowed");
        const target = deps.apiTarget();
        return target === null ? json(503, { code: "API_NOT_READY" }) : json(200, target);
      }
      if (url.pathname === "/__migrate") {
        if (!deps.migrating() || request.method !== "GET") return plain(404, "not found");
        return new Response("<!doctype html><title>migrate</title>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...FRAME_HEADERS },
        });
      }

      if (request.method !== "GET" && request.method !== "HEAD") return plain(405, "method not allowed");
      const head = request.method === "HEAD";
      const rel = safePath(url.pathname);
      if (rel === null || SERVER_ONLY.test(rel)) return plain(404, "not found");

      const abs = path.resolve(root, `.${rel}`);
      if (abs !== root && !abs.startsWith(root + path.sep)) return plain(404, "not found");
      const cache = rel.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
      const hit = abs === root ? null : await file(abs, head, cache);
      if (hit !== null) return hit;
      // be처럼 없는 경로는 전부 index.html — 클라이언트 라우터가 받는다.
      return (await file(path.join(root, "index.html"), head, "no-cache")) ?? plain(404, "not found");
    },
  };
}
