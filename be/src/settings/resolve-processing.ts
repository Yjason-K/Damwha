import { z } from 'zod';
import { BadRequestException } from '@nestjs/common';
import { STT_LANGUAGES } from '@damwha/contracts';
import { DeviceSchema } from '../contracts/job-payload.schema';
import { SUMMARY_MODELS, WHISPER_MODELS, sttModelSupportsDevice } from '@damwha/contracts';
import { ProcessingConfig, resolvePreset } from './presets';

// job 오버라이드 — PUT 스키마와 별개(혼합 허용, 의도된 비대칭; spec §5)
export const ProcessingOverrideSchema = z.object({
  preset: z.enum(['light', 'standard', 'quality']).optional(),
  whisper_model: z.enum(WHISPER_MODELS).optional(),
  devices: z.object({ diarization: DeviceSchema.optional(), stt: DeviceSchema.optional() })
    .strict()
    .refine((d) => d.diarization !== undefined || d.stt !== undefined,
            'devices must set diarization or stt')
    .optional(),
  // 쓰기 경로 — PUT과 같은 카탈로그로 조인다 (processing-config.ts의 비대칭 주석 참고)
  language: z.enum(STT_LANGUAGES).optional(),
  summary_model: z.enum(SUMMARY_MODELS).optional(),
}).strict();
export type ProcessingOverride = z.infer<typeof ProcessingOverrideSchema>;

/**
 * 모델이 그 전사 장치에서 도는지 (cohere-transcribe-2는 gpu뿐). 완전히 해석한 결과에 건다 —
 * 프리셋이 장치를 정하므로 요청 본문만 봐서는 알 수 없다. 장치를 대신 바꿔 주지 않는다:
 * payload가 곧 동작이고, gpu를 cpu로 내리지 않는 규칙과 같다.
 */
export function assertSttModelDevice(cfg: Pick<ProcessingConfig, 'whisper_model' | 'devices'>): void {
  if (sttModelSupportsDevice(cfg.whisper_model, cfg.devices.stt)) return;
  const need = cfg.devices.stt === 'gpu' ? 'cpu' : 'gpu';
  throw new BadRequestException(
    `whisper_model '${cfg.whisper_model}' requires devices.stt='${need}' (got '${cfg.devices.stt}')`,
  );
}

export function resolveProcessingConfig(
  global: ProcessingConfig, override: ProcessingOverride | undefined, gpuEligible: boolean,
): ProcessingConfig {
  let cfg = global;
  if (override?.preset) {
    cfg = resolvePreset(override.preset, override.language ?? global.language, global.summary_language);
  }
  const individual = override && (override.whisper_model !== undefined ||
    override.devices !== undefined || override.language !== undefined ||
    override.summary_model !== undefined);
  if (override && individual) {
    cfg = {
      preset: 'custom',
      preset_revision: null,
      language: override.language ?? cfg.language,
      whisper_model: override.whisper_model ?? cfg.whisper_model,
      devices: {
        diarization: override.devices?.diarization ?? cfg.devices.diarization,
        stt: override.devices?.stt ?? cfg.devices.stt,
      },
      summary_model: override.summary_model ?? cfg.summary_model,
      // 회의별 요약 언어는 없다 — 전역 값을 그대로 잇는다 (다국어 스펙 §5.1).
      summary_language: cfg.summary_language,
    };
  }
  assertSttModelDevice(cfg);
  if (!gpuEligible && (cfg.devices.diarization === 'gpu' || cfg.devices.stt === 'gpu')) {
    throw new BadRequestException('gpu is not available on this machine (gpu_eligible=false)');
  }
  return cfg;
}
