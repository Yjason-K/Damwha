import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { startTestDb, StartedTestDb } from './db';
import { AppModule } from '../src/app.module';
import { CAPABILITIES } from '../src/system/capabilities';

describe('GET /meetings activity', () => {
  let db: StartedTestDb;
  let app: INestApplication;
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
  });
  afterEach(async () => { await db.reset(); });
  afterAll(async () => { await app?.close(); await db?.stop(); });

  type Job = { status: string; stage?: string; progress?: number; retryIn?: string };
  const addMeeting = async (status: string, version = 1) =>
    (await db.pool.query(
      `INSERT INTO meeting(audio_key,status,processing_version) VALUES('k',$1,$2) RETURNING id`, [status, version],
    )).rows[0].id as string;
  const addJob = async (mid: string, type: string, job: Job) =>
    (await db.pool.query(
      `INSERT INTO job(type,meeting_id,payload,status,stage,progress,next_attempt_at)
       VALUES($1,$2,'{}',$3,$4,$5,now() + $6::interval) RETURNING id`,
      [type, mid, job.status, job.stage ?? null, job.progress ?? 0, job.retryIn ?? null],
    )).rows[0].id as string;
  const setCurrent = (mid: string, jobId: string) =>
    db.pool.query('UPDATE meeting SET current_job_id=$1 WHERE id=$2', [jobId, mid]);
  const addSummary = async (mid: string, rowStatus: string, job: Job, version = 1) =>
    db.pool.query(
      `INSERT INTO meeting_summary(meeting_id,processing_version,model,status,job_id) VALUES($1,$2,'m',$3,$4)`,
      [mid, version, rowStatus, await addJob(mid, 'summarize_meeting', job)],
    );
  const addLens = async (mid: string, rowStatus: string, job: Job, version = 1) =>
    db.pool.query(
      `INSERT INTO lens_extraction_run(meeting_id,processing_version,status,job_id) VALUES($1,$2,$3,$4)`,
      [mid, version, rowStatus, await addJob(mid, 'extract_lenses', job)],
    );
  const activity = async (mid: string) => {
    const list = await request(app.getHttpServer()).get('/meetings').expect(200);
    const page = await request(app.getHttpServer()).get('/meetings?limit=10').expect(200);
    const of = (rows: { id: string; activity: unknown }[]) => rows.find((m) => m.id === mid)!.activity;
    expect(of(page.body.items)).toEqual(of(list.body));
    return of(list.body);
  };

  const QUEUED = { state: 'queued', step: null, progress: null };
  const RETRYING = { state: 'retrying', step: null, progress: null };

  it.each<[string, string, Job, unknown]>([
    ['waits for its turn', 'uploaded', { status: 'queued' }, QUEUED],
    ['prepares the models', 'uploaded', { status: 'running' }, { state: 'running', step: 'preparing', progress: null }],
    ['normalizes the audio', 'processing', { status: 'running' }, { state: 'running', step: 'normalizing', progress: null }],
    ['runs a stage', 'processing', { status: 'running', stage: 'stt', progress: 62 }, { state: 'running', step: 'stt', progress: 62 }],
    // requeue는 meeting.status·stage·progress를 그대로 둔다 — 이전 시도의 단계를 진행 중으로 보이면 안 된다.
    ['waits for a retry', 'processing', { status: 'queued', stage: 'stt', progress: 62, retryIn: '5 minutes' }, RETRYING],
    ['is due for a retry', 'processing', { status: 'queued', stage: 'stt', progress: 62, retryIn: '-1 second' }, QUEUED],
    ['finished', 'done', { status: 'done', stage: 'persist', progress: 100 }, null],
    ['failed', 'failed', { status: 'failed', stage: 'stt', progress: 62 }, null],
  ])('process job: %s', async (_name, status, job, expected) => {
    const mid = await addMeeting(status);
    await setCurrent(mid, await addJob(mid, 'process_meeting', job));
    expect(await activity(mid)).toEqual(expected);
  });

  it('recording ignores the live job stage', async () => {
    const mid = await addMeeting('recording');
    await setCurrent(mid, await addJob(mid, 'live_session', { status: 'running', stage: 'capture' }));
    expect(await activity(mid)).toEqual({ state: 'recording', step: null, progress: null });
  });

  it('uploaded without a job is still waiting', async () => {
    expect(await activity(await addMeeting('uploaded'))).toEqual(QUEUED);
  });

  describe('follow-ups after transcription', () => {
    // 워커의 claim 순서(next_attempt_at NULLS FIRST, created_at)와 같아야 다음에 실행될 일을 보인다.
    it.each<[string, { summary: Job; lens: Job; lensFirst?: boolean }, string, string]>([
      ['the summary when it was registered first', { summary: { status: 'queued' }, lens: { status: 'queued' } }, 'queued', 'summary'],
      ['the lens run when it was registered first', { summary: { status: 'queued' }, lens: { status: 'queued' }, lensFirst: true }, 'queued', 'lens'],
      ['a ready lens run over a summary waiting for its retry', { summary: { status: 'queued', retryIn: '5 minutes' }, lens: { status: 'queued' } }, 'queued', 'lens'],
      ['a fresh lens run over a summary due for its retry', { summary: { status: 'queued', retryIn: '-1 second' }, lens: { status: 'queued' } }, 'queued', 'lens'],
      ['the sooner of two retries', { summary: { status: 'queued', retryIn: '5 minutes' }, lens: { status: 'queued', retryIn: '1 minute' } }, 'retrying', 'lens'],
    ])('shows the next job to be claimed: %s', async (_name, { summary, lens, lensFirst }, state, step) => {
      const mid = await addMeeting('done');
      if (lensFirst) await addLens(mid, 'queued', lens);
      await addSummary(mid, 'queued', summary);
      if (!lensFirst) await addLens(mid, 'queued', lens);
      expect(await activity(mid)).toEqual({ state, step, progress: null });
    });

    it('the running one wins over a queued summary', async () => {
      const mid = await addMeeting('done');
      await addSummary(mid, 'queued', { status: 'queued' });
      await addLens(mid, 'running', { status: 'running' });
      expect(await activity(mid)).toEqual({ state: 'running', step: 'lens', progress: null });
    });

    it('a retry is read from the job, because the row stays running', async () => {
      const mid = await addMeeting('done');
      await addSummary(mid, 'running', { status: 'queued', retryIn: '5 minutes' });
      expect(await activity(mid)).toEqual({ state: 'retrying', step: 'summary', progress: null });
    });

    it('is null once both ended, even if one failed', async () => {
      const mid = await addMeeting('done');
      await addSummary(mid, 'done', { status: 'done' });
      await addLens(mid, 'failed', { status: 'failed' });
      expect(await activity(mid)).toBeNull();
    });

    it('ignores rows of an older processing version', async () => {
      const mid = await addMeeting('done', 2);
      await addSummary(mid, 'running', { status: 'running' }, 1);
      await addLens(mid, 'queued', { status: 'queued' }, 1);
      expect(await activity(mid)).toBeNull();
    });
  });
});
