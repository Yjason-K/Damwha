import {
  STT_LANGUAGES,
  SUMMARY_MODELS,
  WHISPER_MODELS,
} from "@damwha/contracts";
import type {
  Device,
  PresetName,
  SttLanguage,
  SummaryModel,
  WhisperModel,
} from "../api/types";

/**
 * 프리셋 카드 표시용 메타. 카드 요약 표시 전용이며, 저장 시엔 프리셋 이름(과 전사·요약 언어)만
 * 보내고 서버가 resolve한다. 예전 `desc` 문구("64GB+")는 서버 추천 규칙과 달라 48GB Mac에
 * "고품질 · 권장"과 "64GB+ 램에 알맞아요"가 함께 떴다.
 */
export const PRESET_META: Record<
  PresetName,
  {
    label: string;
    desc: string;
    whisper_model: WhisperModel;
    devices: { diarization: Device; stt: Device };
    summary_model: SummaryModel;
  }
> = {
  light: {
    label: "가볍게",
    desc: "16GB 미만 램에 알맞아요",
    whisper_model: "small",
    devices: { diarization: "gpu", stt: "cpu" },
    summary_model: "mlx-community/Qwen3.5-4B-8bit",
  },
  standard: {
    label: "표준",
    desc: "16–48GB 램에 알맞아요",
    whisper_model: "large-v3-turbo",
    devices: { diarization: "gpu", stt: "gpu" },
    summary_model: "mlx-community/Qwen3.5-9B-8bit",
  },
  quality: {
    label: "고품질",
    desc: "48GB 이상 램에 알맞아요",
    whisper_model: "large-v3",
    devices: { diarization: "gpu", stt: "gpu" },
    summary_model: "mlx-community/Qwen3.5-27B-8bit",
  },
};

export const PRESET_ORDER: PresetName[] = ["light", "standard", "quality"];

/**
 * PRESET_META가 반영한 BE 프리셋 정의 revision. GET 응답의 preset_revision과
 * 다르면 서버 프리셋이 갱신된 것 — 카드 요약이 실제와 다를 수 있음을 UI에
 * 알린다 (드리프트 감지).
 */
export const PRESET_META_REVISION = "2026-08-12.3";

/**
 * 라벨을 Record로 두는 이유 — 배열이던 시절에는 `@damwha/contracts`에 모델이 늘어도 셀렉트에는
 * 안 나타난 채 조용했다.
 */
const WHISPER_MODEL_LABELS: Record<WhisperModel, string> = {
  tiny: "tiny — 가장 빠름, 낮은 정확도",
  base: "base",
  small: "small",
  medium: "medium",
  "large-v3": "large-v3 — 가장 정확, 느림",
  "large-v3-turbo": "large-v3-turbo — 권장 균형",
  "cohere-transcribe-2": "Cohere Transcribe 2 — 한국어에서 검증, GPU 전용",
};

export const WHISPER_MODEL_OPTIONS: { value: WhisperModel; label: string }[] =
  WHISPER_MODELS.map((value) => ({
    value,
    label: WHISPER_MODEL_LABELS[value],
  }));

const SUMMARY_MODEL_LABELS: Record<SummaryModel, string> = {
  "mlx-community/Qwen3.5-4B-8bit": "qwen3.5 4B — 가장 빠름, 8GB 램",
  "mlx-community/Qwen3.5-9B-8bit": "qwen3.5 9B — 균형, 16GB+ 램",
  "mlx-community/Qwen3.5-27B-8bit": "qwen3.5 27B — 가장 정확, 48GB+ 램",
};

export const SUMMARY_MODEL_OPTIONS: { value: SummaryModel; label: string }[] =
  SUMMARY_MODELS.map((value) => ({
    value,
    label: SUMMARY_MODEL_LABELS[value],
  }));

/** 라벨 Record를 베끼지 않으려고 셀렉트 라벨에서 파생한다. 렌즈 env 값처럼 카탈로그 밖 이름도 온다. */
export function modelShortLabel(role: string, name: string): string {
  const label =
    role === "stt"
      ? WHISPER_MODEL_LABELS[name as WhisperModel]
      : role === "summary"
        ? SUMMARY_MODEL_LABELS[name as SummaryModel]
        : undefined;
  if (label) return label.split(" — ")[0];
  return name.split("/").pop() ?? name;
}

const STT_LANGUAGE_LABELS: Record<SttLanguage, string> = {
  auto: "자동 감지",
  ko: "한국어",
  en: "영어",
  ja: "일본어",
  zh: "중국어",
};

export const STT_LANGUAGE_OPTIONS: { value: string; label: string }[] =
  STT_LANGUAGES.map((value) => ({ value, label: STT_LANGUAGE_LABELS[value] }));

export function isSttLanguage(value: string): value is SttLanguage {
  return (STT_LANGUAGES as readonly string[]).includes(value);
}

/**
 * 서버는 읽기만 관대하고 쓰기는 카탈로그로 조인다(BE `processing-config.ts`). 카탈로그 밖
 * 저장값을 얹지 않으면 셀렉트가 빈칸으로 보여 사용자가 무엇이 걸려 있는지 모른 채 다른 언어로
 * 덮어쓰게 된다.
 */
export function sttLanguageOptions(
  current: string,
): { value: string; label: string }[] {
  if (isSttLanguage(current)) return STT_LANGUAGE_OPTIONS;
  return [
    ...STT_LANGUAGE_OPTIONS,
    { value: current, label: `${current} — 목록에 없는 값` },
  ];
}

/**
 * 프리셋 카드의 장치 안내 — GPU가 아닌 단계만 적는다. 매 카드에
 * "화자 분리 GPU · 전사 GPU"를 되풀이하면 다른 점(가볍게의 CPU 전사)이 묻히고 카드만 줄바꿈된다.
 */
export function cpuStagesNote(devices: {
  diarization: Device;
  stt: Device;
}): string | null {
  const cpu = [
    devices.diarization === "cpu" ? "화자 분리" : null,
    devices.stt === "cpu" ? "전사" : null,
  ].filter((x) => x !== null);
  return cpu.length === 0 ? null : `${cpu.join("·")}는 CPU로 처리해요`;
}

export function deviceSummary(devices: {
  diarization: Device;
  stt: Device;
}): string {
  return `화자 분리 ${devices.diarization.toUpperCase()} · 전사 ${devices.stt.toUpperCase()}`;
}
