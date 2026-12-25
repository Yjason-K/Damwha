import { z } from 'zod';
import { SUMMARY_MODELS } from '@damwha/contracts';
import { SUMMARY_LANGUAGES } from '@damwha/contracts';
import { parseAllowedHosts, parseAllowedOrigins } from '../access/access-policy';
import { parseShareApiUrl } from '../shares/share-api-url';

/** 파서가 throw하면 그 메시지로 zod 이슈를 만든다 — 기동 실패 메시지에 env 이름이 남는다. */
const validatedBy = (parse: (raw: string) => unknown) => (raw: string, ctx: z.RefinementCtx) => {
  try {
    parse(raw);
  } catch (e) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: (e as Error).message });
  }
};

const EnvSchema = z.object({
  PORT: z.coerce.number().default(3000),
  // 기본은 loopback이다(spec 2026-10-08 §3.5) — pnpm dev가 API를 LAN에 열던 0.0.0.0을 버린다.
  // 바깥에서 닿아야 하는 컨테이너는 deploy/api.Dockerfile이 ENV HOST=0.0.0.0을 준다.
  // desktop은 그와 무관하게 127.0.0.1을 마지막에 덮어쓴다(desktop/src/services/api-process.ts).
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string(),
  STORAGE_ROOT: z.string().default('./storage'),
  MAX_UPLOAD_BYTES: z.coerce.number().default(1_073_741_824),
  REAPER_STALE_MINUTES: z.coerce.number().default(30),
  // 앱(Electron)이 자식 env에 얹는 이번 실행의 worker 신분. 기본값을 두지 않는다 —
  // **없음이 곧 "앱이 띄운 API가 아니다"**라는 신호이고, 그때 기동 회수는 돌지 않는다.
  WORKER_ID: z.string().optional(),
  // 앱(Electron)이 이번 실행의 API에 얹는 인스턴스 nonce. /health가 그대로 돌려줘 CLI가 "내가 닿은 포트가
  // 이 앱이 띄운 API인지" 확인한다 — 없으면 null(앱 밖 실행).
  DAMWHA_INSTANCE: z.string().optional(),
  // 앱이 알려 주는 번들 안 CLI 런처 절대 경로. 있어야 /integrations가 켜진다(spec 2026-10-20 §2.7).
  DAMWHA_CLI_LAUNCHER: z.string().optional(),
  // speaker-diarization-3.1 is broken under the installed pyannote.audio 4.x:
  // segmentation is fine but clustering collapses every speaker into one label
  // (measured on mtg_5 — 105 utterances on one label vs 3 on the other for a
  // two-person interview; same turn boundaries, correct 2-way split under
  // community-1). community-1 is pyannote 4.x's own diarization pipeline.
  DIARIZATION_MODEL: z.string().default('pyannote/speaker-diarization-community-1'),
  EMBEDDING_MODEL: z.string().default('speechbrain/spkrec-ecapa-voxceleb'),
  EMBEDDING_DIM: z.coerce.number().default(192),
  // Two-tier identification. At/above IDENTIFY_THRESHOLD a cluster binds to the
  // matched speaker; down to IDENTIFY_SUGGEST_THRESHOLD it only records the
  // candidate for the user to confirm. Defaults are set from the local eval
  // (`worker/scripts/eval_speaker_id.py --halves`): different-speaker centroid
  // pairs topped out at 0.71 and same-speaker half-splits floored at 0.97, so 0.80
  // binds with margin over every observed negative while 0.60 keeps the ambiguous
  // band visible instead of silently merging it. Retune with the eval, not by feel.
  IDENTIFY_THRESHOLD: z.coerce.number().default(0.8),
  IDENTIFY_SUGGEST_THRESHOLD: z.coerce.number().default(0.6),
  SEARCH_EMBEDDING_MODEL: z.string().default('BAAI/bge-m3'),
  // utterance_embedding.embedding이 vector(1024)다(마이그레이션 002). 다른 차원은 색인 잡이
  // 전부 영구 실패하므로 기동에서 막는다.
  SEARCH_EMBEDDING_DIM: z.coerce
    .number()
    .int()
    .default(1024)
    .refine((n) => n === 1024, 'SEARCH_EMBEDDING_DIM must be 1024 (utterance_embedding is vector(1024))'),
  EMBED_SERVICE_URL: z.string().default('http://127.0.0.1:8100'),
  // Mac이 바쁘면 첫 응답이 1.4초까지 늦었다(이슈 290). 서비스가 꺼져 있으면 연결이 바로 거절돼 기다리지 않는다.
  EMBED_SERVICE_TIMEOUT_MS: z.coerce.number().default(3000),
  EMBED_SERVICE_ALLOW_NON_LOOPBACK: z.string().default('false'),
  SEARCH_RRF_K: z.coerce.number().default(60),
  SEARCH_CANDIDATE_K: z.coerce.number().default(100),
  // 의미 검색이 받아들이는 최대 코사인 거리. bge-m3로 잰 값이다 — 맞는 질의 12개의 1위는 모두 0.454 이하,
  // 무관한 질의 12개 중 10개는 0.513 이상(이슈 295). 모델을 바꾸면 다시 잰다.
  SEARCH_MAX_DISTANCE: z.coerce.number().default(0.5),
  LENS_LLM_MODEL: z.string().default('mlx-community/Qwen3.5-4B-8bit'),
  // 목록 밖 값이면 API가 시작에 실패한다 — 의도된 breaking change (spec §2).
  // 조용히 목록 안 값으로 강등하면 "고른 적 없는 모델로 요약"이 된다.
  SUMMARY_LLM_MODEL: z.enum(SUMMARY_MODELS).default('mlx-community/Qwen3.5-4B-8bit'),
  // 요약·렌즈 출력 언어의 기본값(다국어 스펙 §3.2·§5.1). 저장된 처리 설정에 값이 없을 때만 쓴다.
  // desktop이 API를 띄울 때 기기 언어(ko/en)를 넣는다 — 그래서 사람이 고르기 전에는 기기 언어를 따른다.
  // desktop 없이 띄우면 transcript(녹취 언어 따름) — 이 설정이 생기기 전의 동작이다.
  // 목록 밖 값이면 기동 실패(SUMMARY_LLM_MODEL과 같은 이유).
  SUMMARY_LANGUAGE: z.enum(SUMMARY_LANGUAGES).default('transcript'),
  // 공개 데모 읽기 전용 스위치(설계 §3.6). app.module이 기동 시 읽어 DEMO_READ_ONLY 토큰으로 가드에 넘긴다.
  DEMO_READ_ONLY: z.enum(['true', 'false']).default('false'),
  // 로컬 API 접근 제어(spec 2026-10-08 §3.4). 같은 origin 말고 /api를 부를 수 있는 Origin(쉼표 구분,
  // 정확히 일치)과, loopback 말고 허용할 Host 이름.
  ALLOWED_ORIGINS: z.string().default('').superRefine(validatedBy(parseAllowedOrigins)),
  ALLOWED_HOSTS: z.string().default('').superRefine(validatedBy(parseAllowedHosts)),
  // 공유 서버(share/, 개인 서버 + Cloudflare Tunnel)의 origin (spec selfhost-v2 §2.4·§2.7). 개발은 be/.env의
  // http://localhost:8787. 기본값이 운영 주소라 packaged 앱은 따로 넘기지 않는다 — desktop은 상속 env의 값을 지운다.
  SHARE_API_URL: z.string().default('https://damwha-share.0kimjae.dev').superRefine(validatedBy(parseShareApiUrl)),
})
  // job payload 스키마와 worker가 같은 순서를 요구한다. 여기서 막지 않으면 API는 뜨고 회의 처리만 매번 실패한다.
  .refine((e) => e.IDENTIFY_SUGGEST_THRESHOLD <= e.IDENTIFY_THRESHOLD, {
    path: ['IDENTIFY_SUGGEST_THRESHOLD'],
    message: 'IDENTIFY_SUGGEST_THRESHOLD must not exceed IDENTIFY_THRESHOLD',
  });

export type Env = z.infer<typeof EnvSchema>;
export function loadEnv(): Env {
  return EnvSchema.parse(process.env);
}
export const ENV = new Proxy({} as Env, {
  get: (_t, prop: string) => loadEnv()[prop as keyof Env],
});

// Narrow reader for decorator/module metadata, which is evaluated at import time —
// before tests set DATABASE_URL, so the full schema would not parse yet.
export function maxUploadBytes(): number {
  const v = Number(process.env.MAX_UPLOAD_BYTES);
  return Number.isFinite(v) && v > 0 ? v : 1_073_741_824;
}
