# cli·share·packages·site 주석을 분류대로 검사로 옮기거나 지운다 (#187, 소형 패키지 적용)

- 작성일: 2026-12-18
- 선행 branch/commit: `dev` / `4de64b7e` (#244 병합 직후). 작업 브랜치는 PR마다 `refactor/issue-187-small-*`
- 근거: GitHub 이슈 #187과 소형 패키지 점검 기록
  - [소형 패키지 점검 보고](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7827850669) (서브에이전트 3묶음 + codex 1 패스)
  - 블록 단위 분류표: [`reports/2026-12-18-issue-187-small-audit/`](../reports/2026-12-18-issue-187-small-audit/README.md) (`4de64b7e` 기준, `s1`~`s3`).
    아래에서 "분류표"라 하면 이것과 `codex-small.md`의 합집합이다.
- 사용자 결정: **앞 모듈(be/src·worker·fe)과 같은 방식으로 한다.** 결함은 따로 이슈로 올린다.
- 함께 등록한 이슈
  - 결함: #245(cli: 전사 null 발화 출력·번역 안 되는 입력 오류·MCP limit 상한·확인 창 정리 함수의 도메인·길이), #246(share: 자정 근처 일일 상한 리셋·교체 롤백 실패 뒤 쿼터 반환)
  - 중·대 C와 죽은 코드: #247. 이 문서에서는 "소형 C 이슈"라 부른다.
- 선례: [fe 적용 spec](2026-12-17-issue-187-fe-comment-cleanup-design.md). 분류 기준과 처리 방식은 그것을 따르고, 여기서는 다른 점만 적는다.
- 설계 리뷰: codex 설계 리뷰 1회(16건, 전부 반영). `shareIdDays` 계약 변경, MCP stdout 검사의 구멍, 이미 있는 스트림 본문 테스트,
  동의 문구 버전 강제, `plainForPrompt` 결함 배정, 빠진 C 넷과 부가 B, D⚠ 부록과 결함 주석 우선, 동시 POST 판정, CSS 대조의 강도,
  의존성 검사 범위, mock만 보는 테스트, DB의 메모 상한, 빠진 상대 테스트, CI 잡 전체, 측정 명령 인자를 반영했다.
- 대체 범위: 없음.

## 1. 왜

#187 배경과 같다. 주석으로만 적힌 규칙은 기계가 강제하게 하고, 우회 정당화는 고치거나 이슈로 떼고, 남는 주석은 코드로 담을 수 없는 "왜"만 담게 한다.

대상은 `cli/`·`share/`·`packages/{contracts,share-format,share-view}/`·`site/`의 테스트를 뺀 소스 87파일 4,831줄이다. 주석은 **399줄(8.3%)** 이다. fe(2,802줄)의 1/7이다.

분류표에서 드러난 것:
- **B✓(109)가 블록의 절반이다.** cli와 share는 각각 48블록으로, 테스트가 이미 지키는 규칙을 다시 적은 것이 대부분이다.
- **D(58)는 `site`·`contracts`에 몰려 있다.** 목록마다 "누가 이 값을 읽는가"를 적은 주석이다. 남긴다.
- **D⚠는 서브에이전트 8, codex 23이다.** 대부분 다른 런타임에 대한 낡은 주장이다(cli의 be 오류 모양, 뷰어의 오류 코드 사용, share-format의 기간 목록 사용, site 도메인 위치).
- **B는 14건이다.** 대부분 **패키지를 넘는 값 대조**(be·fe·desktop과)와 **테스트 없는 동작**이다.
- **C는 서브에이전트 2, codex 19다.** 대부분 중·대라 #247로 뗐다.

## 2. 목표·비목표·실패 조건

목표
- 분류표의 B 행마다 검사를 더하거나 규칙을 코드로 옮기고, 그것이 대신하는 주석 문장을 지운다. **추가한 검사는 일부러 위반을 넣어 실패하는 것을 확인한다.**
- 작은 C 중 동작이 같은 것을 고친다(§4.3). 나머지 C와 죽은 코드는 #247을 가리키게 문구를 바꾼다.
- A를 지우고, B✓는 규칙 문장만 지우고, D⚠를 지금 코드에 맞게 고친다.
- 적용 전후 주석 비율과 분류별 처리 결과를 결과 보고서에 남긴다(`measure-small.py`).

비목표
- 결함 수정. #245·#246은 각자 PR로 고친다. 작업 중 새 결함을 찾으면 호출처와 원 설계를 확인한 뒤 이슈로 올린다(#212 오판).
- 테스트 파일의 주석.
- lint 도입. 이 패키지들에는 eslint가 없다(cli `lint`는 `tsc --noEmit`). fe의 `reportUnusedDisableDirectives`에 해당하는 것을 새로 만들지 않는다. `4de64b7e` 기준 이 패키지들의 소스에 `eslint-disable`·`@ts-expect-error`·`@ts-ignore`는 0곳이다(`git grep`).
- 주석 비율 목표치.

실패 조건(검사가 초록이어도 실패로 본다)
- "왜"(D)가 지워졌다. 사고 이력, 외부 제약(Node·WebCrypto·MCP SDK·Astro·Cloudflare·esbuild), 실측 근거, 패키지 README와 원 설계(`docs/superpowers/specs/`)에 적힌 정책이 여기에 든다.
- 추가한 검사가 위반을 잡지 못한다.
- 주석만 바꾸는 PR 2에 동작 변경이 섞였다.
- D⚠를 고친다며 주석을 코드의 결함 쪽에 맞췄다. 주석이 맞고 코드가 틀렸으면 주석을 두고 결함 이슈를 단다. **#245의 `api-types.ts` `text: string`, `messages.ts:5` "앱 UI 언어를 따른다", `untrusted.ts:37-39` "URL을 지우고 길이를 자른다", #246의 `limits.ts:25-27` "상한을 넘지 않는다", `app.ts:138-140` "새 공유도 남기지 않는다"가 이 경우다.** 주석을 "그래야 하지만 지금은 아니다(이슈 245)"로 고친다.
- 결함 이슈 자리의 블록을 분류표가 B✓로 적었어도 B✓로 지우지 않는다. 테스트가 지키는 것은 규칙의 일부뿐이다(`plainForPrompt` 테스트는 같은 문자 201개만 본다, `cli/test/mcp-complete-lens.test.ts:145-162`). **결함 주석이 B✓ 삭제보다 앞선다.**
- 바뀐 것이 이 소스를 읽는 상대 테스트를 깨뜨렸다(§6).

## 3. 분류 기준

fe spec §3과 같다(A·B·B✓·C·D·D⚠). 이 패키지에서 더한 경계 규칙:

- **도구 설명 문자열은 주석이 아니다.** MCP `description`의 "max 200"(`cli/src/mcp/tools.ts:223`)은 사용자에게 나가는 문자열이라 #245에서 고친다.
- **Astro `<!-- -->`와 frontmatter `//`도 블록이다.**
- **`contracts`의 "누가 읽는가" 주석**은 읽는 쪽이 실제로 그 값을 import하거나 대조 테스트가 있을 때만 B✓다. 손 사본이면 D⚠(주장이 틀림) 또는 B(대조 없음)다. `index.ts:127`의 "share-format이 함께 읽는다"가 이 경우다(share-format은 타입만 가져오고 정규식에 `1|7|30`을 하드코딩한다).

## 4. 처리 방식

### 4.1 검사 수단

- 패키지 자기 테스트: `cli` vitest, `share` vitest(node + 뷰어 jsdom), `contracts`·`share-format` `node --test`, `share-view` vitest, `site` vitest. CI `node` 잡이 `pnpm --filter '!damwha-desktop' --filter '!damwha-fe' -r run test`로 모두 돌린다.
- 타입: 각 패키지 `tsc`(`cli lint`, `share typecheck`, `share-view typecheck`). CI가 `-r run lint`·`-r run typecheck`로 돌린다.
- **패키지를 넘는 대조는 상대가 있는 쪽의 기존 테스트에 붙인다.** 새 대조 파일을 만들지 않는다.
  - be ↔ cli: `be/test/cli-upload-contract.spec.ts`(이미 cli 소스를 import한다), `be/test/structure.spec.ts`
  - desktop ↔ cli: `desktop/tests/contracts/peers.test.ts`(이미 `cli/src/connection.ts`를 읽는다)
  - worker ↔ contracts: `be/worker/tests/test_structure.py`, `be/worker/tests/test_model_specs.py`(둘 다 `packages/contracts/src/index.ts`를 정규식으로 읽는다)
  - desktop ↔ contracts: `desktop/tests/i18n/locale.test.ts`(빌드된 contracts와 desktop 언어 헬퍼를 비교한다)
  - fe ↔ share-view·site: site는 `site/scripts/sync-from-fe.test.mjs`, share-view는 자기 테스트에서 `fe/src/index.css`를 읽는다
  - 대조는 상대 파일에서 리터럴을 못 찾거나 두 개 이상 찾으면 실패한다(앞 모듈과 같은 원칙). 지금 두 값이 같을 때만 만든다.
- 값이 세 군데 이상 복제됐거나 import가 가능한 곳은 대조 대신 import로 바꾼다(PR 1의 코드 이전).

### 4.2 검사를 더할 때마다

fe spec §4.2와 같다. 검사를 쓴다 → 일부러 어겨 실패를 보고 PR 본문에 적는다 → 되돌린다 → codex에 "통과하면서 규칙을 어기는 코드"를 찾게 한다 → 대신하는 주석 문장을 지운다.

### 4.3 C 처리

| 처리 | 위치 | 무엇 |
| --- | --- | --- |
| PR 1 | `packages/share-format/src/constants.ts:28` | `SHARE_ID_RE`를 `SHARE_DURATION_DAYS`에서 만든다. 캡처 그룹을 유지한다. 지금 값이 같아 동작은 같다. `format.test.cjs:99`의 하드코딩 `[1, 7, 30]`도 목록을 돌게 한다. **`shareIdDays`는 바꾸지 않는다.** 지금 `shareIdDays("2-x")`는 2를, 잘못된 접두는 `NaN`을 돌려주고, 거절로 바꾸면 내보낸 함수의 계약이 바뀐다(유일한 운영 호출처 `share/src/app.ts:64`는 정규식으로 먼저 거른다). 캐스트는 #247 |
| PR 2 | `site/scripts/record-utterance-jump.mjs:3-4` | 이미 앵커 대기로 바뀌었다(`:50-52`). 주석을 "앵커를 기다린다, 남은 `waitForTimeout`은 스펙 §7의 연출 간격"으로 고친다. 남은 고정 대기 교체는 #247 |
| PR 2 (D 재분류) | `cli/src/connection.ts:118` 헬스 확인 3초 | 연결 확인에 상한이 필요한 것은 cli spec §2.5의 정책이다. D로 남긴다. 기한 상수 통합은 하지 않는다 |
| PR 2 (D 재분류) | `cli/src/mcp/tools.ts:378-379` 확인 창 10분 | 사람의 응답 시간이라 SDK 기본값을 늘린 것. 의도된 상호작용 정책(cli spec §2.3)이라 D다 |
| PR 2 (D 재분류) | `site/scripts/make-og.mjs:10-11` data URI | 빈 Playwright 페이지가 로컬 파일을 못 읽는 브라우저 출처 제약이라 D다 |
| #247 | `cli/build.mjs:20-23` 생성 JS 전체의 pnpm 경로 치환 | #247에 더한다. desktop 패키징 검사(`desktop/scripts/check-bundle.mjs:161-190`)의 누출 검사는 유지한다. 주석의 "esbuild 라벨만" 주장은 D⚠로 고친다 |
| #247 | `cli/src/api-types.ts`·`client.ts:48` 타입 사본과 캐스트, `connection.ts` `ps` argv 추정, SIGINT 경쟁, 확장자→MIME 매핑, `limit` 항상 보내기, `share/src/app.ts` 생성 중 409, `store.ts` 삭제만 직렬화, `share-view/styles.css` 색 사본, contracts의 desktop 언어 헬퍼, site 빌드의 GitHub API, 데모 녹화 고정 대기, MCP `tools/list_changed` 이중 알림, stdin EOF shim, `--` 제거, `shareIdDays` 캐스트 | 정리 PR에서 정당화 문구를 줄이고 이슈 번호를 단다. 외부 제약 설명(왜 다른 길이 없는지)은 D로 남긴다 |
| #247 | 죽은 코드 `cli/src/mcp/tools.ts:76` `folder_name` 분기 | 지우지 않는다 |

MCP 이중 알림은 작지만 프로토콜에서 알림이 하나 줄어드는 동작 변경이라 PR 1에 넣지 않는다. PR 2 시작 전에 `cli/build.mjs` 항목을 #247에 코멘트로 더한다.

PR 1의 코드 변경은 **동작이 같아야 한다.** 변경 전 코드에서도 통과하는 테스트를 먼저 쓴다. `share-format`·`contracts`를 바꾸면 그 패키지 build·test를 먼저 돌린다(be·fe·share는 `dist`를 읽는다).

### 4.4 B 처리

분류표의 **모든 B 행**(14행과 비고·곁가지의 "부가 B 후보", §5 PR 1에 전부 배정)이 넷 중 하나가 된다: 검사를 더한다(PR 1) / 코드로 옮긴다(PR 1) / D로 재분류하고 이유를 PR 본문에 적는다 / 동작 변경이 필요하면 이슈로 뗀다.

PR 1 첫 단계에서 B 행마다 상대 테스트를 grep해 이미 있는 대조는 B✓로 다시 적는다.

PR 2에서 새 B를 찾았거나 §4.5 변이가 통과했는데 테스트만 더해 지킬 수 있으면 **테스트만 담은 별도 커밋**으로 더한다. 제품 코드가 바뀌어야 하면 이슈로 뗀다.

### 4.5 B✓ 삭제의 확인

fe spec §4.5와 같다. 단 PR이 하나라 **파일마다 최소 하나, PR 전체 최소 20개**를 골라 코드를 일부러 어기고 지목된 테스트가 실패하는지 본다. 실패하지 않으면 그 블록은 B로 바꿔 검사를 더하거나 남긴다.

## 5. PR 구성

PR 둘. 순서대로 머지하고 PR 2는 PR 1이 머지된 `dev`에서 분기한다. 본문은 `Refs #187`이다.

### PR 1 — 검사 추가와 코드 이전 (테스트 + 동작 같은 코드)

분류표(브랜치 `docs/issue-187-small-audit`의 커밋)와 이 spec·plan을 함께 싣는다. 검사가 대신하는 주석 문장만 지운다.

패키지를 넘는 대조와 이전:
- `share-format` ↔ `contracts`: §4.3 PR 1 행(기간 목록에서 id 정규식 생성).
- 메모 상한은 세 군데다: `share-format` `SHARE_LIMITS.noteChars`(100,000), be `notes.service.ts:7` `MAX_LENGTH = 100000`, DB `020_meeting_note.sql:12` `CHECK (char_length(body_md) BETWEEN 1 AND 100000)`.
  be는 이미 `@damwha/share-format`에 의존하므로 be가 `SHARE_LIMITS.noteChars`를 import한다(값이 같아 동작은 같다). 세는 방식(JS `.length`)은 바꾸지 않는다.
  마이그레이션은 고칠 수 없으므로 `be/test/structure.spec.ts`가 `020` 파일의 CHECK 상한과 `SHARE_LIMITS.noteChars`를 대조한다. `be/test/notes.e2e-spec.ts`의 경계 테스트를 돌린다.
- `share-view` 색 ↔ fe `index.css`: share-view 테스트가 두 CSS를 읽는다. `--sv-*` **여덟 역할 전부**(포커스 링의 합성값 포함)를 라이트·다크 각각 fe 의미 토큰을 끝까지 따라가(별칭을 재귀로 풀어) 얻은 값과 비교한다. 다크는 원시 척도만 덮고 의미 별칭은 물려받는다(`fe/src/index.css:226-247`). 빠진 역할·중복 역할은 실패다.
- `site` `site.css` `@theme inline` ↔ fe 토큰: `sync-from-fe.test.mjs`에 **선언 집합 전체**를 기대값으로 둔다. 모든 선언이 `var(--x)` 참조여야 하고(리터럴 색으로 바뀌면 실패), 참조하는 `--x`가 sync한 fe `:root`에 하나씩 있어야 한다.
- `site/scripts/sync-from-fe.mjs:9` 추출 정규식 ↔ fe `design-tokens.test.ts`의 추출: `sync-from-fe.test.mjs`가 실제 `fe/src/index.css`에서 뽑은 블록이 다음 `}`까지가 아니라 블록 전체인지(변수 개수가 fe 테스트의 기대와 같은지) 본다.
- `cli` `messages.ts`의 언어 파일 이름 `ui-language.json` ↔ desktop `UI_LANGUAGE_FILE`(`desktop/src/config/ui-language-store.ts:14`): `peers.test.ts`에 대조.
- `contracts` 의존성 없음: `packages/contracts/test/`에 **`.test.cjs`** 파일로(테스트 스크립트가 `test/*.test.cjs`만 찾는다) `dependencies`·`peerDependencies`·`optionalDependencies`가 비었고 `src/`에 `import`·`require`가 하나도 없다(Node 내장 포함)는 단언. CJS·ESM 빌드 진입점을 둘 다 불러 본다. 브라우저 이식성 이유 문장은 D로 남긴다.
- `contracts` `SHARE_CONSENT_VERSION` ↔ 동의 문구: fe 테스트에 **버전별 해시 표**를 둔다. 보호하는 키는 ko·en `share` 사전의 `notice`·`consent`·`transcriptWarning`·`transcriptAck`다(`fe/src/features/share/ui/share-dialog.tsx:277-298`이 쓴다). 테스트는 현재 문구의 해시가 `표[SHARE_CONSENT_VERSION]`과 같은지 본다. 문구를 바꾸면 새 버전 행을 더하고 버전을 올려야 통과한다. 표는 행을 더하기만 한다(옛 행을 고치지 않는다)는 규칙을 주석 대신 테스트 이름에 적는다.
- contracts `sttBackendFor`의 gpu→mlx 규칙 ↔ worker `models/registry.py:24-29,64-69`: 지금 같으면 `test_structure.py`에 대조, 다르면 D 또는 이슈.
- OG `TITLES`(`site/scripts/make-og.mjs:13-16`) ↔ site i18n `hero.title`: site 테스트에서 대조한다.

테스트 없는 동작(기존 테스트 파일 옆):
- `cli` stdout은 MCP 프레임 전용: **빌드한 CLI를 MCP 모드로 띄워** initialize·`tools/list`를 보내고, 확인 창(elicitation)을 지원한다고 알리는 클라이언트로 진단 경로도 거치게 한 뒤 stdout의 **모든 줄이 JSON-RPC 메시지로 파싱되는지** 본다. 소스 구조 검사(`main.ts` 밖 `console.*`·`process.stdout`·`io.stdout`을 MCP 경로에서 쓰지 않음)는 보조로 둔다.
- `cli` URL 전용 elicitation 클라이언트에는 `complete_lens`가 뜨지 않는다(`cli/src/mcp/server.ts:16-19`).
- `cli` 기본 limit: 무인자 `meetings`와 `list_meetings`가 **실제 fetch URL**에 `limit=100`·`limit=50`을 싣는다(`DamwhaClient`를 mock하지 않고 fetch를 가로챈다, `cli/test/client.test.ts:18-26` 방식).
- `cli` 모델 조회 실패: 거절하는 `listModels`가 **불렸고**, 업로드가 한 번 일어났고, 준비 경고가 나가지 않았다.
- `share` 같은 id 동시 생성: 기존 `holdPut()`(`share/test/app.test.ts`)으로 첫 쓰기를 붙잡은 상태에서 같은 id·토큰으로 둘째 요청을 보내 `409 CREATE_IN_PROGRESS`를 정확히 본다. 첫 쓰기를 풀면 201, 그 뒤 같은 요청 재전송은 200이고 원래 바이트가 그대로다.
- `share` 본문 상한: 기존 테스트(`app.test.ts:112-115`)가 이미 Content-Length 없는 본문을 다룬다(`Request`에 바이트 배열을 주면 헤더가 없다). 새로 더할 것은 **여러 청크로 나뉜 스트림이 EOF 전에 상한을 넘으면 읽기를 취소하고 더 소비하지 않는다**, 413이고 저장된 객체가 없다, 헤더를 작게 속인 경우도 같다, 상한과 정확히 같은 크기는 받는다.
- `site` `.astro` 문구 리터럴 가드: 기존 `contrast-guard` 꼴로 만들 수 있으면 만들고, 오탐이 많으면 D로 재분류한다.

배정만 하는 것:
- `cli/src/api-types.ts`의 "be가 바뀌면 여기를 맞춘다": 대 크기라 #247(타입 공유).
- 빌드한 cli에 `/.pnpm/` 조각이 없다(`cli/build.mjs:20-22`): desktop `check-bundle.mjs`가 패키징 때 강제한다. B✓로 적는다(근거 `desktop/scripts/check-bundle.mjs:161-190`).
- 데모 투어 저장 키 사본(`site/scripts/record-utterance-jump.mjs:42`): 런타임 가드(`:54`)가 어긋나면 멈춘다. B✓로 적는다.
- 하나라도 지금 두 값이 다르면 대조를 만들지 않고 D 또는 이슈로 보낸다.

PR 1 본문에 "분류표 B 행 → 검사(테스트 이름) / 코드 이전 / D 재분류 / 이슈" 대응표를 싣는다.

### PR 2 — 정리 (주석만)

- 네 패키지 전부. 커밋을 셋으로 나눈다: `A 삭제` / `B✓ 규칙 문장 삭제` / `낡은 D 수정`. 예외는 §4.4의 테스트 전용 커밋뿐이다.
- #245·#246·#247 자리의 주석에 이슈 번호를 단다. 주석의 이슈 번호는 `이슈 NNN`으로 쓴다(fe 정리와 같은 표기).
- 끊어진 참조(`Task N`, `workerd`, 없는 변수 `--sv-link-bg`, spec에 없는 인용 문구)는 grep으로 한 번에 훑는다. 분류표에 없던 것도 고친다.
- D⚠는 `s*.md`와 `codex-small.md`의 **합집합**을 처리한다. 서브에이전트 8, codex 23이라 한쪽만 보면 대부분 놓친다.
  각 `s*.md` 요약의 "경미" 줄(`s1` `tools.ts:63` 인용, `s2` `limits.ts:1` "IP별"·`share-format/src/index.ts:1` spec 이름·`payload.ts:22` 공개 조건, `s3` `contracts/index.ts:96` 스펙 이름·`:18-22` SMOKE 참조)도 포함한다.
- 측정 대상 밖이지만 `share/.env.example:2`의 "Host가 `localhost`일 때만"도 고친다(`127.0.0.1`도 해당, `share/src/app.ts:40-44`).
- §4.5의 B✓ 확인을 한다.

## 6. 검증

PR마다:
- CI 네 잡(`node`, `fe`, `desktop`, `worker`, `.github/workflows/ci.yml`)이 초록이어야 한다. 로컬에서는 아래를 돌린다.
- 패키지: `pnpm cli lint`·`pnpm cli test`·`pnpm cli build`, `pnpm --filter damwha-share run typecheck`·`pnpm share:test`, `pnpm --filter @damwha/contracts test`, `pnpm --filter @damwha/share-format test`, `pnpm --filter @damwha/share-view run typecheck`·`test`, `pnpm --filter damwha-site test`·`check`(`check`는 Astro 검사와 SEO 검증까지 돈다).
  **새로 더한 테스트 이름이 러너 출력에 나오는지** 본다. contracts·share-format은 `test/*.test.cjs`(share-format은 `.test.mjs`도)만 찾고, desktop 스크립트는 테스트 0개를 허용한다.
- 이 소스를 읽거나 쓰는 상대 테스트:
  - be: `pnpm --filter damwha-be exec jest test/structure.spec.ts test/cli-upload-contract.spec.ts`. share-format·메모 상한을 바꾸면 `test/notes.e2e-spec.ts test/share-client.spec.ts test/shares.e2e-spec.ts test/shares-lifecycle.e2e-spec.ts`도. be jest는 global setup이 Testcontainers로 Postgres(`damwha/postgres-bigm:pg16` 이미지)를 띄운다.
  - desktop: `pnpm --filter damwha-desktop exec vitest run tests/contracts/peers.test.ts tests/i18n/locale.test.ts`
  - worker: `uv run --directory be/worker pytest tests/test_structure.py tests/test_model_specs.py`(루트 `pnpm test`는 worker를 돌리지 않는다)
  - fe: share-view나 contracts를 바꾸면 fe를 직접 고치지 않아도 `pnpm --filter damwha-fe exec vitest run src/features/share`. 동의 문구 테스트를 fe에 더하므로 PR 1은 `pnpm fe test` 전체.
- `contracts`·`share-format`을 바꾸면 상대 테스트 전에 그 패키지를 다시 빌드한다. 변이 확인 뒤 되돌렸을 때도 다시 빌드한다.
- PR 1: §4.2의 위반 확인 기록. PR 2: §4.5의 B✓ 변이 표본 기록.
- codex 리뷰: PR 1은 "동작이 바뀌었는가 / 검사에 구멍이 있는가", PR 2는 "지운 주석 중 D였던 것". 반영 뒤 전체 diff로 2차를 한 번 더 돌린다.

마지막 PR 뒤:
- 루트 `pnpm build`·`pnpm test`·`pnpm lint`.
- `python3 docs/superpowers/reports/2026-12-18-issue-187-small-audit/measure-small.py 4de64b7e HEAD`로 적용 전후 비율을 재서 결과 보고서에 남긴다(인자가 없으면 아무것도 출력하지 않는다).

## 7. 완료 조건

- [ ] PR 1·2가 `dev`에 머지됐다.
- [ ] 분류표의 B 행마다 검사·코드 이전이 있거나, 없는 이유(D 재분류 근거 또는 이슈 번호)가 결과 보고서에 있다.
- [ ] 추가한 검사마다 위반 확인 기록이 PR 본문에 있다.
- [ ] §4.3의 C(서브에이전트와 codex의 합집합)가 고쳐졌거나, D로 재분류됐거나, 해당 주석이 이슈 번호를 가리킨다.
- [ ] A·B✓·D⚠ 처리 후 §6의 패키지 검증과 상대 테스트, 루트 build·test·lint가 통과한다.
- [ ] 결과 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-small-comment-cleanup-results.md`에 적용 전후 비율과 분류별 처리 결과가 있다.
- [ ] #187에 적용 결과 코멘트를 올린다. 이것으로 #187의 모든 범위가 끝난다.

## 8. 빌더에게 남기는 것

- 대조 헬퍼는 상대 테스트에 이미 있다(be `structure.spec.ts`의 `extractOne`, desktop `peers.test.ts`의 `readPeer`·`extractOne`, worker `test_structure.py`의 `extract_one`). 새로 만들지 않는다.
- 단위 테스트를 기존 파일에 더할지 새 파일로 낼지. 기존 파일 옆이 기본이다.
- 분류표의 블록 판정이 틀렸다고 보면 그 자리에서 다시 분류하고 PR 본문에 적는다. MCP SDK·Astro 동작에 기댄 판정은 라이브러리 문서로 다시 확인한다.
