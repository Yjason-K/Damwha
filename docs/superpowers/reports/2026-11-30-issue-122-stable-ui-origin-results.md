# 이슈 122 구현 결과 — 화면 origin을 `damwha://app`으로 고정

- 작성일: 2026-11-30
- [설계](../specs/2026-11-30-issue-122-stable-ui-origin-design.md)
- [계획](../plans/2026-11-30-issue-122-stable-ui-origin.md)
- 기준 커밋: `992c7d7367f0994c2436b6c4cf45943ba1f1ce8e` (dev)
- 브랜치: `fix/issue-122-stable-ui-origin`
- 커밋·푸시: 수행하지 않음.

## 변경

- **be:** `ALLOWED_ORIGINS`가 정확히 `damwha://app`만 예외로 받는다(`access/access-policy.ts`). 접근 제어 미들웨어는 손대지 않았다.
- **desktop:**
  - `windows/app-protocol.ts` — 정적 서빙, `__api`, `__migrate`.
  - `windows/origin.ts` — `APP_ORIGIN`, `damwha:` origin 판정.
  - `services/api-process.ts` — packaged `ALLOWED_ORIGINS=damwha://app`.
  - `app/ui-origin-migration.ts`와 `windows/migration-window.ts` — 옛 설정 1회 이전.
  - `main.ts` 배선 — 두 스킴 특권 등록, packaged 화면 `damwha://app/`, 첫 로드 전 이전.
  - `scripts/package.mjs` — `VITE_API_BASE_URL=desktop`.
- **fe:**
  - `shared/api/api-base.ts` — `__api` 감시, 빠른 모드, 무효화.
  - `shared/api/desktop-api-base.ts` — 요청 base, GET·HEAD 1회 재전송.
  - `main.tsx` boot, `ui/reconnect-banner.tsx`, `meetingAudioUrl`의 런타임 base, 문구(ko/en).
- **설계 밖에서 실측으로 더한 것 — 시스템 오디오 관문.**
  - 패키지 앱 검증에서 `damwha://app` 문서의 `damwha-audio://` fetch가 Origin도 referrer도 싣지 않아 늘 403임을 찾았다.
  - Electron 44.3 시제품으로 재현했다. 페이지가 `referrer`·`referrerPolicy`를 지정해도 실리지 않았다.
  - `webRequest.onBeforeRequest`는 호출 프레임(`frame.url`·`frame.origin`)을 주고 `cancel`이 된다.
  - 그래서 main이 이 관문에서 프레임 origin을 보고(`maySystemAudioCaller`), 처리기는 헤더가 없는 요청만 `headerlessOrigin`(packaged `damwha://app`)으로 본다.
  - desktop/CLAUDE.md의 §6.11 예외 서술을 함께 고쳤다.

## 독립 리뷰(Fable 서브에이전트) 반영

blocking은 없었고 important 3건, minor 6건이었다. 처리는 다음과 같다.

1. **같은 base·instance의 200을 두 번 받으면 재전송 대기를 `false`로 끝낸다.** 재시작이 아닌 단절에서 GET이 30초 매달리던 것을 막는다. 테스트를 추가했다.
2. **`reportConnectionError`가 더 이른 타이머를 미루지 않는다.** 실패가 1초보다 촘촘해도 확인이 일어나는지 테스트한다.
3. **be e2e 추가.** `access-control.e2e-spec.ts` §12에 `damwha://app`의 preflight, JSON POST·PATCH·GET·DELETE(ACAO·Vary), multipart, 오디오 Range, 비슷한 Origin 4종 거부를 넣었다. `env.spec.ts`에는 `ALLOWED_ORIGINS=damwha://app` 기동을 넣었다.
4. **오디오 관문의 대체 경로(webContents URL)를 없앴다.** 프레임이 없으면 거부한다. 세션당 리스너 하나라는 주석도 달았다.
5. **정규화 인터셉터의 `ApiError` 통과는 그대로 둔다.**
   - 테스트로 확인한 결과, 이 가드가 없으면 데모 읽기 전용의 `ApiError(403, DEMO_READ_ONLY)`가 `ApiError(0, "서버에 연결할 수 없어요.")`로 다시 감싸졌다.
   - 즉 dev 이전부터 `isDemoBlocked()`가 늘 false였던 버그가 함께 고쳐진다. 데모 빌드에서 이 경로의 토스트가 달라질 수 있다.
   - 테스트(`client.test.ts`)를 추가했다.
6. **이전 시간 초과(abort) 때 `__migrate`도 닫는다.**
7. **`__api` fetch에 3초 상한을 둔다.** boot가 30초 실패해도 문구를 띄운 채 계속 기다린다.
8. **packaged be가 서빙하는 SPA를 일반 브라우저로 열면 동작하지 않는다.** 지원하지 않는 사용이라고 desktop/CLAUDE.md에 적었다.
9. **디렉터리 단위 prettier로 섞인 무관한 줄바꿈 변경을 되돌렸다.**

## 자동 검증

