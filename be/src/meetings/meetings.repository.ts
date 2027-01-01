import { Injectable } from '@nestjs/common';
import { Queryable } from '../jobs/jobs.types';
import { meetingTagsJson } from '../tags/tags.repository';
import type { StageInputs } from './meeting-stages';

export interface TranscriptRow {
  id: string; start_ms: number; end_ms: number;
  speaker_id: string | null; speaker_name: string | null; text: string | null;
}

export interface MeetingRow {
  id: string; title: string | null; original_filename: string | null;
  audio_key: string; normalized_key: string | null; recorded_at: Date;
  duration_ms: number | null; status: string; is_favorite: boolean; current_job_id: string | null;
  processing_version: number; error: any;
  /** 라이브 캡처가 어떻게 얻어졌는가(예: capture_gap) — error("처리가 실패했는가")와는 별개다 (마이그레이션 023). */
  capture_error: any;
  folder_id: string;
  created_at: Date;
}

/** 회의에 남은 일 (스펙 2027-01-01-active-meetings). 남은 일이 없으면 행의 activity가 null이다. */
export interface MeetingActivity {
  state: 'recording' | 'queued' | 'retrying' | 'running';
  /** 준비 구간(preparing·normalizing)·job.stage, 전사 뒤에는 summary·lens. */
  step: string | null;
  progress: number | null;
}

/** GET /meetings 행 — 회의 목록 카드용 집계가 붙는다 (스펙 2026-10-04-folder-meeting-list §2.4). */
export interface MeetingListRow extends MeetingRow {
  activity: MeetingActivity | null;
  tags: { id: string; name: string }[];
  participant_count: number;
  // 카드 아바타용.
  participants: { id: string; name: string; provisional: boolean }[];
  decision_count: number;
  action_count: number;
  saved_count: number;
  has_me: boolean;
  preview_decision: string | null;
  preview_action: { text: string; assignee_name: string | null; due_at: string | null; done: boolean } | null;
  preview_summary: string | null;
}

export interface ClusterRow {
  id: string; diar_label: string; resolved_speaker_id: string | null;
  speaker_name: string | null; speaker_status: string | null;
  // Set when identification scored a known speaker inside the too-close-to-call
  // band: the cluster still has its own speaker, and this is the merge the user
  // is being offered. Null once resolved.
  suggested_speaker_id: string | null; suggested_speaker_name: string | null;
  suggested_similarity: number | null;
}

// 첫 stage(vad) 전의 두 구간이다 (#327). worker는 claim 뒤 모델을 준비하고 나서야 회의를
// processing으로 바꾸고, 그다음 stage를 쓰지 않은 채 오디오를 정규화한다. m·j는 회의와 그 current job.
const STARTUP_PHASE = `CASE WHEN j.type='process_meeting' AND j.status='running' THEN
                CASE WHEN m.status='uploaded' THEN 'preparing'
                     WHEN m.status='processing' AND j.stage IS NULL THEN 'normalizing' END
              END`;

// 재시도 대기는 job에만 있다 — requeue는 회의·요약·추출 행의 status도, job의 stage·progress도 그대로 둔다.
const jobState = (job: string) => `CASE WHEN ${job}.status='running' THEN 'running'
                     WHEN ${job}.status='queued' AND ${job}.next_attempt_at > now() THEN 'retrying'
                     ELSE 'queued' END`;

const ACTIVITY = `CASE
                WHEN m.status='recording' THEN
                  jsonb_build_object('state', 'recording', 'step', NULL, 'progress', NULL)
                WHEN m.status IN ('uploaded','processing') THEN
                  CASE WHEN j.type='process_meeting' AND j.status='running' THEN
                    jsonb_build_object(
                      'state', 'running',
                      'step', COALESCE(${STARTUP_PHASE}, j.stage),
                      'progress', CASE WHEN ${STARTUP_PHASE} IS NULL THEN j.progress END)
                  ELSE
                    jsonb_build_object(
                      'state', CASE WHEN j.type='process_meeting' THEN ${jobState('j')} ELSE 'queued' END,
                      'step', NULL, 'progress', NULL)
                  END
                WHEN followup.step IS NOT NULL THEN
                  jsonb_build_object('state', followup.state, 'step', followup.step, 'progress', NULL)
              END`;

