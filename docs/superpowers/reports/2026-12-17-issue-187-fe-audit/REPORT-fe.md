## fe/src 점검 보고

기준 커밋은 `0b21d906`이다. 대상은 `fe/src/` 아래 `.ts`·`.tsx`·`.css` 190개 파일, 26,015줄이다. 테스트(`*.test.*`·`*.spec.*`) 106개는 뺐다.
분류 단위는 주석 블록이다. `//` 줄의 연속, `/* */`·JSDoc 하나, JSX `{/* */}` 하나, CSS 주석 하나, 꼬리 주석 하나가 각각 한 블록이다. 성격이 섞인 블록은 문장 단위로 나눴다. 개수는 근사치다.

### 주석 양

| 종류 | 줄 |
| --- | ---: |
| 주석 | 2,802 |
| 전체 | 26,015 |
| 비율 | **10.8%** |

#187 현황표의 2,673줄(10%)과 비슷하다. 차이는 `index.css`(70줄)와 `vite-env.d.ts`를 넣었는지다. 적용 전후 비율은 아래 스크립트로 잰다.

<details><summary>측정 스크립트</summary>

```python
import subprocess, sys, re

def measure(rev, root="fe/src/"):
    files = subprocess.run(["git", "ls-tree", "-r", "--name-only", rev, root],
                           capture_output=True, text=True, check=True).stdout.split()
    files = [f for f in files if re.search(r"\.(ts|tsx|css)$", f) and not re.search(r"\.(test|spec)\.", f)]
    total = comments = 0
    for f in files:
        src = subprocess.run(["git", "show", f"{rev}:{f}"], capture_output=True, text=True, check=True).stdout
        in_block = False
        for line in src.splitlines():
            total += 1
            s = line.strip()
            if in_block:
                comments += 1
                in_block = "*/" not in s
            elif s.startswith("//"):
                comments += 1
            elif s.startswith("/*") or s.startswith("{/*"):
                comments += 1
                in_block = "*/" not in s
    return len(files), comments, total

for rev in sys.argv[1:]:
    n, c, t = measure(rev)
    print(f"{rev}\t{n} files\t{c:,} / {t:,}\t{c / t:.1%}")
```

</details>

디렉터리별로는 `features/meeting`이 1,527줄로 절반을 넘는다(`lib` 657, `ui` 445, `api` 355, `model` 70). 그다음은 `shared/ui` 241, `features/settings` 176, `pages` 175, `features/demo` 151이다.

### 분류별 개수 (서브에이전트 5묶음)

| 묶음 | 범위 | A | B | B✓ | C | D | D⚠ | 블록 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| f1 | `features/meeting/lib` (라이브 녹음 대부분) | 29 | 8 | 131 | 0 | 57 | 11 | 236 |
| f2 | `features/meeting/ui`·`model` | 47 | 7 | 71 | 4 | 64 | 12 | 205 |
| f3 | `features/meeting/api`·`shared/{api,lib,config,i18n}`·`app` | 48 | 5 | 63 | 6 | 114 | 14 | 250 |
| f4 | `pages`·`shared/ui`·`index.css` | 53 | 13 | 42 | 3 | 59 | 4 | 174 |
| f5 | 나머지 feature 아홉 | 34 | 13 | 92 | 3 | 90 | 8 | 240 |
| 합계 | | **211** | **46** | **399** | **16** | **384** | **49** | **1,105** |

codex 패스(D⚠·C·결함만)는 D⚠ 65, C 12블록을 찾았다. 아래 "교차 검증" 참고.

desktop·be·worker와 같이 가장 큰 덩어리는 **B✓**(399)다. 특히 f1(라이브 녹음 `lib`)은 블록의 절반 이상(131/236)이 테스트가 이미 지키는 규칙을 다시 적은 것이다. **A**(211)의 상당수는 shadcn 이식 때 붙은 Timbre 경로 머리 주석(`shared/ui`에만 17곳)과 컴포넌트·훅 이름을 풀어 쓴 JSDoc이다.

### 지시문 — `react-hooks/set-state-in-effect` 해제 4곳

