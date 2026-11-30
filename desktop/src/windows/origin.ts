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

/**
 * 렌더러에 주는 권한은 둘뿐이다 — 마이크(`media`, 녹음)와 클립보드 쓰기(`clipboard-sanitized-write`,
 * 공유 링크 복사의 `navigator.clipboard.writeText`). 클립보드 읽기는 주지 않는다.
 */
const GRANTED_PERMISSIONS: ReadonlySet<string> = new Set(["media", "clipboard-sanitized-write"]);

export function isPermissionGranted(permission: string, url: string, allowed: readonly string[]): boolean {
  return GRANTED_PERMISSIONS.has(permission) && isAllowedOrigin(url, allowed);
}
