import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAppProtocol, type ApiTarget } from "../../src/windows/app-protocol";

/** 이슈 122 — damwha://app 정적 서빙·__api·__migrate (스펙 2026-11-30 §5.2). */
let root: string;
let outside: string;
let target: ApiTarget | null = { base: "http://127.0.0.1:51469/api", instance: "inst-1" };
let migrating = false;

const proto = () =>
  createAppProtocol({ root, apiTarget: () => target, migrating: () => migrating });
const get = (p: string, method = "GET") => proto().handle(new Request(`damwha://app${p}`, { method }));

beforeAll(() => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "dw-app-proto-"));
  root = path.join(base, "public");
  outside = path.join(base, "secret.txt");
  fs.mkdirSync(path.join(root, "assets"), { recursive: true });
  fs.writeFileSync(path.join(root, "index.html"), "<!doctype html><title>spa</title>");
  fs.writeFileSync(path.join(root, "assets", "index-abc.js"), "console.log(1)");
  fs.writeFileSync(path.join(root, "assets", "app.css"), "body{}");
  fs.writeFileSync(path.join(root, "favicon.svg"), "<svg/>");
  fs.writeFileSync(outside, "secret");
});
afterAll(() => fs.rmSync(path.dirname(root), { recursive: true, force: true }));

describe("정적 서빙", () => {
  it("/는 index.html — no-cache와 be가 주던 프레임 차단 헤더", async () => {
    const r = await get("/");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(r.headers.get("cache-control")).toBe("no-cache");
    expect(r.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(await r.text()).toBe("<!doctype html><title>spa</title>");
  });

  it("해시 자산은 MIME·길이·오래 가는 캐시", async () => {
    const r = await get("/assets/index-abc.js");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(r.headers.get("content-length")).toBe(String("console.log(1)".length));
    expect(r.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect((await get("/assets/app.css")).headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect((await get("/favicon.svg")).headers.get("content-type")).toBe("image/svg+xml");
  });

  it("없는 경로는 be처럼 index.html — 딥 링크·reload, 확장자와 무관", async () => {
    for (const p of ["/meetings/mtg_5", "/meetings/mtg_5?lang=ko", "/missing.png"]) {
      const r = await get(p);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain("<title>spa</title>");
    }
  });

  it("HEAD는 같은 헤더에 본문 없음 — 없는 경로도(be와의 의도적 차이)", async () => {
    const r = await get("/assets/index-abc.js", "HEAD");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-length")).toBe(String("console.log(1)".length));
    expect(await r.text()).toBe("");
    expect((await get("/meetings/x", "HEAD")).status).toBe(200);
  });

  it("GET·HEAD 밖은 405", async () => {
    expect((await get("/", "POST")).status).toBe(405);
    expect((await get("/assets/index-abc.js", "DELETE")).status).toBe(405);
  });

  it("API·문서 경로는 이 스킴에서 404 — API는 http로만 부른다", async () => {
    for (const p of ["/api", "/api/meetings", "/API/health", "/docs", "/docs/x", "/docs-json"]) expect((await get(p)).status).toBe(404);
  });

  it("app 밖 호스트는 404", async () => {
    expect((await proto().handle(new Request("damwha://other/"))).status).toBe(404);
  });

  it("루트 밖으로 나가는 경로와 디코드 실패는 404", async () => {
    for (const p of ["/..%2fsecret.txt", "/assets/..%2f..%2fsecret.txt", "/%2e%2e%2fsecret.txt", "/%E0%A4%A"]) {
      const r = await get(p);
      expect(r.status, p).toBe(404);
      expect(await r.text()).not.toContain("secret");
    }
  });
});

describe("__api", () => {
  it("API가 running이면 base와 instance, no-store", async () => {
    target = { base: "http://127.0.0.1:51469/api", instance: "inst-1" };
    const r = await get("/__api");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await r.json()).toEqual({ base: "http://127.0.0.1:51469/api", instance: "inst-1" });
  });

  it("아니면 503 API_NOT_READY", async () => {
    target = null;
    const r = await get("/__api");
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ code: "API_NOT_READY" });
  });

  it("읽기 전용 — GET 밖은 API 상태와 무관하게 405", async () => {
    target = { base: "http://127.0.0.1:51469/api", instance: "inst-1" };
    for (const method of ["POST", "PUT", "DELETE", "HEAD"]) {
      expect((await get("/__api", method)).status).toBe(405);
    }
  });
});

describe("__migrate", () => {
  it("이전 중에만 빈 HTML, 그 밖에는 404", async () => {
    migrating = true;
    const r = await get("/__migrate");
    expect(r.status).toBe(200);
    expect(await r.text()).not.toContain("<script");
    migrating = false;
    expect((await get("/__migrate")).status).toBe(404);
  });
});
