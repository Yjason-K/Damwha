import { buildAccessPolicy, LOOPBACK_HOSTS, parseAllowedHosts, parseAllowedOrigins } from '../src/access/access-policy';

describe('access policy lists', () => {
  it('splits on commas, trims, drops empties', () => {
    expect(parseAllowedOrigins(' http://localhost:5173 ,, ')).toEqual(['http://localhost:5173']);
    expect(parseAllowedHosts('Demo.Example, b.example')).toEqual(['demo.example', 'b.example']);
  });

  it('builds sets', () => {
    const p = buildAccessPolicy('http://localhost:5173', 'demo.example');
    expect([...p.allowedOrigins]).toEqual(['http://localhost:5173']);
    expect([...p.allowedHosts]).toEqual(['demo.example']);
  });

  it('loopback set is exactly the three names', () => {
    expect([...LOOPBACK_HOSTS].sort()).toEqual(['127.0.0.1', '[::1]', 'localhost']);
  });
});

describe('데스크톱 앱 화면 origin (이슈 122)', () => {
  // Node URL은 비특수 스킴의 origin을 "null"로 준다 — 일반 규칙으로는 받을 수 없어 이 한 값만 예외다.
  it('정확히 damwha://app만 받는다', () => {
    expect(parseAllowedOrigins('damwha://app')).toEqual(['damwha://app']);
    expect(parseAllowedOrigins('http://localhost:5173,damwha://app')).toEqual(['http://localhost:5173', 'damwha://app']);
  });

  it.each([
    'damwha://app/',
    'damwha://app/x',
    'damwha://app:1',
    'damwha://u@app',
    'damwha://app?x=1',
    'damwha://other',
    'DAMWHA://app',
    'damwha://APP',
    'other://app',
    'file://app',
  ])('%s는 기동 실패', (v) => {
    expect(() => parseAllowedOrigins(v)).toThrow(/ALLOWED_ORIGINS/);
  });
});
