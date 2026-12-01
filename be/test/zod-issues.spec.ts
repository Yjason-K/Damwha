import { z } from 'zod';
import { formatZodIssues } from '../src/common/zod-issues';

const fail = (schema: z.ZodTypeAny, value: unknown): z.ZodError => {
  const r = schema.safeParse(value);
  if (r.success) throw new Error('expected failure');
  return r.error;
};

describe('formatZodIssues', () => {
  it('중첩 경로를 점으로 잇는다', () => {
    const s = z.object({ devices: z.object({ stt: z.enum(['cpu', 'gpu']) }) });
    expect(formatZodIssues(fail(s, { devices: { stt: 'tpu' } }))).toBe(
      "devices.stt: Invalid enum value. Expected 'cpu' | 'gpu', received 'tpu'",
    );
  });

  it('여러 issue를 ; 로 잇는다', () => {
    const s = z.object({ a: z.string(), b: z.number() });
    expect(formatZodIssues(fail(s, {}))).toBe('a: Required; b: Required');
  });

  it('경로가 없으면 (body)로 쓴다', () => {
    const s = z.object({ a: z.string() }).strict();
    expect(formatZodIssues(fail(s, { a: 'x', extra: 1 }))).toBe("(body): Unrecognized key(s) in object: 'extra'");
  });
});