const LIST_SELECT = `SELECT m.*, ${meetingTagsJson('m')} AS tags,
              ${ACTIVITY} AS activity,
              (SELECT count(*)::int FROM meeting_cluster c
                WHERE c.meeting_id = m.id AND c.processing_version = m.processing_version
              ) AS participant_count,
              (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'id', p.id, 'name', p.name, 'provisional', p.provisional)
                        ORDER BY p.first_label), '[]'::jsonb)
                 FROM (SELECT s.id, s.name, s.enrollment_status = 'provisional' AS provisional,
                              min(c.diar_label) AS first_label
                         FROM meeting_cluster c JOIN speaker s ON s.id = c.resolved_speaker_id
                        WHERE c.meeting_id = m.id AND c.processing_version = m.processing_version
                        GROUP BY s.id) p
              ) AS participants,
              (SELECT count(*)::int FROM lens_item li
                WHERE li.meeting_id = m.id AND li.kind = 'decision' AND li.lifecycle_status = 'active'
              ) AS decision_count,
              (SELECT count(*)::int FROM lens_item li
                WHERE li.meeting_id = m.id AND li.kind = 'action' AND li.lifecycle_status = 'active'
              ) AS action_count,
              (SELECT count(*)::int FROM saved_utterance su WHERE su.meeting_id = m.id) AS saved_count,
              EXISTS (
                SELECT 1 FROM meeting_cluster c JOIN speaker s ON s.id = c.resolved_speaker_id
                 WHERE c.meeting_id = m.id AND c.processing_version = m.processing_version AND s.is_me
              ) AS has_me,
              (SELECT li.text FROM lens_item li
                WHERE li.meeting_id = m.id AND li.kind = 'decision' AND li.lifecycle_status = 'active'
                ORDER BY li.created_at, li.id LIMIT 1
              ) AS preview_decision,
              (SELECT jsonb_build_object(
                        'text', li.text,
                        'assignee_name', s.name,
                        'due_at', to_char(li.due_at, 'YYYY-MM-DD'),
                        'done', li.completion_status = 'done')
                 FROM lens_item li LEFT JOIN speaker s ON s.id = li.assignee_speaker_id
                WHERE li.meeting_id = m.id AND li.kind = 'action' AND li.lifecycle_status = 'active'
                ORDER BY (li.completion_status = 'done'), li.created_at, li.id LIMIT 1
              ) AS preview_action,
              (SELECT ms.segments -> 0 -> 'bullets' ->> 0 FROM meeting_summary ms
                WHERE ms.meeting_id = m.id AND ms.processing_version = m.processing_version
                  AND ms.status = 'done'
              ) AS preview_summary
         FROM meeting m
         LEFT JOIN job j ON j.id = m.current_job_id
         LEFT JOIN LATERAL (
           SELECT f.step, ${jobState('fj')} AS state
             FROM (SELECT 'summary' AS step, 1 AS run_order, ms.job_id FROM meeting_summary ms
                    WHERE ms.meeting_id = m.id AND ms.processing_version = m.processing_version
                   UNION ALL
                   SELECT 'lens', 2, ler.job_id FROM lens_extraction_run ler
                    WHERE ler.meeting_id = m.id AND ler.processing_version = m.processing_version) f
             JOIN job fj ON fj.id = f.job_id AND fj.status IN ('queued','running')
            WHERE m.status = 'done'
            -- 기다리는 쪽은 워커의 claim과 같은 순서라야 다음에 실행될 일을 보인다.
            ORDER BY (fj.status = 'running') DESC, fj.next_attempt_at NULLS FIRST, fj.created_at, f.run_order
            LIMIT 1
         ) followup ON true`;

