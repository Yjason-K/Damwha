import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { MeetingsService } from '../src/meetings/meetings.service';
import { CAPABILITIES } from '../src/system/capabilities';
import { startTestDb, StartedTestDb } from './db';

// AppModule이 등록한 전역 필터가 실제 앱에서 도는지 본다 — 단위 테스트는 필터를 손으로 만든다.
// e2e가 쓰는 compile() → createNestApplication() 순서에서 비-ENOSPC 위임이 응답을 내야 한다.
describe('DiskFullFilter 배선', () => {
  let db: StartedTestDb;
  let app: NestExpressApplication;

  beforeAll(async () => {
    db = await startTestDb();
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CAPABILITIES)
      .useValue({ platform: 'darwin', arch: 'arm64', chip: 'test', memory_gb: 32, gpu_eligible: true, recommended_preset: 'standard' })
      .compile();
    app = mod.createNestApplication<NestExpressApplication>();
    await app.listen(0, '127.0.0.1');
  });
  afterAll(async () => { await app?.close(); await db?.stop(); });

  const srv = () => app.getHttpServer();

  it('ENOSPC가 아닌 예외는 Nest 기본 응답 그대로 나간다', async () => {
    const res = await request(srv()).get('/meetings/mtg_999999').timeout(5000);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ statusCode: 404, message: 'meeting not found', error: 'Not Found' });
  });

  it('처리되지 않은 오류는 500 기본 본문이다', async () => {
    const spy = jest.spyOn(app.get(MeetingsService), 'get').mockRejectedValueOnce(new Error('boom'));
    try {
      const res = await request(srv()).get('/meetings/mtg_1').timeout(5000);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({ statusCode: 500, message: 'Internal server error' });
    } finally { spy.mockRestore(); }
  });

  it('ENOSPC는 507 DISK_FULL이다', async () => {
    const err = Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    const spy = jest.spyOn(app.get(MeetingsService), 'get').mockRejectedValueOnce(err);
    try {
      const res = await request(srv()).get('/meetings/mtg_1').timeout(5000);
      expect(res.status).toBe(507);
      expect(res.body).toEqual({ code: 'DISK_FULL', free: expect.any(Number), needed: null });
    } finally { spy.mockRestore(); }
  });
});