제품 코드의 `eslint-disable`은 넷이고 전부 같은 규칙이다(`pages/meeting.tsx:381`·`:453`·`:571`, `features/settings/ui/override-section.tsx:52`). `@ts-ignore`·`@ts-expect-error`는 0곳이다.
- `meeting.tsx:453`에는 이유 문구가 없다.
- `meeting.tsx:381`의 disable은 한 줄만 덮는데, 같은 effect의 다음 줄 `setPlaying(false)`도 setState다. 규칙이 effect당 첫 호출만 보고하는 것으로 보인다(?). 지시문만 지우고 한 줄씩 옮기면 다음 줄에서 다시 걸릴 수 있다.
- 같은 규칙을 지시문 없이 피한 선례가 이미 있다: `shared/ui/command-bar.tsx:78-79`, `settings/ui/processing-settings-form.tsx:225-230`(렌더 중 이전 값 비교). `override-section.tsx`는 그 패턴으로 바로 옮길 수 있다(`override-section.test.tsx:110`이 동작을 지킨다). `meeting.tsx` 셋은 `useSyncExternalStore`·상태 파생 쪽으로 구조를 바꿔야 한다.

### B — 검사 후보 (묶음별)

fe의 검사 수단은 vitest(jsdom), `tsc -b`, eslint, 소스를 읽는 구조 테스트(`design-tokens.test.ts`·`vite-config.test.ts`, be `structure.spec.ts`가 이미 fe 소스를 읽는다), `@damwha/contracts`다.

1. **런타임을 넘는 상수·어휘 계약.** 양쪽이 각자 자기 값만 테스트하고, 맞대는 검사가 없다.
   - `meeting/ui/live-banner.tsx:17-20` `STALE_MS` = worker heartbeat × 3 × 1000
   - `meeting/lib/pcm-convert.ts:1` `SR`·`FRAME_SAMPLES` ↔ `W/audio/source.py`
   - `meeting/lib/speaker-bounds.ts:3` `SPEAKER_BOUND_MAX` 20 ↔ `be/src/meetings/speaker-bounds.ts:7`
   - `meeting/ui/meeting-tags.tsx:14`·`folder-dialogs.tsx:25` 태그 상한 20·이름 30·폴더 이름 30 ↔ `be/src/tags/tags.service.ts`·`folders.service.ts`
   - `meeting/lib/live-session.ts:82` `RecordingSnapshot` 필드 ↔ `desktop/src/app/meeting-detection.ts:41`
   - `shared/api/demo-read-only.ts:8` `READ_POSTS` ↔ be `DemoReadOnlyGuard`
   - `settings/lib/presets.ts:14-21,58-62` 프리셋 메타·revision·추천 램 경계 ↔ `be/src/settings/presets.ts`·`be/src/system/capabilities.ts`
   - `models/api/types.ts:3-6` `ModelsView` ↔ `be/src/models/models-view.ts`, `models/lib/format.ts` ↔ worker `format_bytes`, gpu→mlx·cpu→faster 매핑 세 벌
   - `demo/model/upload-simulation.ts` 단계 진행률 ↔ worker `enter_stage`
   - 후보: be `structure.spec.ts`의 "fe와 같은 값" 블록을 넓히고, 값이 셋 이상 복제된 것(STT 백엔드 매핑, 프리셋 표)은 contracts로 옮긴다.
2. **디자인 토큰 규칙.** `index.css`의 `.dark`가 `--toast-*`·`--spk-N-solid`를 덮지 않는다, `.dark`는 `:root` 뒤, 화자 -solid 대비 3.5:1. `design-tokens.test.ts`에 붙인다. 앱 마크 도형이 여섯 군데에서 같다는 규칙(`brand-mark.tsx:1-3`)도 구조 테스트 후보다.
3. **복제된 판정을 하나로.** 코드로 강제하면 주석이 필요 없다.
   - `meetings.ts:85` "위 `isActive`와 같은 집합" → `refetchInterval`이 `isActive`를 직접 부른다
   - "확인이 필요한 클러스터" 술어 세 벌(`mappers.ts:254`, `transcript-pane.tsx:430`, `resolve-dialog.tsx:119`)
   - `LENS_META` 두 벌(`meeting/model/data.ts:15`, `lens/model/meta.ts:5`)
   - Input 포커스 클래스 문자열 다섯 벌(`date-picker`·`select`·`time-picker`·`popover`), `speakerGridCols`
   - `demo-tour-interceptor.ts:11`의 `pathOf` 사본(이미 끝 `/` 처리가 다르다)
