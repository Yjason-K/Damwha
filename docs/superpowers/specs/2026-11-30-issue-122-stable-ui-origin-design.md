# 패키지된 앱의 화면 origin 고정 — damwha://app과 API 직접 호출

- 작성일: 2026-11-30
- 선행 branch/commit: `dev` / `992c7d7367f0994c2436b6c4cf45943ba1f1ce8e`
- 작업 브랜치: `fix/issue-122-stable-ui-origin`
- 근거: GitHub 이슈 #122(DCS-5). 패키지된 0.5.0 앱에서 두 증상을 재현했고(§1), 요청 프록시 방식의 시제품이
  Electron 44.3에서 전제를 깨뜨려(§2) 정적 서빙 + 직접 호출(§3 실측)로 정했다. 설계 리뷰는 Codex(gpt-6.1-terra)로
  8회 거쳐 통과했다(프록시 방식 v1~v5, 이 방식 v6~v8). 리뷰 대응 기록이 §11·§12다.
- 대체 범위: 패키지된 앱의 화면 로드(`http://127.0.0.1:<API 포트>/`)와 fe의 같은 origin API 호출(`VITE_API_BASE_URL=/api`)을
  대체한다. dev 모드와 데모 웹 배포는 바꾸지 않는다. desktop `CLAUDE.md`의 "렌더러 → main 경로는 시스템 오디오 스킴뿐"에
  읽기 전용 예외 하나(`damwha://app/__api`)를 더한다.

## 1. 문제 (패키지된 0.5.0 앱에서 재현, 별도 --user-data-dir)

① 3000 점유 뒤 재기동 → `127.0.0.1:51406`. localStorage가 origin별이라 테마·최근 본 회의·시스템 오디오·새 회의 방식 초기화.
② 창이 붙은 채 API kill -9 → 4초 뒤 새 포트 51469(health 200). 창은 60초 넘게 죽은 51406에 남고 fetch 전부 실패, 화면엔 오류 없음.
원인: 패키지된 앱은 화면을 `http://127.0.0.1:<API 포트>/`에서 불러온다(`desktop/src/main.ts:951` `rendererTarget`),
fe는 `VITE_API_BASE_URL=/api`(상대, `desktop/scripts/package.mjs:71`)로 빌드돼 같은 origin을 부른다.

## 2. 프록시 방식을 버린 이유 (시제품 실측, Electron 44.3.0)

- `protocol.handle`의 Request에 `Sec-Fetch-*`가 전혀 없고, 같은 origin fetch POST·`file:` 페이지 fetch에 `Origin`도 없다 → 헤더로 호출자 구별 불가.
- 렌더러가 fetch를 abort해도 핸들러의 `request.signal`이 abort되지 않는다. 0.7초에 취소한 500 MB 업로드가 끝까지 가서 201로 회의가 생겼다.
- 500 MB 업로드(메모리 Blob)에서 main RSS 163 → 1209 MB.
- defaultSession `protocol.handle("http")` 임시 가로채기 중 Electron이 SIGTRAP으로 죽음. `data:` + `baseURLForDataURL`은 ERR_FAILED.

## 3. B안이 기대는 실측 (시제품, `damwha://app` 페이지 → `http://127.0.0.1:3999` CORS 테스트 서버)

- fetch가 `Origin: damwha://app`, `Sec-Fetch-Site: cross-site`를 싣는다. CORS preflight(OPTIONS) 정상.
- GET, JSON POST, multipart 100 MB 업로드 성공. 업로드 abort가 서버까지 전달됨(서버가 188 MB에서 `aborted`).
- `<audio crossOrigin="anonymous">`가 Origin을 싣고 Range(`bytes=0-`)·탐색(40초) 정상. fe의 두 플레이어는 이미 `crossOrigin="anonymous"`다
  (`fe/src/pages/meeting.tsx:806`, `fe/src/shared/lib/use-sample-player.tsx:55` — dev의 :5173→:3000 때문, spec 2026-10-08 §3.7).
- Local Network Access·Private Network Access 프롬프트나 `Access-Control-Request-Private-Network` 없음. mixed content 차단 없음(loopback).
- secure context: `damwha://app`에서 `isSecureContext === true`, getUserMedia 성공(프록시 시제품 P5에서 같은 특권으로 확인).
- 시험 서버는 be가 아니다 — be 자체로 다시 확인하는 것은 §9.

