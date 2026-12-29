import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { startTestDb, StartedTestDb } from './db';
import { AppModule } from '../src/app.module';
import { CAPABILITIES } from '../src/system/capabilities';

describe('GET /meetings/:id/status stages', () => {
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

  const srv = () => app.getHttpServer();
  const mk = async (status: string, version = 1) =>
    (await db.pool.query(
      `INSERT INTO meeting(audio_key,status,processing_version) VALUES('k',$1,$2) RETURNING id`, [status, version],
    )).rows[0].id as string;
  const mkSummary = (mid: string, status: string, version: number) =>
    db.pool.query(
      `INSERT INTO meeting_summary(meeting_id,processing_version,model,status) VALUES($1,$2,'m',$3)`, [mid, version, status],
    );
  const mkRun = (mid: string, status: string, version: number) =>
    db.pool.query(
      `INSERT INTO lens_extraction_run(meeting_id,processing_version,status) VALUES($1,$2,$3)`, [mid, version, status],
    );
  const stages = async (mid: string) =>
    (await request(srv()).get(`/meetings/${mid}/status`).expect(200)).body.stages;

  it('process running -> summary pending, lens pending', async () => {
    const mid = await mk('processing');
    expect(await stages(mid)).toEqual({ process: 'running', summary: 'pending', lens: 'pending' });
  });

  it('stage is skipped when followup deferred', async () => {
    const mid = await mk('done');
    expect(await stages(mid)).toEqual({ process: 'done', summary: 'skipped', lens: 'skipped' });
  });

  it('failed process with no follow-up rows -> skipped', async () => {
    const mid = await mk('failed');
    expect(await stages(mid)).toEqual({ process: 'failed', summary: 'skipped', lens: 'skipped' });
  });

  it('summary row done -> done', async () => {
    const mid = await mk('done');
    await mkSummary(mid, 'done', 1);
    expect(await stages(mid)).toEqual({ process: 'done', summary: 'done', lens: 'skipped' });
  });

  it('lens run of older processing_version is ignored', async () => {
    const mid = await mk('done', 2);
    await mkRun(mid, 'done', 1);
    await mkSummary(mid, 'done', 1);
    expect(await stages(mid)).toEqual({ process: 'done', summary: 'skipped', lens: 'skipped' });
  });

  describe('startup_phase', () => {
    const statusWithJob = async (
      meetingStatus: string, job: { type?: string; status: string; stage?: string },
    ) => {
      const mid = await mk(meetingStatus);
      const { rows } = await db.pool.query(
        `INSERT INTO job(type,meeting_id,payload,status,stage) VALUES($1,$2,'{}',$3,$4) RETURNING id`,
        [job.type ?? 'process_meeting', mid, job.status, job.stage ?? null],
      );
      await db.pool.query('UPDATE meeting SET current_job_id=$1 WHERE id=$2', [rows[0].id, mid]);
      return (await request(srv()).get(`/meetings/${mid}/status`).expect(200)).body;
    };

    it.each([
      ['queued job is still waiting', 'uploaded', { status: 'queued' }, null],
      ['running before the meeting is processing', 'uploaded', { status: 'running' }, 'preparing'],
      ['processing without a stage', 'processing', { status: 'running' }, 'normalizing'],
      ['processing with a stage', 'processing', { status: 'running', stage: 'vad' }, null],
      ['queued for a retry', 'processing', { status: 'queued' }, null],
      ['live session', 'recording', { type: 'live_session', status: 'running' }, null],
    ])('%s', async (_name, meetingStatus, job, expected) => {
      const body = await statusWithJob(meetingStatus, job);
      expect(body.startup_phase).toBe(expected);
      expect(body.status).toBe(meetingStatus);
      expect(body.stage).toBe('stage' in job ? job.stage : null);
      expect(body.retry).toMatchObject({ failures: 0, interruptions: 0 });
    });

    it('is null without a current job', async () => {
      const mid = await mk('uploaded');
      expect((await request(srv()).get(`/meetings/${mid}/status`).expect(200)).body.startup_phase).toBeNull();
    });
  });

  it('keeps existing status fields', async () => {
    const mid = await mk('done');
    const body = (await request(srv()).get(`/meetings/${mid}/status`).expect(200)).body;
    expect(body).toHaveProperty('status', 'done');
    expect(body).toHaveProperty('lens_extraction');
    expect(body).toHaveProperty('summary');
  });
});