| 명령 | 결과 |
| --- | --- |
| `cd be && pnpm exec jest test/access-control.e2e-spec.ts test/env.spec.ts` | 56 통과 |
| `cd be && pnpm exec jest test/access-policy.spec.ts test/evaluate-access.spec.ts` | 69 통과 |
| `cd be && pnpm exec tsc --noEmit -p tsconfig.json` | 오류 없음 |
| `cd desktop && pnpm exec vitest run` | 1591 통과 |
| `cd desktop && pnpm lint` (tsc) | 통과 |
| `cd fe && pnpm test` | 1029 통과 |
| `cd fe && pnpm exec tsc -b` | 오류 없음 |
| `cd fe && pnpm lint` | 오류 0, 기존 경고 1(무관) |
| `pnpm desktop:build` | 성공, `check-bundle` 전부 통과 |

be 전체 스위트는 돌리지 않았다 — 바뀐 be 코드는 `access-policy.ts` 하나이고 그 사용처 테스트만 돌렸다.

## 패키지 앱 검증 (스펙 §9)

- **환경:** 격리 데이터 `--user-data-dir=~/.dw122` + `--remote-debugging-port=9223`. 이 디렉터리에는 0.5.0으로 재현할 때 `http://127.0.0.1:3000`과 `:51406` origin에 남긴 설정이 있었다.
- **조작:** CDP로 화면에서 JS를 평가해 조작·관찰했다.

| # | 확인한 것 | 결과 |
| --- | --- | --- |
| S | 정적 서빙 | **통과.** `/`: 200, `text/html`, `no-cache`, `X-Frame-Options: DENY`. 해시 자산: MIME, `Content-Length`, `immutable`. HEAD: 같은 헤더에 본문 0. 없는 경로 → index.html. `/api/x` 404. `..%2f`·`%2e%2e%2f`·디코드 실패 404. POST 405. `damwha://app/meetings/mtg_4` 전체 로드(딥 링크) 정상 |
| A | be 실제 호출 | **통과.** JSON(preflight) POST 201·PATCH 200·PUT 200·DELETE 204, 목록 GET. multipart 업로드 201, 업로드 취소는 34 ms에 AbortError이고 서버에 회의가 생기지 않음. `<audio crossOrigin>` 재생과 탐색(20 s/60 s). fe는 응답 헤더를 읽지 않아 Expose-Headers가 필요 없다. api.log의 403은 일부러 보낸 탐침뿐 |
| B | API 재시작 | **통과.** 아래 표 |
| R | 녹음 중 API kill | **r2 모양만 통과**(아래). r1·r3은 재현하지 않음 |
| M | 옛 설정 이전 | **통과.** 아래 표 |
| P | 권한·출처 | **통과(아래 범위).** 마이크 getUserMedia 성공. 클립보드 writeText 성공(창 포커스·사용자 제스처가 있을 때 — 없으면 Chromium이 거부, 이전과 같은 조건). 시스템 오디오 status 200, 관문은 `data:` iframe의 fetch를 차단. 메인 창의 `https://` 이동 차단. 외부 링크를 시스템 브라우저로 여는 것은 확인하지 않음 |
| X | be 보호 | **헤더 수준으로 통과.** curl로 Origin `https://evil.example`·`null`·`damwha://app/`·`damwha://other`의 GET·POST가 전부 403이고 ACAO 없음. Origin 없는 `Sec-Fetch-Site: cross-site` POST 403. `damwha://app`만 통과. 실제 Chrome에서 연 외부 페이지로는 하지 않았다 — 같은 헤더를 curl로 보낸 것이다 |
| L | 생명주기 | **일부.** 3000 점유 재기동에서 설정 유지(origin 불변, 테마·최근 회의 그대로). API가 새 포트로 재시작한 뒤 회의 오디오 src가 새 base로 바뀜. 업데이트 확인 attach(supervisor.log "업데이트 확인: 최신"). 셸 복귀 재부착·렌더러 kill·언어 변경·화자 샘플 재생은 확인하지 않음 |
| D | dev 회귀 | **통과.** `electron . --user-data-dir=~/.dw122dev`. 화면 `http://localhost:5173/meetings`, `/api/meetings`·`/api/folders` 200, 403 없음, 시스템 오디오 status 200(관문 통과), `damwha://app/__api`는 없음(dev는 스킴 미등록, 예상대로). `pnpm fe dev` 단독은 돌리지 않았다 — `env.desktopApi`가 false인 경로라 단위 테스트가 덮는다 |

### B — 요청이 하나도 없는 목록 화면에서 API kill -9

XHR을 후킹해 8초 동안 요청 0건인 것을 확인한 뒤 진행했다. 시간은 kill 시점 기준이다.

| 경우 | `__api` | 재연결 안내 | 다시 받음 | 화면 다시 불러오기 |
| --- | --- | --- | --- | --- |
| 같은 포트(3000)로 재시작, instance만 바뀜 | 1~3 s 503 → 4 s 200(새 instance) | 1.8 s에 뜨고 4.9 s에 내려감 | 4.9 s에 쿼리 5개를 새 instance로 | 없음(후킹 유지) |
| 3000을 막아 새 포트(54103)로 재시작 | 503 → 200(54103) | 1.8 s에 뜨고 13.8 s에 내려감 | 13.8 s에 쿼리 5개를 `:54103`으로 | 없음 |