## 4. 목표 / 비목표

목표 G1 화면 origin이 포트와 무관(①). G2 API가 다른 포트로 재기동해도 창을 다시 불러오지 않고 fe가 새 주소를 찾아 이어 쓴다(②). G3 기존 3000 origin 설정을 한 번 옮긴다.
비목표: dev 모드 변경(지금처럼 Vite :5173 → API :3000). 데모 웹 배포 변경(fe의 정적 base 그대로). 요청의 자동 재전송(GET 1회 재시도 제외, §6).

## 5. 설계 — desktop

5.1 **스킴 등록.** `damwha`를 `damwha-audio`와 같은 `registerSchemesAsPrivileged` 한 호출로(ready 전): standard, secure, supportFetchAPI, corsEnabled, stream.
   핸들러는 defaultSession에 건다(지금 `damwha-audio`와 같은 자리, `main.ts:1789-1790`). 전용 세션은 두지 않는다 — be의 출처 검사가 그대로 살아 있어
   프록시 시절의 호출자 경계 문제가 없다.

5.2 **정적 서빙** (새 파일 `desktop/src/windows/app-protocol.ts`, 판단은 모듈, main.ts는 배선)
   - 루트: packaged의 `Resources/api/dist/public`(be가 지금 서빙하는 바로 그 SPA 산출물, `package.mjs`가 얹음).
   - 호스트는 `app`만, 메서드는 GET·HEAD만(그 밖 405). 경로는 디코드 → `path.posix.normalize` → 루트 안인지 확인(밖이면 404, `..`·인코딩 우회 포함).
   - **be의 지금 규칙을 따르되 차이 둘을 의도적으로 둔다**(`be/src/http/configure-http.ts:30-37`): 파일이 있으면 그 파일, 없으면 `index.html`
     (확장자와 무관 — be도 없는 자산에 index.html을 준다). 차이 ① be의 fallback은 GET만이고 HEAD는 404로 떨어지지만, 이 스킴은 HEAD에도 같은 헤더로 답한다
     (본문 없음 — 해가 없고 규칙이 하나라 단순하다). 차이 ② 캐시 헤더(아래)는 be가 주지 않던 것이다. `/api`·`/docs`·`/docs-json`은 이 스킴에서 404(API는 http로만 부른다).
     경로 정규화 실패(루트 밖·디코드 실패)는 404. Content-Type은 확장자 표(html·js·css·svg·png·woff2·json·ico·webmanifest, 그 밖 octet-stream),
     `Content-Length`는 파일 크기, HEAD는 같은 헤더에 본문 없음.
   - 응답 헤더: be가 주던 `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`. 캐시: `index.html`은 `no-cache`,
     `/assets/`(Vite 해시 파일)는 `public, max-age=31536000, immutable`, 그 밖은 `no-cache`. 번들은 앱 업데이트 때만 바뀌므로 이것으로 충분하다.
   - `damwha://app/__api`: `{"base":"http://127.0.0.1:<port>/api","instance":"<nonce>"}` — api가 `process: running`이고 런타임 result에 origin·instance가
     있을 때. 아니면 503 `{"code":"API_NOT_READY"}`. `Cache-Control: no-store`. **렌더러 → main의 새 경로다** — 시스템 오디오 스킴(§6.11의 유일한 예외)에
     이은 두 번째 예외로 `desktop/CLAUDE.md`에 적는다. 읽기 전용이고 본문을 받지 않으며 main 상태를 바꾸지 않는다.
     **위협 모델(finding 6):** 호출자를 격리한다고 주장하지 않는다 — defaultSession의 어떤 문서든 읽을 수 있다(우리 창들뿐이다). 노출하는 것은
     API 포트와 기동 nonce뿐이고, 같은 맥의 로컬 프로세스는 이미 `<userData>/api.json`에서 같은 값을 읽는다(위협 모델 밖, `evaluate-access.ts:5`).
   - `damwha://app/__migrate`: 이전 작업(§7) 중에만 빈 HTML, 그 밖 404.

