import type { ZodError } from 'zod';

/**
 * zod 실패를 `경로: 메시지; …` 한 줄로 만든다 (이슈 115). 경로가 없으면 `(body)`.
 * 경로는 파싱한 값 기준이다 — 하위 객체만 파싱하는 곳에서는 그 객체 안의 경로다.
 */
export function formatZodIssues(error: ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(body)'}: ${i.message}`).join('; ');
}
