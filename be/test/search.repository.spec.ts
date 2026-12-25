import { startTestDb, StartedTestDb } from './db';
import { SearchRepository } from '../src/search/search.repository';

const MODEL = 'BAAI/bge-m3';
const DIM = 1024; // embedding 컬럼은 vector(1024) 고정 → 테스트 벡터도 1024차원
const oneHot = (i: number) => { const a = Array(DIM).fill(0); a[i] = 1; return a; };

describe('SearchRepository', () => {
  let db: StartedTestDb;
  let repo: SearchRepository;
  beforeAll(async () => { db = await startTestDb(); repo = new SearchRepository(); });
  afterEach(async () => { await db.reset(); });
  afterAll(async () => { await db.stop(); });

  // recorded_at은 NOT NULL(마이그레이션 021) — null은 "미지정"이고 등록 시각이 채워진다.
  async function seedMeeting(title: string, recordedAt: string | null) {
    const r = await db.pool.query(
      `INSERT INTO meeting(title, audio_key, recorded_at, status)
       VALUES($1,'k',COALESCE($2::timestamptz, now()),'done') RETURNING id`,
      [title, recordedAt],
    );
    return r.rows[0].id as string;
  }
  async function seedUtterance(
    meetingId: string, oi: number, text: string | null, status: string, speakerId: string | null,
  ) {
    const r = await db.pool.query(
      `INSERT INTO utterance(meeting_id,speaker_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES($1,$2,'SPEAKER_00',0,1000,$3,$4,$5,0) RETURNING id`,
      [meetingId, speakerId, text, status, oi],
    );
    return r.rows[0].id as string;
  }
  async function seedEmbedding(utteranceId: string, vec: number[], dimCol = DIM) {
    await db.pool.query(
      `INSERT INTO utterance_embedding(utterance_id,embedding,model,dimension,processing_version)
       VALUES($1,$2::vector,$3,$4,0)`,
      [utteranceId, '[' + vec.join(',') + ']', MODEL, dimCol],
    );
  }
  const noFilters = { dateFrom: null, dateTo: null, speakerIds: null, meetingIds: null, tagIds: null, folderIds: null };

  it('keyword arm: bigm matches Korean substrings', async () => {
    const m = await seedMeeting('기획회의', '2026-06-20T00:00:00Z');
    await seedUtterance(m, 0, '새 UI 개선안을 논의했다', 'ok', null);
    await seedUtterance(m, 1, '점심 메뉴 이야기', 'ok', null);
    const rows = await repo.keyword(db.pool, { q: 'UI 개선', filters: noFilters, limit: 10 });
    expect(rows.map((r) => r.text)).toContain('새 UI 개선안을 논의했다');
    expect(rows.map((r) => r.text)).not.toContain('점심 메뉴 이야기');
  });

  // 임베딩이 빠지면 이 경로뿐이라, 원문과 표현이 조금 달라도 찾아야 한다 (이슈 290).
  it('keyword arm matches by word, best match first', async () => {
    const m = await seedMeeting('m', null);
    await seedUtterance(m, 0, '아, 규정집 안 읽는 열정적인 인턴이요?', 'ok', null);
    await seedUtterance(m, 1, '회사 규정집은 절대 안 읽는 자신감 넘치는 신입 인턴 같아요.', 'ok', null);
    await seedUtterance(m, 2, '점심은 안 먹었어요.', 'ok', null);
    const search = async (q: string) =>
      (await repo.keyword(db.pool, { q, filters: noFilters, limit: 10 })).map((r) => r.text);

    // 조사가 붙은 '규정집을'은 원문에 없다. 한 글자 '안'만 맞는 발화는 결과가 아니다.
    expect(await search('규정집을 안 읽는 신입')).toEqual([
      '회사 규정집은 절대 안 읽는 자신감 넘치는 신입 인턴 같아요.',
    ]);
    expect(await search('규정집 신입')).toEqual([
      '회사 규정집은 절대 안 읽는 자신감 넘치는 신입 인턴 같아요.',
      '아, 규정집 안 읽는 열정적인 인턴이요?',
    ]);
    expect(await search('바나나 케이크')).toEqual([]);
  });

  it('keyword arm excludes silence/null-text utterances', async () => {
    const m = await seedMeeting('m', null);
    await seedUtterance(m, 0, null, 'silence', null);
    const rows = await repo.keyword(db.pool, { q: '회의', filters: noFilters, limit: 10 });
    expect(rows.length).toBe(0);
  });

  it('hybrid RRF fuses keyword + semantic', async () => {
    const m = await seedMeeting('m', '2026-06-20T00:00:00Z');
    const u1 = await seedUtterance(m, 0, '쿠버네티스 배포 전략', 'ok', null);
    const u2 = await seedUtterance(m, 1, '회의록 정리', 'ok', null);
    await seedEmbedding(u1, oneHot(0));
    await seedEmbedding(u2, oneHot(1));
    const rows = await repo.hybrid(db.pool, {
      q: '배포', qvec: oneHot(0), filters: noFilters, limit: 10, candK: 50, rrfK: 60, model: MODEL, dim: DIM, maxDistance: 2,
    });
    expect(rows[0].utterance_id).toBe(u1); // 키워드+의미 둘 다 1등 → 최상위
  });

  // 거리순으로 자르기만 하면 무관한 질의에도 늘 결과가 나온다 (이슈 295).
  it('hybrid drops semantic hits beyond maxDistance but keeps keyword matches', async () => {
    const m = await seedMeeting('m', null);
    const near = await seedUtterance(m, 0, '가까운 발화', 'ok', null);
    const far = await seedUtterance(m, 1, '먼 발화', 'ok', null);
    const farKeyword = await seedUtterance(m, 2, '멀지만 배포 이야기', 'ok', null);
    await seedEmbedding(near, oneHot(0));
    await seedEmbedding(far, oneHot(1)); // 직교 = 코사인 거리 1
    await seedEmbedding(farKeyword, oneHot(2));
    const rows = await repo.hybrid(db.pool, {
      q: '배포', qvec: oneHot(0), filters: noFilters, limit: 10, candK: 50, rrfK: 60, model: MODEL, dim: DIM, maxDistance: 0.5,
    });
    expect(rows.map((r) => r.utterance_id).sort()).toEqual([near, farKeyword].sort());
  });

  it('semantic arm filters by model AND dimension', async () => {
    // dimension 컬럼은 CHECK(=1024)로 고정 → 저장은 항상 정상(MODEL, 1024).
    // SQL의 e.model=$4 / e.dimension=$5 술어를 쿼리 측 불일치로 검증.
    const m = await seedMeeting('m', null);
    const u = await seedUtterance(m, 0, '내용', 'ok', null);
    await seedEmbedding(u, oneHot(0)); // 정상 저장 (model=MODEL, dimension=1024)
    const byModel = await repo.hybrid(db.pool, {
      q: 'zzz', qvec: oneHot(0), filters: noFilters, limit: 10, candK: 50, rrfK: 60, model: 'other-model', dim: DIM, maxDistance: 2,
    });
    expect(byModel.length).toBe(0); // 모델 불일치로 의미 arm 제외, 키워드도 미매치
    const byDim = await repo.hybrid(db.pool, {
      q: 'zzz', qvec: oneHot(0), filters: noFilters, limit: 10, candK: 50, rrfK: 60, model: MODEL, dim: 512, maxDistance: 2,
    });
    expect(byDim.length).toBe(0); // 차원 불일치로 의미 arm 제외
  });

  it('S4: excludes non-done meetings and stale-version utterances', async () => {
    // (a) 재처리 중(status='processing') 회의의 utterance는 검색에서 제외
    const processing = (await db.pool.query(
      `INSERT INTO meeting(title,audio_key,status,processing_version) VALUES('p','k','processing',1) RETURNING id`,
    )).rows[0].id;
    await db.pool.query(
      `INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES($1,'SPEAKER_00',0,1000,'재처리 중 발언','ok',0,1)`,
      [processing],
    );
    // (b) done이지만 utterance.processing_version < meeting.processing_version(구버전) → 제외
    const bumped = (await db.pool.query(
      `INSERT INTO meeting(title,audio_key,status,processing_version) VALUES('b','k','done',2) RETURNING id`,
    )).rows[0].id;
    await db.pool.query(
      `INSERT INTO utterance(meeting_id,diar_label,start_ms,end_ms,text,status,order_index,processing_version)
       VALUES($1,'SPEAKER_00',0,1000,'구버전 발언','ok',0,1)`,
      [bumped],
    );
    // (c) 정상(done, pv 일치)만 남음
    const ok = await seedMeeting('ok', null); // status='done', processing_version=0
    await seedUtterance(ok, 0, '확정 발언', 'ok', null); // processing_version=0

    // 공유 filterSql이므로 keyword/browse 두 arm으로 확정본만 반환됨을 확인
    const kw = await repo.keyword(db.pool, { q: '발언', filters: noFilters, limit: 10 });
    expect(kw.map((r) => r.text)).toEqual(['확정 발언']);
    const br = await repo.browse(db.pool, { filters: noFilters, limit: 10 });
    expect(br.map((r) => r.text)).toEqual(['확정 발언']);
  });

  it('S1: hybrid returns filtered matches under tx-local hnsw GUCs', async () => {
    // >40개 임베딩 + 선택적 meetingIds 필터. GUC(strict_order, ef_search>=candK)를
    // 트랜잭션 로컬로 적용한 상태에서 필터에 걸린 발언이 굶지 않고 반환되는지(리콜) 확인.
    const noise = await seedMeeting('noise', '2026-06-20T00:00:00Z');
    const target = await seedMeeting('target', '2026-06-20T00:00:00Z');
    for (let i = 0; i < 50; i++) {
      const u = await seedUtterance(noise, i, `잡음 ${i}`, 'ok', null);
      await seedEmbedding(u, oneHot(i + 1)); // oneHot(0)과 직교
    }
    const tu = await seedUtterance(target, 0, '대상 발언', 'ok', null);
    await seedEmbedding(tu, oneHot(0)); // 쿼리 벡터와 동일(최근접)

    const candK = 100;
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('hnsw.iterative_scan','strict_order',true)`);
      await client.query(`SELECT set_config('hnsw.ef_search',$1,true)`, [String(candK)]);
      // GUC가 트랜잭션 로컬로 실제 적용됐는지(= pgvector ≥ 0.8에서 strict_order 허용)
      const ef = await client.query(`SELECT current_setting('hnsw.ef_search') AS v`);
      const it = await client.query(`SELECT current_setting('hnsw.iterative_scan') AS v`);
      expect(Number(ef.rows[0].v)).toBeGreaterThanOrEqual(candK);
      expect(it.rows[0].v).toBe('strict_order');
      const rows = await repo.hybrid(client, {
        q: 'zzz', // 키워드 미매치 → 의미 arm만 기여
        qvec: oneHot(0),
        filters: { dateFrom: null, dateTo: null, speakerIds: null, meetingIds: [target], tagIds: null, folderIds: null },
        limit: 10, candK, rrfK: 60, model: MODEL, dim: DIM, maxDistance: 2,
      });
      expect(rows.map((r) => r.utterance_id)).toEqual([tu]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  });

  it('browse orders recorded_at DESC and excludes non-ok', async () => {
    const m1 = await seedMeeting('dated', '2026-06-20T00:00:00Z');
    const m2 = await seedMeeting('older', '2020-01-01T00:00:00Z');
    await seedUtterance(m2, 0, '미상정', 'ok', null);
    await seedUtterance(m1, 0, '최신', 'ok', null);
    await seedUtterance(m1, 1, null, 'silence', null);
    const rows = await repo.browse(db.pool, { filters: noFilters, limit: 10 });
    expect(rows.map((r) => r.text)).toEqual(['최신', '미상정']); // dated first, silence excluded
  });

  it('date + speaker filters apply', async () => {
    const m = await seedMeeting('m', '2026-06-20T00:00:00Z');
    const sp = (await db.pool.query(`INSERT INTO speaker(name) VALUES('김') RETURNING id`)).rows[0].id;
    await seedUtterance(m, 0, '대상 발언', 'ok', sp);
    await seedUtterance(m, 1, '다른 발언', 'ok', null);
    const rows = await repo.keyword(db.pool, {
      q: '발언',
      filters: { dateFrom: '2026-06-01T00:00:00Z', dateTo: '2026-07-01T00:00:00Z', speakerIds: [sp], meetingIds: null, tagIds: null, folderIds: null },
      limit: 10,
    });
    expect(rows.map((r) => r.text)).toEqual(['대상 발언']);
  });

  it('tag filter keeps meetings carrying any of the tags, in every arm', async () => {
    const tagged = await seedMeeting('tagged', '2026-06-20T00:00:00Z');
    const other = await seedMeeting('other', '2026-06-21T00:00:00Z');
    const u1 = await seedUtterance(tagged, 0, '배포 일정', 'ok', null);
    const u2 = await seedUtterance(other, 0, '배포 회고', 'ok', null);
    await seedEmbedding(u1, oneHot(0));
    await seedEmbedding(u2, oneHot(0));
    const tag = (await db.pool.query(`INSERT INTO tag(name) VALUES('프로젝트A') RETURNING id`)).rows[0].id;
    await db.pool.query(`INSERT INTO meeting_tag(meeting_id, tag_id) VALUES($1,$2)`, [tagged, tag]);
    const filters = { ...noFilters, tagIds: [tag] };

    const kw = await repo.keyword(db.pool, { q: '배포', filters, limit: 10 });
    const br = await repo.browse(db.pool, { filters, limit: 10 });
    const hy = await repo.hybrid(db.pool, {
      q: '배포', qvec: oneHot(0), filters, limit: 10, candK: 50, rrfK: 60, model: MODEL, dim: DIM, maxDistance: 2,
    });
    for (const rows of [kw, br, hy]) expect(rows.map((r) => r.meeting_id)).toEqual([tagged]);
  });

  it('folder filter keeps only meetings in the given folders, in every arm', async () => {
    const inside = await seedMeeting('inside', '2026-06-20T00:00:00Z');
    const outside = await seedMeeting('outside', '2026-06-21T00:00:00Z');
    const u1 = await seedUtterance(inside, 0, '배포 일정', 'ok', null);
    const u2 = await seedUtterance(outside, 0, '배포 회고', 'ok', null);
    await seedEmbedding(u1, oneHot(0));
    await seedEmbedding(u2, oneHot(0));
    const folder = (await db.pool.query(`INSERT INTO folder(name) VALUES('기획') RETURNING id`)).rows[0].id;
    await db.pool.query(`UPDATE meeting SET folder_id=$1 WHERE id=$2`, [folder, inside]);
    const filters = { ...noFilters, folderIds: [folder] };

    const kw = await repo.keyword(db.pool, { q: '배포', filters, limit: 10 });
    const br = await repo.browse(db.pool, { filters, limit: 10 });
    const hy = await repo.hybrid(db.pool, {
      q: '배포', qvec: oneHot(0), filters, limit: 10, candK: 50, rrfK: 60, model: MODEL, dim: DIM, maxDistance: 2,
    });
    for (const rows of [kw, br, hy]) expect(rows.map((r) => r.meeting_id)).toEqual([inside]);
  });
});
