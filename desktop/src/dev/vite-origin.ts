/**
 * dev 렌더러의 origin. 세 곳이 같은 값을 써야 한다: 창이 여는 URL(windows/renderer-target.ts), 권한·내비게이션
 * 허용 목록(main.ts), 그리고 API 자식의 ALLOWED_ORIGINS(services/api-process.ts — spec 2026-10-08 §3.6).
 */
export const VITE_ORIGIN = "http://localhost:5173";
