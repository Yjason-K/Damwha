import { resolveProcessingConfig, ProcessingOverrideSchema } from '../src/settings/resolve-processing';
import { resolvePreset } from '../src/settings/presets';

const global_ = resolvePreset('standard', 'ko', 'en');

describe('resolveProcessingConfig', () => {
  it('override 없음 → 전역 그대로', () => {
    expect(resolveProcessingConfig(global_, undefined, true)).toEqual(global_);
  });
  it('preset override → 통째 대체 (이름 유지)', () => {
    const r = resolveProcessingConfig(global_, { preset: 'quality' }, true);
    expect(r.preset).toBe('quality');
    expect(r.whisper_model).toBe('large-v3');
  });
  it('개별 필드 override → 얕은 병합 + preset custom + revision null (spec §5)', () => {
    const r = resolveProcessingConfig(global_, { devices: { stt: 'cpu' } }, true);
    expect(r.devices).toEqual({ diarization: 'gpu', stt: 'cpu' });
    expect(r.whisper_model).toBe('large-v3-turbo'); // 전역 유지
    expect(r.preset).toBe('custom');
    expect(r.preset_revision).toBeNull();
  });
  it('preset + 개별 필드 혼합 → preset resolve 후 병합, 결과는 custom', () => {
    const r = resolveProcessingConfig(global_, { preset: 'light', whisper_model: 'medium' }, true);
    expect(r.whisper_model).toBe('medium');
    expect(r.devices.stt).toBe('cpu'); // light 유래
    expect(r.preset).toBe('custom');
  });
  it('gpu 비적격 + 결과에 gpu → BadRequestException', () => {
    expect(() => resolveProcessingConfig(global_, undefined, false)).toThrow(/gpu/);
  });
  describe('cohere-transcribe-2는 전사 장치가 gpu여야 한다 (#186)', () => {
    const cohereGpu = { ...global_, preset: 'custom' as const, preset_revision: null,
      whisper_model: 'cohere-transcribe-2' as const };

    it('전사 장치가 cpu인 설정에 모델만 덮어쓰면 400 — 장치를 대신 바꿔 주지 않는다', () => {
      const cpu = resolvePreset('light', 'ko', 'en');
      expect(() => resolveProcessingConfig(cpu, { whisper_model: 'cohere-transcribe-2' }, true))
        .toThrow("whisper_model 'cohere-transcribe-2' requires devices.stt='gpu' (got 'cpu')");
    });
    it('light 프리셋에 모델만 덮어써도 400 (프리셋의 전사 장치가 cpu)', () => {
      expect(() => resolveProcessingConfig(
        global_, { preset: 'light', whisper_model: 'cohere-transcribe-2' }, true,
      )).toThrow(/requires devices\.stt='gpu'/);
    });
    it('장치를 함께 gpu로 주면 통과한다', () => {
      const cpu = resolvePreset('light', 'ko', 'en');
      const r = resolveProcessingConfig(
        cpu, { whisper_model: 'cohere-transcribe-2', devices: { stt: 'gpu' } }, true,
      );
      expect(r.whisper_model).toBe('cohere-transcribe-2');
      expect(r.devices.stt).toBe('gpu');
    });
    it('전역이 Cohere + gpu인데 이 기기가 gpu를 못 쓰면 기존 gpu 400으로 막힌다', () => {
      expect(() => resolveProcessingConfig(cohereGpu, undefined, false))
        .toThrow('gpu is not available on this machine (gpu_eligible=false)');
    });
    it('전역이 Cohere여도 light 프리셋으로 덮으면 프리셋의 모델로 바뀌어 통과한다', () => {
      const r = resolveProcessingConfig(cohereGpu, { preset: 'light' }, true);
      expect(r.whisper_model).toBe('small');
      expect(r.devices.stt).toBe('cpu');
    });
    it('전역이 Cohere + gpu일 때 전사 장치만 cpu로 덮으면 400', () => {
      expect(() => resolveProcessingConfig(cohereGpu, { devices: { stt: 'cpu' } }, true))
        .toThrow(/requires devices\.stt='gpu'/);
    });
  });

  it('스키마: 알 수 없는 필드 거부', () => {
    expect(ProcessingOverrideSchema.safeParse({ nope: 1 }).success).toBe(false);
  });
  it('스키마: 빈 devices 객체 거부 — 값 없이 custom 전환만 일으키는 입력 차단', () => {
    expect(ProcessingOverrideSchema.safeParse({ devices: {} }).success).toBe(false);
  });

  it('summary_model만 override → 병합 + preset custom (spec §5)', () => {
    const r = resolveProcessingConfig(global_, { summary_model: 'mlx-community/Qwen3.5-27B-8bit' }, true);
    expect(r.summary_model).toBe('mlx-community/Qwen3.5-27B-8bit');
    expect(r.whisper_model).toBe('large-v3-turbo'); // 전역 유지
    expect(r.preset).toBe('custom');
    expect(r.preset_revision).toBeNull();
  });

  it('preset override는 그 프리셋의 요약 모델을 통째로 가져온다', () => {
    const r = resolveProcessingConfig(global_, { preset: 'quality' }, true);
    expect(r.summary_model).toBe('mlx-community/Qwen3.5-27B-8bit');
    expect(r.preset).toBe('quality');
  });

  it('preset + summary_model 혼합 → 프리셋 resolve 후 요약 모델만 덮어씀, 결과 custom', () => {
    const r = resolveProcessingConfig(global_, { preset: 'light', summary_model: 'mlx-community/Qwen3.5-27B-8bit' }, true);
    expect(r.whisper_model).toBe('small');              // light 유래
    expect(r.summary_model).toBe('mlx-community/Qwen3.5-27B-8bit');    // 개별 override
    expect(r.preset).toBe('custom');
  });

  it('스키마: 목록 밖 summary_model 거부', () => {
    expect(ProcessingOverrideSchema.safeParse({ summary_model: 'gpt-9' }).success).toBe(false);
  });

  it('스키마: 목록 밖 language 거부 — job 오버라이드도 쓰기 경로다', () => {
    expect(ProcessingOverrideSchema.safeParse({ language: 'kor' }).success).toBe(false);
  });

  it('스키마: 카탈로그 language 허용 (auto 포함)', () => {
    expect(ProcessingOverrideSchema.safeParse({ language: 'en' }).success).toBe(true);
    expect(ProcessingOverrideSchema.safeParse({ language: 'auto' }).success).toBe(true);
  });

  it('프리셋 override도 전역 summary_language를 이어받는다', () => {
    expect(resolveProcessingConfig(global_, { preset: 'light' }, true).summary_language).toBe('en');
  });
  it('개별 노브 override도 전역 summary_language를 이어받는다', () => {
    expect(resolveProcessingConfig(global_, { whisper_model: 'medium' }, true).summary_language).toBe('en');
    expect(resolveProcessingConfig(global_, { preset: 'light', language: 'ja' }, true).summary_language).toBe('en');
  });
  it('override 스키마는 summary_language를 받지 않는다 — 회의별 요약 언어는 없다', () => {
    expect(ProcessingOverrideSchema.safeParse({ summary_language: 'ko' }).success).toBe(false);
  });
});