5.3 **창.** packaged `rendererTarget`은 `damwha://app/`(그 뒤 `withUiLanguage`의 `?lang=`). 셸 복귀·렌더러 복구 reload·언어 브리지·녹음 브리지·업데이트 attach는
   같은 webContents에서 그대로다.

5.4 **출처.** `windows/origin.ts`의 `originOf`가 `damwha:`를 받는다(Node URL은 비특수 스킴 origin을 `"null"`로 주므로 `${protocol}//${host}`).
   `allowedOrigins()`(main.ts:334)는 packaged에서 `["damwha://app"]` — 권한(media·clipboard-sanitized-write), 이동 경계, 시스템 오디오 허용 origin이 이 목록을 쓴다.
   이동 경계는 지금처럼 top-level `will-navigate` + 새 창 거부(`windows/permissions.ts:29`).

5.5 **API 환경.** `services/api-process.ts`의 `apiChildEnv`가 packaged에서 `ALLOWED_ORIGINS=damwha://app`(지금은 packaged에 없음, `:65-70`). be의
   `evaluateAccess`가 이 Origin을 `allowedOrigins`로 통과시키고 CORS 헤더를 준다(`be/src/access/evaluate-access.ts:74-76`).
   **be 변경 하나(v6 차단 1):** `parseAllowedOrigins`(`be/src/access/access-policy.ts:22-34`)는 `new URL(item).origin === 'null'`을 거부하는데
   Node에서 `damwha://app`의 origin이 `"null"`이라 지금은 기동이 실패한다. 상수 `DESKTOP_APP_ORIGIN = 'damwha://app'`과 **정확히 같은 문자열만**
   예외로 받는다. 그 밖의 비특수 스킴, 경로·포트·인증 정보·쿼리가 붙은 값, 다른 호스트(`damwha://x`), 대소문자 변형은 지금처럼 기동 실패.
   http(s) 검증은 그대로. 테스트: `be/test/access-policy.spec.ts`에 허용 1·거부 사례들, `access-control.e2e-spec.ts`에 그 Origin의 preflight·GET·POST 통과.
   `<audio crossOrigin>`은 Origin을 실으므로 `:83-86`의 no-Origin cross-site 거부에 걸리지 않는다.

## 6. 설계 — fe (`fe/src/shared/config/env.ts`, `shared/api/client.ts`, `features/meeting/api/mappers.ts`)

- 패키지 빌드는 `VITE_API_BASE_URL=desktop`(표식)으로 바꾼다(`package.mjs:71`). 표식일 때만 런타임 base를 쓴다 — dev·데모·테스트는 지금 그대로 정적 base.
- 새 모듈 `shared/api/api-base.ts`:
  - `current()`: 마지막으로 받은 base. `refresh()`: `fetch("damwha://app/__api", {cache:"no-store"})`로 다시 받는다(동시 호출은 한 번으로 합침).
  - 앱 시작(`main.tsx`) 때 첫 요청 전에 `refresh()`를 기다린다. 503이면 짧게(1초) 다시, 상한 30초 뒤 오류 화면 문구("서버에 연결할 수 없어요")로.
- axios 요청 인터셉터가 매 요청 `config.baseURL = current()`.
- **API 감시(v6 차단 2, v7 차단).** 요청 실패에 기대지 않는다. `api-base`가 `__api`를 **계속** 본다 — main 안의 응답이라 네트워크를 타지 않고 값싸다.
  렌더러로 미는 main → 렌더러 통로는 만들지 않는다(§6.11).
  - 평상시: 5초마다, 그리고 창이 다시 보일 때(`visibilitychange`)·포커스를 받을 때 즉시 한 번. 창이 숨겨져 있으면 30초마다.
  - 빠른 모드: 응답이 없는 오류(네트워크 오류·연결 거부, **취소 오류 제외**)가 나거나 `__api`가 503이면 1초 간격으로, 실패가 이어지면 5초까지 늘린다.
    `__api`가 200을 주면 평상시로 돌아간다. **감시 자체는 끝나지 않는다** — 같은 instance를 받고 빠른 모드를 나온 직후 API가 재시작해도 다음 주기가 잡는다(v7 중요).
  - 매 응답에서 base나 instance가 마지막 값과 다르면 base·instance를 갱신하고 `queryClient.invalidateQueries()` — 화면에 요청이 하나도 없던 상태
    (완료된 회의 상세·목록, `fe/src/features/meeting/api/meetings.ts:34,47`)도 사용자 조작 없이 다시 받는다. 화자 샘플 URL(`fe/src/features/speaker/api/speakers.ts:38`)·
    회의 오디오 URL도 이 무효화로 새로 만들어진다.
  - `__api`가 503이거나 마지막 요청이 연결 오류인 동안 상단에 작은 안내("서버에 다시 연결하는 중…"), 200을 받으면 내린다.
    사용자 복구 수단은 기존 그대로(메뉴 → 다시 불러오기, 상태 창).
  - 동시에 하나의 타이머만 돈다. 감시는 desktop 표식 빌드에서만 켠다.