@Injectable()
export class MeetingsRepository {
  async create(
    exec: Queryable,
    args: {
      audioKey: string; title: string | null; originalFilename: string | null; recordedAt: string | null;
      folderId?: string | null;
    },
  ): Promise<MeetingRow> {
    const { rows } = await exec.query<MeetingRow>(
      `INSERT INTO meeting(title, original_filename, audio_key, recorded_at, status, folder_id)
       VALUES($1,$2,$3,COALESCE($4::timestamptz, now()),'uploaded',
              COALESCE($5, default_folder_id())) RETURNING *`,
      [args.title, args.originalFilename, args.audioKey, args.recordedAt, args.folderId ?? null],
    );
    return rows[0];
  }
  async setFavorite(exec: Queryable, id: string, value: boolean): Promise<MeetingRow | null> {
    const { rows } = await exec.query<MeetingRow>(
      `UPDATE meeting SET is_favorite=$2 WHERE id=$1 RETURNING *`,
      [id, value],
    );
    return rows[0] ?? null;
  }
  // An empty patch falls back to a plain SELECT so 404 detection still works.
  async update(
    exec: Queryable,
    id: string,
    patch: { title?: string | null; recorded_at?: string; folder_id?: string },
  ): Promise<MeetingRow | null> {
    const sets: string[] = [];
    const params: unknown[] = [id];
    if ('title' in patch) {
      params.push(patch.title);
      sets.push(`title=$${params.length}`);
    }
    if ('recorded_at' in patch) {
      params.push(patch.recorded_at);
      sets.push(`recorded_at=$${params.length}`);
    }
    if ('folder_id' in patch) {
      params.push(patch.folder_id);
      sets.push(`folder_id=$${params.length}`);
    }
    if (sets.length === 0) {
      const { rows } = await exec.query<MeetingRow>(`SELECT * FROM meeting WHERE id=$1`, [id]);
      return rows[0] ?? null;
    }
    const { rows } = await exec.query<MeetingRow>(
      `UPDATE meeting SET ${sets.join(', ')} WHERE id=$1 RETURNING *`,
      params,
    );
    return rows[0] ?? null;
  }
  // Cascade (001/002/003 schema) removes clusters/utterances/embeddings/jobs.
  async deleteById(exec: Queryable, id: string): Promise<boolean> {
    const res = await exec.query(`DELETE FROM meeting WHERE id=$1`, [id]);
    return (res.rowCount ?? 0) > 0;
  }
  async setCurrentJob(exec: Queryable, meetingId: string, jobId: string): Promise<MeetingRow> {
    const { rows } = await exec.query<MeetingRow>(
      `UPDATE meeting SET current_job_id=$2 WHERE id=$1 RETURNING *`,
      [meetingId, jobId],
    );
    return rows[0];
  }
  // 클러스터는 재처리마다 버전이 갈린다. archived 렌즈는 재추출이 내린 항목이다.
  async list(exec: Queryable): Promise<MeetingListRow[]> {
    const { rows } = await exec.query<MeetingListRow>(`${LIST_SELECT} ORDER BY m.created_at DESC`);
    return rows;
  }

  // keyset 페이지 — 정렬키는 recorded_at DESC, id DESC. sort_at은 ::text로 읽어
  // 마이크로초를 보존한다(JS Date를 거치면 ms로 잘려 같은 시각 행이 페이지 경계에서 겹치거나 빠진다).
  // 한 행 더 읽어 다음 페이지가 있는지 판정한다.
  async listPage(
    exec: Queryable, limit: number, after: { sort_at: string; id: string } | null,
  ): Promise<{ rows: MeetingListRow[]; next: { sort_at: string; id: string } | null }> {
    const params: unknown[] = [limit + 1];
    let where = '';
    if (after) {
      params.push(after.sort_at, after.id);
      where = `WHERE (m.recorded_at, m.id) < ($2::timestamptz, $3::text)`;
    }
    const { rows } = await exec.query<MeetingListRow & { sort_at: string }>(
      `${LIST_SELECT.replace('SELECT m.*,', 'SELECT m.*, m.recorded_at::text AS sort_at,')}
       ${where} ORDER BY m.recorded_at DESC, m.id DESC LIMIT $1`,
      params,
    );
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    const next = hasMore && last ? { sort_at: last.sort_at, id: last.id } : null;
    return { rows: page.map(({ sort_at: _s, ...r }) => r as MeetingListRow), next };
  }

