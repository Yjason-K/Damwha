import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { CAPABILITIES } from '../src/system/capabilities';
import { startTestDb, StartedTestDb } from './db';

describe('manual lens extraction', () => {
  let db: StartedTestDb;
  let app: INestApplication;

  beforeAll(async () => {
    db = await startTestDb();
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CAPABILITIES)
      .useValue({
        platform: 'darwin', arch: 'arm64', chip: 'test', memory_gb: 32,
        gpu_eligible: true, recommended_preset: 'standard',
      })
      .compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });

  afterEach(async () => { await db.reset(); });
  afterAll(async () => { await app?.close(); await db?.stop(); });

  const activeRunCount = async (meetingId: string, processingVersion: number) => Number((await db.pool.query(
    `SELECT count(*) FROM lens_extraction_run
     WHERE meeting_id=$1 AND processing_version=$2 AND status IN ('queued', 'running')`,
    [meetingId, processingVersion],
  )).rows[0].count);

  const createMeeting = async (status = 'done') => (await db.pool.query(
    `INSERT INTO meeting(audio_key,status) VALUES('audio',$1) RETURNING id`, [status],
  )).rows[0].id as string;

  it('reuses the active run for duplicate requests', async () => {
    const meetingId = await createMeeting();
    const first = await request(app.getHttpServer())
      .post(`/meetings/${meetingId}/lenses/extract`).expect(202);
    const second = await request(app.getHttpServer())
      .post(`/meetings/${meetingId}/lenses/extract`).expect(202);

    expect(second.body).toEqual(first.body);
    expect(first.body).toMatchObject({
      run_id: expect.stringMatching(/^ler_[1-9][0-9]*$/),
      job_id: expect.stringMatching(/^job_[1-9][0-9]*$/),
      status: 'queued', processing_version: 0,
    });
    expect(await activeRunCount(meetingId, 0)).toBe(1);
    const { rows: [job] } = await db.pool.query('SELECT * FROM job WHERE id=$1', [first.body.job_id]);
    expect(job).toMatchObject({ type: 'extract_lenses', meeting_id: meetingId, status: 'queued' });
    expect(job.payload).toMatchObject({
      schema_version: 2, meeting_id: meetingId, processing_version: 0,
      extraction_run_id: first.body.run_id, model: 'mlx-community/Qwen3.5-4B-8bit',
      output_language: 'transcript',
    });
  });

  it('재추출은 현재 설정의 요약 언어를 output_language로 싣는다', async () => {
    const meetingId = await createMeeting();
    await request(app.getHttpServer())
      .put('/settings/processing')
      .send({ preset: 'light', language: 'ko', summary_language: 'ko' }).expect(200);
    const res = await request(app.getHttpServer())
      .post(`/meetings/${meetingId}/lenses/extract`).expect(202);
    const { rows: [job] } = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.job_id]);
    expect(job.payload).toMatchObject({ schema_version: 2, output_language: 'ko' });
  });

  it('cancel fails the active run and its job with a cancelled error', async () => {
    const meetingId = await createMeeting();
    const first = await request(app.getHttpServer())
      .post(`/meetings/${meetingId}/lenses/extract`).expect(202);

    const res = await request(app.getHttpServer())
      .post(`/meetings/${meetingId}/lenses/cancel`).expect(200);
    expect(res.body).toEqual({ job_id: first.body.job_id, status: 'failed' });

    const { rows: [job] } = await db.pool.query('SELECT status, error FROM job WHERE id=$1', [first.body.job_id]);
    expect(job.status).toBe('failed');
    expect(job.error).toMatchObject({ code: 'cancelled', message: 'cancelled by operator' });

    const { rows: [run] } = await db.pool.query(
      'SELECT status, error, finished_at FROM lens_extraction_run WHERE id=$1', [first.body.run_id],
    );
    expect(run.status).toBe('failed');
    expect(run.error).toMatchObject({ code: 'cancelled' });
    expect(run.finished_at).not.toBeNull();
    expect(await activeRunCount(meetingId, 0)).toBe(0);

    // a new extract request after cancel starts a fresh run
    const again = await request(app.getHttpServer())
      .post(`/meetings/${meetingId}/lenses/extract`).expect(202);
    expect(again.body.run_id).not.toBe(first.body.run_id);
  });

  it('cancel returns 409 without an active run and 404 for an unknown meeting', async () => {
    const meetingId = await createMeeting();
    await request(app.getHttpServer()).post(`/meetings/${meetingId}/lenses/cancel`).expect(409);
    await request(app.getHttpServer()).post('/meetings/mtg_404404/lenses/cancel').expect(404);
  });

  it('rejects a non-done meeting', async () => {
    const meetingId = await createMeeting('processing');
    await request(app.getHttpServer()).post(`/meetings/${meetingId}/lenses/extract`).expect(409);
  });

  it('includes the latest lens extraction result in meeting status', async () => {
    const meetingId = await createMeeting();
    const extraction = await request(app.getHttpServer())
      .post(`/meetings/${meetingId}/lenses/extract`).expect(202);
    await db.pool.query(
      `UPDATE lens_extraction_run
       SET status='failed', error=$2::jsonb, finished_at='2026-07-14T01:02:03Z'
       WHERE id=$1`,
      [extraction.body.run_id, JSON.stringify({ code: 'model_error' })],
    );

    const status = await request(app.getHttpServer()).get(`/meetings/${meetingId}/status`).expect(200);
    expect(status.body).toMatchObject({
      status: 'done', lens_extraction: {
        status: 'failed', model: 'mlx-community/Qwen3.5-4B-8bit', error: { code: 'model_error' },
        finished_at: expect.any(String),
      },
    });
  });
});