- **공통 인터셉터의 자동 재전송 규칙(v6 중요 4).** 연결 오류가 난 요청이 GET·HEAD면, 빠른 모드가 base를 새로 받을 때까지(상한 30초) 기다렸다가 base가 바뀌었으면 **한 번만** 새 base로 다시 보낸다.
  그 밖의 메서드는 공통 인터셉터가 다시 보내지 않는다(전달됐는지 모르는 변이). 이 금지는 공통 인터셉터에만 적용된다 — 라이브 녹음기의 청크 재전송
  (`fe/src/features/meeting/lib/live-recorder.ts:715`)은 offset/409 expected_offset로 중복을 막는 별도 계약이라 그대로 두고, 다음 청크부터 새 base로 간다.
  순서: 이 판정은 기존 `ApiError` 정규화 인터셉터(`fe/src/shared/api/client.ts:75`) **앞**에서 원래 Axios 오류와 `config.method`로 한다.
- **오디오 URL(v6 중요 3).** `meetingAudioUrl`(`mappers.ts:63-65`)이 `env.apiBaseUrl` 대신 `apiBase.current()`를 쓴다. base가 바뀌면 위 무효화로
  `meeting.audioUrl`이 새 URL이 되고 `<audio>`(`pages/meeting.tsx:800-806`)의 src가 바뀌어 다시 불러온다 — **재생 위치는 이어지지 않는다**
  (재시작으로 연결이 이미 끊겼다). 화자 샘플 플레이어(`shared/lib/use-sample-player.tsx:33`)는 재생을 누를 때 URL을 받으므로 다음 재생부터 새 URL이다.
  재시작 중 재생하던 샘플은 오류로 멈추고, 다시 누르면 된다.
- `damwha-audio://`(시스템 오디오)는 base와 무관 — 그대로.

## 7. 기존 설정 1회 이전

옮기는 키(고정): `damwha:theme`, `damwha:recent-meetings`, `damwha:live-system-audio`, `damwha:new-meeting-source`, `damwha.demo-tour.v1`.
`damwha:ui-language`는 옮기지 않는다 — 데스크톱 언어 원본은 main 저장소(`main.ts:806`)이고 attach 때 브리지가 밀어 넣어 저장된다(`fe/src/shared/i18n/language-store.ts:81`).

순서(메인 창이 `damwha://app`을 처음 열기 **전**):
1. 표시 `<userData>/ui-origin-migration.json`이 `done`이면 건너뜀.
2. 앱이 소유한 api가 running이고 그 origin이 정확히 `http://127.0.0.1:3000`일 때만 읽는다. 아니면 이번엔 건너뜀(표시 없음, 다음 기동 재시도).
3. 읽기: defaultSession 숨은 창(`show:false`, nodeIntegration 없음, 이동·새 창 거부, 5초 상한)으로 `http://127.0.0.1:3000/api/health`. 최종 URL이 그 주소이고,
   그 페이지 안에서 `fetch('/api/health')`의 `instance`가 api 런타임의 instance와 같을 때만(`be/src/health/health.controller.ts:21`) 목록의 키를 읽는다.
   읽은 뒤 instance를 한 번 더 대조한다(그 사이 API가 바뀌었으면 버림).