  async findStageInputs(exec: Queryable, id: string): Promise<StageInputs | null> {
    const { rows } = await exec.query<StageInputs>(
      `SELECT m.status AS meeting_status,
              (SELECT ms.status FROM meeting_summary ms
                WHERE ms.meeting_id = m.id AND ms.processing_version = m.processing_version) AS summary_status,
              (SELECT ler.status FROM lens_extraction_run ler
                WHERE ler.meeting_id = m.id AND ler.processing_version = m.processing_version
                ORDER BY ler.created_at DESC, ler.id DESC LIMIT 1) AS lens_status
         FROM meeting m WHERE m.id = $1`,
      [id],
    );
    return rows[0] ?? null;
  }
  async findById(exec: Queryable, id: string): Promise<MeetingRow | null> {
    const { rows } = await exec.query<MeetingRow>(`SELECT * FROM meeting WHERE id=$1`, [id]);
    return rows[0] ?? null;
  }
  async findUtterances(exec: Queryable, meetingId: string) {
    const { rows } = await exec.query(
      `SELECT u.*, s.name AS speaker_name, s.enrollment_status AS speaker_status
       FROM utterance u
       JOIN meeting m ON m.id = u.meeting_id
       LEFT JOIN speaker s ON s.id = u.speaker_id
       WHERE u.meeting_id=$1 AND u.processing_version=m.processing_version
       ORDER BY u.order_index ASC`,
      [meetingId],
    );
    return rows;
  }
  // 전사 페이지 — findUtterances와 같은 조인·processing_version 조건. 전체 목록을 한 번에
  // 내리지 않으려고 COUNT와 LIMIT/OFFSET을 따로 묻는다 (MCP get_transcript가 쓴다).
  async findUtterancePage(
    exec: Queryable, meetingId: string, offset: number, limit: number,
  ): Promise<{ total: number; rows: TranscriptRow[] }> {
    const { rows: [count] } = await exec.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM utterance u JOIN meeting m ON m.id = u.meeting_id
       WHERE u.meeting_id=$1 AND u.processing_version=m.processing_version`,
      [meetingId],
    );
    const { rows } = await exec.query<TranscriptRow>(
      `SELECT u.id, u.start_ms, u.end_ms, u.speaker_id, s.name AS speaker_name, u.text
       FROM utterance u
       JOIN meeting m ON m.id = u.meeting_id
       LEFT JOIN speaker s ON s.id = u.speaker_id
       WHERE u.meeting_id=$1 AND u.processing_version=m.processing_version
       ORDER BY u.order_index ASC
       LIMIT $2 OFFSET $3`,
      [meetingId, limit, offset],
    );
    return { total: count.total, rows };
  }
  // These carry the clu_<n> ids the resolve endpoint needs.
  async findClusters(exec: Queryable, meetingId: string): Promise<ClusterRow[]> {
    const { rows } = await exec.query<ClusterRow>(
      `SELECT c.id, c.diar_label, c.resolved_speaker_id,
              s.name AS speaker_name, s.enrollment_status AS speaker_status,
              c.suggested_speaker_id, c.suggested_similarity,
              sg.name AS suggested_speaker_name
       FROM meeting_cluster c
       JOIN meeting m ON m.id = c.meeting_id
       LEFT JOIN speaker s ON s.id = c.resolved_speaker_id
       LEFT JOIN speaker sg ON sg.id = c.suggested_speaker_id
       WHERE c.meeting_id=$1 AND c.processing_version = m.processing_version
       ORDER BY c.diar_label ASC`,
      [meetingId],
    );
    return rows;
  }
  async findStatus(exec: Queryable, id: string) {
    const { rows } = await exec.query(
      `SELECT m.status, j.stage, j.progress, m.error, m.capture_error,
              ${STARTUP_PHASE} AS startup_phase,
              -- j.error는 m.error와 다른 사실이다 (Phase 5 스펙 §6). 재시도 대기 중인 회의는
              -- 아직 실패하지 않았으므로 m.error가 null이고, 화면이 "왜 기다리는지"를
              -- 말하려면 마지막 시도가 남긴 job 쪽 오류가 필요하다.
              -- failures는 재시도 예산 소비량이다 (Phase 6b-3 스펙 §4.1·§5.1). attempts라는
              -- 이름으로 뜻을 몰래 바꾸지 않으려고 키 이름째 바꿨다.
              CASE WHEN j.id IS NULL THEN NULL ELSE jsonb_build_object(
                'failures', j.attempts - j.interruptions,
                'max_attempts', j.max_attempts,
                'interruptions', j.interruptions,
                'next_attempt_at', j.next_attempt_at,
                'error', j.error
              ) END AS retry,
              CASE WHEN ler.id IS NULL THEN NULL ELSE jsonb_build_object(
                'status', ler.status,
                'model', ler.model,
                'error', ler.error,
                'finished_at', ler.finished_at
              ) END AS lens_extraction,
              CASE WHEN ij.id IS NULL THEN NULL ELSE jsonb_build_object(
                'status', ij.status,
                'error', ij.error,
                'updated_at', ij.updated_at
              ) END AS search_index
       FROM meeting m
       LEFT JOIN job j ON j.id = m.current_job_id
       -- 재처리 뒤 새 실행이 생기기 전까지 이전 버전의 결과를 보이지 않는다 (이슈 118).
       LEFT JOIN LATERAL (
         SELECT id, status, model, error, finished_at
         FROM lens_extraction_run
         WHERE meeting_id=m.id AND processing_version = m.processing_version
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       ) ler ON true
       LEFT JOIN LATERAL (
         SELECT id, status, error, updated_at
         FROM job
         -- text로 비교한다: ::int 캐스트는 깨진 페이로드 한 행 때문에 상태 응답 전체를 실패시킨다.
         WHERE meeting_id=m.id AND type='index_meeting'
           AND payload->>'processing_version' = m.processing_version::text
         ORDER BY created_at DESC, id DESC
         LIMIT 1
       ) ij ON true
       WHERE m.id=$1`,
      [id],
    );
    return rows[0] ?? null;
  }
  async lockById(exec: Queryable, id: string): Promise<MeetingRow | null> {
    const { rows } = await exec.query<MeetingRow>(`SELECT * FROM meeting WHERE id=$1 FOR UPDATE`, [id]);
    return rows[0] ?? null;
  }

  /** 운영자 취소 — 워커의 fail 경로는 job 소유권 가드에 막혀 회의 상태를 못 바꾸므로 API가 직접 닫는다. */
  async markCancelled(exec: Queryable, id: string, error: object): Promise<void> {
    await exec.query(
      `UPDATE meeting SET status='failed', error=$2::jsonb WHERE id=$1`,
      [id, JSON.stringify(error)],
    );
  }

  /**
   * 라이브 stop이 워커 대신 finalize할 때 쓴다 — 워커의 finalize_live_session과 같은 UPDATE
   * (설계 §4.5). capture_error는 일부러 SET 목록에 없다: error는 "이 회의의 처리가
   * 실패했는가"이고 capture_error는 "이 녹음을 어떻게 얻었는가"라 최종 패스가 성공해도
   * 캡처 중 있었던 문제(예: capture_gap)는 계속 보여야 한다.
   */
  async markUploaded(exec: Queryable, id: string, durationMs: number): Promise<void> {
    await exec.query(
      `UPDATE meeting SET status='uploaded', duration_ms=$2, error=NULL WHERE id=$1 AND status='recording'`,
      [id, durationMs],
    );
  }

  /**
   * 라이브 캡처 실패 — 종결자는 API 하나다. 워커의 get_live_input_state는 job.error를
   * 보지 않으므로 error만 넣으면 워커가 계속 tail한다 (설계 §7). markCancelled와 같은 모양이지만
   * 호출 이유(운영자 취소 vs 디스크 I/O 실패·producer 미시작)가 달라 별도 메서드로 둔다.
   */
  async markFailed(exec: Queryable, id: string, error: object): Promise<void> {
    await exec.query(
      `UPDATE meeting SET status='failed', error=$2::jsonb WHERE id=$1`,
      [id, JSON.stringify(error)],
    );
  }

  /** 라이브 첫 청크가 도착한 시각을 녹음 시각으로 찍는다. status 가드는 append가 이미
   *  recording을 잠그고 확인한 뒤 부르므로 방어적 성격이다. */
  async setRecordedAt(exec: Queryable, id: string): Promise<void> {
    await exec.query(
      `UPDATE meeting SET recorded_at=now() WHERE id=$1 AND status='recording'`,
      [id],
    );
  }

  /**
   * 재처리 가능 상태(done|failed)일 때만 버전을 올린다 — 상태 확인과 증가가 한 UPDATE라
   * 동시 요청 중 뒤에 온 쪽은 행 잠금이 풀린 뒤 바뀐 status를 다시 평가해 0행이 된다(이슈 #81).
   * 0행이면 null.
   */
  async bumpVersionForReprocess(exec: Queryable, id: string): Promise<number | null> {
    const { rows } = await exec.query<{ processing_version: number }>(
      `UPDATE meeting SET processing_version = processing_version + 1, status='uploaded', error=NULL
       WHERE id=$1 AND status IN ('done','failed') RETURNING processing_version`,
      [id],
    );
    return rows[0]?.processing_version ?? null;
  }

  async lockClusterInMeeting(exec: Queryable, meetingId: string, clusterId: string) {
    const { rows } = await exec.query(
      `SELECT id, meeting_id, processing_version, diar_label, resolved_speaker_id, (centroid IS NOT NULL) AS has_centroid
       FROM meeting_cluster WHERE id=$1 AND meeting_id=$2 FOR UPDATE`,
      [clusterId, meetingId],
    );
    return rows[0] ?? null;
  }

  async lockSpeakers(
    exec: Queryable,
    ids: string[],
  ): Promise<{ id: string; enrollment_status: string }[]> {
    if (ids.length === 0) return [];
    const { rows } = await exec.query<{ id: string; enrollment_status: string }>(
      `SELECT id, enrollment_status FROM speaker WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    return rows;
  }

