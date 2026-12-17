# fe/src 주석을 분류대로 검사로 옮기거나 지운다 (#187, fe 적용)

- 작성일: 2026-12-17
- 선행 branch/commit: `dev` / `0b21d906` (#235 병합 직후). 작업 브랜치는 PR마다 `refactor/issue-187-fe-*`
- 근거: GitHub 이슈 #187과 fe 점검 기록
  - [fe 점검 보고](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7796733269) (서브에이전트 5묶음 + codex 1 패스)
  - 블록 단위 분류표: [`reports/2026-12-17-issue-187-fe-audit/`](../reports/2026-12-17-issue-187-fe-audit/README.md) (`0b21d906` 기준, `f1`~`f5`).
    아래에서 "분류표"라 하면 이것과 `codex-fe.md`의 합집합이다.
- 사용자 결정: **be/src·worker 때와 같은 방식으로 한다**(PR 넷, 결함은 따로 이슈).
- 함께 등록한 이슈: 결함 #236(캡처 실패 뒤 마무리 중 녹음 취소 불가)·#237(데모 투어 숨김이 렌즈 요약·캐시에서 샘)·#238(머신 스펙 staleTime Infinity).
  중·대 C와 죽은 코드는 PR 2 전에 fe용 이슈 하나로 등록한다(§4.3). 이 문서에서는 "fe C 이슈"라 부른다.
- 선례: [worker 적용 spec](2026-12-16-issue-187-worker-comment-cleanup-design.md), [be/src 적용 spec](2026-12-16-issue-187-be-comment-cleanup-design.md).
  분류 기준·처리 방식은 그것을 따르고, 여기서는 fe에서 다른 점만 적는다.
- 설계 리뷰: codex 설계 리뷰 1회(14건, 전부 반영). 데모 진행률이 워커와 이미 다른 점, 목록 전용 필드와 변경 응답(`RETURNING *`)의 차이,
  `pathOf`의 끝 `/` 처리 방향, contracts 빌드 순서, 공허한 메모 재시도 테스트, `as never` 픽스처, i18n 양방향 일치, 중첩 타입 대조,
  JS·Python 반올림 차이, 포커스 클래스의 두 방식, 빠진 B 배정, 정리 PR의 테스트 예외, site의 fe CSS 대조, 양성 대조를 반영했다.
- 대체 범위: 없음.

## 1. 왜

#187 배경과 같다. 에이전트가 쓴 코드에서 주석은 다음 에이전트가 따라 할 선례다. 주석으로만 적힌 규칙은 기계가 강제하게 하고,
우회 정당화는 고치거나 이슈로 떼고, 남는 주석은 코드로 담을 수 없는 "왜"만 담게 한다.

fe/src는 테스트를 뺀 `.ts`·`.tsx`·`.css` 190파일 26,015줄이다. 주석은 **2,802줄(10.8%)** 이다. 분류표에서 드러난 것:

- **B✓(399)가 가장 크다.** 라이브 녹음 `features/meeting/lib`은 블록의 절반 이상(131/236)이 테스트가 이미 지키는 규칙을 다시 적은 것이다.
- **A(211)** 의 상당수는 shadcn 이식 때 붙은 Timbre 디자인 경로 머리 주석(`shared/ui` 17곳)과 컴포넌트·훅 이름을 풀어 쓴 JSDoc이다.
- **D⚠는 서브에이전트 49, codex 65이고 겹침이 약 1/3이다.** 틀린 사실(capabilities "세션 중 불변", `clearLiveCapture` "유일한 자리", 섹션 셋→다섯, 90초→90~120초)과
  끊어진 참조(`W1–W4`, `Phase 4 §6.9`, `리뷰 #6`)다.
- **C(16, codex 12)** 의 가장 큰 덩어리는 **와이어 필드를 옛 테스트 픽스처 때문에 optional로 둔 것**이다. 설계 리뷰에서 그중 목록 전용 필드(`participants`·카드 집계)는 변경 응답에 실제로 없어 C가 아님이 드러났다(§3). 그다음이 `react-hooks/set-state-in-effect` 해제 넷이다.
- **B는 46건이다.** 대부분 **런타임을 넘는 상수 대조**(be·worker·desktop과), **복제된 판정**, **테스트 없는 동작**이다.

## 2. 목표·비목표·실패 조건

목표
- 분류표의 B 행마다 검사를 더하거나 규칙을 코드로 옮기고, 그것이 대신하는 주석 문장을 지운다. **추가한 검사는 일부러 위반을 넣어 실패하는 것을 확인한다.**
- 작은 C를 고친다. 중·대 C와 죽은 코드는 fe C 이슈를 가리키게 문구를 바꾼다.
- A를 지우고, B✓는 규칙 문장만 지우고, D⚠를 지금 코드에 맞게 고친다.
- eslint에 `linterOptions.reportUnusedDisableDirectives: "error"`를 켠다(worker `RUF100`과 같은 역할). `0b21d906`에서 쓰이지 않는 지시문은 0곳이다(`eslint --report-unused-disable-directives-severity error src`).
- 적용 전후 주석 비율과 분류별 처리 결과를 결과 보고서에 남긴다.

비목표
- 결함 수정. #236·#237·#238은 각자 PR로 고친다(이 작업 PR에 섞지 않는다). 작업 중 새 결함을 찾으면 이슈로 올린다.
  올리기 전에 호출처(be·desktop·worker)와 원 설계를 확인한다(#212 오판).
- `fe/src/**/*.test.*`의 주석. 단 PR 2가 고치는 와이어 픽스처는 테스트 파일을 바꾼다(§4.3).
- 기존 lint 경고(`saved-utterance-dashboard.tsx:62` `exhaustive-deps`). 이 작업 전부터 있던 것이다.
- 주석 비율 목표치.

실패 조건(검사가 초록이어도 실패로 본다)
- "왜"(D)가 지워졌다. 사고 이력(이슈 번호가 붙은 것), 외부 제약(React·TanStack Query·Radix·브라우저·jsdom·Web Audio), 실측 근거, `fe/DESIGN.md`·`fe/docs/`·원 설계에 적힌 정책이 여기에 든다.
- 추가한 검사가 위반을 잡지 못한다.
- 주석만 바꾸는 PR(3·4)에 동작 변경이 섞였다.
- D⚠를 "고친다"며 주석을 코드의 결함 쪽에 맞췄다. 주석이 맞고 코드가 틀렸으면 주석을 두고 결함을 이슈로 보낸다.
  **#236(`fe/CLAUDE.md`의 "녹음 취소가 유일한 탈출구")과 #238(capabilities 주석)은 이 경우다.** #238은 주석이 틀린 약속을 하고 있으므로 "그래야 하지만 지금은 아니다(#238)"로 고친다. worker #228과 같은 처리다.
- 바뀐 것이 fe 소스를 읽는 상대 테스트를 깨뜨렸다: be `test/structure.spec.ts`·`test/models-view.spec.ts`, desktop `tests/contracts/peers.test.ts`·`tests/app/quit-flow.test.ts`·`tests/windows/shell-html.test.ts`, worker `tests/test_structure.py`, site `scripts/sync-from-fe.test.mjs`(fe CSS를 읽는다). PR마다 돌린다.

## 3. 분류 기준

be spec §3과 같다(A·B·B✓·C·D·D⚠). fe에서 더한 경계 규칙:

- **JSX `{/* */}`와 CSS 주석도 블록이다.** 화면 구조를 되풀이하는 JSX 주석(`{/* 헤더 */}`)은 A다.
- **Timbre 디자인 경로 머리 주석**(`shared/ui`의 "Timbre — …" 한 줄)은 A다. 디자인 파일이 레포에 없고 이름이 컴포넌트와 같다. 그 아래의 변형 목록이 cva 정의를 되풀이하면 함께 A다. 디자인 결정(토큰을 쓰지 않는 이유 등)은 D다.
- **`eslint-disable` 지시문은 블록이다.** 이유가 없는 지시문(`pages/meeting.tsx:453`)은 지시문을 지우지 않는다(지우면 lint가 실패한다). 이유를 D로 적거나 C로 처리한다(§4.3).
- **테스트 픽스처를 이유로 든 optional·nullable 타입**은 C다. 서버가 늘 주는지 be 코드로 **응답 경로마다** 확인한 것만 C다.
  `WireMeeting`은 목록(집계·태그를 붙인 SELECT), 상세, 변경 응답(업로드·즐겨찾기·수정·녹음 시작의 `RETURNING *`, `be/src/meetings/meetings.repository.ts:108,138,150`)이 함께 쓴다.
  `participants`·카드 집계는 목록에만 있고, `tags`는 목록과 상세(`meetings.service.ts:280-282`)에 있다. 셋 다 변경 응답엔 없다. 이것은 C가 아니라 D(응답마다 모양이 다르다)이고, 처리는 타입을 응답별로 나누는 것이다(§4.3).
  옛 서버 호환(데스크톱은 fe·be가 같은 버전으로 나간다)을 이유로 든 것도 같은 기준이다.
- **결함 이슈 자리의 주석.** #236·#237 자리는 주석을 고치지 않고 이슈 번호만 붙인다. #238은 위 §2대로.

## 4. 처리 방식

### 4.1 검사 수단

- **vitest** — `fe/src/**/*.test.*`(jsdom). CI `fe` 잡이 `pnpm fe test`로 돌린다.
- **`tsc -b`** — CI `node` 잡이 fe build로 돌린다. union·`never`·`satisfies`·`Record<Union, …>`로 강제한 것은 검사로 친다.
- **eslint** — CI `node` 잡이 돌린다. 이번에 `reportUnusedDisableDirectives: "error"`를 켠다.
- **런타임을 넘는 대조는 상대가 있는 쪽의 기존 구조 테스트에 붙인다.** 새 대조 파일을 만들지 않는다.
  - be ↔ fe: `be/test/structure.spec.ts`의 "fe와 같은 값" 블록
  - desktop ↔ fe: `desktop/tests/contracts/peers.test.ts`. 여기의 `readPeer`·`tsNumber`(`peer.ts:7-10`, `peers.test.ts:49-50`)는 주석을 걷어내지 않는다. 새 대조는 주석을 걷어낸 뒤 읽게 헬퍼를 보강한다
  - worker ↔ fe: `be/worker/tests/test_structure.py`
  - 세 테스트 모두 **상대 파일에서 리터럴을 못 찾거나 두 개 이상 찾으면 실패한다**(be·worker spec과 같은 원칙). 주석을 걷어낸 소스를 읽는다.
  - **타입 모양 대조는 키 이름만 보지 않는다.** 중첩 필드·문자열 union·nullable까지 비교하고, 의도된 차이(예: desktop `RecordingSnapshot.systemAudioStalled`만 optional, 옛 응답 호환 `desktop/tests/app/meeting-detection.test.ts:925`)는 테스트에 명시적으로 허용한다.
  - **대조는 지금 두 값이 같을 때만 만든다.** 같지 않으면 대조가 아니라 결함이나 의도된 차이다. 동작을 바꾸지 않고 D 또는 이슈로 분류한다(데모 진행률이 이 경우다, §5 PR 1).
  - **이미 대조되는 것은 다시 만들지 않는다.** 분류표 이후 worker #229가 더한 대조가 있다(예: `STALE_MS` = heartbeat × 3, `test_structure.py:168`). PR 1 첫 단계에서 B 행마다 세 파일을 grep해 이미 있는 것을 B✓로 다시 적는다.
- **fe 안 소스 규칙**(디자인 토큰, 파일 간 일치)은 `fe/src/design-tokens.test.ts`처럼 fe 안의 구조 테스트에 둔다.
- 값이 세 군데 이상 복제된 것은 대조 대신 `@damwha/contracts`로 옮긴다(§5 PR 2). fe·be 둘 다 import할 수 있다. worker는 못 하므로 worker 쪽은 대조로 남는다.

### 4.2 검사를 더할 때마다

be spec §4.2와 같다.
1. 검사를 쓴다.
2. 규칙을 일부러 어기는 변경을 넣어 실패를 본다. 그 변경과 실패 메시지를 PR 본문에 적는다.
3. 되돌린다.
4. codex에 "이 검사를 통과하면서 규칙을 어기는 코드"를 찾게 한다.
5. 검사가 대신하는 주석 문장을 지운다. 같은 블록의 "왜"는 남긴다.

### 4.3 C 처리

| 처리 | 위치 | 무엇 |
| --- | --- | --- |
| PR 2 | `features/meeting/api/types.ts:75-79,87-97,198-201,220`, `model/types.ts:125-126,170`, `api/mappers.ts`의 `?? null`·`?? []` | 와이어 픽스처 팩토리(`makeWireMeeting` 등)를 테스트 지원 파일에 둔다. **응답 경로마다** be가 늘 주는 필드만 필수로 바꾼다: `capture_error`·`folder_id`(`meeting` 컬럼이라 `RETURNING *`에도 있다), 상세의 `tag_suggestions`, 화자의 `is_me`. 목록 전용 필드(`participants`·카드 집계·`tags`)는 목록 행 타입(`WireMeetingListRow`)으로 분리해 `useMeetings`만 받게 하고, **변경 응답을 매핑하는 `toMeetingSummary` 경로(`meetings.ts:134,151,169,187`, `live.ts:125`)의 기본값(`?? []` 등)은 남긴다**. 필드마다 be 근거(SELECT·NOT NULL·RETURNING)를 PR 본문에 적고, 각 응답의 매핑 결과를 변경 전부터 테스트로 고정한다 |
| PR 2 | `features/settings/ui/override-section.tsx:47-52` | `set-state-in-effect` 해제를 렌더 중 이전 값 비교로 바꾼다(선례 `processing-settings-form.tsx:225-230`). 기존 `override-section.test.tsx:110`이 동작을 지킨다 |
| PR 2 | `features/meeting/model/data.ts:9-10` | 쓰는 곳 하나뿐인 `SpeakerLane` re-export를 지우고 import를 `model/types`로 |
| PR 2 | `shared/api/client.ts:41-43` | 1000 기준 바이트 포맷 사본을 `features/models/lib/format.ts`와 공유하는 함수로(`client.test.ts:49`가 계속 지킨다) |
| PR 2 | `features/meeting/api/types.ts:369-373` | `LiveStopResponse.outcome`에 be가 주는 `"finalized"`를 더한다(`be/src/live/live.service.ts:335,396`). 타입만 바뀐다 |
| fe C 이슈 | `pages/meeting.tsx:381`·`:571` `set-state-in-effect` 해제 | `<audio>` 리마운트 상태와 seek 동기화를 상태 파생·미디어 이벤트로. 중. disable이 effect의 첫 setState만 덮는다는 점(f4 곁가지)을 이슈에 적는다 |
| fe C 이슈 / #236 | `pages/meeting.tsx:453` 이유 없는 해제 | `recorderStatus`를 `useSyncExternalStore`로 읽으면 해제가 사라진다. #236 수정과 같은 effect라 #236에서 함께 본다. 정리 PR에서는 이유를 D로 적고 #236을 단다 |
| fe C 이슈 | `meeting/ui/transcript-pane.tsx:444` `setTimeout(0)` 포커스 | 팔레트 `onCloseAutoFocus`에서 점프일 때 기본 복귀를 막는다 |
| fe C 이슈 | `meeting/api/meetings.ts:396` 요약 동기화에 편승한 렌즈 무효화 | 독립 렌즈 훅 폴링을 확인한 뒤 중복 제거 |
| fe C 이슈 | `demo/lib/tour-steps.ts:204` `sleep(400)` | 결과·빈 상태·오류를 기다린다 |
| fe C 이슈 | `shared/api/api-base.ts:155` "같은 응답 두 번"으로 감독자 장애 추정 | 설계에 명시된 휴리스틱이라 데스크톱 계약 변경이 필요하다. 대 |
| fe C 이슈 | 죽은 코드: `meeting/lib/live-recorder.ts` `RecorderStatus.sealedByServer`, `meeting/api/types.ts` `SearchRequest`·`WireApiError`, `meeting/model/data.ts:21` `LENS_KINDS`(`lens/model/meta.ts:11`의 것은 대시보드가 쓴다), transcribe_failed 카드 경로(매퍼가 걸러 닿지 않음), `index.css` `--topbar-h`·`--content-max` | 지우지 않고 기록한다(be·worker와 같은 규칙). `MeetingStatusResponse`에 빠진 `lens_extraction`·`capture_error`도 함께 적는다. `live-recorder.ts:837-849`의 주석은 죽은 `sealedByServer`와 살아 있는 `sealed`의 단일 변경 지점 규칙을 나눠 처리한다 |
| 정리 PR | `meeting/ui/icons.tsx:8-9` "lucide-react가 들어오면 교체" | 정해지지 않은 "나중에"다. 문장을 지운다 |

PR 2의 코드 변경은 **동작이 같아야 한다**(be spec §4.5와 같은 기준).
- 같다는 것을 테스트로 보인다. 변경 전 코드에서도 통과하는 테스트를 먼저 쓴다.
- 와이어 필드 필수화는 런타임 동작이 바뀌지 않는다(그 응답 경로에서 서버가 늘 준다). 단 `tsc -b`가 픽스처 전부를 검사한다는 보장은 없다.
  `as never`·`as unknown as` 단언으로 넘기는 픽스처(예: `meeting/api/live.test.tsx:90-107`)와 Axios mock의 `data`는 타입 검사를 우회한다.
  관련 픽스처는 팩토리나 `satisfies`로 바꾸고, 단언으로 남는 것은 PR 본문에 목록으로 적는다.
- `@damwha/contracts`에 함수를 더하면 fe·be는 `dist`를 읽는다(`packages/contracts/package.json`). 바꾼 직후 `pnpm --filter @damwha/contracts run build`와 그 패키지의 테스트를 먼저 돌린 뒤 fe·be 검증을 한다.

### 4.4 B 처리

분류표의 **모든 B 행**이 넷 중 하나가 된다.
- 검사를 더해 주석을 지운다(PR 1).
- 규칙을 코드로 옮겨 주석이 필요 없게 한다(PR 2). 예: 복제된 판정을 하나로, 값을 `@damwha/contracts`로.
- 검사를 만들 수 없어 D로 다시 분류하고, 이유를 PR 본문에 적는다.
- 검사가 동작 변경을 요구하면 이슈로 뗀다.

정리 PR(3·4)에서 새 B를 찾았거나 §4.5 변이가 통과했는데, 테스트만 더해 지킬 수 있으면 **테스트만 담은 별도 커밋**으로 더한다(be spec과 같은 예외). 제품 코드가 바뀌어야 하면 이슈로 뗀다.

### 4.5 B✓ 삭제의 확인

be spec §4.6과 같다. 정리 PR마다 지우는 B✓ 블록 중 **파일마다 최소 하나, PR당 최소 20개**를 골라 코드를 일부러 어기고, 지목된 테스트가 실패하는지 본다.
실패하지 않으면 그 블록은 B로 바꿔 검사를 더하거나 남긴다. codex 리뷰에는 "지운 주석 중 D였던 것"을 찾게 한다.

## 5. PR 구성

동작을 바꾸는 변경과 주석만 바꾸는 변경을 섞지 않는다. 검사와 그 검사가 대신하는 주석은 같은 PR에서 함께 지운다.
네 PR은 순서대로 머지하고, 각 PR은 앞 PR이 머지된 `dev`에서 분기한다. 모든 PR 본문은 `Refs #187`이다.

### PR 1 — 검사 추가 (테스트·lint 설정만)

분류표(브랜치 `docs/issue-187-fe-audit`의 커밋)와 이 spec·plan을 함께 싣는다. 제품 코드는 바꾸지 않는다. 검사가 대신하는 주석 문장만 지운다.

런타임 간 대조(§4.1의 세 파일):
- be ↔ fe: `SPEAKER_BOUND_MAX`(`meeting/lib/speaker-bounds.ts` ↔ `be/src/meetings/speaker-bounds.ts`), 태그 상한·이름 길이·폴더 이름 길이(`meeting/ui/meeting-tags.tsx`·`folder-dialogs.tsx` ↔ `be/src/tags`·`be/src/folders`),
  데모 `READ_POSTS`(`shared/api/demo-read-only.ts` ↔ be `DemoReadOnlyGuard`), 프리셋 메타·revision·추천 램 경계(`settings/lib/presets.ts` ↔ `be/src/settings/presets.ts`·`be/src/system/capabilities.ts`),
  `ModelsView` 키(`models/api/types.ts` ↔ `be/src/models/models-view.ts`), `MAX_CAPTURE_MS × 32 = MAX_PCM_BYTES`.
- desktop ↔ fe: `RecordingSnapshot` 필드 이름 집합(`meeting/lib/live-session.ts` ↔ `desktop/src/app/meeting-detection.ts`).
- worker ↔ fe: `SR`·`FRAME_SAMPLES`(`meeting/lib/pcm-convert.ts` ↔ worker `audio/source.py`).
- 데모 업로드 시뮬레이션(`demo/model/upload-simulation.ts`)은 이미 worker와 다르다: embed는 98%(worker `index_meeting.py:30`은 별도 색인 job의 20%), align은 worker가 90→95로 진행시킨다(`process_meeting.py:170-190`).
  `upload-simulation.test.ts:38-50`이 지금 값을 고정한다. **vad~persist 단계의 진입값만** worker `enter_stage` 호출 인자와 대조하고, STT 구간은 실제 호출 인자를 확인한다. embed·align 차이는 의도된 시뮬레이션인지 판단해 D 또는 이슈로 둔다. PR 1에서 화면 진행률을 바꾸지 않는다.
- 바이트 포맷(fe `formatBytes` ↔ worker `format_bytes`)은 반올림이 다르다(JS `toFixed(1)`과 Python `.1f`, 1,250바이트 → `1.3 KB`·`1.2 KB`). 대조하려면 입력표 파일 하나를 양쪽 테스트가 읽는다. 1000진 단위 규칙만 대조하고, 반올림 통일은 동작 변경이라 이슈로 보낸다.

fe 안 구조 테스트(`design-tokens.test.ts` 확장 또는 옆 파일):
- `index.css`: `.dark`가 `--toast-*`·`--spk-N-solid`를 덮지 않는다, `.dark`는 `:root` 뒤에 온다.
- 화자 -solid 대비 3.5:1과 색상각 규칙(화자 간 26°, 민트와 28°, `index.css:64-67`)은 색 공간 계산이 필요하다. 의도한 색 공간을 정하지 못하면 D로 재분류한다.
- 앱 마크 도형 일치(`shared/ui/brand-mark.tsx` ↔ `public/favicon.svg`, `fe/DESIGN.md` §2의 여섯 군데)는 좌표계가 달라 중이다. 같은 좌표계인 것만 대조하고 나머지는 D로 남긴다.
- i18n: 최상위 `ko`·`en`·`NAMESPACES`의 키 집합이 **양방향으로** 같다(부분집합이면 en·ko에 더하고 `NAMESPACES`에서 빠뜨려도 통과한다). 개별 사전의 기존 `satisfies`(`en/common.ts:34` 등)는 그대로 둔다. 타입으로 강제하면 PR 2로 간다(제품 코드 변경).

테스트 없는 동작(기존 테스트 파일 옆에 단위·컴포넌트 테스트):
- `meeting/api/notes.ts:203-210` 실패 뒤 재시도가 최신 본문을 보내고 중복 저장하지 않는다. "타이머를 지운다"는 규칙 자체는 동작 테스트로 증명되지 않는다(타이머를 남겨도 `pending`이 비어 `flush`가 그냥 반환한다, `:177-180`). 그 주석은 D⚠로 다시 분류한다
- `pages/meeting.tsx:130-131` 재시도 대기 경과는 별도 키, `:369` 404 회의는 최근 목록에 남지 않음, `:668-669` 배경 재조회 실패가 전사를 덮지 않음
- `meeting/ui/markdown.tsx:24-26` HTTP(S)만 링크로: `javascript:`는 react-markdown이 이미 비운다. `mailto:`·상대 경로가 `<a>`가 되지 않고 HTTPS는 새 탭으로 열리는 것까지 본다(양성 대조)
- `meeting-dropzone.tsx:21-22` `⌥U`와 입력 중·모달 열림 무시, `new-meeting-dialog.tsx:458-468` 게이트 전 form submit 차단과 게이트 통과 뒤 성공(버튼 disabled와 submit 핸들러가 따로 있으므로 form submit을 직접 발생시킨다)
- `meeting/ui/insight-pane.tsx:482` 렌즈 쪽 "extracting만 참이면 취소 버튼 없음", `transcript-pane.tsx:441-443` 같은 회의 안 점프 후 포커스
- `meeting/lib/meeting-list.ts:13` 모르는 쿼리 값 폴백, `recent-meetings.ts` 저장소가 던질 때 메모리로 기억(쓰기만 실패하는 경우와 읽기·쓰기 모두 실패하는 경우를 나눈다), `speaker-bounds.ts:6` 빈 값·min ≤ max
- `shared/ui/speaker-timeline.tsx:61-66` 0에서 시작하는 드래그(기존 `speaker-timeline.test.tsx:107-112`는 상한만 본다)
- `pages/speakers.tsx:165` 아바타 색은 전체 목록 순서, `settings/lib/presets.ts:143-146` 모든 프리셋 diarization=gpu, `lens/lib/due-day.ts`

lint: `fe/eslint.config.js`에 `linterOptions.reportUnusedDisableDirectives: "error"`.

PR 1이 지우는 주석의 경계: **PR 1이 더한 검사가 대신하는 문장만 지운다.** 같은 블록의 다른 문장(A·D⚠ 포함)은 PR 3·4에 남긴다.
PR 1 본문에 "분류표 B 행 → 검사(테스트 이름) / PR 2 코드 이전 / D 재분류 / 이슈" 대응표를 싣는다. 대상은 B 46행에 **섞인 분류(`B/D 경계`, 비고의 "부가 B 후보")도 더한다.**

### PR 2 — 규칙을 코드로, 작은 C (코드 변경, 동작 동일)

- §4.3의 PR 2 행 전부.
- 복제된 판정을 하나로 모은다:
  - `meeting/api/meetings.ts:85` "위 `isActive`와 같은 집합" → `refetchInterval`이 `isActive`를 부른다
  - "확인이 필요한 클러스터" 술어 세 벌(`api/mappers.ts:254`, `ui/transcript-pane.tsx:430`, `ui/resolve-dialog.tsx:119`) → 하나의 함수
  - `LENS_META` 두 벌(`meeting/model/data.ts:15`, `lens/model/meta.ts:5`) → 하나. 회의 화면과 대시보드가 같은 값을 쓰는 것이 의도다(`fe/docs/feature-notes.md:7`)
  - 데모 경로 정규화 사본(`demo/api/demo-tour-interceptor.ts:11-17` ↔ `shared/api/demo-read-only.ts:14`): **투어 쪽만 끝 `/`를 지운다.** 공통 부분(origin·`/api` 접두·쿼리 제거)만 추출하고 끝 `/` 처리는 각 호출부에 남긴다. 한쪽으로 맞추면 투어 숨김이 깨지거나(`/meetings/`) 읽기 POST 허용이 넓어진다(`/search//`). 두 인터셉터의 경계 입력을 먼저 테스트한다
  - 포커스 클래스 문자열은 **포커스 조건별로** 묶는다: `input.tsx:24`는 `focus-within`, `date-picker.tsx:88`·`time-picker.tsx:230`·`select.tsx:75`는 `focus-visible`이다(`search-field.tsx:49,67`이 둘을 구분한다). `popover.tsx:40`이 복제한 것은 `select.tsx:101`의 표면·그림자·애니메이션이라 따로 묶는다. `speakerGridCols()`는 `speaker-timeline.tsx:78,127,167`과 `speaker-track.tsx:61`의 간격까지 다룬다
  - 모델 행의 활성 job 판정 두 벌(`models/lib/rows.ts:29-30` `hasActiveJob`, `models/lib/actions.ts:9` `active`) → 하나
  - `settings/ui/general-settings-section.tsx:15`의 `i18n-allow` 표시: 읽는 검사가 없다. 검사를 만들지 표시를 지울지 PR 2에서 정한다
  - STT 백엔드 매핑 세 벌(`models/lib/preset-need.ts:26`, `models/lib/rows.ts:153`, `be/src/models/models-view.ts:85`) → `@damwha/contracts`의 함수 하나
- 위 변경을 하다 결함이 드러나면 고치지 않고 이슈로 보낸다.
- 데스크톱 브리지 메서드 문자열(`desktop/src/app/detection-host.ts:20-21`, `desktop/src/windows/recording-bridge.ts:153-164` ↔ fe 쪽 호출, `codex-fe.md` §5)도 PR 1 대응표에 배정한다.
- PR 2 시작 전에 fe C 이슈를 등록한다.

### PR 3·4 — 정리 (주석만)

- PR 3: `features/meeting/` 전체(f1·f2와 f3의 `meeting/api`)
- PR 4: 나머지 — `shared/`, `app/`, `main.tsx`, `pages/`, `index.css`, 다른 feature(f3 나머지·f4·f5)
- 커밋을 셋으로 나눈다: `A 삭제` / `B✓ 규칙 문장 삭제` / `낡은 D 수정`. 예외는 §4.4의 테스트 전용 커밋뿐이다. #236과 겹치는 `recorderStatus` 구독 코드는 건드리지 않는다.
- §4.3의 fe C 이슈·#236~#238 자리의 주석에 이슈 번호를 단다. 정당화 문구는 지운다(결함 자리는 §2대로 주석을 둔다).
- 끊어진 참조(`W1–W4`, `Task N`·`Phase N`, `리뷰 #N`, 레포 루트 기준으로 없는 스펙 경로, Timbre 디자인 경로)는 grep으로 한 번에 훑는다. 분류표에 없던 것도 고친다. 지금도 유효한 스펙 절 참조와 이슈 번호는 남긴다.
  스펙 경로는 `fe/docs/superpowers/…`처럼 레포 루트 기준으로 고친다.
- D⚠는 분류표 `f*.md`와 `codex-fe.md`의 **합집합**을 처리한다. 겹침이 약 1/3이라 한쪽만 보면 절반 이상 놓친다.
- §4.5의 B✓ 확인을 한다.

## 6. 검증

PR마다:
- `pnpm fe lint`, `pnpm fe test`, `pnpm --filter damwha-fe exec tsc -b`(또는 `pnpm fe build`). 테스트 수가 0이 아닌지 본다.
- fe 소스를 읽는 상대 테스트: `pnpm --filter damwha-be exec jest test/structure.spec.ts test/models-view.spec.ts`,
  `pnpm --filter damwha-desktop exec vitest run tests/contracts/peers.test.ts tests/app/quit-flow.test.ts tests/windows/shell-html.test.ts`,
  `uv run --directory be/worker pytest tests/test_structure.py`, `pnpm --filter damwha-site test`(fe CSS를 읽는다).
- PR 2: `@damwha/contracts`를 바꿨으면 그 패키지 build·test를 먼저.
  (memory: `pnpm desktop exec`는 테스트 0개로 exit 0이 된다. `--filter damwha-desktop exec`를 쓴다.)
- PR 1·2: §4.2의 위반 확인 기록. PR 3·4: §4.5의 B✓ 변이 표본 기록.
- codex 리뷰: PR 1·2는 "동작이 바뀌었는가 / 검사에 구멍이 있는가", PR 3·4는 "지운 주석 중 D였던 것". 반영 뒤 전체 diff로 2차를 한 번 더 돌린다(worker에서 2차마다 3~6건이 더 나왔다).

마지막 PR 뒤:
- 루트 `pnpm build`·`pnpm test`·`pnpm lint`.
- 적용 전후 비율을 같은 방식(점검 보고의 측정 스크립트, `.ts`·`.tsx`·`.css`, 테스트 제외)으로 재서 결과 보고서에 남긴다. 스크립트를 결과 보고서에 싣는다.

## 7. 완료 조건

- [ ] PR 1~4가 `dev`에 머지됐다.
- [ ] 분류표의 B 행마다 검사·코드 이전이 있거나, 없는 이유(D 재분류 근거 또는 이슈 번호)가 결과 보고서에 있다.
- [ ] 추가한 검사마다 위반 확인 기록이 PR 본문에 있다.
- [ ] §4.3의 C가 고쳐졌거나 해당 주석이 이슈 번호를 가리킨다.
- [ ] eslint `reportUnusedDisableDirectives`가 `"error"`다.
- [ ] A·B✓·D⚠ 처리 후 fe lint·test·tsc, 루트 build·test·lint, fe 소스를 읽는 상대 테스트가 통과한다.
- [ ] 결과 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-fe-comment-cleanup-results.md`에 적용 전후 비율과 분류별 처리 결과가 있다.

## 8. 빌더에게 남기는 것

- 대조 헬퍼는 세 파일에 이미 있다(be `structure.spec.ts`의 `extractOne`·`code`, desktop `peers.test.ts`의 `readPeer`·`tsNumber`, worker `test_structure.py`의 `_ts`·`extract_one`). 새로 만들지 않고 그것을 쓴다. desktop 쪽은 주석을 걷어내지 않으므로 보강한다(§4.1).
- 와이어 픽스처 팩토리를 둘 자리(`fe/src/features/meeting/api/test-fixtures.ts` 같은 테스트 지원 파일)와 이름. 테스트 파일이 아닌 모듈에 두면 번들에 들어가지 않게 한다(`*.test.*`에서만 import).
- 단위 테스트를 기존 파일에 더할지 새 파일로 낼지. 기존 파일 옆이 기본이다.
- 분류표의 블록 판정이 틀렸다고 보면 그 자리에서 다시 분류하고 PR 본문에 적는다. 서브에이전트 판정 중 외부 사실(React·Radix 동작)에 기댄 것은 라이브러리 문서로 다시 확인한다.
