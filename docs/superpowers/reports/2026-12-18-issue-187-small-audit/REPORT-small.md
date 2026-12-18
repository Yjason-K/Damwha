## 소형 패키지 점검 보고 — `cli`·`share`·`packages`·`site`

- 기준 커밋: `4de64b7e`(dev, fe 정리 완료 뒤)
- 대상: 테스트·`dist/`를 뺀 소스 87개 파일. 확장자는 `.ts`·`.tsx`·`.mts`·`.js`·`.mjs`·`.css`·`.astro`이고 설정 파일도 포함했다.
- 정적 읽기와 grep만 했다.
- 기록: `docs/superpowers/reports/2026-12-18-issue-187-small-audit/`

### 1. 양

주석 줄은 `//` 줄, `/* */`·JSDoc·JSX `{/* */}`·CSS 주석 블록 줄, Astro `<!-- -->` 블록 줄을 센다(`measure-small.py`).

| 패키지 | 파일 | 주석 / 전체 | 비율 |
| --- | ---: | ---: | ---: |
| `cli` | 23 | 147 / 1,881 | 7.8% |
| `packages/contracts` | 1 | 63 / 141 | 44.7% |
| `packages/share-format` | 6 | 40 / 300 | 13.3% |
| `packages/share-view` | 8 | 13 / 278 | 4.7% |
| `share` | 17 | 94 / 847 | 11.1% |
| `site` | 32 | 42 / 1,384 | 3.0% |
| 합계 | 87 | 399 / 4,831 | 8.3% |

- `contracts`는 비율이 높다. 목록마다 "누가 어디서 이 목록을 읽는지"를 적어 두었기 때문이고, 대부분 D 또는 B✓다.
- `site`는 낮다. 문구가 i18n 파일에 있고 주석은 대부분 D다.

### 2. 분류별 개수 (서브에이전트 3묶음, 블록 단위)

| 묶음 | 범위 | A | B | B✓ | C | D | D⚠ | 블록 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| s1 | `cli/` | 18 | 6 | 48 | 1 | 15 | 0 | 88 |
| s2 | `share/`, `share-format`, `share-view` | 8 | 4 | 48 | 0 | 10 | 4 | 74 |
| s3 | `contracts`, `site/` | 4 | 4 | 13 | 1 | 33 | 4 | 59 |
| 합계 | | 30 | 14 | 109 | 2 | 58 | 8 | 221 |

codex 패스는 D⚠ 23, C 19, 결함 11(확정 6, 의심 5)을 냈다. D⚠·C에서 두 결과가 크게 갈린다. fe 점검 때와 같은 양상이고, 적용은 합집합으로 한다.

### 3. 무엇이 나왔나

**B(주석으로만 지켜지는 규칙) 14**
- **cli**
  - be 응답 타입 사본(`api-types.ts`). be와 맞추는 대조가 없다.
  - stdout은 MCP 프레임 전용이다.
  - `limit`을 항상 보낸다(CLI와 MCP 두 곳).
  - 모델 조회가 실패해도 업로드는 막지 않는다.
- **share**
  - 같은 id로 동시에 POST하면 하나만 받고 나머지는 409다.
  - Content-Length를 속여도 본문 상한을 지킨다.
  - `noteChars`가 be 메모 상한과 같다.
  - `--sv-*` 색이 fe 토큰과 같다.
- **contracts·site**
  - contracts는 의존성이 없다.
  - 동의 문구를 바꾸면 `SHARE_CONSENT_VERSION`을 올린다.
  - site의 `@theme` 값이 fe 토큰과 같다.
  - `.astro`에는 문구를 직접 쓰지 않는다.

모두 각 패키지 테스트나 상대 패키지의 대조 테스트로 옮길 수 있고, 대부분 작은 일이다.

**D⚠(지금 코드와 다름), 서브에이전트와 codex의 합집합**
- **cli**: 다른 런타임에 대한 주장이 낡았다.
  - `context.ts`: signal은 `--wait`만 쓰는 게 아니다.
  - `errors.ts`: Nest 메시지를 그대로 넘기지 않는다.
  - `upload-options.ts`: "`Invalid input`만 나온다"는 옛 설정 union의 이야기다. 지금 be는 필드 경로를 준다.
  - MCP 도구 설명 "max 200": be는 100으로 자른다.
  - `complete_lens`: "사용자 확인 없이는 완료 못 한다"는 틀렸다. 실제로는 `accept`를 받아야 완료되고, 자동 수락 설정도 허용된다.
  - 인용한 spec 문구가 spec에 없다.
- **share·share-format·share-view**
  - "(Task 4)": 끝난 계획의 번호다.
  - 뷰어가 `ShareFormatError.code`로 문구를 고른다고 적혀 있다. 실제로는 모두 `invalid` 하나로 접는다.
  - "workerd": Worker판은 폐기됐다.
  - 없는 변수 `--sv-link-bg`를 가리킨다.
  - 로컬에서도 `CF-Connecting-IP`가 먼저다.
  - "IP별": 지금은 clientKey(IPv6 /64)별이다.
