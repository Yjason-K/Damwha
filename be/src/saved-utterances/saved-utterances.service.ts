import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SavedUtterancesRepository } from './saved-utterances.repository';
import { SavedCursor, SavedUtteranceRow } from './saved-utterances.types';
import { isIso8601 } from '../common/iso8601';

const UTTERANCE_ID_RE = /^utt_[1-9][0-9]*$/;
const MEETING_ID_RE = /^mtg_[1-9][0-9]*$/;
const SAVED_ID_RE = /^sav_[1-9][0-9]*$/;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function cursorEncode(row: SavedUtteranceRow) {
  const payload: SavedCursor = {
    meeting_at: row.meeting_sort_at.toISOString(),
    meeting_id: row.meeting_id,
    created_at: row.created_at.toISOString(),
    id: row.id,
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

// 커서도 그대로 ::timestamptz로 간다 — Postgres가 받는 값만 통과시킨다 (이슈 116).
function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && isIso8601(value);
}

function cursorDecode(raw: string): SavedCursor {
  try {
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      !isTimestamp(value?.meeting_at)
      || typeof value?.meeting_id !== 'string' || !MEETING_ID_RE.test(value.meeting_id)
      || !isTimestamp(value?.created_at)
      || typeof value?.id !== 'string' || !SAVED_ID_RE.test(value.id)
    ) throw new Error();
    return {
      meeting_at: value.meeting_at, meeting_id: value.meeting_id,
      created_at: value.created_at, id: value.id,
    };
  } catch { throw new BadRequestException('cursor is invalid'); }
}

function map(row: SavedUtteranceRow) {
  return {
    id: row.id, utterance_id: row.utterance_id, text: row.text,
    speaker_id: row.speaker_id, speaker_name: row.speaker_name,
    start_ms: row.start_ms, created_at: row.created_at,
    meeting: { id: row.meeting_id, title: row.meeting_title, recorded_at: row.recorded_at },
  };
}

@Injectable()
export class SavedUtterancesService {
  constructor(private readonly db: DatabaseService, private readonly repo: SavedUtterancesRepository) {}

  async list(query: Record<string, string | undefined>) {
    const rawLimit = query.limit ? Number(query.limit) : DEFAULT_LIMIT;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > MAX_LIMIT) throw new BadRequestException('limit must be 1–100');
    const rows = await this.repo.list(this.db.pool, rawLimit, query.cursor ? cursorDecode(query.cursor) : null);
    const page = rows.slice(0, rawLimit);
    return { items: page.map(map), next_cursor: rows.length > rawLimit ? cursorEncode(page[page.length - 1]) : null };
  }

  async ids(raw: unknown) {
    if (typeof raw !== 'string' || !MEETING_ID_RE.test(raw)) throw new BadRequestException('meeting_id is invalid');
    return { utterance_ids: await this.repo.savedIdsByMeeting(this.db.pool, raw) };
  }

  async save(utteranceId: string, body: { text_snapshot?: unknown }) {
    if (!UTTERANCE_ID_RE.test(utteranceId)) throw new NotFoundException('utterance not found');
    if (typeof body.text_snapshot !== 'string') throw new BadRequestException('text_snapshot must be a string');
    const text = body.text_snapshot.trim();
    if (text.length < 1 || text.length > 4000) throw new BadRequestException('text_snapshot must be 1–4000 characters');
    return this.db.withTransaction(async (client) => {
      const candidate = await this.repo.findSaveCandidate(client, utteranceId);
      if (!candidate) throw new NotFoundException('utterance not found');
      const id = await this.repo.save(client, { utteranceId, meetingId: candidate.meeting_id, text, speakerName: candidate.speaker_name, startMs: candidate.start_ms });
      return map((await this.repo.findById(client, id))!);
    });
  }

  // A saved id reaches every save, including one whose source utterance is
  // gone (utterance_id NULL); an utterance id keeps the transcript's toggle.
  async remove(id: string) {
    if (SAVED_ID_RE.test(id)) return this.repo.removeById(this.db.pool, id);
    if (UTTERANCE_ID_RE.test(id)) return this.repo.removeByUtterance(this.db.pool, id);
    throw new NotFoundException('saved utterance not found');
  }
}
