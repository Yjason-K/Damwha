import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as os from 'os';
import * as fs from 'fs';
import { startTestDb, StartedTestDb } from './db';
import { AppModule } from '../src/app.module';
import { UPLOAD_TEMP_PREFIX } from '../src/storage/upload-options';
import { CAPABILITIES } from '../src/system/capabilities';

describe('meetings', () => {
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

  it('POST /meetings stores file, creates meeting + queued job + current_job_id', async () => {
    const res = await request(srv())
      .post('/meetings')
      .field('title', '기획회의')
      .attach('audio', Buffer.from('fake-audio'), { filename: 'rec.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('uploaded');
    expect(res.body.title).toBe('기획회의');
    expect(res.body.id).toMatch(/^mtg_[1-9][0-9]*$/);
    expect(res.body.audio_key).toMatch(/^meetings\/mtg_[1-9][0-9]*\/original\.m4a$/);
    expect(res.body.current_job_id).toMatch(/^job_[1-9][0-9]*$/);

    const job = await db.pool.query('SELECT * FROM job WHERE id=$1', [res.body.current_job_id]);
    expect(job.rows[0].type).toBe('process_meeting');
    expect(job.rows[0].status).toBe('queued');
    expect(job.rows[0].payload.audio_key).toBe(res.body.audio_key);
    expect(job.rows[0].payload.processing_version).toBe(0);
  });

  it('POST /meetings without recorded_at records the upload time', async () => {
    const before = Date.now();
    const res = await request(srv())
      .post('/meetings')
      .attach('audio', Buffer.from('fake-audio'), { filename: 'rec.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(201);
    expect(res.body.recorded_at).not.toBeNull();
    const recorded = new Date(res.body.recorded_at).getTime();
    expect(recorded).toBeGreaterThanOrEqual(before - 1000);
    expect(recorded).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('POST /meetings keeps an explicit recorded_at', async () => {
    const res = await request(srv())
      .post('/meetings')
      .field('recorded_at', '2026-07-03T09:00:00Z')
      .attach('audio', Buffer.from('fake-audio'), { filename: 'rec.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(201);
    expect(new Date(res.body.recorded_at).toISOString()).toBe('2026-07-03T09:00:00.000Z');
  });

  it('POST /meetings → 400 for a non-ISO recorded_at and stores nothing', async () => {
    const res = await request(srv())
      .post('/meetings')
      .field('recorded_at', 'not-a-date')
      .attach('audio', Buffer.from('fake-audio'), { filename: 'rec.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(400);
    const rows = await db.pool.query('SELECT count(*)::int AS n FROM meeting');
    expect(rows.rows[0].n).toBe(0);
  });

  it('POST /meetings → 400 for a recorded_at that is not on the calendar (이슈 116)', async () => {
    const res = await request(srv())
      .post('/meetings')
      .field('recorded_at', '2026-02-31')
      .attach('audio', Buffer.from('fake-audio'), { filename: 'rec.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(400);
    const rows = await db.pool.query('SELECT count(*)::int AS n FROM meeting');
    expect(rows.rows[0].n).toBe(0);
  });

  it('POST /meetings treats an empty recorded_at as unset', async () => {
    // multipart 필드는 비워도 ''로 도착한다 — 정규화하지 않으면 ''::timestamptz가 500이다.
    const res = await request(srv())
      .post('/meetings')
      .field('recorded_at', '')
      .attach('audio', Buffer.from('fake-audio'), { filename: 'rec.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(201);
    expect(res.body.recorded_at).not.toBeNull();
  });

  it('POST /meetings preserves a Korean original filename (no mojibake)', async () => {
    // Browsers send the filename as raw UTF-8 bytes in the Content-Disposition
    // header; busboy then decodes them as latin1, producing mojibake. form-data
    // writes the header as UTF-8, so passing the plain Korean name reproduces
    // exactly the bytes a browser puts on the wire.
    const koreanName = '회의록.m4a';
    const res = await request(srv())
      .post('/meetings')
      .attach('audio', Buffer.from('fake-audio'), { filename: koreanName, contentType: 'audio/mp4' });
    expect(res.status).toBe(201);
    expect(res.body.original_filename).toBe(koreanName);

    const row = await db.pool.query('SELECT original_filename FROM meeting WHERE id=$1', [res.body.id]);
    expect(row.rows[0].original_filename).toBe(koreanName);
  });

  it('POST /meetings without a title uses the filename without its extension', async () => {
    const upload = async (filename: string, title?: string) => {
      const req = request(srv()).post('/meetings');
      if (title !== undefined) req.field('title', title);
      const res = await req.attach('audio', Buffer.from('fake-audio'), { filename, contentType: 'audio/mp4' });
      expect(res.status).toBe(201);
      return res.body.title;
    };
    // macOS는 한글 파일명을 자모로 푼 NFD로 보낸다. 그대로 두면 제목 검색(NFC 입력)에 걸리지 않는다.
    expect(await upload('주간 회의.2차.m4a'.normalize('NFD'))).toBe('주간 회의.2차');
    expect(await upload('rec.m4a', '  ')).toBe('rec');
    expect(await upload('rec.m4a', '기획회의')).toBe('기획회의');
  });

  it('POST /meetings rejects non-audio mime', async () => {
    const res = await request(srv())
      .post('/meetings')
      .attach('audio', Buffer.from('x'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(res.status).toBe(400);
  });

  it('GET /meetings/:id returns meeting with ordered utterances', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(
      `INSERT INTO utterance(meeting_id,speaker_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES ($1,NULL,'SPEAKER_00',1000,2000,'두번째','ok',1,0),
              ($1,NULL,'SPEAKER_00',0,900,'첫번째','ok',0,0)`,
      [mid],
    );
    const res = await request(srv()).get(`/meetings/${mid}`);
    expect(res.status).toBe(200);
    expect(res.body.utterances.map((u: any) => u.text)).toEqual(['첫번째', '두번째']);
  });

  it('GET /meetings/:id returns only utterances from the current processing version', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(`UPDATE meeting SET processing_version=1 WHERE id=$1`, [mid]);
    await db.pool.query(
      `INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES ($1,'SPEAKER_00',0,900,'이전 결과','ok',0,0),
              ($1,'SPEAKER_00',0,900,'새 결과','ok',0,1)`,
      [mid],
    );

    const res = await request(srv()).get(`/meetings/${mid}`);
    expect(res.status).toBe(200);
    expect(res.body.utterances.map((u: any) => u.text)).toEqual(['새 결과']);
  });

  it('GET /meetings/:id → 404 for unknown id', async () => {
    const res = await request(srv()).get('/meetings/99999999-9999-9999-9999-999999999999');
    expect(res.status).toBe(404);
  });

  it('GET /meetings/:id/status reflects job stage/progress', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(
      `UPDATE job SET status='running', stage='stt', progress=60 WHERE id=$1`,
      [created.body.current_job_id],
    );
    const res = await request(srv()).get(`/meetings/${mid}/status`);
    expect(res.body).toMatchObject({ status: 'uploaded', stage: 'stt', progress: 60 });
  });

  it('GET /meetings/:id/status exposes latest index_meeting job as search_index', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(`UPDATE meeting SET status='done' WHERE id=$1`, [mid]);

    // 색인 job이 아직 없으면 null
    let res = await request(srv()).get(`/meetings/${mid}/status`);
    expect(res.body.search_index).toBeNull();

    // 실패한 색인 job → status/error 노출
    await db.pool.query(
      `INSERT INTO job(type, meeting_id, payload, status, error)
       VALUES('index_meeting', $1, '{"processing_version":0}', 'failed', '{"code":"uncategorized","message":"boom"}')`,
      [mid],
    );
    res = await request(srv()).get(`/meetings/${mid}/status`);
    expect(res.body.search_index).toMatchObject({
      status: 'failed',
      error: { message: 'boom' },
    });

    // 재색인으로 더 새로운 job이 생기면 최신 것이 이긴다
    await db.pool.query(
      `INSERT INTO job(type, meeting_id, payload, status, created_at)
       VALUES('index_meeting', $1, '{"processing_version":0}', 'queued', now() + interval '1 second')`,
      [mid],
    );
    res = await request(srv()).get(`/meetings/${mid}/status`);
    expect(res.body.search_index).toMatchObject({ status: 'queued' });
    expect(res.body.search_index.error ?? null).toBeNull();
  });

  it('GET /meetings/:id/status scopes lens_extraction and search_index to the current processing_version (이슈 118)', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    // v0에서 렌즈 실행과 색인이 실패한 뒤 재처리로 v1이 됐다 — v1의 실행·job은 아직 없다.
    await db.pool.query(
      `INSERT INTO lens_extraction_run(meeting_id, processing_version, status, model, error)
       VALUES($1, 0, 'failed', 'qwen', '{"code":"uncategorized","message":"old"}')`, [mid],
    );
    await db.pool.query(
      `INSERT INTO job(type, meeting_id, payload, status, error)
       VALUES('index_meeting', $1, '{"processing_version":0}', 'failed', '{"code":"uncategorized","message":"old"}')`, [mid],
    );
    // 페이로드가 깨진 행이 있어도 상태 응답 전체가 실패하지 않는다.
    await db.pool.query(
      `INSERT INTO job(type, meeting_id, payload, status) VALUES('index_meeting', $1, '{"processing_version":"x"}', 'failed')`, [mid],
    );
    await db.pool.query(`UPDATE meeting SET processing_version=1 WHERE id=$1`, [mid]);

    let res = await request(srv()).get(`/meetings/${mid}/status`);
    expect(res.status).toBe(200);
    expect(res.body.lens_extraction).toBeNull();
    expect(res.body.search_index).toBeNull();

    // 현재 버전 안에서는 가장 최근 것이 이긴다.
    await db.pool.query(
      `INSERT INTO lens_extraction_run(meeting_id, processing_version, status, model, created_at)
       VALUES($1, 1, 'failed', 'qwen', now() + interval '1 second'), ($1, 1, 'running', 'qwen', now() + interval '2 second')`, [mid],
    );
    await db.pool.query(
      `INSERT INTO job(type, meeting_id, payload, status, created_at)
       VALUES('index_meeting', $1, '{"processing_version":1}', 'failed', now() + interval '1 second'),
             ('index_meeting', $1, '{"processing_version":1}', 'queued', now() + interval '2 second')`, [mid],
    );
    res = await request(srv()).get(`/meetings/${mid}/status`);
    expect(res.body.lens_extraction).toMatchObject({ status: 'running' });
    expect(res.body.search_index).toMatchObject({ status: 'queued' });
  });

  it('POST /meetings forwards speakers bounds into the job payload', async () => {
    const created = await request(srv()).post('/meetings')
      .field('speakers', JSON.stringify({ min: 2, max: 4 }))
      .attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    expect(created.status).toBe(201);
    const job = await db.pool.query('SELECT payload FROM job WHERE meeting_id=$1', [created.body.id]);
    expect(job.rows[0].payload.models.diarization).toMatchObject({ min_speakers: 2, max_speakers: 4 });
  });

  it('POST /meetings rejects malformed speakers without creating a meeting', async () => {
    const before = (await db.pool.query('SELECT count(*)::int AS c FROM meeting')).rows[0].c;
    for (const bad of ['not-json', JSON.stringify({ min: 5, max: 2 }), JSON.stringify({})]) {
      const res = await request(srv()).post('/meetings')
        .field('speakers', bad)
        .attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
      expect(res.status).toBe(400);
    }
    expect((await db.pool.query('SELECT count(*)::int AS c FROM meeting')).rows[0].c).toBe(before);
  });

  it('POST /meetings/:id/reprocess forwards speakers bounds and rejects bad ones', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query("UPDATE meeting SET status='done' WHERE id=$1", [mid]);
    expect((await request(srv()).post(`/meetings/${mid}/reprocess`).send({ speakers: { min: 0 } })).status).toBe(400);
    const res = await request(srv()).post(`/meetings/${mid}/reprocess`).send({ speakers: { max: 3 } });
    expect(res.status).toBe(202);
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.job_id]);
    expect(job.rows[0].payload.models.diarization).toMatchObject({ min_speakers: null, max_speakers: 3 });
  });

  it('POST /meetings/:id/reprocess bumps version + enqueues new job (done only)', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    // not allowed while uploaded
    expect((await request(srv()).post(`/meetings/${mid}/reprocess`)).status).toBe(409);
    await db.pool.query(`UPDATE meeting SET status='done' WHERE id=$1`, [mid]);
    const res = await request(srv()).post(`/meetings/${mid}/reprocess`);
    expect(res.status).toBe(202);
    const mt = await db.pool.query('SELECT processing_version, current_job_id, status FROM meeting WHERE id=$1', [mid]);
    expect(mt.rows[0].processing_version).toBe(1);
    expect(mt.rows[0].status).toBe('uploaded');
    const job = await db.pool.query('SELECT payload, status FROM job WHERE id=$1', [mt.rows[0].current_job_id]);
    expect(job.rows[0].payload.processing_version).toBe(1);
    expect(job.rows[0].payload.reprocess).toBe(true);
  });

  it('POST /meetings/:id/cancel fails the running job and marks the meeting failed(cancelled)', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    const jid = created.body.current_job_id;
    // simulate a worker mid-flight
    await db.pool.query(`UPDATE job SET status='running', locked_by='w1', locked_at=now(), stage='stt', progress=75 WHERE id=$1`, [jid]);
    await db.pool.query(`UPDATE meeting SET status='processing' WHERE id=$1`, [mid]);

    const res = await request(srv()).post(`/meetings/${mid}/cancel`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ meeting_id: mid, job_id: jid, status: 'failed' });

    const job = await db.pool.query('SELECT status, error FROM job WHERE id=$1', [jid]);
    expect(job.rows[0].status).toBe('failed');
    expect(job.rows[0].error.code).toBe('cancelled');
    expect(job.rows[0].error.stage).toBe('stt');
    const mt = await db.pool.query('SELECT status, error FROM meeting WHERE id=$1', [mid]);
    expect(mt.rows[0].status).toBe('failed');
    expect(mt.rows[0].error.code).toBe('cancelled');
    // a cancelled meeting can be reprocessed like any failed one
    expect((await request(srv()).post(`/meetings/${mid}/reprocess`)).status).toBe(202);
  });

  it('POST /meetings/:id/cancel also cancels a still-queued job', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const res = await request(srv()).post(`/meetings/${created.body.id}/cancel`);
    expect(res.status).toBe(200);
    const job = await db.pool.query('SELECT status, error FROM job WHERE id=$1', [created.body.current_job_id]);
    expect(job.rows[0].status).toBe('failed');
    expect(job.rows[0].error.code).toBe('cancelled');
    expect(job.rows[0].error.stage).toBeNull();
  });

  it('POST /meetings/:id/cancel is 409 when nothing is in flight, 404 when unknown', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(`UPDATE job SET status='done' WHERE id=$1`, [created.body.current_job_id]);
    await db.pool.query(`UPDATE meeting SET status='done' WHERE id=$1`, [mid]);
    expect((await request(srv()).post(`/meetings/${mid}/cancel`)).status).toBe(409);
    expect((await request(srv()).post(`/meetings/mtg_999/cancel`)).status).toBe(404);
  });

  it('cancel locks the job before the meeting (job → meeting order)', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    const jid = created.body.current_job_id;
    // simulate a worker mid-flight
    await db.pool.query(`UPDATE job SET status='running', locked_by='w1', locked_at=now(), stage='stt', progress=75 WHERE id=$1`, [jid]);
    await db.pool.query(`UPDATE meeting SET status='processing' WHERE id=$1`, [mid]);

    // 다른 커넥션이 job 행을 먼저 잠근 채 붙들고 있으면, cancel은 meeting이 아니라
    // job에서 막혀야 한다. meeting을 먼저 잠그는 구현이면 cancel이 meeting 락을 쥔 채
    // job을 기다려 교차 deadlock의 재료가 된다.
    const holder = await db.pool.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('SELECT 1 FROM job WHERE id=$1 FOR UPDATE', [jid]);

      // supertest doesn't send the request until .end()/.then() is invoked, so
      // fire it explicitly here (via a wrapped promise we await later) instead
      // of leaving the request unsent until the trailing await — that would run
      // the whole request AFTER the ROLLBACK below and test nothing.
      const cancelDone = new Promise<{ err: unknown; res: request.Response }>((resolve) => {
        request(srv()).post(`/meetings/${mid}/cancel`).send()
          .end((err, res) => resolve({ err, res }));
      });
      // 고정 대기(200ms)로는 이 테스트가 조용히 공허해진다 — 느린 머신에서 요청이
      // 락에 닿기 전에 probe가 돌면 meeting은 당연히 'free'이고, 잠금 순서가 뒤집힌
      // 구현에서도 통과한다. 실제로 막혔음을 관측한 뒤에만 probe한다.
      const deadline = Date.now() + 5000;
      for (;;) {
        const { rows } = await db.pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`);
        if (rows[0].n > 0) break;
        if (Date.now() > deadline) throw new Error('cancel never blocked on a lock');
        await new Promise((r) => setTimeout(r, 20));
      }

      // cancel이 job에서 막혀 있는 동안 meeting 행은 여전히 잠기지 않아야 한다.
      const probe = await db.pool.query(
        `SELECT 1 FROM meeting WHERE id=$1 FOR UPDATE NOWAIT`, [mid],
      ).then(() => 'free').catch(() => 'locked');
      expect(probe).toBe('free');

      await holder.query('ROLLBACK');
      const { err, res } = await cancelDone;
      if (err) throw err;
      expect(res.status).toBe(200);
    } finally { holder.release(); }
  });

  it('POST /meetings — payload가 v6이고 전역 설정(프리셋)을 따른다', async () => {
    await request(srv()).put('/settings/processing')
      .send({ preset: 'light', language: 'ko', summary_language: 'transcript' });
    const res = await request(srv()).post('/meetings')
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.current_job_id]);
    expect(job.rows[0].payload.schema_version).toBe(6);
    expect(job.rows[0].payload.models.whisper_model).toBe('small');
    expect(job.rows[0].payload.models.preset).toBe('light');
    expect(job.rows[0].payload.models.summary_model).toBe('mlx-community/Qwen3.5-4B-8bit');
    // Both tiers are stamped so a replay of this job cannot silently pick up a
    // different worker default (same reason v3 pinned summary_model).
    expect(job.rows[0].payload.identify.threshold).toBeGreaterThan(
      job.rows[0].payload.identify.suggest_threshold,
    );
  });

  it('POST /meetings — followups 기본값은 둘 다 실행(=미루지 않음)', async () => {
    const res = await request(srv()).post('/meetings')
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.current_job_id]);
    expect(job.rows[0].payload.followups).toEqual({ lens: true, summary: true });
  });

  it('POST /meetings — defer_lens/defer_summary가 followups를 끈다', async () => {
    const res = await request(srv()).post('/meetings')
      .field('defer_lens', 'true')
      .field('defer_summary', 'true')
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(201);
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.current_job_id]);
    expect(job.rows[0].payload.followups).toEqual({ lens: false, summary: false });
  });

  it('POST /meetings — 한쪽만 미루면 나머지는 그대로 실행된다', async () => {
    const res = await request(srv()).post('/meetings')
      .field('defer_summary', 'true')
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.current_job_id]);
    expect(job.rows[0].payload.followups).toEqual({ lens: true, summary: false });
  });

  it('POST /meetings — defer_lens가 boolean 문자열이 아니면 400 + 회의 미생성', async () => {
    const res = await request(srv()).post('/meetings')
      .field('defer_lens', 'yes')
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(400);
    const meetings = await db.pool.query('SELECT count(*)::int AS n FROM meeting');
    expect(meetings.rows[0].n).toBe(0);
  });

  it('POST /meetings/:id/reprocess — 후속은 항상 실행된다 (미루기 옵션 없음)', async () => {
    const created = await request(srv()).post('/meetings')
      .field('defer_lens', 'true')
      .field('defer_summary', 'true')
      .attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(`UPDATE meeting SET status='done' WHERE id=$1`, [mid]);
    const res = await request(srv()).post(`/meetings/${mid}/reprocess`).send({});
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.job_id]);
    expect(job.rows[0].payload.followups).toEqual({ lens: true, summary: true });
  });

  it('POST /meetings — processing 오버라이드(JSON 문자열)가 payload에 반영 + custom 전환', async () => {
    const res = await request(srv()).post('/meetings')
      .field('processing', JSON.stringify({ devices: { stt: 'cpu' } }))
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(201);
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.current_job_id]);
    expect(job.rows[0].payload.models.devices.stt).toBe('cpu');
    expect(job.rows[0].payload.models.preset).toBe('custom');
  });

  it('POST /meetings — 잘못된 processing → 400 + storage에 파일 미저장 (spec §5)', async () => {
    const res = await request(srv()).post('/meetings')
      .field('processing', '{"nope":1}')
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' });
    expect(res.status).toBe(400);
    const meetings = await db.pool.query('SELECT count(*)::int AS n FROM meeting');
    expect(meetings.rows[0].n).toBe(0);
  });

  it('POST /meetings — 잘못된 processing이면 multer의 임시 파일도 지운다', async () => {
    // 요청 중에 새로 생긴 임시 파일만 본다 — tmp에는 다른 프로세스의 업로드가 남아 있을 수 있다
    const temps = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(UPLOAD_TEMP_PREFIX));
    const before = new Set(temps());
    await request(srv()).post('/meetings')
      .field('processing', '{"nope":1}')
      .attach('audio', Buffer.from('a'), { filename: 'a.m4a', contentType: 'audio/mp4' })
      .expect(400);
    expect(temps().filter((f) => !before.has(f))).toEqual([]);
  });

  it('POST /meetings/:id/reprocess — body.processing 반영', async () => {
    const created = await request(srv()).post('/meetings')
      .attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(`UPDATE meeting SET status='done' WHERE id=$1`, [mid]);
    const res = await request(srv()).post(`/meetings/${mid}/reprocess`)
      .send({ processing: { preset: 'quality' } });
    expect(res.status).toBe(202);
    const job = await db.pool.query('SELECT payload FROM job WHERE id=$1', [res.body.job_id]);
    expect(job.rows[0].payload.models.whisper_model).toBe('large-v3');
    expect(job.rows[0].payload.models.preset).toBe('quality');
  });

  it('POST /meetings/:id/reindex enqueues an index_meeting job', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await db.pool.query(`UPDATE meeting SET status='done', processing_version=2 WHERE id=$1`, [mid]);
    const res = await request(srv()).post(`/meetings/${mid}/reindex`);
    expect(res.status).toBe(202);
    const job = await db.pool.query(
      `SELECT type, payload FROM job WHERE meeting_id=$1 AND type='index_meeting'`, [mid],
    );
    expect(job.rowCount).toBe(1);
    expect(job.rows[0].payload.processing_version).toBe(2);
    expect(job.rows[0].payload.search_embedding.model).toBe('BAAI/bge-m3');
  });

  it('POST /meetings/:id/reindex → 404 for unknown meeting', async () => {
    const res = await request(srv()).post('/meetings/99999999-9999-9999-9999-999999999999/reindex');
    expect(res.status).toBe(404);
  });

  it('PUT /meetings/:id/favorite sets is_favorite, reflected in get + list', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    expect(created.body.is_favorite).toBe(false); // 기본값 false

    const put = await request(srv()).put(`/meetings/${mid}/favorite`);
    expect(put.status).toBe(200);
    expect(put.body.is_favorite).toBe(true);

    expect((await request(srv()).get(`/meetings/${mid}`)).body.is_favorite).toBe(true);
    const list = await request(srv()).get('/meetings');
    expect(list.body.find((m: any) => m.id === mid).is_favorite).toBe(true);
  });

  it('DELETE /meetings/:id/favorite clears is_favorite', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    await request(srv()).put(`/meetings/${mid}/favorite`);
    const del = await request(srv()).delete(`/meetings/${mid}/favorite`);
    expect(del.status).toBe(200);
    expect(del.body.is_favorite).toBe(false);
    expect((await request(srv()).get(`/meetings/${mid}`)).body.is_favorite).toBe(false);
  });

  it('favorite PUT/DELETE are idempotent', async () => {
    const created = await request(srv()).post('/meetings').attach('audio', Buffer.from('a'), { filename: 'a.wav', contentType: 'audio/wav' });
    const mid = created.body.id;
    expect((await request(srv()).put(`/meetings/${mid}/favorite`)).body.is_favorite).toBe(true);
    expect((await request(srv()).put(`/meetings/${mid}/favorite`)).body.is_favorite).toBe(true); // PUT 2회
    expect((await request(srv()).delete(`/meetings/${mid}/favorite`)).body.is_favorite).toBe(false);
    expect((await request(srv()).delete(`/meetings/${mid}/favorite`)).body.is_favorite).toBe(false); // 미설정 DELETE
  });

  it('favorite PUT/DELETE → 404 for unknown meeting', async () => {
    const unknown = 'mtg_999999';
    expect((await request(srv()).put(`/meetings/${unknown}/favorite`)).status).toBe(404);
    expect((await request(srv()).delete(`/meetings/${unknown}/favorite`)).status).toBe(404);
  });

  it('favorite PUT/DELETE → 404 for malformed id', async () => {
    // ParseUUIDPipe 제거: 형식 검증 없음 → 존재하지 않는 id는 404 (400 아님)
    expect((await request(srv()).put('/meetings/not-an-id/favorite')).status).toBe(404);
    expect((await request(srv()).delete('/meetings/not-an-id/favorite')).status).toBe(404);
  });

  it('POST /meetings/reindex-missing enqueues only meetings with a missing-embedding indexable utterance', async () => {
    const zeros = '[' + Array(1024).fill(0).join(',') + ']';
    const mk = async () =>
      (await db.pool.query(`INSERT INTO meeting(audio_key,status,processing_version) VALUES('k','done',0) RETURNING id`)).rows[0].id;
    const utt = async (m: string, text: string | null, status: string) =>
      (await db.pool.query(
        `INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
         VALUES($1,'S',0,1,$2,$3,0,0) RETURNING id`, [m, text, status],
      )).rows[0].id;

    // A: ok+text utterance, no embedding → MUST enqueue
    const a = await mk(); await utt(a, '안녕', 'ok');
    // B: ok+text utterance WITH current-model embedding → fully indexed, skip
    const b = await mk(); const ub = await utt(b, 'hi', 'ok');
    await db.pool.query(`INSERT INTO utterance_embedding(utterance_id,embedding,model,dimension,processing_version) VALUES($1,$2::vector,'BAAI/bge-m3',1024,0)`, [ub, zeros]);
    // C: only silence/text-NULL utterance → no indexable target, skip (무한루프 방지)
    const c = await mk(); await utt(c, null, 'silence');
    // D: missing embedding BUT in-flight index job exists → skip
    const d = await mk(); await utt(d, 'x', 'ok');
    await db.pool.query(`INSERT INTO job(type,meeting_id,payload,status) VALUES('index_meeting',$1,'{"processing_version":0}'::jsonb,'queued')`, [d]);

    const res = await request(srv()).post('/meetings/reindex-missing');
    expect(res.status).toBe(202);
    expect(res.body.enqueued).toBe(1); // only A

    const enq = (await db.pool.query(
      `SELECT meeting_id FROM job WHERE type='index_meeting' AND meeting_id=ANY($1::text[])`, [[a, b, c]],
    )).rows.map((r: any) => r.meeting_id);
    expect(enq).toEqual([a]); // A enqueued; B/C not
  });

  it('POST /meetings/reindex-missing judges only the current processing_version (이슈 160)', async () => {
    const zeros = '[' + Array(1024).fill(0).join(',') + ']';
    const mk = async () =>
      (await db.pool.query(`INSERT INTO meeting(audio_key,status,processing_version) VALUES('k','done',1) RETURNING id`)).rows[0].id;
    const utt = async (m: string, pv: number) =>
      (await db.pool.query(
        `INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
         VALUES($1,'S',0,1,'말',  'ok',0,$2) RETURNING id`, [m, pv],
      )).rows[0].id;
    const embed = (u: string, pv: number) => db.pool.query(
      `INSERT INTO utterance_embedding(utterance_id,embedding,model,dimension,processing_version) VALUES($1,$2::vector,'BAAI/bge-m3',1024,$3)`,
      [u, zeros, pv],
    );

    // E: 재처리로 v1 — v0 발화는 임베딩이 없지만 v1은 다 색인됐다 → 건너뛴다(옛 발화는 worker가 채우지 않는다)
    const e = await mk(); await utt(e, 0); await embed(await utt(e, 1), 1);
    // F: v1 발화 임베딩 누락 + v0 색인 job 진행 중 → 그 job은 stale guard로 버려지므로 v1을 넣는다
    const f = await mk(); await utt(f, 1);
    await db.pool.query(`INSERT INTO job(type,meeting_id,payload,status) VALUES('index_meeting',$1,'{"processing_version":0}'::jsonb,'running')`, [f]);

    const res = await request(srv()).post('/meetings/reindex-missing');
    expect(res.status).toBe(202);
    expect(res.body.enqueued).toBe(1);

    const queued = (await db.pool.query(
      `SELECT meeting_id, payload->>'processing_version' AS pv FROM job
       WHERE type='index_meeting' AND status='queued' AND meeting_id=ANY($1::text[])`, [[e, f]],
    )).rows;
    expect(queued).toEqual([{ meeting_id: f, pv: '1' }]);
  });

  it('GET /meetings/:id includes speaker_name on utterances', async () => {
    const m = await db.pool.query(`INSERT INTO meeting(audio_key,status) VALUES('k','done') RETURNING id`);
    const mid = m.rows[0].id;
    const sp = await db.pool.query(`INSERT INTO speaker(name,enrollment_status) VALUES('홍길동','ready') RETURNING id`);
    await db.pool.query(
      `INSERT INTO utterance(meeting_id,diar_label,speaker_id,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES($1,'S0',$2,0,1000,'안녕','ok',0,0)`,
      [mid, sp.rows[0].id]);
    const res = await request(srv()).get(`/meetings/${mid}`);
    expect(res.status).toBe(200);
    expect(res.body.utterances[0].speaker_name).toBe('홍길동');
    expect(res.body.utterances[0].speaker_status).toBe('ready');
  });

  it('GET /meetings/:id returns clusters (resolved + unresolved) at the current version, ordered by diar_label', async () => {
    const m = await db.pool.query(`INSERT INTO meeting(audio_key,status,processing_version) VALUES('k','done',2) RETURNING id`);
    const mid = m.rows[0].id;
    const sp = await db.pool.query(`INSERT INTO speaker(name,enrollment_status) VALUES('홍길동','ready') RETURNING id`);
    const sid = sp.rows[0].id;
    // resolved cluster (S1) + unresolved cluster (S0) at the current version
    const resolved = await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,processing_version)
       VALUES($1,'SPEAKER_01',$2,2) RETURNING id`, [mid, sid]);
    const unresolved = await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,processing_version)
       VALUES($1,'SPEAKER_00',2) RETURNING id`, [mid]);
    // stale-version cluster must be excluded
    await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,processing_version) VALUES($1,'SPEAKER_09',1)`, [mid]);

    const res = await request(srv()).get(`/meetings/${mid}`);
    expect(res.status).toBe(200);
    expect(res.body.clusters).toEqual([
      { id: unresolved.rows[0].id, diar_label: 'SPEAKER_00', resolved_speaker_id: null, speaker_name: null, speaker_status: null,
        suggested_speaker_id: null, suggested_speaker_name: null, suggested_similarity: null },
      { id: resolved.rows[0].id, diar_label: 'SPEAKER_01', resolved_speaker_id: sid, speaker_name: '홍길동', speaker_status: 'ready',
        suggested_speaker_id: null, suggested_speaker_name: null, suggested_similarity: null },
    ]);
  });

  it('GET /meetings/:id surfaces a cluster\'s pending merge suggestion with its score', async () => {
    const m = await db.pool.query(`INSERT INTO meeting(audio_key,status,processing_version) VALUES('k','done',1) RETURNING id`);
    const mid = m.rows[0].id;
    const own = await db.pool.query(`INSERT INTO speaker(name,enrollment_status) VALUES('Speaker_900','provisional') RETURNING id`);
    const cand = await db.pool.query(`INSERT INTO speaker(name,enrollment_status) VALUES('김철수','ready') RETURNING id`);
    // A banded cluster keeps its own speaker AND carries the candidate it nearly matched.
    await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,
         suggested_speaker_id,suggested_similarity,processing_version)
       VALUES($1,'SPEAKER_00',$2,$3,0.71,1)`,
      [mid, own.rows[0].id, cand.rows[0].id]);

    const res = await request(srv()).get(`/meetings/${mid}`);
    expect(res.status).toBe(200);
    expect(res.body.clusters[0]).toMatchObject({
      resolved_speaker_id: own.rows[0].id,
      suggested_speaker_id: cand.rows[0].id,
      suggested_speaker_name: '김철수',
    });
    expect(res.body.clusters[0].suggested_similarity).toBeCloseTo(0.71, 2);
  });

  it('GET /meetings/:id returns null speaker_name for unattributed utterances', async () => {
    const m = await db.pool.query(`INSERT INTO meeting(audio_key,status) VALUES('k','done') RETURNING id`);
    const mid = m.rows[0].id;
    await db.pool.query(
      `INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES($1,'S0',0,1000,'...','ok',0,0)`, [mid]); // no speaker_id → unattributed
    const res = await request(srv()).get(`/meetings/${mid}`);
    expect(res.status).toBe(200);
    expect(res.body.utterances[0].speaker_id).toBeNull();
    expect(res.body.utterances[0].speaker_name).toBeNull();
    expect(res.body.utterances[0].speaker_status).toBeNull();
  });
});