- **contracts·site**
  - "share-format이 기간 목록을 읽는다": share-format은 타입만 가져온다.
  - "도메인은 `site`와 Cloudflare만 바꾸면 된다": 실제로는 네 곳에 있다.
  - `getRelease`는 두 페이지가 아니라 다섯 페이지가 부른다.
  - `Base.astro`가 받는 props 설명이 낡았다.

**C(우회 정당화), 합집합**
- 중·대
  - cli의 be 타입 사본 + `as` 캐스트(대)
  - `ps` argv로 앱이 기동 중인지 추정(중)
  - SIGINT 경쟁(중)
  - 확장자 → MIME 수동 매핑(중)
  - 공유 서버 생성 중 409 프로토콜(대)
  - share-view 색 손 사본(중)
  - 사이트 빌드 때 GitHub API 의존(중)
  - 데모 녹화의 고정 대기(중)
- 작은 것
  - MCP `tools/list_changed` 알림이 두 번 간다. SDK가 이미 보낸다.
  - stdin EOF 처리 shim
  - share id 기간 캐스트
  - `--` 인자 제거

### 4. 동작 결함 — codex "확정" 6건을 리드가 다시 확인

모두 코드로 재현되는 경로를 확인했다. 대부분 좁은 경로이거나 영향이 작다.

| # | 위치 | 무엇 | 확인 | 영향 |
| --- | --- | --- | --- | --- |
| 1 | `share/src/limits.ts`, `app.ts:109-116` | 일일 상한 날짜가 요청 시작 시각(`now`)으로 정해지고, 본문을 다 읽은 뒤에 예약한다. 자정 전에 시작한 느린 요청이 자정 뒤 요청보다 늦게 예약하면 카운터 날짜를 어제로 되돌리고 0으로 비운다. 다음 요청이 다시 비운다 | `DailyBudget.reserve`가 `d !== this.day`이면 무조건 리셋한다(뒤로 가는 날짜도 리셋) | UTC 자정 근처에서만 일일 상한이 느슨해진다 |
| 2 | `share/src/app.ts:134-141` | 교체 업로드에서 옛 공유를 지우지 못하면 새 공유를 지우는 롤백을 한다. 이 롤백의 실패를 삼키고 쿼터는 돌려준다. 새 객체가 남을 수 있다 | `.catch(() => undefined)` 뒤에 무조건 `release()` | be가 보상 삭제를 예약하므로 영구 잔존은 미확인 |
| 3 | `cli/src/api-types.ts:82`, `output.ts:46` | 전사 발화 `text`를 `string`으로 적었는데, 무음과 전사 실패 행은 `null`이다. CLI 평문 출력에 `null`이 그대로 찍힌다 | be `meetings.repository.ts:8` `text: string \| null`, worker `align.py:232` `text=None` | 사용자에게 보이는 출력 오류 |
| 4 | `cli/src/mcp/tools.ts:187,223,226` | MCP `list_meetings`·`list_lenses`가 `limit` 101~200을 받지만 be는 100으로 자른다(`Math.min`). 도구 설명도 "max 200"이다 | `MEETING_PAGE_MAX_LIMIT = 100`, lenses `MAX_LIMIT = 100` | 페이지는 커서로 이어진다. 설명만 틀렸다 |
| 5 | `cli/src/upload-options.ts:66,87,110,113`, `run.ts:29-35` | `allowed`가 없는 `UsageError`는 `msg()`를 거치지 않고 영어 원문이 나간다. UI가 한국어여도 그렇다 | `report()`의 `e.message` 분기 | spec §2.4 "사용자 메시지는 앱 UI 언어" 위반 |
| 6 | `cli/src/mcp/untrusted.ts:40-50` | 확인 창 정리 함수가 스킴 없는 도메인(`evil.com`)을 남긴다. 자른 뒤 `…`을 붙여 201자가 된다 | 정규식은 `https?\|ftp\|file://`와 `www.`만 지운다 | 경미. 링크로 렌더되는지는 클라이언트 몫이다 |

곁가지(?, 확인하지 않음):
- 공유 생성이 store에 등록되기 전에 DELETE가 오는 경합
- 업로드 모델 경고가 덮어쓴 모델을 모름
- 데스크톱과 cli의 언어 선택 차이
- `ps` 정규식 오탐
- `complete_lens` 확인 창이 떠 있는 10분 동안 항목이 수정될 가능성
- share-view 다크가 fe 테마 클래스가 아니라 OS 설정을 따름
- 뷰어 렌더 실패 문구가 "링크가 올바르지 않아요"로 나옴

### 5. 다음

fe 때와 같은 순서로 간다.
1. 결함을 이슈로 올린다. 위 6건은 작다. 패키지별로 묶어 cli 하나, share 하나로 올리는 것을 제안한다.
2. 소형 패키지 C 이슈를 연다. 중·대 C와 죽은 코드(`meetingListView`의 `folder_name` 분기)를 모은다.
3. spec을 쓰고 codex 리뷰를 받는다.
4. PR로 나눈다. 양이 작아 검사 PR과 정리 PR, 둘이면 충분해 보인다.
