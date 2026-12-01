import { z } from 'zod';
import { STT_LANGUAGES, SUMMARY_LANGUAGES } from '@damwha/contracts';
import { DeviceSchema, WHISPER_MODELS } from '../contracts/job-payload.schema';
import { SUMMARY_MODELS } from '../contracts/model-catalog';
import { loadEnv } from '../config/env';
import { ProcessingConfig, resolvePreset } from './presets';
import { Logger } from '@nestjs/common';

const log = new Logger('ProcessingConfig');

// 언어는 읽기와 쓰기가 비대칭이다. 쓰기는 카탈로그로 조인다 — 이 필드는 예전에
// FE의 자유 텍스트 입력이었고, `kor`/`한국어` 같은 값이 검증 없이 whisper까지
// 그대로 흘러 조용히 엉뚱하게 디코딩됐다. 읽기는 계속 자유 문자열이다: 조이기
// 전에 저장된 행과 env `STT_LANGUAGE`(자유값)를 400/파싱 실패로 만들지 않는다.
const storedLanguageSchema = z.string().trim().min(1);
const putLanguageSchema = z.enum(STT_LANGUAGES);
// 요약 언어는 처음부터 카탈로그로 조인다 — language와 달리 조이기 전에 저장된 자유값이 없다.
const summaryLanguageSchema = z.enum(SUMMARY_LANGUAGES);

const devicesSchema = z.object({ diarization: DeviceSchema, stt: DeviceSchema }).strict();
const namedPresetSchema = <L extends z.ZodTypeAny, S extends z.ZodTypeAny>(
  language: L, summaryLanguage: S,
) =>
  z.object({
    preset: z.enum(['light', 'standard', 'quality']),
    language,
    summary_language: summaryLanguage,
  }).strict();

// 읽기(저장값 파싱) — summary_model은 optional. 이 필드가 없던 시절에 저장된
// custom 행이 있고, 그 행들의 실제 이전 동작은 env 값이었다 (spec §2).
export const StoredProcessingValueSchema = z.union([
  z.object({
    preset: z.literal('custom'),
    language: storedLanguageSchema,
    whisper_model: z.enum(WHISPER_MODELS),
    devices: devicesSchema,
    summary_model: z.enum(SUMMARY_MODELS).optional(),
    // summary_language 부재 = "이 행이 쓰일 당시엔 이 설정이 없었다" → env (summary_model과 같은 규칙).
    summary_language: summaryLanguageSchema.optional(),
  }).strict(),
  namedPresetSchema(storedLanguageSchema, summaryLanguageSchema.optional()),
]);
export type StoredProcessingValue = z.infer<typeof StoredProcessingValueSchema>;

// 쓰기(PUT body) — custom은 전 필드 필수. 이름 프리셋은 이름+언어+요약 언어만(개별 노브 혼입 400).
// discriminatedUnion: preset으로 가지를 골라 실패를 그 필드 경로로 낸다. 평범한 union은 경로 없는 Invalid input 하나뿐이다 (이슈 115).
export const PutProcessingValueSchema = z.discriminatedUnion('preset', [
  z.object({
    preset: z.literal('custom'),
    language: putLanguageSchema,
    whisper_model: z.enum(WHISPER_MODELS),
    devices: devicesSchema,
    summary_model: z.enum(SUMMARY_MODELS),
    summary_language: summaryLanguageSchema,
  }).strict(),
  namedPresetSchema(putLanguageSchema, summaryLanguageSchema),
]);
export type PutProcessingValue = z.infer<typeof PutProcessingValueSchema>;

// env는 v1 형태(WHISPER_DEVICE 단일 값) — v1과 동일 매핑으로 v2 config 변환 (spec §1)
export function envFallbackProcessingConfig(): ProcessingConfig {
  const env = loadEnv();
  if (env.WHISPER_DEVICE === 'cuda') log.warn('WHISPER_DEVICE=cuda — treating as cpu (cuda is a non-goal)');
  const dev = env.WHISPER_DEVICE === 'mps' ? ('gpu' as const) : ('cpu' as const);
  return {
    preset: 'custom', preset_revision: null, language: env.STT_LANGUAGE,
    whisper_model: env.WHISPER_MODEL, devices: { diarization: dev, stt: dev },
    summary_model: env.SUMMARY_LLM_MODEL,
    summary_language: env.SUMMARY_LANGUAGE,
  };
}

export function resolveStoredValue(value: StoredProcessingValue): ProcessingConfig {
  const summaryLanguage = value.summary_language ?? loadEnv().SUMMARY_LANGUAGE;
  if (value.preset === 'custom') {
    return {
      preset: 'custom', preset_revision: null, language: value.language,
      whisper_model: value.whisper_model, devices: value.devices,
      // 필드 부재는 "이 행이 쓰일 당시엔 env가 진실이었다"는 뜻 (spec §2).
      // 저장된 값이 있으면 언제나 그 값이 진실이다.
      summary_model: value.summary_model ?? loadEnv().SUMMARY_LLM_MODEL,
      summary_language: summaryLanguage,
    };
  }
  return resolvePreset(value.preset, value.language, summaryLanguage);
}
