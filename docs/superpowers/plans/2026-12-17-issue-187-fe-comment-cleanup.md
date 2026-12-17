# #187 fe/src 주석 정리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** fe/src 주석을 분류에 따라 처리한다.
- 규칙(B)은 vitest·tsc·eslint와 상대 패키지의 구조 테스트로 옮기거나, 복제를 하나로 모아 코드로 옮긴다.
- 작은 우회(C)는 고치고, 큰 것은 fe C 이슈·#236~#238을 가리키게 한다.
- 코드 반복(A)과 이미 강제된 규칙 문장(B✓)은 지우고, 낡은 주석(D⚠)은 고친다.

**Architecture:**
- 런타임 간 대조는 상대 쪽 기존 구조 테스트에 붙인다: be `test/structure.spec.ts`, desktop `tests/contracts/peers.test.ts`, worker `tests/test_structure.py`. 새 대조 파일은 만들지 않는다.
- fe 안 규칙은 `fe/src/design-tokens.test.ts` 같은 fe 구조 테스트와 기존 컴포넌트·단위 테스트 옆에 둔다.
- eslint에 `reportUnusedDisableDirectives: "error"`를 켠다.
- PR 넷을 순서대로 머지한다: 검사 → 규칙을 코드로·작은 C → 정리(`features/meeting`) → 정리(나머지).

**Tech Stack:** React 19, Vite 8, TypeScript(`tsc -b`), vitest(jsdom) + Testing Library, eslint 10 flat config, TanStack Query, `@damwha/contracts`(CJS+ESM `dist`).

**Spec:** `docs/superpowers/specs/2026-12-17-issue-187-fe-comment-cleanup-design.md`
- 분류표는 `docs/superpowers/reports/2026-12-17-issue-187-fe-audit/`이다. `f1.md`~`f5.md`와 `codex-fe.md`의 합집합을 쓴다. 묶음 범위는 README에 있다.

## Global Constraints