4. **테스트 없는 동작.**
   - `notes.ts:203-210` 실패 뒤 재시도가 새 본문을 보내고 PUT을 한 번만
   - `meeting.tsx:130-131` 재시도 대기 경과는 별도 키, `:369` 404 회의는 최근 목록에 안 남김, `:668-669` 배경 재조회 실패가 전사를 덮지 않음
   - `markdown.tsx:24` `javascript:` 링크 차단, `meeting-dropzone.tsx:21-22` `⌥U` 단축키, `new-meeting-dialog.tsx:465` 게이트 전 Enter 차단
   - `i18n/locales/ko/index.ts:6` en이 ko와 같은 모양(`satisfies`)
   - `meeting-list.ts:13` 모르는 쿼리 값 폴백, `recent-meetings.ts` 저장소가 막힐 때, `lens/lib/due-day.ts`

### C — 우회 정당화

| 위치 | 무엇 | 처리안 | 난이도 |
| --- | --- | --- | --- |
| `meeting/api/types.ts:75-79,87-97,198-201,220` | `capture_error`·`folder_id`·카드 집계·`participants`·`tag_suggestions`·`is_me`를 옛 테스트 픽스처 때문에 optional로 둔다. be는 늘 준다 | 와이어 픽스처 팩토리를 만들고 필드를 필수로. 목록 행 타입(`WireMeetingListRow`)을 분리. `mappers.ts`의 `?? null`·`?? []` 제거 | 중 |
| `meeting/model/types.ts:125` | 위와 같은 이유로 도메인 `folderId`가 nullable | 위와 한 묶음 | 소 |
| `pages/meeting.tsx:381`·`:453`·`:571`, `settings/ui/override-section.tsx:52` | `set-state-in-effect` 해제(위 절) | override-section은 렌더 중 이전 값 비교, meeting.tsx는 외부 저장소 구독·상태 파생 | 소~중 |
| `meeting/model/data.ts:9-10` | 옛 경로 호환 `SpeakerLane` re-export(쓰는 곳 하나) | import를 `model/types`로, re-export 삭제 | 소 |
| `meeting/ui/icons.tsx:8-9` | "lucide-react가 들어오면 교체" | 정하거나 문장 삭제 | 소 |
| `meeting/ui/transcript-pane.tsx:444` | `setTimeout(0)`으로 Radix 포커스 복귀보다 늦게 포커스 | 팔레트 `onCloseAutoFocus`에서 점프일 때 기본 복귀를 막는다 | 중 |
| `shared/api/client.ts:41-43` | 1000 기준 바이트 포맷 사본 | `models/lib/format.ts`와 공유 함수로 | 소 |
| `meeting/lib/live-recorder.ts:205-208,837-840` | 읽는 곳 없는 `sealedByServer`를 "단일 기록자" 관례로 지킨다 | 필드 삭제 | 소 |
| `meeting/api/meetings.ts:396` | 렌즈 상태가 없던 때의 요약 동기화에 편승한 무효화 (codex) | 독립 렌즈 훅 폴링을 확인한 뒤 중복 무효화 제거 | 중 |
| `demo/lib/tour-steps.ts:204` | 검색 결과 도착을 `sleep(400)`으로 추정 | 결과·빈 상태·오류를 `waitFor` | 소~중 |
| `shared/api/api-base.ts:155` | 감독자의 늦은 장애 감지를 "같은 응답 두 번"으로 추정 (codex) | 감독자 준비·세대 신호. 설계에 명시된 휴리스틱이라 데스크톱 계약 변경 필요 | 대 |

### D⚠ — 낡은 주석 (대표)

