/**
 * Wire enums both runtimes must agree on.
 *
 * These lists used to live in `be/src/contracts/model-catalog.ts` and again, by
 * hand, in `fe/src/features/settings/api/types.ts`. Nothing checked the two
 * copies against each other: when the summary catalog moved from Ollama tags to
 * HF repo ids (2026-08-12) the frontend kept sending the old strings and
 * `PUT /settings/processing` answered with a bare zod union failure —
 * `Invalid input`, no mention of which field or which values were allowed.
 * The repos were separate then, so there was nowhere to put a shared type.
 * They are one workspace now, so the list lives here and both sides import it.
 *
 * It is imported by a NestJS CommonJS build and by a Vite ESM build, so anything
 * runtime-specific in here breaks one of them.
 */

/**
 * Summary/lens LLM catalog. Values are what the LLM server receives verbatim:
 * `mlx_lm.server` loads the request's `model` as an HF repo id (see
 * `be/worker/SMOKE.md`) and knows no alias but `default_model`, so the catalog
 * holds repo ids.
 */
export const SUMMARY_MODELS = [
  'mlx-community/Qwen3.5-4B-8bit',
  'mlx-community/Qwen3.5-9B-8bit',
  'mlx-community/Qwen3.5-27B-8bit',
] as const;
export type SummaryModel = (typeof SUMMARY_MODELS)[number];

/**
 * 전사 모델 전체. 이름에 Whisper가 남은 것은 설정 키·payload 필드 `whisper_model`과 같은 이유다 —
 * 바꾸면 payload 버전, 저장된 설정, SQL 함수 `model_job_refs`, CLI 옵션까지 번진다 (#186).
 */
export const WHISPER_MODELS = [
  'tiny',
  'base',
  'small',
  'medium',
  'large-v3',
  'large-v3-turbo',
  'cohere-transcribe-2',
] as const;
export type WhisperModel = (typeof WHISPER_MODELS)[number];

export const PRESET_NAMES = ['light', 'standard', 'quality'] as const;
export type PresetName = (typeof PRESET_NAMES)[number];

/** Per-stage device request. `gpu` never falls back to `cpu` — see be/CLAUDE.md. */
export const DEVICES = ['cpu', 'gpu'] as const;
export type Device = (typeof DEVICES)[number];

/**
 * 전사 언어. Whisper는 디코딩 시작 토큰으로 언어를 **하나만** 받는다 — 목록을
 * 넘길 방법이 없어서 다중 선택은 이 계약에 존재하지 않는다. 문장 안에 영어
 * 단어가 섞이는 한국어(code-switching)는 `ko` 하나로 이미 전사된다.
 *
 * 읽기(저장된 행)가 목록 밖 문자열도 받는 것은 목록을 도입하기 전에 저장된 값이 있기 때문이다.
 */
export const STT_LANGUAGES = ['auto', 'ko', 'en', 'ja', 'zh'] as const;
export type SttLanguage = (typeof STT_LANGUAGES)[number];

/**
 * 모델 역할 (모델 다운로드 관리 스펙 §4.3). 모델 목록 자체는 `WHISPER_MODELS`·`SUMMARY_MODELS`이고,
 * 고정 역할(화자 분리·화자 식별·검색 임베딩)의 모델 이름은 BE env가 정하고, worker 다운로드 스펙
 * (`be/worker/damwha_worker/models/specs.py`)은 같은 이름을 상수로 따로 둔다.
 */
export const MODEL_ROLES = [
  'stt',
  'summary',
  'diarization',
  'speaker_embedding',
  'search_embedding',
] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

export const DELETABLE_ROLES = ['stt', 'summary'] as const;

export const STT_BACKENDS = ['mlx', 'faster'] as const;
export type SttBackend = (typeof STT_BACKENDS)[number];

export function sttBackendFor(stt: Device): SttBackend {
  return stt === 'gpu' ? 'mlx' : 'faster';
}

/**
 * 모델이 도는 백엔드. Cohere Transcribe 2는 MLX 구현뿐이라 전사 장치가 gpu여야 한다 — 어느 층도
 * 장치를 대신 바꿔 주지 않는다. worker의 받기 명세(`models/specs.py` `STT_MODEL_BACKENDS`)와 같은 표다.
 */
export const STT_MODEL_BACKENDS: Record<WhisperModel, readonly SttBackend[]> = {
  'tiny': ['mlx', 'faster'],
  'base': ['mlx', 'faster'],
  'small': ['mlx', 'faster'],
  'medium': ['mlx', 'faster'],
  'large-v3': ['mlx', 'faster'],
  'large-v3-turbo': ['mlx', 'faster'],
  'cohere-transcribe-2': ['mlx'],
};

export function sttModelSupportsDevice(model: WhisperModel, device: Device): boolean {
  return STT_MODEL_BACKENDS[model].includes(sttBackendFor(device));
}

/**
 * 화면 언어 (다국어 스펙 2026-09-26 §3.1). FE와 desktop이 같은 규칙으로 기기 언어에서 고른다.
 * desktop은 런타임 의존성 0개로 패키징해 `desktop/src/i18n/locale.ts`에 사본을 둔다(이슈 247).
 */
export const UI_LANGUAGES = ['ko', 'en'] as const;
export type UiLanguage = (typeof UI_LANGUAGES)[number];

/**
 * 요약·렌즈 출력 언어 (다국어 스펙 2026-09-26 §5). `transcript`는 녹취 언어를 따른다 — 이 설정이
 * 생기기 전의 동작이다.
 */
export const SUMMARY_LANGUAGES = ['transcript', 'ko', 'en'] as const;
export type SummaryLanguage = (typeof SUMMARY_LANGUAGES)[number];

export function isUiLanguage(v: unknown): v is UiLanguage {
  return (UI_LANGUAGES as readonly unknown[]).includes(v);
}

export function isSummaryLanguage(v: unknown): v is SummaryLanguage {
  return (SUMMARY_LANGUAGES as readonly unknown[]).includes(v);
}

/**
 * 선호 언어 목록(BCP 47, `navigator.languages`·`app.getPreferredSystemLanguages()`)에서 고른다.
 * 없으면 en — 한국어도 영어도 아닌 사람에게는 영어가 더 읽힐 가능성이 높다.
 */
export function pickUiLanguage(locales: readonly string[]): UiLanguage {
  for (const raw of locales) {
    const tag = raw.trim().toLowerCase();
    for (const lang of UI_LANGUAGES) {
      if (tag === lang || tag.startsWith(`${lang}-`) || tag.startsWith(`${lang}_`)) return lang;
    }
  }
  return 'en';
}

/**
 * 공유 링크 기간(일) (공유 spec 2026-10-09 §1). "늦어도 30일 뒤에는 막힌다"는 약속이
 * 이 목록에서 나온다. be(요청 검증)·fe(기간 선택)·share-format(공유 id 규칙)·공유 서버(업로드 기간 검증)가
 * 함께 읽는다.
 */
export const SHARE_DURATION_DAYS = [1, 7, 30] as const;
export type ShareDurationDays = (typeof SHARE_DURATION_DAYS)[number];
export const DEFAULT_SHARE_DURATION_DAYS: ShareDurationDays = 7;

export function isShareDurationDays(v: unknown): v is ShareDurationDays {
  return (SHARE_DURATION_DAYS as readonly unknown[]).includes(v);
}

/**
 * 공유 동의 문구의 버전 (공유 spec 2026-10-09 §2.6). be는 현재 버전이 아닌 동의를 400으로 거절하고,
 * `meeting_share.consent_version`에 남긴다.
 */
export const SHARE_CONSENT_VERSION = 1;
