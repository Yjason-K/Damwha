import { describe, expect, it } from "vitest";
import {
  isAllowedOrigin,
  isPermissionGranted,
  originOf,
  permissionCheckGranted,
  permissionRequestGranted,
} from "../../src/windows/origin";

describe("originOf", () => {
  it("keeps the port because the app's port can change between runs", () => {
    expect(originOf("http://127.0.0.1:51734/meetings/mtg_5?u=utt_9")).toBe("http://127.0.0.1:51734");
  });

  it("returns null for a file URL — file has no usable origin", () => {
    expect(originOf("file:///Applications/Damwha.app/shell/status.html")).toBe(null);
  });

  it("returns null for garbage", () => {
    expect(originOf("not a url")).toBe(null);
    expect(originOf("")).toBe(null);
  });
});

describe("isAllowedOrigin", () => {
  const allowed = ["http://127.0.0.1:51734", "http://localhost:5173"];

  it("allows the API origin the window was loaded from", () => {
    expect(isAllowedOrigin("http://127.0.0.1:51734/meetings/mtg_5", allowed)).toBe(true);
  });

  it("allows the Vite dev server origin", () => {
    expect(isAllowedOrigin("http://localhost:5173/", allowed)).toBe(true);
  });

  it("rejects the same host on a different port", () => {
    expect(isAllowedOrigin("http://127.0.0.1:3000/", allowed)).toBe(false);
  });

  it("rejects a remote origin", () => {
    expect(isAllowedOrigin("https://example.com/", allowed)).toBe(false);
  });

  it("rejects a file URL", () => {
    expect(isAllowedOrigin("file:///etc/passwd", allowed)).toBe(false);
  });

  it("rejects everything when the allow list is empty", () => {
    expect(isAllowedOrigin("http://127.0.0.1:51734/", [])).toBe(false);
  });
});

describe("isPermissionGranted", () => {
  const allowed = ["http://127.0.0.1:3000"];
  const app = "http://127.0.0.1:3000/meetings/mtg_5";

  it("grants the microphone to the app origin", () => {
    expect(isPermissionGranted("media", app, allowed)).toBe(true);
  });

  it("grants clipboard writes to the app origin — the share dialog copies its link with navigator.clipboard", () => {
    expect(isPermissionGranted("clipboard-sanitized-write", app, allowed)).toBe(true);
  });

  it("does not grant clipboard reads", () => {
    expect(isPermissionGranted("clipboard-read", app, allowed)).toBe(false);
  });

  it("denies anything else", () => {
    expect(isPermissionGranted("geolocation", app, allowed)).toBe(false);
    expect(isPermissionGranted("notifications", app, allowed)).toBe(false);
  });

  it("denies a granted permission to another origin", () => {
    expect(isPermissionGranted("clipboard-sanitized-write", "https://example.com/", allowed)).toBe(false);
    expect(isPermissionGranted("media", "https://example.com/", allowed)).toBe(false);
  });
});

// #189-21: 창의 URL만 보면 허용 origin 창 안의 외부 iframe이 마이크를 받는다. 요청한 프레임을 본다.
describe("permissionRequestGranted / permissionCheckGranted — 요청한 프레임 (#189-21)", () => {
  const allowed = ["damwha://app"];
  const page = "damwha://app/meetings/mtg_5";

  it("grants the main frame of an allowed page", () => {
    expect(permissionRequestGranted("media", page, { isMainFrame: true, requestingUrl: page, mediaTypes: ["audio"] }, allowed)).toBe(true);
  });

  it("denies a foreign iframe inside an allowed page", () => {
    expect(permissionRequestGranted("media", page, { isMainFrame: false, requestingUrl: "https://evil.example/x", mediaTypes: ["audio"] }, allowed)).toBe(false);
  });

  it("denies when the requesting URL disagrees with the page even if it claims the main frame", () => {
    expect(permissionRequestGranted("media", page, { isMainFrame: true, requestingUrl: "https://evil.example/", mediaTypes: ["audio"] }, allowed)).toBe(false);
  });

  it("still denies a page that is not allowed, whatever the frame says", () => {
    expect(permissionRequestGranted("media", "https://evil.example/", { isMainFrame: true, requestingUrl: page, mediaTypes: ["audio"] }, allowed)).toBe(false);
  });

  it("check: falls back to the page URL for an empty origin only on the main frame", () => {
    expect(permissionCheckGranted("media", "", page, { isMainFrame: true }, allowed)).toBe(true);
    expect(permissionCheckGranted("media", "", page, { isMainFrame: false }, allowed)).toBe(false);
  });

  it("check: denies a foreign requesting origin or URL", () => {
    expect(permissionCheckGranted("media", "https://evil.example/", page, { isMainFrame: false }, allowed)).toBe(false);
    expect(permissionCheckGranted("media", "damwha://app/", page, { isMainFrame: false, requestingUrl: "https://evil.example/" }, allowed)).toBe(false);
    expect(permissionCheckGranted("media", "damwha://app/", page, { isMainFrame: true, requestingUrl: page }, allowed)).toBe(true);
  });

  it("check: judges the frame the same way as a request", () => {
    // 빈 origin이어도 프레임 URL이 외부면 거부한다.
    expect(permissionCheckGranted("media", "", page, { isMainFrame: true, requestingUrl: "https://evil.example/" }, allowed)).toBe(false);
    // 프레임 URL이 없으면 메인 프레임만.
    expect(permissionCheckGranted("media", "damwha://app/", page, { isMainFrame: false }, allowed)).toBe(false);
    expect(permissionCheckGranted("media", "damwha://app/", page, { isMainFrame: true }, allowed)).toBe(true);
  });

  it("check: agrees with the request rule — an allowed frame inside a foreign page is denied", () => {
    const frame = { isMainFrame: false, requestingUrl: page, mediaTypes: ["audio" as const] };
    expect(permissionCheckGranted("media", "damwha://app/", "https://evil.example/", frame, allowed)).toBe(false);
    expect(permissionRequestGranted("media", "https://evil.example/", frame, allowed)).toBe(false);
  });
});

