import { extractOne, read, sqlWrites, srcFiles, stripComments } from './support/source';

describe('구조 테스트 헬퍼', () => {
  it('stripComments는 주석을 지우고 문자열 안의 // 는 남긴다', () => {
    const out = stripComments('const u = "http://x"; // writeFile\n/* save( */ f();');
    expect(out).toContain('"http://x"');
    expect(out).toContain('f()');
    expect(out).not.toContain('writeFile');
    expect(out).not.toContain('save(');
  });

  it('stripComments는 템플릿 문자열 안의 SQL -- 주석과 ${} 를 보존한다', () => {
    const out = stripComments('q(`SELECT 1 -- note\n ${a /* x */}`); // y');
    expect(out).toContain('-- note');
    expect(out).toContain('${a');
    expect(out).not.toContain('/* x */');
    expect(out).not.toContain('// y');
  });

  it('stripComments는 작은따옴표·이스케이프를 넘는다', () => {
    const out = stripComments("const s = 'it\\'s // not'; // gone");
    expect(out).toContain("// not'");
    expect(out).not.toContain('gone');
  });

  it('extractOne은 정확히 하나만 받는다', () => {
    expect(extractOne('a=1', /a=(\d)/g)).toBe('1');
    expect(() => extractOne('a=1 a=2', /a=(\d)/g)).toThrow(/a=/);
    expect(() => extractOne('', /a=(\d)/g)).toThrow(/a=/);
  });

  it('sqlWrites는 대소문자·줄바꿈과 무관하게 쓰기 SQL을 센다', () => {
    expect(sqlWrites('`insert into\n   app_setting (k)`', 'app_setting')).toBe(1);
    expect(sqlWrites('`UPDATE app_setting SET v=1`; `DELETE FROM app_setting`', 'app_setting')).toBe(2);
    expect(sqlWrites('`SELECT * FROM app_setting`', 'app_setting')).toBe(0);
    expect(sqlWrites('`INSERT INTO app_setting_x`', 'app_setting')).toBe(0);
  });

  it('srcFiles는 레포 기준 상대 경로로 be/src의 ts를 돌려준다', () => {
    const files = srcFiles();
    expect(files).toContain('be/src/main.ts');
    expect(files).toContain('be/src/live/live.service.ts');
    expect(srcFiles('be/src/live').every((f) => f.startsWith('be/src/live/'))).toBe(true);
    expect(files.every((f) => f.endsWith('.ts'))).toBe(true);
    expect(read('be/src/main.ts').length).toBeGreaterThan(0);
  });
});
