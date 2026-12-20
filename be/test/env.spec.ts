import { loadEnv, maxUploadBytes } from '../src/config/env';

describe('loadEnv HOST', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env = { ...saved, DATABASE_URL: 'postgres://u:p@localhost:5432/d' };
  });
  afterAll(() => {
    process.env = saved;
  });

  it('defaults to 127.0.0.1 — the Docker image sets HOST=0.0.0.0 itself', () => {
    delete process.env.HOST;
    expect(loadEnv().HOST).toBe('127.0.0.1');
  });

  it('takes the injected value', () => {
    process.env.HOST = '127.0.0.1';
    expect(loadEnv().HOST).toBe('127.0.0.1');
  });
});

describe('loadEnv access lists', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env = { ...saved, DATABASE_URL: 'postgres://u:p@localhost:5432/d' };
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.ALLOWED_HOSTS;
  });
  afterAll(() => { process.env = saved; });

  it('defaults both lists to empty', () => {
    const env = loadEnv();
    expect(env.ALLOWED_ORIGINS).toBe('');
    expect(env.ALLOWED_HOSTS).toBe('');
  });

  it('accepts bare origins and host names', () => {
    process.env.ALLOWED_ORIGINS = 'http://localhost:5173, http://127.0.0.1:5173';
    process.env.ALLOWED_HOSTS = 'damwha-demo.0kimjae.dev';
    expect(() => loadEnv()).not.toThrow();
  });

  it('accepts the packaged desktop origin damwha://app — the value desktop passes (issue 122)', () => {
    process.env.ALLOWED_ORIGINS = 'damwha://app';
    expect(loadEnv().ALLOWED_ORIGINS).toBe('damwha://app');
  });

  it.each([
    'http://localhost:5173/',      // 끝 슬래시
    'http://localhost:5173/app',   // 경로
    'localhost:5173',              // scheme 없음
    '*',
    'null',
    'HTTP://LOCALHOST:5173',       // 정규형이 아님
  ])('rejects ALLOWED_ORIGINS=%s at startup', (bad) => {
    process.env.ALLOWED_ORIGINS = bad;
    expect(() => loadEnv()).toThrow(/ALLOWED_ORIGINS/);
  });

  it.each(['demo.example:443', 'https://demo.example', '*.example', '*', 'a b'])(
    'rejects ALLOWED_HOSTS=%s at startup', (bad) => {
      process.env.ALLOWED_HOSTS = bad;
      expect(() => loadEnv()).toThrow(/ALLOWED_HOSTS/);
    },
  );
});

describe('loadEnv SHARE_API_URL', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env = { ...saved, DATABASE_URL: 'postgres://u:p@localhost:5432/d' };
  });
  afterAll(() => {
    process.env = saved;
  });

  it('defaults to the production share origin', () => {
    delete process.env.SHARE_API_URL;
    expect(loadEnv().SHARE_API_URL).toBe('https://damwha-share.0kimjae.dev');
  });

  it('rejects a plain-http remote at startup, naming the variable', () => {
    process.env.SHARE_API_URL = 'http://share.example';
    expect(() => loadEnv()).toThrow(/SHARE_API_URL/);
  });
});

describe('maxUploadBytes', () => {
  const saved = { ...process.env };
  afterAll(() => { process.env = saved; });

  // 데코레이터·모듈 메타데이터에서 import 시점에 불린다 — 테스트가 DATABASE_URL을 넣기 전이다.
  it('reads MAX_UPLOAD_BYTES without parsing the full env, so a missing DATABASE_URL does not throw', () => {
    process.env = { ...saved };
    delete process.env.DATABASE_URL;
    process.env.MAX_UPLOAD_BYTES = '1024';
    expect(maxUploadBytes()).toBe(1024);
    delete process.env.MAX_UPLOAD_BYTES;
    expect(maxUploadBytes()).toBe(1_073_741_824);
  });
});

describe('loadEnv SEARCH_EMBEDDING_DIM', () => {
  const saved = { ...process.env };
  afterAll(() => { process.env = saved; });

  it('rejects anything but 1024 at startup, naming the variable', () => {
    process.env = { ...saved, DATABASE_URL: 'postgres://u:p@localhost:5432/d', SEARCH_EMBEDDING_DIM: '768' };
    expect(() => loadEnv()).toThrow(/SEARCH_EMBEDDING_DIM must be 1024/);
    process.env.SEARCH_EMBEDDING_DIM = '1024';
    expect(loadEnv().SEARCH_EMBEDDING_DIM).toBe(1024);
  });
});

describe('loadEnv identification thresholds', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env = { ...saved, DATABASE_URL: 'postgres://u:p@localhost:5432/d' };
    delete process.env.IDENTIFY_THRESHOLD;
    delete process.env.IDENTIFY_SUGGEST_THRESHOLD;
  });
  afterAll(() => {
    process.env = saved;
  });

  it('rejects a suggest threshold above the bind threshold at startup, naming both variables', () => {
    process.env.IDENTIFY_THRESHOLD = '0.6';
    process.env.IDENTIFY_SUGGEST_THRESHOLD = '0.8';
    expect(() => loadEnv()).toThrow(/IDENTIFY_SUGGEST_THRESHOLD.*must not exceed IDENTIFY_THRESHOLD/);
  });

  it('compares against the default when only one variable is set', () => {
    process.env.IDENTIFY_THRESHOLD = '0.5'; // 기본 suggest 0.6보다 낮다
    expect(() => loadEnv()).toThrow(/must not exceed IDENTIFY_THRESHOLD/);
  });

  it('accepts equal thresholds, as the job payload schema does', () => {
    process.env.IDENTIFY_THRESHOLD = '0.7';
    process.env.IDENTIFY_SUGGEST_THRESHOLD = '0.7';
    expect(loadEnv().IDENTIFY_SUGGEST_THRESHOLD).toBe(0.7);
  });
});
