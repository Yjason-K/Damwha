import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as fs from 'fs';
import * as path from 'path';
import { startTestDb, StartedTestDb } from './db';
import { AppModule } from '../src/app.module';

describe('speakers management (DELETE)', () => {
  let db: StartedTestDb;
  let app: INestApplication;
  let storageRoot: string;

  beforeAll(async () => {
    db = await startTestDb();
    storageRoot = db.storageRoot;
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    await app.listen(0, '127.0.0.1');
  });
  afterEach(async () => { await db.reset(); });
  afterAll(async () => {
    await app?.close();
    await db?.stop();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  const srv = () => app.getHttpServer();
  const speakerDir = (id: string) => path.join(storageRoot, 'speakers', id);

  // Enroll writes the sample file + a queued enroll_speaker job (status 'pending').
  const enroll = async (name: string) =>
    request(srv())
      .post('/speakers')
      .field('name', name)
      .attach('audio', Buffer.from('sample'), { filename: 'voice.wav', contentType: 'audio/wav' });

  it('DELETE /speakers/:id un-references utterances/clusters, cascades voiceprints, removes files, 204', async () => {
    const created = await enroll('홍길동');
    const sid = created.body.id;
    expect(fs.existsSync(speakerDir(sid))).toBe(true);
    // settle the enroll job so it no longer blocks deletion
    await db.pool.query(
      `UPDATE job SET status='done' WHERE id=$1`, [created.body.current_job_id],
    );
    await db.pool.query(`UPDATE speaker SET enrollment_status='ready' WHERE id=$1`, [sid]);

    // references that would otherwise block the DELETE (NO ACTION FKs)
    const m = await db.pool.query(`INSERT INTO meeting(audio_key,status) VALUES('k','done') RETURNING id`);
    const mid = m.rows[0].id;
    const utt = await db.pool.query(
      `INSERT INTO utterance(meeting_id,speaker_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES($1,$2,'S0',0,1000,'안녕','ok',0,0) RETURNING id`,
      [mid, sid],
    );
    const cluster = await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,processing_version)
       VALUES($1,'S0',$2,0) RETURNING id`,
      [mid, sid],
    );
    const vp = '[' + Array(192).fill(0).join(',') + ']';
    await db.pool.query(
      `INSERT INTO voiceprint(speaker_id,embedding,model,dimension) VALUES($1,$2::vector,'m',192)`,
      [sid, vp],
    );
    const lens = await db.pool.query(
      `INSERT INTO lens_item(meeting_id,kind,text,source,user_modified,assignee_speaker_id)
       VALUES($1,'action','문서 작성','user',true,$2) RETURNING id`,
      [mid, sid],
    );

    const res = await request(srv()).delete(`/speakers/${sid}`);
    expect(res.status).toBe(204);
    expect(res.body).toEqual({});

    // speaker gone, voiceprints cascaded
    expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [sid])).rowCount).toBe(0);
    expect((await db.pool.query('SELECT 1 FROM voiceprint WHERE speaker_id=$1', [sid])).rowCount).toBe(0);
    // references un-set, not deleted
    const uRow = await db.pool.query('SELECT speaker_id FROM utterance WHERE id=$1', [utt.rows[0].id]);
    expect(uRow.rowCount).toBe(1);
    expect(uRow.rows[0].speaker_id).toBeNull();
    const cRow = await db.pool.query('SELECT resolved_speaker_id FROM meeting_cluster WHERE id=$1', [cluster.rows[0].id]);
    expect(cRow.rowCount).toBe(1);
    expect(cRow.rows[0].resolved_speaker_id).toBeNull();
    const lensRow = await db.pool.query('SELECT assignee_speaker_id FROM lens_item WHERE id=$1', [lens.rows[0].id]);
    expect(lensRow.rowCount).toBe(1);
    expect(lensRow.rows[0].assignee_speaker_id).toBeNull();
    // on-disk directory removed
    expect(fs.existsSync(speakerDir(sid))).toBe(false);
  });

  it('DELETE /speakers/:id clears a pending merge suggestion pointing at it, score and all', async () => {
    // The FK is ON DELETE SET NULL, which would blank the id and strand the score.
    // The delete path must clear both so no scoreless half-suggestion survives.
    const created = await enroll('제안대상');
    const sid = created.body.id;
    await db.pool.query(`UPDATE job SET status='done' WHERE id=$1`, [created.body.current_job_id]);
    await db.pool.query(`UPDATE speaker SET enrollment_status='ready' WHERE id=$1`, [sid]);

    const m = await db.pool.query(`INSERT INTO meeting(audio_key,status) VALUES('k','done') RETURNING id`);
    const own = await db.pool.query(
      `INSERT INTO speaker(name,enrollment_status) VALUES('Speaker_901','provisional') RETURNING id`);
    const cluster = await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,
         suggested_speaker_id,suggested_similarity,processing_version)
       VALUES($1,'S0',$2,$3,0.66,0) RETURNING id`,
      [m.rows[0].id, own.rows[0].id, sid],
    );

    expect((await request(srv()).delete(`/speakers/${sid}`)).status).toBe(204);

    const row = await db.pool.query(
      'SELECT resolved_speaker_id, suggested_speaker_id, suggested_similarity FROM meeting_cluster WHERE id=$1',
      [cluster.rows[0].id],
    );
    expect(row.rows[0].suggested_speaker_id).toBeNull();
    expect(row.rows[0].suggested_similarity).toBeNull();
    // The cluster and its own speaker are untouched — a suggestion is only a hint.
    expect(row.rows[0].resolved_speaker_id).toBe(own.rows[0].id);
  });

  it('DELETE /speakers/:id → 409 (Korean message) while an enroll job is queued/running', async () => {
    const created = await enroll('진행중화자');
    const sid = created.body.id;
    const jobId = created.body.current_job_id;

    // queued
    const queued = await request(srv()).delete(`/speakers/${sid}`);
    expect(queued.status).toBe(409);
    expect(queued.body.message).toContain('진행 중인 화자 등록');
    expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [sid])).rowCount).toBe(1);

    // running
    await db.pool.query(`UPDATE job SET status='running' WHERE id=$1`, [jobId]);
    const running = await request(srv()).delete(`/speakers/${sid}`);
    expect(running.status).toBe(409);
    expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [sid])).rowCount).toBe(1);

    // once done, deletion is allowed
    await db.pool.query(`UPDATE job SET status='done' WHERE id=$1`, [jobId]);
    expect((await request(srv()).delete(`/speakers/${sid}`)).status).toBe(204);
  });

  it('DELETE /speakers/:id → 409 (Korean message) while a process_meeting job is queued/running', async () => {
    const created = await enroll('처리중대상');
    const sid = created.body.id;
    // settle the enroll job so only the process_meeting guard is under test
    await db.pool.query(`UPDATE job SET status='done' WHERE id=$1`, [created.body.current_job_id]);
    await db.pool.query(`UPDATE speaker SET enrollment_status='ready' WHERE id=$1`, [sid]);

    // an unrelated meeting whose pipeline is in flight (may bind this speaker at persist)
    const m = await db.pool.query(`INSERT INTO meeting(audio_key,status) VALUES('k','processing') RETURNING id`);
    const proc = await db.pool.query(
      `INSERT INTO job(type,meeting_id,payload,status) VALUES('process_meeting',$1,'{}'::jsonb,'queued') RETURNING id`,
      [m.rows[0].id],
    );

    // queued
    const queued = await request(srv()).delete(`/speakers/${sid}`);
    expect(queued.status).toBe(409);
    expect(queued.body.message).toContain('회의 처리가 진행 중');
    expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [sid])).rowCount).toBe(1);

    // running
    await db.pool.query(`UPDATE job SET status='running' WHERE id=$1`, [proc.rows[0].id]);
    expect((await request(srv()).delete(`/speakers/${sid}`)).status).toBe(409);
    expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [sid])).rowCount).toBe(1);

    // once the pipeline finishes, deletion is allowed
    await db.pool.query(`UPDATE job SET status='done' WHERE id=$1`, [proc.rows[0].id]);
    expect((await request(srv()).delete(`/speakers/${sid}`)).status).toBe(204);
  });

  it('GET /speakers hides a provisional speaker nothing references any more', async () => {
    // 재처리는 meeting_cluster를 통째로 갈아끼우지만 utterance는 보존한다(013).
    // 그 사이 아무것도 안 가리키게 된 provisional은 워커의 persist GC가 지울
    // 대상인데, 다음 persist까지는 남아 "말한 적 없는 화자"로 목록에 떴다.
    const orphan = await db.pool.query(
      `INSERT INTO speaker(name, enrollment_status) VALUES('Speaker_099','provisional') RETURNING id`,
    );
    const res = await request(srv()).get('/speakers').expect(200);
    expect(res.body.map((s: { id: string }) => s.id)).not.toContain(orphan.rows[0].id);
  });

  it('GET /speakers keeps a provisional speaker that still has utterances or a cluster', async () => {
    const m = await db.pool.query(
      `INSERT INTO meeting(audio_key,status) VALUES('k','done') RETURNING id`,
    );
    const mid = m.rows[0].id;
    const withUtterance = await db.pool.query(
      `INSERT INTO speaker(name, enrollment_status) VALUES('Speaker_001','provisional') RETURNING id`,
    );
    await db.pool.query(
      `INSERT INTO utterance(meeting_id,speaker_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES($1,$2,'S0',0,1000,'안녕','ok',0,0)`,
      [mid, withUtterance.rows[0].id],
    );
    const withCluster = await db.pool.query(
      `INSERT INTO speaker(name, enrollment_status) VALUES('Speaker_002','provisional') RETURNING id`,
    );
    await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,processing_version)
       VALUES($1,'S1',$2,0)`,
      [mid, withCluster.rows[0].id],
    );
    const suggested = await db.pool.query(
      `INSERT INTO speaker(name, enrollment_status) VALUES('Speaker_003','provisional') RETURNING id`,
    );
    // 미응답 제안도 참조로 친다 — 워커 GC와 같은 규칙
    await db.pool.query(
      `INSERT INTO meeting_cluster(meeting_id,diar_label,suggested_speaker_id,suggested_similarity,processing_version)
       VALUES($1,'S2',$2,0.7,0)`,
      [mid, suggested.rows[0].id],
    );

    const res = await request(srv()).get('/speakers').expect(200);
    const ids = res.body.map((s: { id: string }) => s.id);
    expect(ids).toContain(withUtterance.rows[0].id);
    expect(ids).toContain(withCluster.rows[0].id);
    expect(ids).toContain(suggested.rows[0].id);
  });

  it('GET /speakers keeps an enrolled speaker even with no cluster at all', async () => {
    // 등록 화자는 음성 샘플로 만들어져 클러스터가 없는 게 정상이다
    const ready = await db.pool.query(
      `INSERT INTO speaker(name, enrollment_status) VALUES('김영재','ready') RETURNING id`,
    );
    const pending = await db.pool.query(
      `INSERT INTO speaker(name, enrollment_status) VALUES('대기','pending') RETURNING id`,
    );
    const res = await request(srv()).get('/speakers').expect(200);
    const ids = res.body.map((s: { id: string }) => s.id);
    expect(ids).toContain(ready.rows[0].id);
    expect(ids).toContain(pending.rows[0].id);
  });

  // 미리듣기 샘플 — 목록/단건 응답에 실려 오는 "가장 긴 발화" 좌표.
  const addUtterance = (
    mid: string,
    sid: string,
    o: { start: number; end: number; order: number; status?: string; pv?: number },
  ) => db.pool.query(
    `INSERT INTO utterance(meeting_id,speaker_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
     VALUES($1,$2,'S0',$3,$4,'안녕',$5,$6,$7)`,
    [mid, sid, o.start, o.end, o.status ?? 'ok', o.order, o.pv ?? 0],
  );
  const addMeeting = async (status = 'done') => (await db.pool.query(
    `INSERT INTO meeting(audio_key,status) VALUES('k',$1) RETURNING id`, [status],
  )).rows[0].id as string;
  const addProvisional = async (name: string) => (await db.pool.query(
    `INSERT INTO speaker(name, enrollment_status) VALUES($1,'provisional') RETURNING id`, [name],
  )).rows[0].id as string;
  const findSpeaker = (body: unknown[], id: string) =>
    (body as { id: string }[]).find((s) => s.id === id);

  it('GET /speakers carries the longest playable utterance as the preview sample', async () => {
    const mid = await addMeeting();
    const sid = await addProvisional('Speaker_001');
    await addUtterance(mid, sid, { start: 0, end: 1_000, order: 0 });
    await addUtterance(mid, sid, { start: 4_000, end: 12_000, order: 1 });
    await addUtterance(mid, sid, { start: 20_000, end: 22_000, order: 2 });

    const res = await request(srv()).get('/speakers').expect(200);
    expect(findSpeaker(res.body, sid)).toMatchObject({
      sample_meeting_id: mid, sample_start_ms: 4_000, sample_end_ms: 12_000,
    });
  });

  it('GET /speakers offers no sample when nothing playable is attributed to the speaker', async () => {
    // silence/transcribe_failed 발화는 들려줄 소리가 없다.
    const mid = await addMeeting();
    const unplayable = await addProvisional('Speaker_004');
    await addUtterance(mid, unplayable, { start: 0, end: 9_000, order: 0, status: 'silence' });
    await addUtterance(mid, unplayable, { start: 9_000, end: 18_000, order: 1, status: 'transcribe_failed' });
    // 등록 화자는 회의에 한 번도 안 나왔을 수 있다 — 그래도 목록에는 남는다.
    const neverSpoke = (await db.pool.query(
      `INSERT INTO speaker(name, enrollment_status) VALUES('김영재','ready') RETURNING id`,
    )).rows[0].id as string;

    const res = await request(srv()).get('/speakers').expect(200);
    for (const id of [unplayable, neverSpoke]) {
      expect(findSpeaker(res.body, id)).toMatchObject({
        sample_meeting_id: null, sample_start_ms: null, sample_end_ms: null,
      });
    }
  });

  it('GET /speakers ignores utterances of a meeting that is still processing', async () => {
    // 처리 중 회의의 오디오는 워커가 os.replace로 갈아치운다. 그 파일을 겨눈
    // 미리듣기는 재생 도중 끊기므로, 더 긴 발화라도 후보에서 뺀다.
    const processing = await addMeeting('processing');
    const done = await addMeeting();
    const sid = await addProvisional('Speaker_005');
    await addUtterance(processing, sid, { start: 0, end: 30_000, order: 0 });
    await addUtterance(done, sid, { start: 500, end: 3_500, order: 0 });

    const res = await request(srv()).get('/speakers').expect(200);
    expect(findSpeaker(res.body, sid)).toMatchObject({
      sample_meeting_id: done, sample_start_ms: 500, sample_end_ms: 3_500,
    });
  });

  it('GET /speakers never samples an utterance from before a reprocess', async () => {
    // 옛 버전 발화는 남는다. 새 버전에서 그 구간이 다른 사람으로 바뀌었으면 이 화자의
    // 샘플로 다른 사람 목소리가 나간다 (이슈 217).
    const mid = await addMeeting();
    const kept = await addProvisional('Speaker_007');
    const oldOnly = await addProvisional('Speaker_008');
    await addUtterance(mid, kept, { start: 0, end: 20_000, order: 0 });
    await addUtterance(mid, oldOnly, { start: 20_000, end: 30_000, order: 1 });
    await db.pool.query('UPDATE meeting SET processing_version = 1 WHERE id=$1', [mid]);
    await addUtterance(mid, kept, { start: 40_000, end: 43_000, order: 0, pv: 1 });

    const res = await request(srv()).get('/speakers').expect(200);
    expect(findSpeaker(res.body, kept)).toMatchObject({
      sample_meeting_id: mid, sample_start_ms: 40_000, sample_end_ms: 43_000,
    });
    expect(findSpeaker(res.body, oldOnly)).toMatchObject({
      sample_meeting_id: null, sample_start_ms: null, sample_end_ms: null,
    });
  });

  it('GET /speakers/:id carries the same preview sample as the list', async () => {
    const mid = await addMeeting();
    const sid = await addProvisional('Speaker_006');
    await addUtterance(mid, sid, { start: 2_000, end: 7_000, order: 0 });

    const res = await request(srv()).get(`/speakers/${sid}`).expect(200);
    expect(res.body).toMatchObject({
      sample_meeting_id: mid, sample_start_ms: 2_000, sample_end_ms: 7_000,
    });
  });

  it('DELETE /speakers/:id → 404 for unknown id', async () => {
    const res = await request(srv()).delete('/speakers/spk_999999');
    expect(res.status).toBe(404);
  });

  describe("'나' 지정 (PUT/DELETE /speakers/:id/me)", () => {
    const meIds = async () =>
      (await db.pool.query(`SELECT id FROM speaker WHERE is_me ORDER BY id`)).rows.map((r) => r.id);

    it('PUT moves me from the previous speaker and returns the speaker row', async () => {
      const a = await addProvisional('Speaker_101');
      const b = (await db.pool.query(
        `INSERT INTO speaker(name, enrollment_status) VALUES('김영재','pending') RETURNING id`,
      )).rows[0].id as string;

      const first = await request(srv()).put(`/speakers/${a}/me`).expect(200);
      expect(first.body).toMatchObject({ id: a, is_me: true });
      expect(await meIds()).toEqual([a]);

      const second = await request(srv()).put(`/speakers/${b}/me`).expect(200);
      expect(second.body).toMatchObject({ id: b, is_me: true });
      expect(await meIds()).toEqual([b]);

      // 다시 같은 화자를 지정해도 그대로 한 명
      await request(srv()).put(`/speakers/${b}/me`).expect(200);
      expect(await meIds()).toEqual([b]);

      const list = await request(srv()).get('/speakers').expect(200);
      expect(findSpeaker(list.body, b)).toMatchObject({ is_me: true });
      // a는 참조 없는 provisional이라 목록에서 빠진다 — 단건으로 확인한다
      expect((await request(srv()).get(`/speakers/${a}`).expect(200)).body).toMatchObject({ is_me: false });
    });

    it('DELETE clears me and is idempotent (204 twice)', async () => {
      const a = await addProvisional('Speaker_102');
      await request(srv()).put(`/speakers/${a}/me`).expect(200);

      const res = await request(srv()).delete(`/speakers/${a}/me`);
      expect(res.status).toBe(204);
      expect(res.body).toEqual({});
      expect(await meIds()).toEqual([]);
      await request(srv()).delete(`/speakers/${a}/me`).expect(204);
      expect(await meIds()).toEqual([]);
    });

    it('DELETE on a speaker that is not me leaves the actual me untouched', async () => {
      const me = await addProvisional('Speaker_103');
      const other = await addProvisional('Speaker_104');
      await request(srv()).put(`/speakers/${me}/me`).expect(200);
      await request(srv()).delete(`/speakers/${other}/me`).expect(204);
      expect(await meIds()).toEqual([me]);
    });

    it('PUT/DELETE → 404 for an unknown or malformed id, and PUT keeps the current me', async () => {
      const me = await addProvisional('Speaker_105');
      await request(srv()).put(`/speakers/${me}/me`).expect(200);
      await request(srv()).put('/speakers/spk_999999/me').expect(404);
      await request(srv()).put('/speakers/nope/me').expect(404);
      await request(srv()).delete('/speakers/spk_999999/me').expect(404);
      await request(srv()).delete('/speakers/nope/me').expect(404);
      expect(await meIds()).toEqual([me]);
    });

    it('deleting the me speaker leaves no me', async () => {
      const me = (await db.pool.query(
        `INSERT INTO speaker(name, enrollment_status) VALUES('나','ready') RETURNING id`,
      )).rows[0].id as string;
      await request(srv()).put(`/speakers/${me}/me`).expect(200);
      await request(srv()).delete(`/speakers/${me}`).expect(204);
      expect(await meIds()).toEqual([]);
      // 다른 화자를 새로 나로 지정할 수 있다
      const next = await addProvisional('Speaker_106');
      await request(srv()).put(`/speakers/${next}/me`).expect(200);
      expect(await meIds()).toEqual([next]);
    });
  });

  describe('병합 (POST /speakers/:id/merge)', () => {
    const vp = '[' + Array(192).fill(0).join(',') + ']';
    const speaker = async (name: string, status: string, isMe = false) =>
      (await db.pool.query(
        `INSERT INTO speaker(name,enrollment_status,is_me) VALUES($1,$2,$3) RETURNING id`,
        [name, status, isMe],
      )).rows[0].id as string;
    const meeting = async (title: string, version = 1) =>
      (await db.pool.query(
        `INSERT INTO meeting(audio_key,status,title,processing_version) VALUES('k','done',$1,$2) RETURNING id`,
        [title, version],
      )).rows[0].id as string;

    it('moves utterances of every version, clusters, voiceprints and assignees, carries me, deletes the source', async () => {
      const from = await speaker('Speaker_085', 'provisional', true);
      const into = await speaker('궤도', 'ready');
      const mid = await meeting('테슬라 내기');
      const old = await db.pool.query(
        `INSERT INTO utterance(meeting_id,speaker_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
         VALUES($1,$2,'S0',0,1000,'옛 버전','ok',0,0),($1,$2,'S0',0,1000,'지금 버전','ok',0,1) RETURNING id`,
        [mid, from],
      );
      const cluster = await db.pool.query(
        `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,suggested_speaker_id,suggested_similarity,processing_version)
         VALUES($1,'S0',$2,$3,0.66,1) RETURNING id`,
        [mid, from, into],
      );
      await db.pool.query(
        `INSERT INTO voiceprint(speaker_id,embedding,model,dimension) VALUES($1,$2::vector,'m',192)`, [from, vp]);
      const lens = await db.pool.query(
        `INSERT INTO lens_item(meeting_id,kind,text,source,user_modified,assignee_speaker_id)
         VALUES($1,'action','문서 작성','user',true,$2) RETURNING id`,
        [mid, from],
      );

      const res = await request(srv()).post(`/speakers/${from}/merge`).send({ into });
      expect(res.status).toBe(200);
      expect(res.body.merged_utterances).toBe(2);
      expect(res.body.speaker).toMatchObject({ id: into, name: '궤도', is_me: true });
      expect(res.body.speaker.meetings).toEqual([{ id: mid, title: '테슬라 내기' }]);

      expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [from])).rowCount).toBe(0);
      const utts = await db.pool.query('SELECT speaker_id FROM utterance WHERE id = ANY($1)', [old.rows.map((r) => r.id)]);
      expect(utts.rows.map((r) => r.speaker_id)).toEqual([into, into]);
      const c = await db.pool.query(
        'SELECT resolved_speaker_id, suggested_speaker_id, suggested_similarity FROM meeting_cluster WHERE id=$1',
        [cluster.rows[0].id],
      );
      expect(c.rows[0]).toEqual({ resolved_speaker_id: into, suggested_speaker_id: null, suggested_similarity: null });
      expect((await db.pool.query('SELECT 1 FROM voiceprint WHERE speaker_id=$1', [into])).rowCount).toBe(1);
      const l = await db.pool.query('SELECT assignee_speaker_id FROM lens_item WHERE id=$1', [lens.rows[0].id]);
      expect(l.rows[0].assignee_speaker_id).toBe(into);
    });

    it('GET /speakers lists the meetings a speaker appears in and its best merge candidate', async () => {
      const prov = await speaker('Speaker_086', 'provisional');
      const known = await speaker('침착맨', 'ready');
      const mid = await meeting('[QA] 처리 배너 확인');
      await db.pool.query(
        `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,suggested_speaker_id,suggested_similarity,processing_version)
         VALUES($1,'S0',$2,$3,0.61,1)`,
        [mid, prov, known],
      );
      // 옛 처리 버전의 클러스터는 지금 등장한 회의가 아니다
      const stale = await meeting('재처리된 회의', 2);
      await db.pool.query(
        `INSERT INTO meeting_cluster(meeting_id,diar_label,resolved_speaker_id,processing_version) VALUES($1,'S0',$2,1)`,
        [stale, prov],
      );

      const res = await request(srv()).get('/speakers');
      const row = res.body.find((r: { id: string }) => r.id === prov);
      expect(row.meetings).toEqual([{ id: mid, title: '[QA] 처리 배너 확인' }]);
      expect(row.suggestion).toMatchObject({ id: known, name: '침착맨' });
      expect(row.suggestion.similarity).toBeCloseTo(0.61);
      const k = res.body.find((r: { id: string }) => r.id === known);
      expect(k.meetings).toEqual([]);
      expect(k.suggestion).toBeNull();
    });

    it('409 while any process_meeting job is queued or running — persist may bind the source speaker', async () => {
      const from = await speaker('Speaker_088', 'provisional');
      const into = await speaker('합칠 곳', 'ready');
      const mid = await meeting('처리 중');
      const { rows: [job] } = await db.pool.query(
        `INSERT INTO job(type,meeting_id,payload,status) VALUES('process_meeting',$1,'{}'::jsonb,'queued') RETURNING id`, [mid]);
      for (const status of ['queued', 'running']) {
        await db.pool.query(`UPDATE job SET status=$2 WHERE id=$1`, [job.id, status]);
        const res = await request(srv()).post(`/speakers/${from}/merge`).send({ into });
        expect(res.status).toBe(409);
        expect(res.body.message).toContain('회의 처리가 진행 중');
      }
      expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [from])).rowCount).toBe(1);
      await db.pool.query(`UPDATE job SET status='done' WHERE id=$1`, [job.id]);
      expect((await request(srv()).post(`/speakers/${from}/merge`).send({ into })).status).toBe(200);
    });

    it('rejects self, malformed and unknown targets, and pending targets', async () => {
      const from = await speaker('Speaker_087', 'provisional');
      const pending = await speaker('등록 중', 'pending');
      expect((await request(srv()).post(`/speakers/${from}/merge`).send({ into: from })).status).toBe(400);
      expect((await request(srv()).post(`/speakers/${from}/merge`).send({ into: 'x' })).status).toBe(400);
      expect((await request(srv()).post(`/speakers/${from}/merge`).send({ into: 'spk_999999' })).status).toBe(404);
      expect((await request(srv()).post(`/speakers/${from}/merge`).send({ into: pending })).status).toBe(409);
      expect((await db.pool.query('SELECT 1 FROM speaker WHERE id=$1', [from])).rowCount).toBe(1);
    });
  });
});
