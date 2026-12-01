export type ByteRange = { start: number; end: number };

/**
 * 단일 `Range: bytes=…` 헤더를 해석한다 (RFC 9110 §14, 이슈 117).
 * - 범위 → 206, `'unsatisfiable'` → 416, `null` → Range를 무시하고 200 전체.
 * - 다중 범위·다른 단위·형식 오류·끝<시작은 무시한다(RFC가 허용). 빈 파일도 무시한다.
 * - 숫자는 BigInt로 비교한다 — 안전 정수를 넘는 값끼리도 순서를 잃지 않는다.
 */
export function parseByteRange(header: string, size: number): ByteRange | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!m || (m[1] === '' && m[2] === '') || size === 0) return null;
  const total = BigInt(size);

  if (m[1] === '') {
    const suffix = BigInt(m[2]);
    if (suffix === 0n) return 'unsatisfiable';
    return { start: suffix >= total ? 0 : Number(total - suffix), end: size - 1 };
  }

  const first = BigInt(m[1]);
  const last = m[2] === '' ? null : BigInt(m[2]);
  if (last !== null && last < first) return null;
  if (first >= total) return 'unsatisfiable';
  return { start: Number(first), end: last === null || last >= total ? size - 1 : Number(last) };
}