- PR 1은 fe 제품 코드 동작을 바꾸지 않는다(spec §5 PR 1). 바꾸는 것은 테스트, `fe/eslint.config.js`, 상대 패키지의 테스트, 검사가 대신하는 주석 문장뿐이다.
- PR 2의 코드 변경은 동작이 같아야 한다(spec §4.3). 변경 전 코드에서도 통과하는 테스트를 먼저 쓰고, 변경 뒤에도 통과시킨다.
- PR 3·4는 주석만 바꾼다. 예외는 테스트만 담은 별도 커밋이다(spec §4.4). `pages/meeting.tsx`의 `recorderStatus` 구독 코드(#236)는 건드리지 않는다.
- 결함 이슈 자리: #236·#237은 주석을 고치지 않고 이슈 번호만 단다. #238(capabilities 주석)은 "그래야 하지만 지금은 아니다(#238)"로 고친다(spec §2).
- 검사를 더할 때마다 일부러 위반을 넣어 실패를 본 뒤 되돌린다. 그 변경과 실패 메시지를 PR 본문에 적는다(spec §4.2). 되돌리기는 python으로 원문을 다시 쓴다.
- 대조는 지금 두 값이 같을 때만 만든다. 같지 않으면 D 또는 이슈로 분류하고 동작을 바꾸지 않는다(spec §4.1).
- 대조 테스트는 상대 리터럴을 못 찾거나 두 개 이상 찾으면 실패한다. 주석을 걷어낸 소스를 읽는다. 타입 모양은 키 이름만이 아니라 중첩 필드·union·nullable까지 비교한다.
- 동작 결함을 찾으면 고치지 않는다. 호출처(be·desktop·worker)와 원 설계를 확인한 뒤 이슈로 올린다. 죽은 코드는 지우지 않고 fe C 이슈에 더한다.
- 명령:
  - fe: `pnpm fe lint`, `pnpm fe test`, `pnpm fe build`(`tsc -b` 포함). 파일 하나는 `pnpm --filter damwha-fe exec vitest run <path>`.
  - 상대: `pnpm --filter damwha-be exec jest test/structure.spec.ts test/models-view.spec.ts`,
    `pnpm --filter damwha-desktop exec vitest run tests/contracts/peers.test.ts tests/app/quit-flow.test.ts tests/windows/shell-html.test.ts`,
    `uv run --directory be/worker pytest tests/test_structure.py`, `pnpm --filter damwha-site test`.
  - `pnpm desktop exec`·`pnpm be exec`는 쓰지 않는다(테스트 0개 exit 0, 또는 깨짐). 통과 수가 0이 아닌지 본다.
  - `@damwha/contracts`를 바꾸면 `pnpm --filter @damwha/contracts run build && pnpm --filter @damwha/contracts test`를 먼저.
- 커밋 메시지는 한국어로 쓰고, 끝에 `Refs #187`과 세션 줄을 단다.
- PR 본문은 `Refs #187`이고 `Closes`는 쓰지 않는다. base는 `dev`다. 머지는 사용자 지시로만 한다.
- 브랜치 이름은 `refactor/issue-187-fe-<주제>`다. PR 2부터는 앞 PR이 머지된 `dev`에서 판다.
- 분류표 줄 번호는 `0b21d906` 기준이라 밀린다. 내용으로 찾는다.

## Review Focus

1. **변경 응답에서 빠진 필드.**
   - 문제: 업로드·즐겨찾기·수정·녹음 시작 응답(`RETURNING *`)에는 `participants`·카드 집계·`tags`가 없다. 매퍼 기본값을 지우면 `meeting-card.tsx`가 `undefined.map`에서 죽는다.
   - 대응: Task 8 Step 1이 각 변경 응답 모양(그 필드 없음)으로 `toMeetingSummary`를 돌려 `participants: []`를 단언한다.
2. **`as never` 픽스처가 필수화를 빠져나감.**
   - 문제: 타입을 필수로 바꿔도 단언으로 넘긴 픽스처는 `tsc`가 보지 않는다.
   - 대응: Task 8 Step 4가 `grep -rn "as never\|as unknown as" fe/src --include='*.test.*'` 결과 중 와이어 객체를 팩토리로 바꾸고, 남는 것을 PR 본문에 적는다.
3. **끝 `/` 경로.**
   - 문제: 데모 경로 정규화를 합치며 `/meetings/`의 투어 숨김이 깨지거나 `/search//`가 읽기 POST로 통과한다.
   - 대응: Task 9 Step 1의 경계 입력 표 테스트(두 인터셉터 각각).
4. **포커스 링이 다른 조건에서 켜짐.**
   - 문제: `focus-within`과 `focus-visible`을 한 상수로 합치면 마우스 클릭에도 링이 뜨거나 키보드 포커스에 안 뜬다.
   - 대응: Task 9가 두 상수로 나누고, 각 컴포넌트의 className에 원래 변형 이름이 남는지 단언한다.
5. **B✓ 블록에서 "왜"까지 지움.**
   - 문제: fe 주석은 규칙과 사고 이력(이슈 번호), 외부 제약(React·Radix·jsdom)이 한 블록에 섞여 있다.
   - 대응: Task 12·13의 codex 프롬프트("지운 주석 중 D였던 것")와 B✓ 변이 표본.

---

## PR 1 — 검사 (브랜치 `refactor/issue-187-fe-tests`)

### Task 1: 기록 커밋과 B 행 재확인

- [ ] 작업 임시 디렉터리 `$SCRATCH`를 레포 밖에 정한다(세션 scratchpad 아래 `fe187/`). 대응표·위반 기록은 여기에 두고 PR 본문으로 옮긴다.
- [ ] `dev`에서 분기한다. `docs/issue-187-fe-audit`의 두 커밋(`a4ac49b4` 분류표, `a186bd85` spec)을 cherry-pick하고, 이 plan을 커밋한다: `docs(fe): #187 fe 주석 정리 plan`.
- [ ] 분류표의 B 행(46) + 섞인 분류(`B/D 경계`, 비고의 "부가 B 후보")를 `$SCRATCH/pr1-map.md` 표로 뽑는다. 열: 출처(`f*.md:줄`), fe 위치, 규칙, 처리(검사·PR 2·D·이슈), 근거.
- [ ] 행마다 세 상대 테스트 파일과 fe 테스트를 grep해 이미 지켜지는 것을 B✓로 바꿔 적는다(예: `STALE_MS`는 worker `test_structure.py:167-171`).

### Task 2: eslint 지시문 검사

**Files:** Modify `fe/eslint.config.js`

- [ ] **Step 1:** 최상위 설정 객체에 `linterOptions: { reportUnusedDisableDirectives: "error" }`를 더한다.
- [ ] **Step 2:** `pnpm fe lint` → 기존 경고 1건(`saved-utterance-dashboard.tsx:62`)만 있고 오류 0.
- [ ] **Step 3:** 위반: `fe/src/main.tsx` 아무 줄에 `// eslint-disable-next-line no-console`을 붙인다 → `pnpm fe lint` FAIL("Unused eslint-disable directive"). 되돌린다.
- [ ] **Step 4:** 커밋: `chore(fe): 쓰이지 않는 eslint-disable을 오류로 막는다`.

### Task 3: be ↔ fe 대조

**Files:** Modify `be/test/structure.spec.ts`("fe와 같은 값" 블록). 기존 `extractOne`·`code`를 쓴다.

케이스마다 `it(…)` 하나. fe·be 양쪽 모두 주석을 걷어낸 소스에서 뽑는다.
- `SPEAKER_BOUND_MAX`(`fe/src/features/meeting/lib/speaker-bounds.ts`) == `be/src/meetings/speaker-bounds.ts`의 `.max(N)`.
- 태그: `meeting-tags.tsx`의 상한·이름 길이 == `be/src/tags/tags.service.ts` `MAX_TAGS_PER_MEETING`(20)·`MAX_NAME_LENGTH`(30).
- 폴더 이름 길이: `folder-dialogs.tsx` == `be/src/folders/folders.service.ts` `MAX_NAME_LENGTH`.
- 데모 읽기 POST: fe `READ_POSTS`(`/^\/?search\/?$/`)와 be `DemoReadOnlyGuard.READ_POSTS`(`/^(\/api)?\/search\/?$/`)는 정규식이 다르다. fe는 axios 상대 URL(`"search"`)을, be는 서버가 받는 경로(`"/search"`)를 본다. 그래서 **(fe URL, 서버 경로) 쌍의 입력 표**로 대조한다: `[("search","/search"), ("/search","/search"), ("search/","/search/"), ("/api/search","/api/search"), ("search//","/search//"), ("searchx","/searchx"), ("meetings","/meetings")]`. 각 쌍에서 fe 판정(접두 제거 후)과 be 판정이 같아야 한다. 위반: be 정규식 끝에 `\/*` → `search//` 쌍이 갈린다.
- 프리셋: `fe/src/features/settings/lib/presets.ts:33-53` ↔ `be/src/settings/presets.ts:24-38`. 프리셋마다 `whisper_model`·`devices`(stt·diarization·embed)·`summary_model`, revision, 추천 램 경계(`be/src/system/capabilities.ts`)가 같다. 이름 집합은 `@damwha/contracts` `PRESET_NAMES`로 이미 묶였으면 제외한다. 위반: fe `light.devices.stt` 바꾸기.
- `ModelsView`: fe `features/models/api/types.ts` ↔ `be/src/models/models-view.ts`. 최상위 키, `ModelRow`의 키, `ModelRow.job`·`ModelJobRef.status`의 문자열 union, nullable 여부까지 비교한다.
- `MAX_CAPTURE_MS`(`live-recorder.ts:31`) × 32 == `MAX_PCM_BYTES`(`be/src/live/live.service.ts:26`). fe 쪽은 `4 * 60 * 60 * 1000` 식을 평가해야 하므로, 숫자 식 평가 헬퍼(`[\d_ *]+`만 허용)를 이 파일 안에 둔다.

- [ ] **Step 1:** 쓴다 → PASS. 다르거나 상대가 없는 것은 `$SCRATCH/pr1-map.md`에서 D/이슈로 바꾸고 뺀다.
- [ ] **Step 2:** 케이스마다 위반(fe 쪽 값 하나 바꾸기, `ModelRow.job` union에서 값 하나 빼기, `READ_POSTS`에 `\/?` 하나 더하기)을 넣어 FAIL을 보고 되돌린다. `$SCRATCH/pr1-violations.md`에 남긴다.
- [ ] **Step 3:** 커밋: `test(be): fe와 같아야 하는 상수·타입을 대조한다`.

### Task 4: desktop·worker ↔ fe 대조

**Files:** Modify `desktop/tests/contracts/peer.ts`(주석 걷어내기 추가), `desktop/tests/contracts/peers.test.ts`, `be/worker/tests/test_structure.py`

- [ ] **Step 1:** `peer.ts`에 `readPeerCode(rel: string): string`을 더한다. `readPeer` 결과에서 `//`·`/* */`를 걷어낸다(문자열·템플릿 리터럴 보존, be `test/support/source.ts`의 `stripComments`와 같은 규칙). 새 대조는 이것을 쓴다. 기존 케이스는 그대로 둔다.
  - 테스트: `peers.test.ts`에 `readPeerCode`가 `"//x"`는 남기고 `// B`는 지우는 케이스.
- [ ] **Step 2:** `RecordingSnapshot`: `fe/src/features/meeting/lib/live-session.ts:79-94` ↔ `desktop/src/app/meeting-detection.ts:41-53`. 필드 이름 집합, `end`의 문자열 union이 같다. `systemAudioStalled`는 desktop만 optional이라는 차이를 테스트 안 허용 목록에 명시한다.
- [ ] **Step 3:** 브리지 메서드 이름: fe가 `window.__damwha_desktop`에 **노출**하고(`fe/src/features/meeting/lib/desktop-bridge.ts:106-169`) desktop이 `executeJavaScript` 문자열로 **부른다**(`desktop/src/app/detection-host.ts:20-24,241`, `desktop/src/windows/recording-bridge.ts:145-164`). desktop 호출 이름 집합(`recordingStatus`·`finishRecording`·`startDetectedRecording`·`cancelDetectedRecording`·`openMeeting`·`isRecording` 등, 소스에서 `__damwha_desktop(?:\?)?\.(\w+)`로 모두 뽑는다) ⊆ fe 구현 집합. 뽑힌 집합이 비면 실패한다. 위반: desktop 호출 문자열 하나를 없는 이름으로.
- [ ] **Step 4:** worker `test_structure.py`에 `SR`·`FRAME_SAMPLES`(`fe/src/features/meeting/lib/pcm-convert.ts:2-3`) == `damwha_worker.audio.source`의 값(import).
- [ ] **Step 5:** 데모 진행률: `upload-simulation.ts:29-36,63-69`의 단계 진입값(vad~align 진입 90~persist) == worker `process_meeting.py:141,155-156,170,178-179`의 `enter_stage(..., "<stage>", N, ...)` 인자, 그리고 STT 구간 `progress_from`·`progress_to`(75→90)도 대조한다. 제외는 align 내부 보간과 embed뿐이다. 다른 값이 나오면 대조를 만들지 않고 `$SCRATCH/pr1-map.md`에 D(의도된 시뮬레이션) 또는 이슈 후보로 적는다.
- [ ] **Step 5b:** 바이트 포맷: 입력 표 파일 `fe/src/features/models/lib/format-bytes.cases.json`(`[[bytes, unit]]`, 반올림 경계 1,250 같은 값은 넣지 않는다)을 fe `format.test.ts`와 worker `test_structure.py`(또는 `tests/test_disk.py`)가 함께 읽어 **단위(KB·MB·GB, 1000진)만** 대조한다. 반올림 차이(JS `toFixed`, Python `.1f`)는 fe C 이슈로.
- [ ] **Step 6:** 위반(fe `SR` 바꾸기, desktop 쪽 필드 하나 지우기, fe가 없는 브리지 메서드 부르기)으로 FAIL을 보고 되돌린다.
- [ ] **Step 7:** 커밋 둘: `test(desktop): fe 녹음 스냅샷·브리지 이름을 대조한다`, `test(worker): fe PCM 상수를 대조한다`.

### Task 5: fe 안 구조 테스트

**Files:** Modify `fe/src/design-tokens.test.ts`. Create `fe/src/i18n-shape.test.ts`.

- [ ] `index.css`: `.dark` 블록이 `--toast-`·`--spk-N-solid` 변수를 선언하지 않는다. `.dark` 블록은 `:root` 블록보다 뒤에 온다.
- [ ] 위 `.dark` 검사의 위반은 기존 토큰 `--toast-success`를 `.dark`에서 재정의하는 것이다(새 이름은 기존 미등록 변수 검사에도 걸려 신규 검사를 증명하지 못한다).
- [ ] 화자 대비·색상각(`index.css:64-67`): `--spk-N-solid`가 파싱 가능한 색 공간(oklch 등)이면 sRGB 상대 휘도로 배경 대비 ≥ 3.5를 단언하고, 색상각 차를 단언한다. 색 공간을 정하지 못하면 D로 재분류하고 대응표에 이유를 적는다.
- [ ] 앱 마크: `shared/ui/brand-mark.tsx:24-40`와 `fe/public/favicon.svg:1-15`는 같은 128×128 좌표계다. `viewBox`, rect 여섯의 x·y·width·height·rx, path 둘의 `d`를 모두 대조한다. 위반: rect 하나의 x 이동.
- [ ] i18n: `Object.keys(ko)`, `Object.keys(en)`, `NAMESPACES`의 집합이 양방향으로 같다(`shared/i18n`의 실제 export 이름을 쓴다).
- [ ] 각각 위반(위 `--toast-success`, `en`에 네임스페이스 하나 더하기)으로 FAIL을 보고 되돌린다.
- [ ] 커밋: `test(fe): 디자인 토큰·i18n 모양 규칙을 테스트로 옮긴다`.

### Task 6: 테스트 없는 동작

기존 테스트 파일 옆에 케이스를 더한다. 케이스마다 "이 테스트를 깨는 제품 변경"을 위반으로 넣어 FAIL을 보고 되돌린다. 주제별로 커밋한다(`test(fe): …`).

- `features/meeting/api/notes.test.*`: 저장 실패 뒤 재시도는 **최신** 본문을 PUT하고, 같은 본문을 두 번 PUT하지 않는다. 위반: 재시도가 실패한 본문을 보낸다. (타이머 취소 규칙은 테스트로 증명되지 않으므로 그 주석은 D⚠로 대응표에 적는다.)
- `pages/meeting.test.*`
  - 재시도 대기 경과(`:89-96,130-139,206-208`): 경과 표시는 로컬 state의 `key`가 `"retry"`로 바뀌며 다시 센다. 같은 stage → 재시도 대기 → 같은 stage 복귀 때 경과가 0부터 다시 시작하는지 본다. 위반: `"retry"` 대신 원래 stage를 넘긴다.
  - 404 회의는 최근 목록에 남지 않는다(`:369`).
  - 배경 재조회 실패가 표시 중인 전사를 지우지 않는다(`:668-669`).
- `features/meeting/ui/markdown.test.*`: `javascript:`·`mailto:`·상대 경로는 `<a>`가 아니고, `https://` 링크는 `target="_blank"`·`rel`에 `noopener`. 위반: 허용 스킴에 `mailto:` 추가.
- `meeting-dropzone.test.tsx`(Create): `⌥U`로 파일 선택이 열리고, input에 포커스가 있거나 모달이 열려 있으면 열리지 않는다.
- `new-meeting-dialog.test.*`: 게이트 전 `fireEvent.submit(form)`은 생성 호출 0회, 게이트 통과 뒤 submit은 1회.
- `insight-pane.test.*`: 렌즈 쪽이 `extracting`만 참이면 취소 버튼이 없다(`:482`).
- `transcript-pane.test.*`: 같은 회의 안 점프 뒤 대상 발화에 포커스(`:441-443`). 비동기면 `await waitFor`.
- `meeting-list.test.*`: 모르는 쿼리 값은 기본값으로 폴백(`:13`).
- `recent-meetings.test.*`: 저장값 A가 있는 상태에서 B 방문(`setItem`만 던짐) → 조회 결과 A(저장소 우선, `recent-meetings.ts:19-24,40-58`). 이어 `getItem`도 던지게 하면 → B, A(메모리). 즉시 B,A를 기대하면 동작 변경이 되므로 그렇게 쓰지 않는다.
- `speaker-bounds.test.ts`(Create): 빈 값 허용, min > max 거부.
- `shared/ui/speaker-timeline.test.tsx`: `drag = 0`도 유효한 값이다(`speaker-timeline.tsx:61-70,139-150,175`). 기존 `playhead=0.1` 설정(`:28-36`)에서 0 지점을 누른 직후 핀이 `0%`, 이어 양수로 옮기면 그 위치, 놓으면 seek. 위반 둘: `drag ?? playhead` → `drag || playhead`, `if (!drag)`.
- `pages/speakers.test.*`: 아바타 색은 필터 전 전체 목록 순서로 정해진다(`:165`).
- `settings/lib/presets.test.*`: 모든 프리셋의 diarization이 `gpu`(`:143-146`).
- `lens/lib/due-day.test.ts`(Create): 오늘·내일·지난 날, 형식이 잘못된 문자열(걸러짐, `due-day.ts:7-12`), 달력상 무효 날짜(`2026-02-30`, JS가 정규화하므로 현재 동작을 고정), DST 경계(`f5.md` 해당 행).

### Task 7: 주석 삭제와 PR

- [ ] Task 2~6의 검사가 대신하는 주석 **문장**만 지운다. 같은 블록의 다른 문장은 PR 3·4 몫이다. 커밋: `docs(fe): 검사로 옮긴 규칙 주석을 지운다`.
- [ ] 대응표(`$SCRATCH/pr1-map.md`)를 마무리한다. PR 2로 가는 행(복제 판정·`i18n-allow`·`hasActiveJob`)과 D 재분류 이유, 이슈 행을 채운다.
- [ ] fe lint·test·build와 상대 테스트 전부를 돌린다.
- [ ] codex 리뷰("검사에 구멍이 있는가 / 공허한 테스트 / 이 검사를 통과하면서 규칙을 어기는 코드")를 받고, 반영 뒤 전체 diff로 2차를 돌린다.
- [ ] PR을 만든다. 본문: 위반 확인 표, 대응표, `Refs #187`.

---

## PR 2 — 규칙을 코드로·작은 C (브랜치 `refactor/issue-187-fe-code`, PR 1 머지 후)

### Task 7b: fe C 이슈 등록 (PR 2 시작 전)

- [ ] fe C 이슈를 등록한다(spec §4.3의 "fe C 이슈" 행 전부, 죽은 코드 목록, PR 1에서 나온 이슈 후보, 바이트 포맷 반올림 차이). `Refs #187`. 결함 후보는 호출처를 확인한 뒤 따로 올린다. PR 2 중에 새로 나온 것은 이 이슈 본문에 더한다.

### Task 8: 와이어 픽스처 팩토리와 응답별 타입

**Files:** Create `fe/src/features/meeting/api/wire-fixtures.ts`(테스트에서만 import). Modify `api/types.ts`, `api/mappers.ts`, `model/types.ts`, `api/meetings.ts`(목록 경로 타입), 와이어 픽스처를 쓰는 테스트 파일들.

**Interfaces — Produces:**
- 타입(`api/types.ts`):
  - `WireMeeting` — 변경 응답(`RETURNING *`) 모양. `participants`·카드 집계(`participant_count`·`preview_action` 등)·`tags` 없음.
  - `WireMeetingListFields` — 목록 전용 필드 묶음(`participants`, 카드 집계, `tags`). 모두 필수.
  - `WireMeetingListRow = WireMeeting & WireMeetingListFields` — `useMeetings`가 받는다.
  - `WireMeetingDetail = WireMeeting & { tags: WireTag[]; tag_suggestions: …; utterances; clusters; summary }` — 상세도 `tags`를 준다(`be/src/meetings/meetings.service.ts:280-282`).
- 매퍼: `toMeetingSummary(wire: WireMeeting & Partial<WireMeetingListFields>): MeetingSummary`. 목록 필드는 `?? []`·`?? 0` 기본값을 남긴다(변경 응답 경로가 쓴다). 목록 API 쪽 타입은 필수 필드를 유지한다.
- 팩토리(`wire-fixtures.ts`, 테스트에서만 import): `makeWireMeeting`, `makeWireMeetingListRow`, `makeWireMeetingDetail`, `makeWireSpeaker` — 각각 `(over?: Partial<T>) => T`.

- [ ] **Step 1:** 동작 고정 테스트를 먼저 쓴다(`mappers.test.ts`). 지금 코드에서 PASS.
  - 변경 응답 모양(목록 필드 없음)과 목록 행 모양 각각으로 `toMeetingSummary`를 돌려 `participants`·집계·`tags`·`folderId`를 단언한다.
  - `captureError`는 `toMeetingDetail`에만 있다(`mappers.ts:291`). 상세 쪽은 기존 `mappers.test.ts:924-940`에 `capture_error` 없음/있음과 상세 `tags` 유지를 더한다.
- [ ] **Step 2:** 필수로 바꾸기 전에 필드마다 be 근거를 확인해 `$SCRATCH/pr2-wire.md`에 적는다: `capture_error`·`folder_id`(meeting 컬럼, `RETURNING *`에 있음), 상세 `tag_suggestions`, 화자 `is_me`. 근거가 없는 필드는 optional로 둔다.
- [ ] **Step 3:** 타입을 위 Interfaces대로 고친다. 매퍼 입력을 `WireMeeting & Partial<WireMeetingListFields>`로 바꿔 속성 접근이 컴파일되게 하고, 변경 응답 경로(`meetings.ts:134,151,169,187`, `live.ts:125`)의 기본값은 남긴다. Step 2에서 확인된 필드만 필수로.
- [ ] **Step 4:** 팩토리를 만들고 테스트 픽스처를 옮긴다. `grep -rn "as never\|as unknown as" fe/src --include='*.test.*'` 중 와이어 객체를 팩토리나 `satisfies`로 바꾼다. 남는 단언은 목록으로 PR 본문에.
- [ ] **Step 5:** `pnpm fe build`(tsc) → PASS. 픽스처가 필드를 빠뜨린 채 통과하던 테스트를 PR 본문에 적는다. Step 1 테스트 → PASS.
- [ ] **Step 6:** `LiveStopResponse.outcome`에 `"finalized"`를 더한다(be `live.service.ts:335,396`). tsc PASS.
- [ ] **Step 7:** 커밋 둘: `test(fe): 와이어 픽스처 팩토리`, `refactor(fe): 서버가 늘 주는 와이어 필드를 필수로 하고 목록 행 타입을 나눈다`.

### Task 9: 복제된 판정을 하나로

항목마다: 지키는 테스트를 먼저 확인하거나 쓰고(PASS) → 합치고 → PASS → 커밋.

- [ ] `meeting/api/meetings.ts:85`: `refetchInterval`이 `isActive`를 부른다.
- [ ] 확인이 필요한 클러스터 술어 세 벌(`api/mappers.ts:254`, `ui/transcript-pane.tsx:430`, `ui/resolve-dialog.tsx:119`) → `meeting/lib/`의 `needsReview(cluster: ClusterInfo): boolean` 하나(`model/types.ts:100`의 camelCase 타입, 세 곳 모두 변환된 객체에 적용한다). 세 조건이 같은지 먼저 비교한다(codex 확인: 같다).
- [ ] `LENS_META` 두 벌 → `lens/model/meta.ts` 하나. `meeting/ui/insight-pane.tsx:25`의 import를 `lens/model/meta`로 옮긴다. `meeting/model/data.ts`의 죽은 `LENS_KINDS`는 지우지 않으므로 `LENS_META`를 로컬로 import해 그 바인딩을 유지한다(C 이슈에 기록).
- [ ] 데모 경로: `shared/api/demo-read-only.ts`에 `stripApiPrefix(url: string): string`(origin·`/api`·쿼리 제거)를 export하고 두 곳이 쓴다. 끝 `/` 제거는 투어 인터셉터에만 남는다.
  - 먼저 경계 입력 표 테스트: `["/api/meetings", "/api/meetings/", "http://x/api/search?q=1", "/search//"]` → 각 인터셉터의 현재 결과를 고정.
- [ ] 포커스 클래스: `shared/ui/`에 `FOCUS_WITHIN_RING`(input.tsx:24 값)과 `FOCUS_VISIBLE_RING`(date-picker·time-picker·select 값) 두 상수, Popover 표면은 `POPOVER_SURFACE`(select.tsx:101 ↔ popover.tsx:40). 각 문자열이 원래와 같은지 한 줄씩 대조한 뒤 바꾼다.
- [ ] `speakerGridCols(labelWidth: number, hasDuration: boolean): string` — `speaker-timeline.tsx:64-65,78,127,167`(전체 트랙 중 duration 존재), `speaker-track.tsx:51-52,61`(그 행의 duration 존재). 각 호출부의 `hasDuration` 판정은 그대로 둔다. `gap-3`은 별도 상수. duration이 섞인 트랙으로 변경 전후 className을 고정하는 테스트를 먼저.
- [ ] 모델 행 활성 job: `models/lib/rows.ts:29-30` `hasActiveJob`을 `actions.ts:9`가 쓴다. 두 조건이 같은지 먼저 비교.
- [ ] STT 백엔드 매핑 세 벌 → `packages/contracts/src/index.ts`에 `sttBackendFor(...)`(실제 입력·출력 모양은 세 사본에서 정한다). contracts build·test 후 fe 두 곳과 be `models-view.ts:85`가 쓴다.
- [ ] `settings/ui/general-settings-section.tsx:15` `i18n-allow` 표시: 레포에서 그 표시를 읽는 도구·테스트를 grep한다. 있으면 그 검사를 확인하고 B✓로 둔다. 없으면 표시는 아무것도 강제하지 않는 주석이므로 A로 대응표에 적고 PR 4에서 지운다.

### Task 10: 작은 C

- [ ] `settings/ui/override-section.tsx:47-52`: `set-state-in-effect` 해제를 렌더 중 이전 값 비교(`processing-settings-form.tsx:225-230` 모양)로. `override-section.test.tsx:110` PASS 전후 확인. 지시문이 사라졌는지 `pnpm fe lint`.
- [ ] `meeting/model/data.ts:9-10` `SpeakerLane` re-export 제거, import를 `model/types`로.
- [ ] `shared/api/client.ts:41-43` 바이트 포맷: `features/models/lib/format.ts`의 함수를 `shared/lib/`로 옮겨 두 곳이 쓴다(features → shared 방향 import 규칙을 지킨다). `client.test.ts:49` PASS.
- [ ] 커밋은 항목마다.

### Task 11: PR 2

- [ ] Task 9·10에서 새로 나온 항목을 fe C 이슈 본문에 더한다.
- [ ] fe lint·test·build, contracts build·test, 상대 테스트 전부.
- [ ] codex 리뷰("동작이 바뀌었는가")와 2차.
- [ ] PR 본문: 항목별 지키는 테스트, 와이어 필드별 be 근거, 남은 단언 픽스처 목록, `Refs #187`.

---

## PR 3 — 정리 `features/meeting` (브랜치 `refactor/issue-187-fe-cleanup-1`, PR 2 머지 후)

### Task 12

- [ ] 범위: `fe/src/features/meeting/` 전체(f1, f2, f3의 `meeting/api`).
- [ ] 커밋 셋: `A 삭제` / `B✓ 규칙 문장 삭제` / `낡은 D 수정`. 새 B는 테스트 전용 커밋으로.
  - A: 이름을 풀어 쓴 JSDoc, 화면 구조를 되풀이하는 JSX 주석. 공개 훅의 반환·예외 계약은 남긴다.
  - D⚠: `f1`·`f2`·`f3`과 `codex-fe.md`의 meeting 행 합집합. 예: `clearLiveCapture` "유일한 자리", 90초→90~120초.
- [ ] 이슈 번호: #236(`live-banner.tsx` failed 분기, `pages/meeting.tsx:453`은 PR 4), fe C 이슈(transcript-pane `setTimeout(0)`, meetings.ts:396, 죽은 코드 자리).
- [ ] `icons.tsx:8-9` "lucide-react가 들어오면 교체" 문장을 지운다.
- [ ] 끊어진 참조 grep: `W[1-4]`, `Task [0-9]`, `Phase [0-9]`, `리뷰 #[0-9]`, `docs/superpowers/`(레포 루트 기준으로 없는 경로는 `fe/docs/superpowers/…`로), `Timbre`. 이슈 번호와 유효한 스펙 절 참조는 남긴다.
- [ ] 외부 사실(React·Radix·TanStack 동작)에 기댄 D는 context7로 확인한 뒤 판정한다.
- [ ] B✓ 변이 표본: 파일마다 하나, 20개 이상. 표를 PR 본문에.
- [ ] fe lint·test·build, 상대 테스트. codex 리뷰("지운 주석 중 D였던 것")와 2차. PR을 만든다.

## PR 4 — 정리 나머지 (브랜치 `refactor/issue-187-fe-cleanup-2`, PR 3 머지 후)

### Task 13

- [ ] 범위: `shared/`, `app/`, `main.tsx`, `pages/`, `index.css`, `vite-env.d.ts`, 나머지 feature(f3 나머지·f4·f5).
- [ ] 커밋 셋은 Task 12와 같다. `shared/ui`의 Timbre 머리 주석 17곳은 A. 디자인 결정은 D로 남긴다.
- [ ] D⚠는 `f3`(나머지)·`f4`·`f5`와 `codex-fe.md`의 해당 행 합집합. capabilities "세션 중 불변"(`settings/api/settings.ts:70-81`)은 #238 문구로 고친다.
- [ ] 끊어진 참조 grep은 Task 12와 같은 패턴으로 이 범위에도 돌린다(예: `settings/ui/processing-settings-form.tsx:260,265,272`).
- [ ] 이슈 번호: #236(`pages/meeting.tsx:453` — 이유를 D로 적고 #236), #237(`demo-tour-interceptor.ts`, `tour-runner.ts`), #238(`settings/api/settings.ts:70-81`), fe C 이슈(`meeting.tsx:381,571`, `tour-steps.ts:204`, `api-base.ts:155`, 죽은 `--topbar-h`·`--content-max`).
- [ ] B✓ 변이 표본, fe lint·test·build, 상대 테스트, codex 리뷰와 2차를 거쳐 PR을 만든다.

### Task 14: 결과 보고서

- [ ] 루트 `pnpm build`·`pnpm test`·`pnpm lint`.
- [ ] 적용 전(`0b21d906`, 2,802/26,015 10.8%)과 후 비율을 `REPORT-fe.md`의 측정 스크립트로 잰다. 스크립트를 보고서에 싣는다.
- [ ] 보고서 `docs/superpowers/reports/2026-12-XX-issue-187-fe-comment-cleanup-results.md`:
  - spec·plan 링크와 PR 넷
  - 검증 명령과 결과
  - B 행별 처리, C 처리 표
  - 완료 조건(spec §7) 판정
  - 남은 일: 소형 패키지(cli·share·packages·site)
