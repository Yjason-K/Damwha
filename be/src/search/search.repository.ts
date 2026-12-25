import { Injectable } from '@nestjs/common';
import { Queryable } from '../jobs/jobs.types';

export interface SearchFilters {
  dateFrom: string | null;
  dateTo: string | null;
  speakerIds: string[] | null;
  meetingIds: string[] | null;
  tagIds: string[] | null;
  folderIds: string[] | null;
}

export interface SearchRow {
  utterance_id: string;
  meeting_id: string;
  meeting_title: string | null;
  recorded_at: Date;
  speaker_id: string | null;
  speaker_name: string | null;
  diar_label: string;
  start_ms: number;
  end_ms: number;
  text: string | null;
  score: number;
}

/** 값을 쌓으며 `$n` 자리표시자를 돌려준다 — SQL 안의 번호를 손으로 세지 않는다. */
function params(): { list: unknown[]; p: (v: unknown) => string } {
  const list: unknown[] = [];
  return { list, p: (v) => { list.push(v); return `$${list.length}`; } };
}

/** 두 글자 이상인 낱말만 고른다 — '안'·'수' 같은 한 글자는 어디에나 들어 있다. 한 글자뿐인 질의는 그대로 쓴다. */
function searchWords(q: string): string[] {
  const words = [...new Set(q.split(/\s+/).filter(Boolean))];
  const long = words.filter((w) => w.length >= 2);
  return long.length ? long : words;
}

type FilterRefs = Record<'from' | 'to' | 'speakers' | 'meetings' | 'tags' | 'folders', string>;

function filterRefs(f: SearchFilters, p: (v: unknown) => string): FilterRefs {
  return {
    from: p(f.dateFrom), to: p(f.dateTo), speakers: p(f.speakerIds),
    meetings: p(f.meetingIds), tags: p(f.tagIds), folders: p(f.folderIds),
  };
}

// 모든 arm/browse가 공유하는 필터 WHERE. tags는 하나라도 붙은 회의, folders는 회의가 든 폴더.
// status='done' + utterance.processing_version=meeting.processing_version:
// 재처리 중/실패 회의의 이전 버전 utterance가 검색에 노출되지 않도록(최신 확정본만) 봉인.
function filterSql(alias: string, r: FilterRefs): string {
  return `
    AND m.status = 'done'
    AND ${alias}.processing_version = m.processing_version
    AND (${r.from}::timestamptz IS NULL OR m.recorded_at >= ${r.from}::timestamptz)
    AND (${r.to}::timestamptz IS NULL OR m.recorded_at <  ${r.to}::timestamptz)
    AND (${r.speakers}::text[] IS NULL OR ${alias}.speaker_id = ANY(${r.speakers}::text[]))
    AND (${r.meetings}::text[] IS NULL OR ${alias}.meeting_id = ANY(${r.meetings}::text[]))
    AND (${r.tags}::text[] IS NULL OR EXISTS (
      SELECT 1 FROM meeting_tag mt WHERE mt.meeting_id = m.id AND mt.tag_id = ANY(${r.tags}::text[])))
    AND (${r.folders}::text[] IS NULL OR m.folder_id = ANY(${r.folders}::text[]))`;
}

const SELECT_COLS = `
  u.id AS utterance_id, u.meeting_id, m.title AS meeting_title, m.recorded_at,
  u.speaker_id, s.name AS speaker_name, u.diar_label, u.start_ms, u.end_ms, u.text`;

