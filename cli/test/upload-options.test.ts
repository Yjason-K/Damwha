import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UsageError } from '../src/errors';
import { buildUploadForm, parseUploadOptions, resolveFolderId } from '../src/upload-options';

const mtime = new Date('2026-10-01T09:30:00.000Z');

async function formOf(raw: Record<string, unknown>, folderId?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'damwha-cli-'));
  const file = join(dir, 'meeting.m4a');
  writeFileSync(file, 'audio-bytes');
  return buildUploadForm(file, parseUploadOptions(raw), folderId, mtime);
}

describe('buildUploadForm', () => {
  // 이슈 155: 타입 없는 Blob은 multipart에서 application/octet-stream이 되고 be가 file must be audio/*로 거절했다.
  async function audioPart(name: string) {
    const dir = mkdtempSync(join(tmpdir(), 'damwha-cli-'));
    const file = join(dir, name);
    writeFileSync(file, 'audio-bytes');
    return (await buildUploadForm(file, parseUploadOptions({}), undefined, mtime)).get('audio') as File;
  }

  it.each([
    ['meeting.wav', 'audio/wav'],
    ['meeting.m4a', 'audio/mp4'],
    ['meeting.MP3', 'audio/mpeg'],
    ['meeting.flac', 'audio/flac'],
    ['meeting.ogg', 'audio/ogg'],
    ['meeting.opus', 'audio/ogg'],
    ['meeting.webm', 'audio/webm'],
    ['meeting.aac', 'audio/aac'],
  ])('%s의 audio 파트는 %s — 파일 이름은 그대로', async (name, type) => {
    const part = await audioPart(name);
    expect(part.type).toBe(type);
    expect(part.name).toBe(name);
  });

  it.each(['notes.txt', 'meeting', 'clip.mp4'])('오디오 확장자가 아니면(%s) 올리기 전에 UsageError', async (name) => {
    const e = await audioPart(name).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(UsageError);
    expect((e as UsageError).message).toBe(
      `Not an audio file: '${name}' (supported: .wav, .mp3, .m4a, .aac, .flac, .ogg, .oga, .opus, .webm)`,
    );
    expect((e as UsageError).key).toBe('notAudio');
  });

  it('--speakers 3 -> speakers {"min":3,"max":3}', async () => {
    const f = await formOf({ speakers: '3' });
    expect(JSON.parse(f.get('speakers') as string)).toEqual({ min: 3, max: 3 });
  });

  it('only --stt-device cpu -> processing {"devices":{"stt":"cpu"}}', async () => {
    const f = await formOf({ 'stt-device': 'cpu' });
    expect(JSON.parse(f.get('processing') as string)).toEqual({ devices: { stt: 'cpu' } });
  });

  it('preset + language -> processing has both', async () => {
    const f = await formOf({ preset: 'quality', language: 'ko' });
    expect(JSON.parse(f.get('processing') as string)).toEqual({ preset: 'quality', language: 'ko' });
  });

  it('no processing flags -> no processing field', async () => {
    const f = await formOf({});
    expect(f.has('processing')).toBe(false);
    expect(f.has('speakers')).toBe(false);
    expect(f.has('defer_lens')).toBe(false);
  });

  it('--no-lens -> defer_lens "true"; --no-summary -> defer_summary "true"', async () => {
    const f = await formOf({ 'no-lens': true, 'no-summary': true });
    expect(f.get('defer_lens')).toBe('true');
    expect(f.get('defer_summary')).toBe('true');
  });

  it('recorded_at defaults to file mtime ISO', async () => {
    const f = await formOf({});
    expect(f.get('recorded_at')).toBe('2026-10-01T09:30:00.000Z');
  });

  it('sends audio with original file name, title and folder_id', async () => {
    const f = await formOf({ title: '주간 회의' }, 'fld_2');
    const audio = f.get('audio') as File;
    expect(audio.name).toBe('meeting.m4a');
    expect(await audio.text()).toBe('audio-bytes');
    expect(f.get('title')).toBe('주간 회의');
    expect(f.get('folder_id')).toBe('fld_2');
  });
});

describe('parseUploadOptions', () => {
  it('bad preset -> UsageError listing the allowed values', () => {
    const err = (() => {
      try { parseUploadOptions({ preset: 'turbo' }); } catch (e) { return e; }
    })() as UsageError;
    expect(err).toBeInstanceOf(UsageError);
    expect(err.key).toBe('invalidOption');
    expect(err.params).toEqual({ option: 'preset', allowed: 'light, standard, quality' });
  });

  it('speakers together with min/max -> UsageError', () => {
    expect(() => parseUploadOptions({ speakers: '3', 'min-speakers': '2' })).toThrow(UsageError);
  });

  it('speakers out of range, non-integer, or min > max -> UsageError', () => {
    expect(() => parseUploadOptions({ speakers: '0' })).toThrow(UsageError);
    expect(() => parseUploadOptions({ speakers: '21' })).toThrow(UsageError);
    expect(() => parseUploadOptions({ speakers: '2.5' })).toThrow(UsageError);
    expect(() => parseUploadOptions({ 'min-speakers': '5', 'max-speakers': '2' })).toThrow(UsageError);
  });

  it('rejects bad device, language, whisper model, recorded-at', () => {
    expect(() => parseUploadOptions({ 'stt-device': 'tpu' })).toThrow(UsageError);
    expect(() => parseUploadOptions({ 'diarization-device': 'x' })).toThrow(UsageError);
    expect(() => parseUploadOptions({ language: 'fr' })).toThrow(UsageError);
    expect(() => parseUploadOptions({ 'whisper-model': 'huge' })).toThrow(UsageError);
    expect(() => parseUploadOptions({ 'recorded-at': 'yesterday' })).toThrow(UsageError);
  });

  it('cohere-transcribe-2는 카탈로그 값이라 받는다 — 전사 장치와의 조합은 API가 판정한다 (#186)', () => {
    // light 프리셋은 전사 장치가 cpu라 서버가 400으로 거절한다. CLI는 규칙을 따로 갖지 않는다.
    expect(parseUploadOptions({ preset: 'light', 'whisper-model': 'cohere-transcribe-2' })).toMatchObject({
      preset: 'light',
      whisperModel: 'cohere-transcribe-2',
    });
  });

  it('accepts camelCase keys (MCP) the same as kebab-case (CLI)', () => {
    expect(parseUploadOptions({ sttDevice: 'gpu', minSpeakers: 2 })).toMatchObject({
      sttDevice: 'gpu',
      speakers: { min: 2 },
    });
  });
});

describe('resolveFolderId', () => {
  const client = (names: string[]) => ({
    listFolders: async () => names.map((name, i) => ({ id: `fld_${i + 1}`, name })),
  });

  it('passes fld_N through without a lookup', async () => {
    const c = { listFolders: async () => { throw new Error('should not call'); } };
    expect(await resolveFolderId(c, 'fld_7')).toBe('fld_7');
  });

  it('resolves a unique name', async () => {
    expect(await resolveFolderId(client(['a', 'b']), 'b')).toBe('fld_2');
  });

  it('zero or several matches -> UsageError', async () => {
    await expect(resolveFolderId(client(['a']), 'z')).rejects.toBeInstanceOf(UsageError);
    await expect(resolveFolderId(client(['a', 'a']), 'a')).rejects.toBeInstanceOf(UsageError);
  });
});