  async createReadySpeaker(exec: Queryable, name: string): Promise<string> {
    const { rows } = await exec.query<{ id: string }>(
      `INSERT INTO speaker(name, enrollment_status) VALUES($1,'ready') RETURNING id`,
      [name],
    );
    return rows[0].id;
  }

  async promoteProvisional(exec: Queryable, id: string, name: string): Promise<void> {
    await exec.query(
      `UPDATE speaker SET name=$2, enrollment_status='ready'
       WHERE id=$1 AND enrollment_status='provisional'`,
      [id, name],
    );
  }

  // Resolving answers whatever the suggestion was asking, so it clears with the
  // binding — leaving it would re-offer a merge the user has just decided.
  async setClusterResolved(exec: Queryable, clusterId: string, speakerId: string) {
    await exec.query(
      `UPDATE meeting_cluster
       SET resolved_speaker_id=$2, suggested_speaker_id=NULL, suggested_similarity=NULL
       WHERE id=$1`,
      [clusterId, speakerId],
    );
  }
  async bulkAssignSpeaker(
    exec: Queryable, meetingId: string, processingVersion: number, diarLabel: string, speakerId: string,
  ): Promise<number> {
    const res = await exec.query(
      `UPDATE utterance SET speaker_id=$4
       WHERE meeting_id=$1 AND processing_version=$2 AND diar_label=$3`,
      [meetingId, processingVersion, diarLabel, speakerId],
    );
    return res.rowCount ?? 0;
  }