@Injectable()
export class SearchRepository {
  async hybrid(
    exec: Queryable,
    args: { q: string; qvec: number[] | null; filters: SearchFilters; limit: number; candK: number; rrfK: number; model: string; dim: number; maxDistance: number },
  ): Promise<SearchRow[]> {
    const vec = args.qvec ? '[' + args.qvec.join(',') + ']' : null;
    const { list, p } = params();
    const q = p(args.q), candK = p(args.candK), qvec = p(vec), model = p(args.model), dim = p(args.dim);
    const rrfK = p(args.rrfK), limit = p(args.limit + 1), maxDistance = p(args.maxDistance);
    const fr = filterRefs(args.filters, p);
    const sql = `
      WITH kw AS (
        SELECT u.id AS utterance_id,
               row_number() OVER (ORDER BY bigm_similarity(u.text, ${q}) DESC) AS rnk
        FROM utterance u JOIN meeting m ON m.id = u.meeting_id
        WHERE u.status='ok' AND u.text IS NOT NULL AND u.text LIKE likequery(${q})
              ${filterSql('u', fr)}
        ORDER BY bigm_similarity(u.text, ${q}) DESC LIMIT ${candK}
      ),
      sem AS (
        SELECT u.id AS utterance_id,
               e.embedding <=> ${qvec}::vector AS distance,
               row_number() OVER (ORDER BY e.embedding <=> ${qvec}::vector) AS rnk
        FROM utterance_embedding e
        JOIN utterance u ON u.id = e.utterance_id
        JOIN meeting m ON m.id = u.meeting_id
        WHERE e.model=${model} AND e.dimension=${dim} AND u.status='ok'
              AND ${qvec}::text IS NOT NULL
              ${filterSql('u', fr)}
        ORDER BY e.embedding <=> ${qvec}::vector LIMIT ${candK}
      ),
      -- 거리 조건을 sem의 WHERE에 넣으면 HNSW 반복 스캔이 candK를 채우려고 먼 발화까지 훑는다.
      near AS (SELECT utterance_id, rnk FROM sem WHERE distance <= ${maxDistance}),
      fused AS (
        SELECT COALESCE(kw.utterance_id, near.utterance_id) AS utterance_id,
               COALESCE(1.0/(${rrfK} + kw.rnk), 0) + COALESCE(1.0/(${rrfK} + near.rnk), 0) AS score
        FROM kw FULL OUTER JOIN near USING (utterance_id)
      )
      SELECT ${SELECT_COLS}, f.score
      FROM fused f
      JOIN utterance u ON u.id = f.utterance_id
      JOIN meeting m ON m.id = u.meeting_id
      LEFT JOIN speaker s ON s.id = u.speaker_id
      ORDER BY f.score DESC, u.meeting_id, u.order_index
      LIMIT ${limit}`;
    const { rows } = await exec.query<SearchRow>(sql, list);
    return rows;
  }

  async keyword(
    exec: Queryable, args: { q: string; filters: SearchFilters; limit: number },
  ): Promise<SearchRow[]> {
    // 순위가 하나라 hybrid처럼 후보를 더 받아 재정렬하지 않고 limit+1을 바로 읽는다.
    // 의미 검색이 빠진 자리라 구문 일치가 아니라 낱말로 찾는다(이슈 290). 조사가 붙어 안 맞는 낱말을
    // 감안해 절반 이상이면 받고, 많이 맞는 것을 앞에 둔다. 유사도는 1 이하라 일치 수가 같을 때만 가른다.
    const { list, p } = params();
    const q = p(args.q), limit = p(args.limit + 1);
    const words = searchWords(args.q);
    // OR로 펼치는 것은 낱말마다 bigm GIN 색인을 타게 하려는 것이다.
    const matches = words.map((w) => `u.text LIKE likequery(${p(w)})`);
    const hits = matches.map((m) => `(${m})::int`).join(' + ');
    const minHits = p(Math.ceil(words.length / 2));
    const sql = `
      SELECT ${SELECT_COLS}, (${hits}) + bigm_similarity(u.text, ${q}) AS score
      FROM utterance u
      JOIN meeting m ON m.id = u.meeting_id
      LEFT JOIN speaker s ON s.id = u.speaker_id
      WHERE u.status='ok' AND u.text IS NOT NULL AND (${matches.join(' OR ')}) AND (${hits}) >= ${minHits}
            ${filterSql('u', filterRefs(args.filters, p))}
      ORDER BY score DESC, u.meeting_id, u.order_index
      LIMIT ${limit}`;
    const { rows } = await exec.query<SearchRow>(sql, list);
    return rows;
  }

  async browse(
    exec: Queryable, args: { filters: SearchFilters; limit: number },
  ): Promise<SearchRow[]> {
    const { list, p } = params();
    const limit = p(args.limit + 1);
    const sql = `
      SELECT ${SELECT_COLS}, 0::float8 AS score
      FROM utterance u
      JOIN meeting m ON m.id = u.meeting_id
      LEFT JOIN speaker s ON s.id = u.speaker_id
      WHERE u.status='ok' AND u.text IS NOT NULL
            ${filterSql('u', filterRefs(args.filters, p))}
      ORDER BY m.recorded_at DESC NULLS LAST, m.created_at DESC, u.order_index
      LIMIT ${limit}`;
    const { rows } = await exec.query<SearchRow>(sql, list);
    return rows;
  }
}
