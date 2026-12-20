/** 패키지된 앱의 화면 스킴과 origin (이슈 122). 화면은 API 포트와 무관하게 늘 이 origin에서 뜬다. */
export const APP_SCHEME = "damwha";
export const APP_ORIGIN = `${APP_SCHEME}://app`;

/**
 * URL의 origin. file:은 origin이 "null"이라 쓸 수 없으므로 null을 돌려준다 —
 * 셸 화면은 file:로 뜨지만 권한이 필요 없다 (스펙 §6.6).
 * `damwha:`는 스킴과 호스트로 만든다 — Node URL은 비특수 스킴의 .origin을 "null"로 준다.
 */
export function originOf(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol === `${APP_SCHEME}:`) return parsed.host === "" ? null : `${APP_SCHEME}://${parsed.host}`;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return parsed.origin;
}

export function isAllowedOrigin(url: string, allowed: readonly string[]): boolean {
  const origin = originOf(url);
  return origin !== null && allowed.includes(origin);
}

/** `media`는 녹음, `clipboard-sanitized-write`는 공유 링크 복사(`navigator.clipboard.writeText`)에 쓴다. */
const GRANTED_PERMISSIONS: ReadonlySet<string> = new Set(["media", "clipboard-sanitized-write"]);

export function isPermissionGranted(permission: string, url: string, allowed: readonly string[]): boolean {
  return GRANTED_PERMISSIONS.has(permission) && isAllowedOrigin(url, allowed);
}

/** 권한을 요청·조회한 프레임 (Electron의 `details`에서 이 둘만 본다). */
export interface RequestingFrame {
  isMainFrame: boolean;
  /** 그 프레임이 마지막으로 연 URL. 문서가 아닌 호출(서비스 워커 등)에는 없다. */
  requestingUrl?: string;
  /** `media` 요청이 원하는 장치들 (요청 핸들러). */
  mediaTypes?: readonly ("video" | "audio")[];
  /** `media` 조회가 묻는 장치 (조회 핸들러). */
  mediaType?: "video" | "audio" | "unknown";
}

/*
 * 담화는 마이크만 쓴다(fe는 `getUserMedia({ audio })`뿐) — `media`를 영상(카메라)까지 주지 않는다(#192). 장치를 여는
 * 것은 요청뿐이라 요청은 오디오만 담겼을 때만 준다. 조회는 영상만 거부한다 — 장치를 열지 못하고, 장치 목록 같은
 * 조회는 `unknown`으로 올 수 있다.
 */
function mediaRequestAllowed(permission: string, frame: RequestingFrame): boolean {
  if (permission !== "media") return true;
  const types = frame.mediaTypes ?? [];
  return types.length > 0 && types.every((t) => t === "audio");
}

function mediaCheckAllowed(permission: string, frame: RequestingFrame): boolean {
  return permission !== "media" || frame.mediaType !== "video";
}

/** 요청·조회한 프레임이 허용 origin인가. 프레임 URL이 없으면 메인 프레임일 때만 창으로 갈음한다. */
function frameAllowed(frame: RequestingFrame, allowed: readonly string[]): boolean {
  const url = frame.requestingUrl ?? "";
  return url !== "" ? isAllowedOrigin(url, allowed) : frame.isMainFrame;
}

/**
 * 권한 **요청**(`setPermissionRequestHandler`). 창의 URL만 보면 허용 origin 창 안의 외부 iframe이 마이크를 받는다(#189-21) —
 * 창과 요청한 프레임이 둘 다 허용 origin이어야 한다.
 */
export function permissionRequestGranted(
  permission: string,
  pageUrl: string,
  frame: RequestingFrame,
  allowed: readonly string[],
): boolean {
  return isPermissionGranted(permission, pageUrl, allowed) && frameAllowed(frame, allowed) && mediaRequestAllowed(permission, frame);
}

/**
 * 권한 **조회**(`setPermissionCheckHandler`). 창·프레임은 요청과 같은 규칙에 조회한 origin을 더 본다 — 어긋나면 조회는
 * "허용"인데 실제 요청은 거부된다. 장치 규칙만 요청보다 느슨하다(위). 페이지가 커밋되기 전의 내부 호출은 origin이 빈 문자열로 온다(실측, permissions.ts) — 메인 프레임일
 * 때만 창의 URL로 갈음한다.
 */
export function permissionCheckGranted(
  permission: string,
  requestingOrigin: string,
  pageUrl: string,
  frame: RequestingFrame,
  allowed: readonly string[],
): boolean {
  const origin = requestingOrigin !== "" ? requestingOrigin : frame.isMainFrame ? pageUrl : "";
  return (
    isPermissionGranted(permission, origin, allowed) &&
    isPermissionGranted(permission, pageUrl, allowed) &&
    frameAllowed(frame, allowed) &&
    mediaCheckAllowed(permission, frame)
  );
}
