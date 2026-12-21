import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// #222: init()만 한 앱을 supertest에 넘기면 supertest가 포트 0을 '::'에 열고 127.0.0.1:P로 요청한다.
// macOS는 다른 프로세스가 127.0.0.1:P를 쥐고 있어도 '::' bind를 허용하므로 요청이 남의 서버로 간다.
// HTTP를 쏘는 테스트는 init() 대신 `listen(0, '127.0.0.1')`로 앱을 띄워야 한다.
function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? tsFiles(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
  );
}

describe('e2e 앱은 127.0.0.1에 먼저 listen한다 (#222)', () => {
  it('getHttpServer()를 쓰는 테스트 파일은 Nest 앱을 init()으로 띄우지 않는다', () => {
    const offenders = tsFiles(__dirname)
      .filter((f) => {
        const src = readFileSync(f, 'utf8');
        return src.includes('getHttpServer()') && /\.init\(\)/.test(src);
      })
      .map((f) => relative(__dirname, f));
    expect(offenders).toEqual([]);
  });
});