**사실이 틀린 것** — 다음 에이전트가 그대로 믿으면 틀린 코드를 쓴다.
- `settings/api/settings.ts:70` "capabilities는 세션 중 불변이라 staleTime Infinity". API는 워커 보고를 30초마다 다시 읽고(`be/src/system/capabilities.service.ts:36-41`), 보고 전엔 platform 추정으로 폴백한다(아래 결함 ④).
- `meeting/model/types.ts:54-55` "status는 ok/transcribe_failed, transcribe_failed는 병합되지 않는다". 매퍼가 transcribe_failed를 카드에서 아예 뺀다(`api/mappers.ts:174`). 그래서 status는 늘 `ok`다.
- `meeting/model/data.ts:4-5` "`LENS_META`는 전역 렌즈 대시보드의 출처". 대시보드는 자기 사본(`lens/model/meta.ts:5`)을 쓴다.
- `meeting/lib/live-session.ts:153-164` "`clearLiveCapture`를 부르는 유일한 자리는 `pages/meeting.tsx`". `app/route-error.tsx:63`도 부른다. 블록 위치도 `isLiveCapture`가 아니라 `LiveCaptureBusy` 위다.
- `meeting/api/meetings.ts:102-106` multipart 필드를 셋만 적었다. 실제로는 `processing`·`speakers`·`defer_lens`·`defer_summary`·`folder_id`도 있다.
- `pages/meeting.tsx:481-483` "90초 안에 정리". 문턱 90초 + 스캔 주기 30초라 90~120초다.
- `pages/settings.tsx:9-12` "섹션 셋"은 다섯이다. `shared/ui/brand-mark.tsx:1-3` "favicon과 둘을 맞춰라" — 마크는 여섯 군데다(`fe/DESIGN.md` §2). `shared/ui/dialog.tsx:6-10` "Light card surface" — 다크 테마에선 어둡다.
- `app/app-shell.tsx:122` "팔레트 진입점은 레일 검색 필드 하나" — 단축키도 연다. `:151` "제목 검색엔 태그·폴더만" — 화자·날짜 필터가 있으면 제목 그룹 자체를 만들지 않는다.

**끊어진 참조** — `W1–W4가 코드를 작성하는 고정 계약`(`meeting/model/types.ts:8`), `Phase 4 §6.9`, `리뷰 #6`, 레포 루트 기준으로는 없는 스펙 경로(`fe/` 접두가 빠짐), `shared/ui`의 Timbre 디자인 파일 경로 17곳.

### 곁가지 — 동작 결함 (코드로 확인함)

| # | 위치 | 무엇 | 판정 |
| --- | --- | --- | --- |
| ① | `pages/meeting.tsx:451-467` + `meeting/ui/live-banner.tsx:118-153` | 캡처가 실패한 녹음을 종료한 뒤 마무리 중 워커가 죽으면 **녹음 취소에 닿을 수 없다**. `recorderStatus`는 `clearLiveCapture` 뒤에도 state에 남는다(effect 의존성이 `meeting.id`·`status`뿐이다). 배너는 `failed`를 `stale`보다 먼저 보고, 그 분기에는 취소 버튼이 없다. 종료 버튼은 `finishingLive` 동안 disabled다. `fe/CLAUDE.md`의 "마무리 도중 워커가 죽으면 녹음 취소가 유일한 탈출구"와 충돌한다. 새로고침하면 레코더가 없어 stale 분기로 빠진다 | 확정(코드). 실제 재현은 안 함 |
| ② | `demo/api/demo-tour-interceptor.ts:58-77` + `lens/api/lenses.ts:45-62` | 데모: 회의 목록의 렌즈 요약 건수(`total`)에 숨긴 투어 회의 항목이 남는다. 요약은 `limit=2`로 받는데, 인터셉터는 받은 페이지 안에서 숨긴 수만 뺀다 | 확정(코드). 데모 전용 |
| ③ | `demo/lib/tour-runner.ts:154-160` | 데모: 투어를 다시 시작해도 렌즈 요약(`["lens-overview"]`)과 검색(`["search"]`) 캐시를 무효화하지 않는다. staleTime 60초 안에 재시작하면 이전 투어 회의가 보인다 | 확정(코드). 데모 전용 |
| ④ | `settings/api/settings.ts:71-81` | `useCapabilities`가 `staleTime: Infinity`라 첫 값을 계속 쓴다. 첫 조회가 워커 보고 전이면 platform 추정값을 받는다. Rosetta 워커처럼 나중 보고가 `gpu_eligible=false`면 설정 폼이 GPU 프리셋을 열어 둔다. 저장은 서버가 400으로 막는다 | 확정(코드), 영향은 ? |

