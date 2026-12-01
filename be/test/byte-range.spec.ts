import { parseByteRange } from '../src/meetings/byte-range';

describe('parseByteRange (RFC 9110 §14, 이슈 117)', () => {
  it.each([
    ['bytes=2-5', { start: 2, end: 5 }],
    ['bytes=0-', { start: 0, end: 9 }],
    ['bytes=7-', { start: 7, end: 9 }],
    ['bytes=8-100', { start: 8, end: 9 }],
    ['bytes=-3', { start: 7, end: 9 }],
    ['bytes=-10', { start: 0, end: 9 }],
    ['bytes=-500', { start: 0, end: 9 }],
    ['bytes=-99999999999999999999999', { start: 0, end: 9 }],
    ['bytes=3-99999999999999999999999', { start: 3, end: 9 }],
    ['bytes=002-005', { start: 2, end: 5 }],
    ['Bytes=2-5', { start: 2, end: 5 }],
    ['BYTES=-2', { start: 8, end: 9 }],
  ])('%s → 범위', (header, want) => {
    expect(parseByteRange(header, 10)).toEqual(want);
  });

  it.each(['bytes=10-', 'bytes=10-20', 'bytes=-0', 'bytes=99999999999999999999999-'])(
    '%s → unsatisfiable', (header) => {
      expect(parseByteRange(header, 10)).toBe('unsatisfiable');
    },
  );

  it.each([
    'bytes=5-2', // 끝 < 시작: 잘못된 range-spec
    'bytes=99999999999999999999999-99999999999999999999998', // 큰 수끼리도 순서를 본다
    'bytes=-',
    'bytes=',
    'bytes=0-1,4-5', // 다중 범위는 지원하지 않는다
    'items=0-1',
    'bytes=a-b',
    'garbage',
  ])('%s → 무시(null)', (header) => {
    expect(parseByteRange(header, 10)).toBeNull();
  });

  it.each(['bytes=0-', 'bytes=-5', 'bytes=0-0'])('빈 파일은 %s도 무시한다', (header) => {
    expect(parseByteRange(header, 0)).toBeNull();
  });
});
