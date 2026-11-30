# 이슈 122 구현 계획 — 화면 origin 고정

**Spec:** [설계](../specs/2026-11-30-issue-122-stable-ui-origin-design.md)

각 단계는 실패하는 테스트를 먼저 쓰고 고친다.

1. be: `parseAllowedOrigins`가 정확히 `damwha://app`만 예외로 받는다(`access-policy.spec.ts`), 그 Origin의 preflight·GET·POST가
   통과한다(`access-control.e2e-spec.ts`).
2. desktop `windows/origin.ts`: `originOf`가 `damwha://app`을 돌려주고, 권한·이동 경계·시스템 오디오가 그 origin을 허용한다.
3. desktop 새 `windows/app-protocol.ts`: 정적 서빙(§5.2 규칙 — fallback, MIME, 길이, 캐시, HEAD, `/api` 404, 경로 우회 404, 405),
   `__api`(running이면 base·instance, 아니면 503), `__migrate`(이전 중에만).
4. desktop `services/api-process.ts`: packaged에서 `ALLOWED_ORIGINS=damwha://app`.
5. desktop 새 `app/ui-origin-migration.ts`: 이전 절차와 실패 경로(§7, §9 M의 주입 사례) — 판단은 모듈, 창 조작은 deps.
6. desktop `main.ts` 배선: 두 스킴 한 번 등록, 핸들러, packaged `rendererTarget`, `allowedOrigins`, 첫 로드 전 이전.
   `scripts/package.mjs`의 `VITE_API_BASE_URL=desktop`.
7. fe 새 `shared/api/api-base.ts`(감시·빠른 모드·무효화), `client.ts` 인터셉터(GET·HEAD 1회 재전송, ApiError 정규화 앞),
   `mappers.ts` `meetingAudioUrl`, `main.tsx` 기동 대기, 재연결 안내.
8. 문서: `desktop/CLAUDE.md`(화면 origin, §6.11 예외 둘째).
9. 검증: be·desktop·fe 테스트·tsc·lint, 패키지 빌드 후 §9 S·A·B·R·M·P·X·L·D, 결과 문서.