4. 쓰기: 숨은 창으로 `damwha://app/__migrate`, 새 저장소에 **없는 키만** 쓰고 다시 읽어 확인.
5. 확인되면 표시 `done`. 실패·시간 초과면 표시 없이 로그만, 화면은 그대로 띄운다. `finally`에서 숨은 창 파괴.

늦은 이전(첫 기동에 3000이 남의 것이라 미뤄진 경우): 새 저장소에 있는 키는 건너뛴다 — 다섯 키 모두 사용자 동작으로만 쓰인다(코드 확인:
`fe/src/shared/lib/theme.ts:91-93` `setPreference`, `fe/src/features/meeting/lib/recent-meetings.ts:50-54` 회의를 열 때, `system-audio.ts:47` 토글,
`new-meeting-dialog.tsx:324` 선택, `tour-state.ts:36`). 3000을 끝내 못 얻는 사용자는 이전되지 않는다 — 릴리스 노트에 적는다.
시제품 관찰: 같은 http 주소를 새 창으로 **두 번째** 열 때 간헐적 ERR_FAILED가 있었다(첫 로드는 매번 성공) — 이전은 한 번만 연다. §9 M에서 확인.

## 8. 바뀌지 않는 것 (프록시가 없어서)

업로드 스트리밍·취소, 오디오 Range, 응답 헤더, 요청 본문 메모리, 종료 흐름(녹음 정지·메모 flush) — 브라우저와 be 사이의 HTTP 그대로다.
be의 Host·Origin 검사 그대로. 사용자의 실제 브라우저에서 오는 요청에 대한 보호는 지금과 같다(허용 Origin에 `damwha://app`이 하나 늘 뿐이고,
웹 페이지는 그 Origin을 보낼 수 없다).

## 9. 구현 후 패키지 앱 검증 (합격 기준 · 실패 시)

| # | 확인 | 합격 | 실패 시 |
| --- | --- | --- | --- |
| S | 정적 서빙: `/`, `/meetings/<id>` 딥 링크 reload, 자산(MIME·Content-Length·캐시 헤더가 §5.2대로), 없는 경로 → index.html, HEAD(헤더 같고 본문 없음), `/api/x` 404, `..`·`%2e%2e`·디코드 실패 404, POST 405 | 전부 §5.2대로(단위 테스트 + 패키지 앱) | 핸들러 수정 |
| A | be 실제로: GET·POST·PUT·PATCH·DELETE(JSON, preflight), 업로드·취소, `<audio>` 재생·탐색, 응답 헤더를 읽는 곳(Expose-Headers 필요 여부) | 전부 성공, be 로그에 403 없음 | be CORS 설정 확인·수정 후 재리뷰 |
| B | ② 재현: 완료된 회의 화면·목록(폴링 없음, **API 요청이 하나도 나가지 않는 상태**)을 띄운 채 API kill → `__api` 503이 먼저 나오고 → API 준비 → **추가 조작 없이** 화면이 새 base로 다시 받음(재연결 안내가 떴다 사라짐), 화면 다시 불러오기 없음. 재시작 중 POST는 오류 문구. 같은 포트로 재시작(instance만 바뀜)도. 경합: 일시 연결 오류 → `__api`가 옛 instance 200 → 그 직후 API 재시작 → 다음 주기(≤5초)에 잡힘 | §6대로(감지까지 평상시 ≤5초, 창이 숨겨져 있으면 ≤30초) | 규칙 수정 후 재리뷰 |
| R | 녹음 중 API kill — (r1) 청크가 서버에 도착한 뒤 응답 전에 끊김 → 재전송이 409 expected_offset로 재동기화, (r2) 도착 전에 끊김 → 새 base로 재전송 성공, (r3) 90초 넘게 못 붙음 → 서버 봉인. 각각 정지·종료 흐름 정상 | 녹음 파일 바이트·회의 상태가 일관(committed_bytes와 파일 길이 일치) | 원인 기록, 재리뷰 |
| M | 이전: 첫 기동(3000 소유) → 다섯 키 이전·언어 제외·표시 done / 3000 점유 첫 기동 → 건너뜀 → 다음 기동 이전 / 그 사이 바꾼 키 유지 / 실패 주입(모듈 단위 테스트): 읽는 중 instance 바뀜, health가 다른 응답, 5초 초과, 키 일부만 쓰고 실패 → 재시도, 표시 파일 쓰기 실패 | 성공 경로는 §7대로. 실패 경로는 전부 **표시 없음 + 새 저장소의 기존 값 보존 + 다음 기동 재시도** | §7 수정 후 재리뷰 |
| P | 권한·출처: 마이크 녹음, 클립보드 복사, 시스템 오디오(`damwha-audio`) 허용 origin, 외부 링크는 시스템 브라우저, 메인 창 외부 이동 차단 | 전부 | 배선 수정 |
| X | be 보호 유지: 사용자의 실제 브라우저(Chrome)에서 연 외부 http 페이지가 API로 GET(fetch)·POST·no-Origin cross-site(이미지 GET 등) → 전부 403 / `Origin: damwha://app` preflight·GET·POST(앱 안) → 통과 | 전부 | 중단, 재리뷰 |
| L | 생명주기: 셸 복귀 → 재부착, 렌더러 kill → 다시 불러오기, 언어 변경, 업데이트 알림 attach, ①(3000 점유 재기동) 설정 유지, 재시작 전후 회의 오디오 재생·탐색과 화자 샘플 재생 | 전부(재생 위치는 이어지지 않아도 됨, §6) | 배선 수정 |
| D | dev 모드(`pnpm desktop:dev`)와 fe 단독(`pnpm fe dev`) 회귀 없음 | 지금과 같음 | 분기 수정 |

