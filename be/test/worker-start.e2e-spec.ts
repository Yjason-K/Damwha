import { randomUUID } from 'crypto';
import { once } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { Client, Notification } from 'pg';
import request from 'supertest';
import { startTestDb, StartedTestDb } from './db';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { LiveAudioService } from '../src/storage/live-audio.service';
import { CAPABILITIES } from '../src/system/capabilities';

const CHANNEL = 'damwha_start';

describe('worker 시작 신호 (damwha_start)', () => {
  let db: StartedTestDb;
  let app: INestApplication;
  let listener: Client;
  let received: string[];

  beforeAll(async () => {
    db = await startTestDb();
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CAPABILITIES)
      .useValue({
        platform: 'darwin', arch: 'arm64', chip: 'test', memory_gb: 32,
        gpu_eligible: true, recommended_preset: 'standard',
      })
      .compile();
    app = mod.createNestApplication();
    await app.listen(0, '127.0.0.1');
    listener = new Client({ connectionString: db.url });
    await listener.connect();
    listener.on('notification', (n) => received.push(n.payload!));
    await listener.query(`LISTEN ${CHANNEL}`);
  });
  beforeEach(() => { received = []; });
  afterEach(async () => { jest.restoreAllMocks(); await db.reset(); });
  afterAll(async () => { await listener?.end(); await app?.close(); await db?.stop(); });

  const srv = () => app.getHttpServer();
  const upload = () =>
    request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
  const startLive = () => request(srv()).post('/meetings/live').send({});
  const prepare = (body: object) => request(srv()).post('/system/worker-preparation').send(body);

  /** 요청을 보내기 전에 구독한다. */
  const nextNotification = async (): Promise<Notification> =>
    (await once(listener, 'notification', { signal: AbortSignal.timeout(10_000) }))[0];

  /** 보초 신호가 도착할 때까지 기다려, 그 앞에 온 것이 없었음을 확인한다. */
  const expectSilence = async () => {
    const sentinel = nextNotification();
    await db.pool.query('SELECT pg_notify($1, $2)', [CHANNEL, 'sentinel']);
    await sentinel;
    expect(received).toEqual(['sentinel']);
  };

  /** pg_notify를 부르는 순간에 observe를 먼저 돌리고, 원래 쿼리를 그대로 보낸다. */
  const observeNotify = (observe: () => Promise<void>) => {
    const service = app.get(DatabaseService);
    const real = service.query.bind(service);
    jest.spyOn(service, 'query').mockImplementation(async (text: string, params?: unknown[]) => {
      if (text.includes('pg_notify')) await observe();
      return real(text, params);
    });
  };

  const jobTypes = async () =>
    (await db.pool.query('SELECT type FROM job WHERE status=$1', ['queued'])).rows.map((r) => r.type);

  it('업로드는 job이 커밋된 뒤 job 신호를 보낸다', async () => {
    let seen: string[] = [];
    observeNotify(async () => { seen = await jobTypes(); });
    const next = nextNotification();
    await upload().expect(201);
    expect((await next).payload).toBe('job');
    expect(seen).toEqual(['process_meeting']);
  });

  it('녹음 시작은 job이 커밋되고 live.wav가 생긴 뒤 job 신호를 보낸다', async () => {
    let seen: string[] = [];
    let wavExists = false;
    observeNotify(async () => {
      seen = await jobTypes();
      const { rows } = await db.pool.query('SELECT audio_key FROM meeting');
      wavExists = fs.existsSync(path.join(db.storageRoot, rows[0].audio_key));
    });
    const next = nextNotification();
    await startLive().expect(201);
    expect((await next).payload).toBe('job');
    expect(seen).toEqual(['live_session']);
    expect(wavExists).toBe(true);
  });

  it('live.wav를 못 만들면 신호를 보내지 않는다', async () => {
    jest.spyOn(app.get(LiveAudioService), 'create').mockRejectedValue(new Error('EIO'));
    await startLive().expect(500);
    await expectSilence();
  });

  it('트랜잭션이 실패한 업로드는 신호를 보내지 않는다', async () => {
    jest.spyOn(app.get(DatabaseService), 'withTransaction').mockRejectedValue(new Error('commit failed'));
    await upload().expect(500);
    await expectSilence();
  });

  it.each([
    ['실패해도', () => Promise.reject(new Error('connection lost'))],
    ['끝나지 않아도', () => new Promise<void>(() => {})],
  ])('신호가 %s 업로드와 녹음 시작은 성공한다', async (_name, outcome) => {
    observeNotify(outcome);
    await upload().expect(201);
    await startLive().expect(201);
    expect((await jobTypes()).sort()).toEqual(['live_session', 'process_meeting']);
  });

  it.each(['live', 'upload', 'cancel'])('POST /system/worker-preparation은 %s 힌트를 보내고 아무것도 저장하지 않는다', async (action) => {
    const token = randomUUID();
    const next = nextNotification();
    await prepare({ action, token }).expect(204);
    expect((await next).payload).toBe(`${action}:${token}`);
    const { rows } = await db.pool.query(
      'SELECT (SELECT count(*)::int FROM job) AS jobs, (SELECT count(*)::int FROM app_setting) AS settings');
    expect(rows[0]).toEqual({ jobs: 0, settings: 0 });
  });

  it('모양이 틀린 힌트는 400이고 신호를 보내지 않는다', async () => {
    const token = randomUUID();
    for (const body of [
      {}, { action: 'live' }, { token }, { action: 'job', token }, { action: 'live', token: 'x' },
      { action: 'live', token: `${token}:x` }, { action: 'live', token, extra: 1 },
    ]) {
      await prepare(body).expect(400);
    }
    await expectSilence();
  });

  it('loopback이 아닌 바인드에서는 힌트가 404고, 업로드 신호는 그대로 나간다', async () => {
    const previous = process.env.HOST;
    process.env.HOST = '0.0.0.0';
    try {
      await prepare({ action: 'live', token: randomUUID() }).expect(404);
      await expectSilence();
      const next = nextNotification();
      await upload().expect(201);
      expect((await next).payload).toBe('job');
    } finally {
      if (previous === undefined) delete process.env.HOST;
      else process.env.HOST = previous;
    }
  });
});
