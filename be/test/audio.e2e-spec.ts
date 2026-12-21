import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as fs from 'fs';
import * as path from 'path';
import { startTestDb, StartedTestDb } from './db';
import { AppModule } from '../src/app.module';

describe('audio streaming', () => {
  let db: StartedTestDb;
  let app: INestApplication;
  beforeAll(async () => {
    db = await startTestDb();
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });
  afterAll(async () => { await app?.close(); await db?.stop(); });

  it('serves full body (200) and a byte range (206)', async () => {
    const created = await request(app.getHttpServer())
      .post('/meetings').attach('audio', Buffer.from('0123456789'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;

    const full = await request(app.getHttpServer()).get(`/meetings/${mid}/audio`);
    expect(full.status).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.body.toString()).toBe('0123456789');

    const part = await request(app.getHttpServer())
      .get(`/meetings/${mid}/audio`).set('Range', 'bytes=2-5');
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe('bytes 2-5/10');
    expect(part.body.toString()).toBe('2345');
  });

  describe('Range 경계 (이슈 117)', () => {
    let mid: string;
    beforeAll(async () => {
      const created = await request(app.getHttpServer())
        .post('/meetings').attach('audio', Buffer.from('0123456789'), { filename: 'r.wav', contentType: 'audio/wav' });
      mid = created.body.id;
    });
    const get = (headers: Record<string, string>) => {
      const r = request(app.getHttpServer()).get(`/meetings/${mid}/audio`);
      for (const [k, v] of Object.entries(headers)) r.set(k, v);
      return r;
    };

    it.each([
      ['bytes=-3', 'bytes 7-9/10', '789'],
      ['bytes=8-100', 'bytes 8-9/10', '89'],
      ['bytes=7-', 'bytes 7-9/10', '789'],
      ['Bytes=0-1', 'bytes 0-1/10', '01'],
    ])('%s → 206 %s', async (range, contentRange, body) => {
      const res = await get({ Range: range });
      expect(res.status).toBe(206);
      expect(res.headers['content-range']).toBe(contentRange);
      expect(res.headers['content-length']).toBe(String(body.length));
      expect(res.body.toString()).toBe(body);
    });

    it.each(['bytes=10-', 'bytes=-0'])('%s → 416', async (range) => {
      const res = await get({ Range: range });
      expect(res.status).toBe(416);
      expect(res.headers['content-range']).toBe('bytes */10');
    });

    it.each([
      [{ Range: 'bytes=5-2' }],
      [{ Range: 'items=0-1' }],
      [{ Range: 'bytes=0-1,4-5' }],
      [{ Range: 'bytes=-' }],
      [{ Range: 'bytes=2-5', 'If-Range': '"x"' }],
    ])('%j → Range 무시, 200 전체', async (headers) => {
      const res = await get(headers);
      expect(res.status).toBe(200);
      expect(res.headers['content-range']).toBeUndefined();
      expect(res.headers['content-length']).toBe('10');
      expect(res.body.toString()).toBe('0123456789');
    });

    it('HEAD는 Range를 무시하고 전체 표현의 헤더만 준다', async () => {
      const res = await request(app.getHttpServer()).head(`/meetings/${mid}/audio`).set('Range', 'bytes=2-5');
      expect(res.status).toBe(200);
      expect(res.headers['content-range']).toBeUndefined();
      expect(res.headers['content-length']).toBe('10');
      expect(res.headers['accept-ranges']).toBe('bytes');
    });
  });

  // normalized는 STT용 16 kHz mono다. 재생은 원본을 흘려야 한다 — normalize()가
  // 리샘플만 하고 잘라내지 않아 길이가 같으므로 타임스탬프는 그대로 맞는다.
  it('prefers the original over normalized, and keeps its content type', async () => {
    const created = await request(app.getHttpServer())
      .post('/meetings').attach('audio', Buffer.from('original-bytes'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    const mid = created.body.id;

    const normalizedKey = `meetings/${mid}/normalized.flac`;
    const full = path.join(db.storageRoot, normalizedKey);
    await fs.promises.writeFile(full, 'normalized');
    await db.pool.query('UPDATE meeting SET normalized_key=$2 WHERE id=$1', [mid, normalizedKey]);

    const res = await request(app.getHttpServer()).get(`/meetings/${mid}/audio`);
    expect(res.status).toBe(200);
    expect(res.body.toString()).toBe('original-bytes');
    expect(res.headers['content-type']).toContain('audio/mp4');
  });

  it('falls back to normalized when the original is gone', async () => {
    const created = await request(app.getHttpServer())
      .post('/meetings').attach('audio', Buffer.from('original-bytes'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    const mid = created.body.id;

    const normalizedKey = `meetings/${mid}/normalized.flac`;
    await fs.promises.writeFile(path.join(db.storageRoot, normalizedKey), 'normalized');
    await db.pool.query('UPDATE meeting SET normalized_key=$2 WHERE id=$1', [mid, normalizedKey]);
    await fs.promises.unlink(path.join(db.storageRoot, `meetings/${mid}/original.m4a`));

    const res = await request(app.getHttpServer()).get(`/meetings/${mid}/audio`);
    expect(res.status).toBe(200);
    expect(res.body.toString()).toBe('normalized');
    expect(res.headers['content-type']).toContain('audio/flac');
  });

  // 회의 행은 있는데 파일이 없는 상태. stat의 ENOENT를 그대로 흘리면 500이 된다.
  it('answers 404 — not 500 — when the meeting row outlives its audio', async () => {
    const created = await request(app.getHttpServer())
      .post('/meetings').attach('audio', Buffer.from('0123456789'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await fs.promises.rm(path.join(db.storageRoot, 'meetings', mid), { recursive: true, force: true });

    const res = await request(app.getHttpServer()).get(`/meetings/${mid}/audio`);
    expect(res.status).toBe(404);
  });
});