  async upsertClusterVoiceprint(
    exec: Queryable, clusterId: string, speakerId: string, model: string, dimension: number,
  ): Promise<void> {
    await exec.query(
      `INSERT INTO voiceprint(speaker_id, embedding, model, dimension, source, source_cluster_id)
       SELECT $2, centroid, $3, $4, 'cluster_resolve', id
       FROM meeting_cluster WHERE id=$1 AND centroid IS NOT NULL
       ON CONFLICT (source_cluster_id) WHERE source_cluster_id IS NOT NULL
       DO UPDATE SET speaker_id = EXCLUDED.speaker_id`,
      [clusterId, speakerId, model, dimension],
    );
  }

  async deleteOrphanProvisional(exec: Queryable, speakerId: string): Promise<boolean> {
    const res = await exec.query(
      `DELETE FROM speaker s
       WHERE s.id=$1 AND s.enrollment_status='provisional'
         AND NOT EXISTS (SELECT 1 FROM utterance WHERE speaker_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM meeting_cluster WHERE resolved_speaker_id=s.id)
         AND NOT EXISTS (SELECT 1 FROM meeting_cluster WHERE suggested_speaker_id=s.id)`,
      [speakerId],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async findReindexableMeetingIds(
    exec: Queryable, model: string, dim: number,
  ): Promise<{ id: string; processing_version: number }[]> {
    const { rows } = await exec.query<{ id: string; processing_version: number }>(
      // 둘 다 현재 processing_version으로 한정한다 (이슈 160). worker는 payload 버전의 발화만
      // 색인하고 옛 버전 job은 stale guard로 버리므로, 옛 발화의 누락은 채울 수 없고 옛 job은
      // 현재 버전 색인을 대신하지 못한다. job 버전은 text로 비교한다(#118 findStatus와 같은 이유).
      `SELECT m.id, m.processing_version FROM meeting m
       WHERE m.status='done'
         AND NOT EXISTS (
           SELECT 1 FROM job j WHERE j.meeting_id=m.id AND j.type='index_meeting'
             AND j.status IN ('queued','running')
             AND j.payload->>'processing_version' = m.processing_version::text)
         AND EXISTS (
           SELECT 1 FROM utterance u
           WHERE u.meeting_id=m.id AND u.processing_version = m.processing_version
             AND u.status='ok' AND u.text IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM utterance_embedding e
               WHERE e.utterance_id=u.id AND e.model=$1 AND e.dimension=$2))`,
      [model, dim],
    );
    return rows;
  }
}