// #192: 담화는 마이크만 쓴다(fe는 getUserMedia({ audio })뿐). media 권한을 영상(카메라)까지 주지 않는다.
describe("media는 오디오만 (#192)", () => {
  const allowed = ["damwha://app"];
  const page = "damwha://app/meetings/mtg_5";
  const main = { isMainFrame: true, requestingUrl: page };

  it("request: 마이크는 허용하고 카메라가 섞이면 거부한다", () => {
    expect(permissionRequestGranted("media", page, { ...main, mediaTypes: ["audio"] }, allowed)).toBe(true);
    expect(permissionRequestGranted("media", page, { ...main, mediaTypes: ["video"] }, allowed)).toBe(false);
    expect(permissionRequestGranted("media", page, { ...main, mediaTypes: ["audio", "video"] }, allowed)).toBe(false);
  });

  // codex 리뷰: 실제 장치를 여는 것은 요청뿐이다 — 무엇을 여는지 모르면 열지 않는다.
  it("request: 장치 정보가 없거나 비었으면 거부한다", () => {
    expect(permissionRequestGranted("media", page, main, allowed)).toBe(false);
    expect(permissionRequestGranted("media", page, { ...main, mediaTypes: [] }, allowed)).toBe(false);
  });

  it("check: 장치를 모르는 조회는 막지 않는다 — 조회는 장치를 열지 못하고, 장치 목록 조회가 unknown으로 올 수 있다", () => {
    expect(permissionCheckGranted("media", "damwha://app/", page, { ...main, mediaType: "unknown" }, allowed)).toBe(true);
    expect(permissionCheckGranted("media", "damwha://app/", page, main, allowed)).toBe(true);
  });

  it("check: 카메라 조회는 거부하고 마이크 조회는 허용한다", () => {
    expect(permissionCheckGranted("media", "damwha://app/", page, { ...main, mediaType: "audio" }, allowed)).toBe(true);
    expect(permissionCheckGranted("media", "damwha://app/", page, { ...main, mediaType: "video" }, allowed)).toBe(false);
  });

  it("media가 아닌 권한에는 상관이 없다", () => {
    expect(permissionRequestGranted("clipboard-sanitized-write", page, main, allowed)).toBe(true);
  });
});

describe("화면 origin damwha://app (이슈 122)", () => {
  // Node URL은 비특수 스킴의 .origin을 "null"로 준다 — 스킴과 호스트로 직접 만든다.
  it("originOf가 damwha://app을 돌려준다", () => {
    expect(originOf("damwha://app/meetings/mtg_5?lang=ko")).toBe("damwha://app");
    expect(originOf("damwha://app/")).toBe("damwha://app");
  });

  it("권한·이동 경계·시스템 오디오가 그 origin을 허용 목록으로 판정한다", () => {
    expect(isAllowedOrigin("damwha://app/meetings", ["damwha://app"])).toBe(true);
    expect(isPermissionGranted("media", "damwha://app/", ["damwha://app"])).toBe(true);
    expect(isAllowedOrigin("damwha://other/", ["damwha://app"])).toBe(false);
  });

  it("다른 비특수 스킴은 여전히 origin이 없다", () => {
    expect(originOf("damwha-audio://system/status")).toBe(null);
    expect(originOf("other://app/")).toBe(null);
  });
});