**타입 드리프트·죽은 코드** (지우지 않고 기록)
- `meeting/api/types.ts:369-373` `LiveStopResponse.outcome`에 be가 주는 `"finalized"`가 없다(`be/src/live/live.service.ts:335,396`). 화면은 discarded 외를 모두 종료로 다뤄 맞다.
- `types.ts:261-274` `MeetingStatusResponse`에 be가 싣는 `lens_extraction`·`capture_error`가 없다.
- `types.ts:290-300` `SearchRequest`, `:325-329` `WireApiError`는 import하는 곳이 없다. `SearchRequest`는 be의 `folderIds`도 빠졌다.
- `live-recorder.ts`의 `RecorderStatus.sealedByServer`: 제품 코드에서 읽는 곳이 없다.
- transcribe_failed 카드 경로(`transcript-pane.tsx:616,660`, `find-matches.ts:47`, `model/types.ts:62`의 union): 매퍼가 걸러 실제 데이터로는 닿지 않는다.
- `meeting/model/data.ts:21` `LENS_KINDS`: 쓰는 곳이 없다.
- `index.css`의 `--topbar-h`·`--content-max`: 쓰는 곳이 없다(`fe/CLAUDE.md`가 이미 "currently unused"라 적어 둠).

**(?) — 경로는 있으나 발생 조건을 다 확인하지 못한 것**
- 요약 생성 409를 모두 "다른 모델로 요약이 진행 중"으로 띄운다(`meetings.ts:376-382`). be는 회의가 done이 아닐 때도 409를 낸다.
- `shared/api/api-base.ts:121-128` 데스크톱 최초 연결 30초 상한: 기한 직전에 시작한 요청이 길면 30초를 넘긴 성공도 인정한다.
- `model/navigate.ts:26-32 currentUtterance`는 "마지막으로 시작한 블록"이라 발화 사이 무음에서도 앞 블록을 강조한다.
- `models/lib/actions.ts:12` 회의 처리 중 받는 모델 행은 `cancel`을 고르지만 job이 없어 버튼이 안 그려진다.
- 같은 화자의 색이 회의 상세(등장 순)와 저장한 발언·렌즈 대시보드(화자 목록 순)에서 다를 수 있다.
- be 쪽: 녹음 중 `capture_gap`이 찍힌 뒤 브라우저가 `device_ended`로 stop하면 `capture_error`가 덮어써진다(`be/src/live/live.service.ts:323,540`). 덮어쓰기가 의도인지 ?.

### 교차 검증 (codex)

같은 범위를 codex(gpt-6.3-astra)에 D⚠·C·결함만 찾게 했다.

- **D⚠는 codex 65블록, 서브에이전트 49블록이다.** codex 표에서 위치를 뽑을 수 있는 38행 중 서브에이전트 표와 겹친 것은 약 14행이다. codex는 다른 런타임과 대조한 것(데모 인터셉터·api-base·app-shell)을, 서브에이전트는 파일 안 사실(개수·호출처·디자인 문서)을 잘 잡았다. 앞선 세 점검과 같은 모양이다. **D⚠는 한 번 훑어서는 절반 이상 놓친다.** 적용 PR에서는 표의 행을 하나씩 코드와 대조한다.
- **C는 codex 12, 서브에이전트 16이고, 겹친 것은 약 10이다.** 겹치지 않은 것은 codex의 `meetings.ts:396`·`api-base.ts:155`, 서브에이전트의 re-export·`setTimeout(0)`·바이트 포맷 사본·`sealedByServer`다.
- **결함 ①~④와 타입 드리프트는 코드로 재확인했다.** ①은 codex만, ④는 서브에이전트만 찾았다.

### 적용 방향 제안

be/src·worker와 같은 4단계로 나눈다.
1. 검사를 더하고 그 규칙 문장을 지운다: 런타임 간 대조(be `structure.spec.ts`·desktop `peers.test.ts`), 디자인 토큰 규칙, 테스트 없는 동작.
2. 작은 C를 고친다: 와이어 픽스처 팩토리와 필드 필수화, `set-state-in-effect` 해제 넷, 복제 판정 통합, 죽은 필드·타입. 결함 ①~④는 각각 별도 이슈로 처리한다(결함 수정은 정리 PR에 섞지 않는다).
3. 정리 PR 1: `features/meeting/` (f1·f2·f3의 meeting/api)
4. 정리 PR 2: 나머지 (`shared`·`app`·`pages`·다른 feature)

분류표 `f1.md`~`f5.md`와 `codex-fe.md`가 적용의 단일 목록이다.