## 10. 범위

desktop: `main.ts`(배선), 새 `windows/app-protocol.ts`, `windows/origin.ts`, `services/api-process.ts`, `scripts/package.mjs`, 새 이전 모듈(`app/ui-origin-migration.ts`).
fe: `shared/config/env.ts`, `shared/api/client.ts`, 새 `shared/api/api-base.ts`, `features/meeting/api/mappers.ts`(`meetingAudioUrl`), `main.tsx`, 재연결 안내 UI 한 곳.
be: `src/access/access-policy.ts`(`DESKTOP_APP_ORIGIN` 예외)와 테스트.
문서: `desktop/CLAUDE.md`(§6.11 예외 둘째, 화면 origin), 스펙·계획·결과(`docs/superpowers/`).

## 11. v6 리뷰 대응

차단1(`damwha://app`은 Node origin이 "null"이라 `ALLOWED_ORIGINS` 검증에서 기동 실패) → §5.5 be 변경: 정확히 그 문자열만 예외, 테스트.
차단2(재시작 중 `__api` 503이면 폴링 없는 화면이 복구 못 함) → §6 재연결 루프(상한 없음, 1→5초, 바뀌면 전체 무효화), 안내 UI, §9 B.
중요3(오디오 URL) → §6 `meetingAudioUrl`이 `apiBase.current()`, 무효화로 갱신, 재생 위치는 이어지지 않음, 범위·§9 L에 포함.
중요4(재전송 경계·인터셉터 순서) → §6 공통 인터셉터에만 적용, 녹음 재전송은 별도 계약, 취소 오류 제외, ApiError 정규화 앞에서 판정, §9 R r1~r3.
중요5(정적 서빙 규칙) → §5.2 be와 같은 fallback, MIME·길이·캐시·HEAD·`/api` 404 명시, §9 S.
중요6(보안·이전 실측 범위) → §5.2 `__api` 위협 모델, §9 X(be 보호 유지), §9 M 실패 주입.

## 12. v7 리뷰 대응

차단(재연결 감지가 요청 실패에만 의존 — 요청 없는 화면은 감지 못 함) → §6 API 감시: `__api`를 5초마다(숨김 30초)·visibilitychange·focus에 확인, 끝나지 않음, 바뀌면 전체 무효화. §9 B에 "요청이 하나도 없는 상태" 명시.
중요(옛 instance를 받고 루프가 끝난 뒤 재시작) → §6 감시는 끝나지 않는다, §9 B에 그 경합.
사소(정적 서빙 차이 설명) → §5.2 HEAD fallback·캐시 헤더를 be와의 의도적 차이로 기록.
중요3 보충(샘플 URL은 화자 쿼리에 저장됨, `speakers.ts:38`) → §6 무효화로 갱신됨을 명시.
