import { describe, expect, it, test } from "vitest";
import {
  PRESET_NAMES,
  STT_LANGUAGES,
  SUMMARY_MODELS,
  WHISPER_MODELS,
} from "@damwha/contracts";

import {
  modelShortLabel,
  PRESET_META,
  PRESET_META_REVISION,
  PRESET_ORDER,
  STT_LANGUAGE_OPTIONS,
  SUMMARY_MODEL_OPTIONS,
  sttLanguageOptions,
  WHISPER_MODEL_OPTIONS,
} from "./presets";

describe("PRESET_META — 요약 모델", () => {
  it("프리셋별 요약 모델 매핑이 BE와 일치한다", () => {
    expect(PRESET_META.light.summary_model).toBe(
      "mlx-community/Qwen3.5-4B-8bit",
    );
    expect(PRESET_META.standard.summary_model).toBe(
      "mlx-community/Qwen3.5-9B-8bit",
    );
    expect(PRESET_META.quality.summary_model).toBe(
      "mlx-community/Qwen3.5-27B-8bit",
    );
  });

  it("모든 프리셋의 요약 모델이 선택지 목록 안에 있다", () => {
    const values = SUMMARY_MODEL_OPTIONS.map((o) => o.value);
    for (const name of PRESET_ORDER) {
      expect(values).toContain(PRESET_META[name].summary_model);
    }
  });

  it("BE 프리셋 revision과 맞춘다", () => {
    expect(PRESET_META_REVISION).toBe("2026-08-12.3");
  });
});

test("modelShortLabel — 셀렉트 라벨의 ' — ' 앞부분, 목록 밖은 repo 마지막 조각", () => {
  expect(modelShortLabel("stt", "large-v3-turbo")).toBe("large-v3-turbo");
  expect(modelShortLabel("stt", "tiny")).toBe("tiny");
  expect(modelShortLabel("summary", "mlx-community/Qwen3.5-9B-8bit")).toBe(
    "qwen3.5 9B",
  );
  expect(modelShortLabel("summary", "org/custom-lens")).toBe("custom-lens");
  expect(modelShortLabel("diarization", "pyannote/x")).toBe("x");
});

test("모든 프리셋의 화자 분리는 GPU다 — 장치 안내가 GPU 아닌 단계만 말하는 전제", () => {
  expect([...PRESET_ORDER].sort()).toEqual([...PRESET_NAMES].sort());
  expect(
    PRESET_NAMES.filter((p) => PRESET_META[p].devices.diarization !== "gpu"),
  ).toEqual([]);
});

test("모델 셀렉트 순서는 카탈로그 순서를 그대로 따른다", () => {
  expect(WHISPER_MODEL_OPTIONS.map((o) => o.value)).toEqual([
    ...WHISPER_MODELS,
  ]);
  expect(SUMMARY_MODEL_OPTIONS.map((o) => o.value)).toEqual([
    ...SUMMARY_MODELS,
  ]);
});

test("sttLanguageOptions — 카탈로그 밖 저장값은 목록 끝에 얹는다", () => {
  const options = sttLanguageOptions("fr");
  expect(options.slice(0, -1)).toEqual(STT_LANGUAGE_OPTIONS);
  expect(options.at(-1)?.value).toBe("fr");
  expect(sttLanguageOptions(STT_LANGUAGES[0])).toEqual(STT_LANGUAGE_OPTIONS);
});

test("Cohere Transcribe 2가 전사 모델 목록에 있고 검증 범위와 GPU 전용임을 적는다 (#186)", () => {
  const option = WHISPER_MODEL_OPTIONS.find((o) => o.value === "cohere-transcribe-2");
  expect(option?.label).toBe("Cohere Transcribe 2 — 한국어에서 검증, GPU 전용");
  expect(modelShortLabel("stt", "cohere-transcribe-2")).toBe("Cohere Transcribe 2");
});