- **두 번째 경우의 시간:** 감독자의 재시작 대기(8 s, 2회차) 때문에 API 준비가 kill 뒤 9.2 s였다. 감지까지는 준비 뒤 약 4.7 s로 ≤5 s다.
- **확인하지 못한 것:** 재시작 중 POST의 오류 문구, 경합 시나리오(일시 오류 → 옛 instance 200 → 직후 재시작)는 패키지 앱에서 따로 만들지 않았다. 경합은 단위 테스트가 덮는다.

### R — 녹음 중 API kill (r2 모양)

- **진행:** `__damwha_desktop.startDetectedRecording()`으로 녹음을 시작했다(mtg_6, 마이크와 시스템 오디오). 6초 뒤 API를 kill -9 했고, API는 같은 포트로 재시작했다. 18초 동안 녹음 상태는 `recording`, `failed:false`를 유지했다. 5초 더 녹음한 뒤 `stopLiveRecording()` → `{stopped:true}`.
- **결과:**
  - `job.committed_bytes = sealed_bytes = 1,249,536`이고 `live.wav`는 1,249,580바이트(= 44 + committed)다.
  - `capture_error`는 NULL이다.
  - worker가 마무리해 회의는 `uploaded`, `duration_ms=39048`, live job은 `done`이다.
- **하지 않은 것:** r1(청크 도착 뒤 응답 전 단절 → 409 재동기화)은 시점을 만들 수 없어 하지 않았다. r3(90초 넘는 단절 → 서버 봉인)도 API를 90초 내리는 방법이 없어 하지 않았다. 둘 다 기존 live 계약(offset/409)이 그대로라 이번 변경의 영향은 base가 바뀌는 것뿐이다.

### M — 옛 설정 이전

| 경우 | 결과 |
| --- | --- |
| 첫 기동, 3000 비어 있음(앱 API가 3000) | `화면 설정 이전 완료`, 표시 파일 `done`. 값이 있던 4키(`theme=dark`, `recent-meetings`, `live-system-audio=off`, `new-meeting-source=live`)가 `damwha://app`에 생김. `ui-language`는 옮기지 않음(main 저장소 값) |
| 표시를 지우고 새 저장소에서 `theme=light`로 바꾸고 `new-meeting-source`를 지운 뒤 3000을 막고 기동 | 이전하지 않음, 표시 없음, `theme=light` 그대로 |
| 3000을 풀고 다시 기동 | 이전 완료. `new-meeting-source=live`가 다시 채워지고 `theme=light`는 유지(없는 키만) |
| 실패 주입(읽는 중 instance 바뀜, 다른 health 응답, 시간 초과, 일부만 쓰고 실패 → 재시도, 표시 쓰기 실패) | 단위 테스트(`tests/app/ui-origin-migration.test.ts` 16건). 전부 표시 없음, 기존 값 보존, 다음 기동 재시도 |

## 이번 변경과 무관하게 관찰한 것

- **dev 앱의 기동 고아 정리가 다른 인스턴스의 프로세스를 잡는다.** 격리 데이터의 dev 앱(`~/.dw122dev`)을 띄운 순간, 같은 맥에서 돌던 패키지 앱(`~/.dw122`)의 worker·embed가 종료되고 재시작됐다(supervisor.log 07:52:49). 서로 다른 userData의 두 인스턴스를 동시에 띄운 경우다.
- **종료 흐름이 녹음 중으로 오판했다.** 렌더러가 3초 안에 "녹음 중인가"에 답하지 않아 녹음 중으로 보고 확인 대화상자를 띄웠다(07:51:45, LLM 렌즈 추출이 돌던 때). 그 뒤 AppleScript quit은 `User canceled`로 거부됐다.
- **Electron main이 SIGTERM에도 끝나지 않았다.** 검증 인스턴스는 main을 kill -9 한 뒤 `pg_ctl stop -m fast`와 자식 종료로 정리했다.

## 완료 기준별 판정

| 기준 | 판정 |
| --- | --- |
| 3000 점유로 포트가 바뀌어도 화면 설정이 갈리지 않는다 | 충족(L①, M) |
| API가 재시작해 포트·instance가 바뀌어도 화면이 사용자 조작 없이 이어진다 | 충족(B, 오디오 URL 갱신) |
| be의 로컬 API 보호가 유지된다 | 충족(단위·e2e·curl). 실제 브라우저로는 미확인 |
| 기존 설정을 한 번 옮기고 실패 시 다음 기동에 재시도한다 | 충족(M) |
| 녹음이 API 재시작을 넘긴다 | r2 모양 충족, r1·r3 미확인 |
| dev·웹·데모 회귀 없음 | dev 충족. 데모는 위 리뷰 5번(의도된 개선)을 빼고 변경 없음 — 패키지 앱 외 실행은 단위 테스트로만 |
