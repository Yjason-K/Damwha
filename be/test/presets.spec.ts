import { PRESET_REVISION, resolvePreset } from '../src/settings/presets';
import { SUMMARY_MODELS } from '../src/contracts/model-catalog';

describe('resolvePreset — 요약 모델', () => {
  it('프리셋별 요약 모델 매핑', () => {
    expect(resolvePreset('light', 'ko', 'transcript').summary_model).toBe('mlx-community/Qwen3.5-4B-8bit');
    expect(resolvePreset('standard', 'ko', 'transcript').summary_model).toBe('mlx-community/Qwen3.5-9B-8bit');
    expect(resolvePreset('quality', 'ko', 'transcript').summary_model).toBe('mlx-community/Qwen3.5-27B-8bit');
  });

  it('모든 프리셋의 요약 모델은 카탈로그 안에 있다', () => {
    for (const name of ['light', 'standard', 'quality'] as const) {
      expect(SUMMARY_MODELS).toContain(resolvePreset(name, 'ko', 'transcript').summary_model);
    }
  });

  // 정의를 바꾸면 revision도 올린다 — 같은 revision 아래 정의가 둘이면 기록된 job을 재현할 수 없다.
  // 정의를 바꿀 때는 아래 표에 새 revision 줄을 더한다. 기존 줄을 고쳐 통과시키지 않는다.
  it('지금 revision의 프리셋 정의가 그 revision으로 기록된 정의와 같다', () => {
    const KNOWN: Record<string, unknown> = {
      '2026-08-12.3': {
        light: { whisper_model: 'small', devices: { diarization: 'gpu', stt: 'cpu' }, summary_model: 'mlx-community/Qwen3.5-4B-8bit' },
        standard: { whisper_model: 'large-v3-turbo', devices: { diarization: 'gpu', stt: 'gpu' }, summary_model: 'mlx-community/Qwen3.5-9B-8bit' },
        quality: { whisper_model: 'large-v3', devices: { diarization: 'gpu', stt: 'gpu' }, summary_model: 'mlx-community/Qwen3.5-27B-8bit' },
      },
    };
    const now = Object.fromEntries((['light', 'standard', 'quality'] as const).map((n) => {
      const { whisper_model, devices, summary_model } = resolvePreset(n, 'ko', 'transcript');
      return [n, { whisper_model, devices, summary_model }];
    }));
    expect(KNOWN[PRESET_REVISION]).toEqual(now);
  });

  it('프리셋 정의가 바뀌었으므로 revision을 올린다', () => {
    expect(PRESET_REVISION).toBe('2026-08-12.3');
  });
});
