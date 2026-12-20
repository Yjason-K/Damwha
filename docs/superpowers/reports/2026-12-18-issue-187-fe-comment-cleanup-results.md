# #187 fe/src 주석 정리 — 결과

- 작성일: 2026-12-18
- 스펙: [`specs/2026-12-17-issue-187-fe-comment-cleanup-design.md`](../specs/2026-12-17-issue-187-fe-comment-cleanup-design.md)
- 계획: [`plans/2026-12-17-issue-187-fe-comment-cleanup.md`](../plans/2026-12-17-issue-187-fe-comment-cleanup.md)
- 점검 기록: [`reports/2026-12-17-issue-187-fe-audit/`](2026-12-17-issue-187-fe-audit/) (기준 커밋 `0b21d906`)
- 이슈: #187. 함께 연 이슈와 항목은 다음과 같다.
  - #240: fe C 이슈. 중·대 C, 동작 결함 후보, 죽은 코드를 모았다. PR 3에서 코멘트로 넷, 보고서 작성 중 코멘트로 둘(`verify:worklet` CI, `dropdown-menu` 표면 클래스 복사)을 더했다.
  - #236: 캡처 실패 뒤 마무리 중 worker가 죽으면 녹음 취소 버튼이 나오지 않는다.
  - #237: 데모 투어가 숨긴 회의가 렌즈 요약 건수와 재시작 뒤 캐시에서 샌다.
  - #238: 설정의 머신 스펙이 `staleTime: Infinity`라 worker 실측 보고를 놓친다.

## 1. PR

| PR | 범위 | 병합 커밋 |
|---|---|---|
| #239 | 주석에만 있던 규칙을 테스트와 eslint `reportUnusedDisableDirectives`로 옮기고, 그 규칙 문장을 지운다. fe 안 규칙은 `fe/src/source-rules.test.ts`와 `design-tokens.test.ts`에 있다. 상대 패키지 대조는 be `test/structure.spec.ts`, desktop `tests/contracts/peers.test.ts`, worker `tests/test_structure.py`·`test_disk.py`에 붙였다 | `73305ff8` |
| #241 | 규칙을 코드로 옮기고 작은 C를 고친다. 와이어 타입 필수화와 응답별 분리, 복제된 판정 여덟 벌을 하나로, `OverrideSection`의 effect 해제, `SpeakerLane` 다시 내보내기, 바이트 포맷 공유, `LiveStopResponse.outcome`에 `"finalized"` 추가 | `02acfa64` |
| #242 | 정리 1/2: `features/meeting/` 전체(분류표 f1·f2와 f3의 `meeting/api`) | `1b283857` |
| #243 | 정리 2/2: 나머지(`shared/`, `app/`, `main.tsx`, `pages/`, `index.css`, 다른 feature. f3 나머지·f4·f5) | `55f188a3` |

넷 다 `dev`로 나갔다. 앞 PR이 병합된 뒤에 다음 PR을 시작했다(스펙 §5). 넷 다 CI 4개 잡이 green일 때 병합했다.

## 2. 주석 비율 (스펙 §6: `//` 줄 + `/* */`·JSDoc·JSX `{/* */}`·CSS 주석 블록 줄, `fe/src/`의 `.ts`·`.tsx`·`.css`, 테스트 제외)

| 시점 | 파일 | 주석 / 전체 | 비율 |
|---|---|---|---|
| 적용 전 `0b21d906` | 190 | 2,802 / 26,015 | 10.8% |
| #239 뒤 `73305ff8` | 190 | 2,761 / 25,974 | 10.6% |
| #241 뒤 `02acfa64` | 194 | 2,757 / 26,093 | 10.6% |
| #242 뒤 `1b283857` | 194 | 2,368 / 25,693 | 9.2% |
| #243 뒤 `55f188a3` | 194 | 2,093 / 25,406 | 8.2% |

- 주석이 709줄 줄었다.
- #241에서 파일이 넷 늘었다. 새 파일 다섯(`wire-fixtures.ts`, `needs-review.ts`, `field-styles.ts`, `speaker-grid.ts`, `shared/lib/format-bytes.ts`) 가운데 `format-bytes.ts`는 `features/models/lib/format.ts`를 옮긴 것이다. `wire-fixtures.ts`는 테스트 지원 모듈인데 이름이 `*.test.*`가 아니라 측정에 들어간다.
- 스펙에는 비율 목표가 없다. 남은 주석은 대부분 D다(사고 이력, React·Radix·Web Audio·브라우저 제약, 다른 런타임과의 계약, 설계 문서의 정책). 규칙과 이유가 한 블록에 섞인 B✓는 규칙 문장만 지우고 이유는 남겼다(§3).

측정 스크립트(점검 보고 `REPORT-fe.md`의 것 그대로다. 적용 전 값이 점검 보고의 2,802 / 26,015와 같게 나오는 것을 확인했다):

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

실행: 레포 루트에서 `python3 fe_ratio.py 0b21d906 73305ff8 02acfa64 1b283857 55f188a3`.

## 3. 분류별 처리

| 분류 | 처리 | 어디서 |
|---|---|---|
| A 삭제 | 이름·서명·JSX 구조를 되풀이하는 주석을 지웠다. #242 약 100곳, #243 117곳. `shared/ui`의 Timbre 디자인 경로 머리 주석 17곳도 A로 지웠다. 그 안의 디자인 결정 문장(checkbox, command-bar, speaker-timeline, tabs)은 남겼다 | #242, #243 |
| B → 검사 | 분류표의 B 46행과 부가 B 후보 13건 전부를 처리했다(§4 표) | #239, #241 |
| B✓ 삭제 | 테스트·타입이 이미 지키는 규칙 문장만 지웠다(#242 약 190블록, #243 약 87블록). 블록에 섞인 이유는 남겼다. 변이 표본은 아래 표에 있다. 변이가 통과한 블록은 테스트 전용 커밋으로 메우거나 주석을 되살려 B로 남겼다 | #242, #243 |
| C 수정 | 스펙 §4.3의 PR 2 행 다섯 개 전부. 동작이 같다는 것은 변경 전 코드에서 먼저 통과시킨 테스트로 보였다(`mappers.test.ts` 응답별 매핑, `override-section.test.tsx` 다시 그려도 열린 채) | #241 |
| C → 이슈 | §4.3의 이슈 행 전부. 코드 주석이 "이슈 240"·"이슈 236"을 가리킨다(§5) | #242, #243 |
| D⚠ 수정 | 분류표 `f*.md`와 `codex-fe.md`의 합집합을 처리했다. #242 48곳, #243 31곳. 예: capabilities "세션 중 불변" → 이슈 238 문구, 화자 색상각 문장을 HSL 기준 근사로, i18next 초기화(`resources`를 넘기면 `initAsync`와 상관없이 동기), `api-base` boot가 30초를 보장하지 않음 | #242, #243 |
| 끊어진 참조 | `W1–W4`, "리뷰 #N", "(D2)", "R-9a", "작업 3/4", `be-contracts.md`, Timbre 경로를 지웠다(#243만 45곳). 문서 이름 없는 "설계 §N"·"스펙 §N"은 `docs/superpowers/specs/…` 전체 경로를 달고 절이 실제로 있는지 확인했다. hardening 설계 §6은 하위 절이 없어 "§6의 N번"으로 고쳤다. 남은 "Timbre"는 디자인 시스템 코드명(`index.css` 머리, showcase)이다 | #242, #243 |
| i18n-allow | `general-settings-section.tsx:15`의 `// i18n-allow: autonym`은 읽는 도구·테스트가 없다(레포 grep). #241 Task 9에서 A로 판정하고 #243에서 지웠다 | #241 판정, #243 삭제 |
| 주석이 맞고 코드가 틀린 것 | 주석은 두고 번호를 달았다. #238은 주석이 틀린 약속을 하고 있어서 "같은 세션에서도 응답이 바뀔 수 있지만 지금은 첫 추정값이 남는다(이슈 238)"로 고쳤다. #237 자리는 의도를 두고 번호만 달았다. #236 자리(`meeting.tsx` 구독, `live-banner` 실패 분기)는 구독·분기의 이유를 두고 결함을 따로 한 문장으로 적었다. 또 `live-banner`의 "(이미 실패했으니 빈 큐)"는 사실이 아니어서 그 괄호만 실제 동작으로 바꿨다(§8) | #242, #243 |

이슈 번호는 `#236`이 아니라 "이슈 236"으로 적었다. `design-tokens.test.ts`의 hex 검사(`#[0-9a-f]{3,8}`)에 걸리기 때문이다.

**B✓ 변이 표본**(스펙 §4.5: 파일마다 하나 이상, PR당 20건 이상)

| PR | 표본 | 통과 → 테스트 추가 | 통과 → 주석을 되살려 B로 | 기타 |
|---|---|---|---|---|
| #242 | 약 97건(본문 "변이 전체 목록"을 센 값), B✓를 지운 파일 전부 | 14건(`export-transcript` 100시간, `group-search-hits` alsoIn, `pcm-convert` 둘, `system-audio-health` 헛 테스트 수정, `lenses` 폴링·5초 간격, `notes` 셋, `left-nav` 동기화, `new-meeting-dialog` 닫기, `note-pane` key, `player-bar` 콜백) | 1건: `left-nav` 지워진 폴더 선택 해제 | 테스트 전용 커밋 `dbd183af`·`3bba7918`·`a846f21f`·`bf8a263c`·`3e58e749` |
| #243 | 72 + codex 반영 45 | 처음 정리 3건(`754879a9`·`cd101cb1`·`6dc62049`) + codex 반영 테스트 다수(boot 간격, 변경 알림, 감시, main boot, 언어 대기열, `/` replace, 달력, time-picker, 활성 발언, GPU 잠금, 프리셋 순서, 행 정렬, 모델 무효화, 투어, map-item, 화자 폴링·등록 필드) | 5건: `meeting.tsx` 길이 대체, `lenses.ts` 완료 롤백, merge-dialog "ready/provisional만", share-button 데모 빌드, shared-links "disabled → 섹션 없음" | 테스트 전용 커밋은 PR 본문. `create-i18n` "동기 초기화"는 변이가 통과했지만, `resources`를 넘기면 `initAsync`와 상관없이 동기로 로드된다는 라이브러리 사실(D)로 주석을 고쳤다 |

**codex 리뷰**: PR마다 두 번 돌렸다(1차, 반영 뒤 2차). #242·#243은 머지 전 PR 리뷰를 한 번 더 했다.

| PR | 1차 | 2차 | 그 밖 |
|---|---|---|---|
| #239 | 18건+ 반영 | 14건 반영 | 거절 셋(§8) |
| #241 | 반영(타임라인 격자, 데모 경계 표, 폴링 픽스처 `stages` 등) | 지적 변이 모두 FAIL 확인 | 거절 셋(§8) |
| #242 | D 3 복원, 어긋난 주석 3 수정, 테스트 빈틈 4 | D 3 복원 외 7건 전부 반영 | PR 리뷰 8건: 주석 5 수정, 테스트 3 |
| #243 | D 14 복원, 틀린 문장 5 수정, B✓ 빈틈 19 테스트 | 테스트 빈틈 7, 픽스처 누수 2, 주석 3 | be 단언 제안은 받지 않음(§9) |

## 4. B 행별 처리

원본은 #239 본문의 "대응표 (분류표 B 행)"과 "부가 B 후보" 표다. 분류표 f1~f5의 B 행은 46개(f1 8, f2 7, f3 5, f4 13, f5 13)이고, 아래 표가 전부를 담는다. "Task N"은 계획의 작업 번호다.

| 분류표 행 | fe 위치 | 규칙 | 처리 |
|---|---|---|---|
| f1.md:88 | `meeting/lib/meeting-list.ts:13` | 모르는 쿼리 값은 기본값 | 검사 `meeting-list.test.ts`(#239) |
| f1.md:102 | `meeting/lib/pcm-convert.ts:1` | SR·FRAME_SAMPLES = worker `audio/source.py` | 검사 worker `test_structure.py::test_fe_pcm_constants_match_audio_source`(#239) |
| f1.md:153 | `meeting/lib/recent-meetings.ts:9` | 저장소가 막히면 메모리로 기억 | 검사 `recent-meetings.test.ts`(쓰기만 실패·읽기쓰기 모두 실패, #239) |
| f1.md:154 | `recent-meetings.ts:56` | 같은 규칙 | 위와 같은 테스트(#239) |
| f1.md:162 | `meeting/lib/speaker-bounds.ts:3` | 상한 20 = 서버 | 검사 be `structure.spec.ts` "화자 수 상한은 be 스키마와 같다"(#239) |
| f1.md:163 | `speaker-bounds.ts:6` | 빈 값·min ≤ max | 검사 `speaker-bounds.test.ts`(#239) |
| f1.md:283 | `meeting/lib/live-recorder.ts:837-840` | `status.sealed` 단일 변경 지점 | 검사 `source-rules.test.ts` "status.sealed·sealedByServer는 생성자 초기값과 setSealed에서만 정한다"(TypeScript AST, #239). 죽은 `sealedByServer`는 #240 |
| f1.md:316 | `meeting/lib/live-session.ts:82` | RecordingSnapshot = desktop | 검사 desktop `peers.test.ts` "RecordingSnapshot 필드는 fe live-session과 같다"(#239) |
| f2.md:117 | `meeting/ui/insight-pane.tsx:482` | 렌즈 `extracting`만 참이면 취소 버튼 없음 | 검사 `insight-pane.test.tsx`(#239) |
| f2.md:145 | `meeting/ui/live-banner.tsx:17-20` | STALE_MS = heartbeat × 3 | B✓로 재분류. worker #229가 이미 대조한다(`test_structure.py:167-171`). #242 변이(60_000)로 FAIL 확인 |
| f2.md:178 | `meeting/ui/markdown.tsx:24` | http(s)만 링크, 새 탭 | 검사 `markdown.test.tsx`(mailto·상대 경로 음성, HTTPS 양성, `rel`, #239) |
| f2.md:196 | `meeting/ui/meeting-dropzone.tsx:21-22` | ⌥U, 입력 중·모달이면 무시 | 검사 `meeting-dropzone.test.tsx`(#239) |
| f2.md:210 | `meeting/ui/meeting-tags.tsx:14`, `folder-dialogs.tsx:25` | 태그·폴더 상한 = 서버 | 검사 be `structure.spec.ts` 태그·폴더 대조(#239). "화면에서 먼저 막는다" 문장은 되살렸다 |
| f2.md:249 | `meeting/ui/new-meeting-dialog.tsx:465-466` | 게이트 전 Enter 제출 차단 | 검사 `new-meeting-dialog.live.test.tsx`(form submit 직접 발생, `mic.capture` 0회, #239) |
| f2.md:333 | `meeting/ui/transcript-pane.tsx:441-443` | 같은 회의 안 점프만 포커스 이동 | 검사 `transcript-pane.test.tsx`(#239) |
| f3.md:76 | `meeting/api/meetings.ts:85` | `isActive`와 같은 집합 | 코드 이전: `refetchInterval`이 `isActive`를 부른다. `meetings.test.tsx` 상태별 폴링(#241) |
| f3.md:116 | `meeting/api/notes.ts:203-204` | 대기 타이머를 지우지 않으면 두 번 PUT | D⚠로 재분류. 타이머를 남겨도 `pending`이 비어 `flush`가 그냥 반환하므로 동작 테스트로 증명할 수 없고, 문장 자체가 틀렸다. #242에서 지웠다(§8) |
| f3.md:117 | `notes.ts:209-210` | 실패 뒤 새 입력이 우선 | 검사 `notes.test.tsx` "실패 뒤 다시 입력하고 재시도하면 최신 본문을 한 번만 보낸다"(#239) |
| f3.md:231 | `shared/api/demo-read-only.ts:8` | READ_POSTS = 서버 가드 | 검사 be `structure.spec.ts` 입력 쌍 대조(#239). #241에서 함수 본문 대조로 고쳤다 |
| f3.md:299 | `shared/i18n/locales/ko/index.ts:6` | ko·en·NAMESPACES를 함께 | 검사 `source-rules.test.ts` "ko·en 최상위 키와 NAMESPACES는 같은 집합이다"(#239) |
| f4.md:46 | `pages/meeting.tsx:130-131` | 재시도 대기 경과는 별도 키 | 검사 `meeting.test.tsx`(#239) |
| f4.md:60 | `pages/meeting.tsx:369` | 404 회의는 최근 목록에 안 남김 | 검사 `meeting.test.tsx`(#239) |
| f4.md:82 | `pages/meeting.tsx:668-669` | 배경 재조회 실패가 전사를 덮지 않음 | 검사 `meeting.test.tsx`(#239) |
| f4.md:114 | `pages/speakers.tsx:165` | 아바타 색은 전체 목록 순서 | 검사 `speakers.test.tsx`(#239) |
| f4.md:178 | `shared/ui/date-picker.tsx:7-11` | Input과 같은 포커스, 표시 형식 | 포커스는 코드 이전 `shared/ui/field-styles.ts`(#241, 영구 테스트 없음. 전후 클래스 토큰 집합을 임시 프로브로 대조). 표시 형식은 검사 `date-picker` 테스트 "YYYY.MM.DD"(#239) |
| f4.md:232 | `shared/ui/popover.tsx:6-9` | Select와 같은 표면 | 코드 이전 `field-styles.ts` `POPOVER_SURFACE`(#241, 위와 같은 확인) |
| f4.md:260 | `shared/ui/time-picker.tsx` 등 6-12 | 포커스 클래스 복제 | 코드 이전 `field-styles.ts`(#241, 위와 같은 확인) |
| f4.md:279 | `shared/ui/speaker-timeline.tsx:61-62` | drag 0도 유효 | 검사 `speaker-timeline.test.tsx` 0 지점 누르기·놓기(#239) |
| f4.md:281 | `speaker-timeline.tsx:161-163` | 핀 격자 = SpeakerTrack 열 | 코드 이전 `shared/ui/speaker-grid.ts` `speakerGridCols`. `speaker-timeline.test.tsx` 격자 열 셋(#241). 길이 있는·없는 트랙이 섞일 때의 어긋남은 #240 |
| f4.md:369 | `index.css:64-67` | 대비 3.5:1, 색상각 | 대비는 검사 `design-tokens.test.ts`(#239). 색상각은 D⚠: HSL(25.7°/27.6°)·OKLCH(16°/22.3°) 어느 쪽으로도 성립하지 않아 #243에서 "HSL로 약 26°·약 28°"로 고쳤다 |
| f4.md:372 | `index.css:129-130` | `.dark`가 `--toast-*`를 덮지 않음 | 검사 `design-tokens.test.ts`(#239) |
| f4.md:380 | `index.css:229-231` | `.dark`가 `--spk-N-solid`를 덮지 않음 | 검사 `design-tokens.test.ts`(#239) |
| f4.md:381 | `index.css:232` | `.dark`는 `:root` 뒤 | 검사 `design-tokens.test.ts` 위치 비교(#239). 위반 변이는 다른 토큰 테스트도 깨서 돌리지 않았다 |
| f5.md:55 | `settings/lib/presets.ts:14-17` | 카드 메타 = be PRESETS | 검사 be `structure.spec.ts` "프리셋 카드 메타는 be PRESETS와 같다"(#239) |
| f5.md:56 | `presets.ts:19-21` | 램 구간 = 서버 추천 규칙 | 검사 be `structure.spec.ts` 같은 블록(#239) |
| f5.md:62 | `presets.ts:143-146` | 모든 프리셋 화자 분리 = GPU | 검사 `presets.test.ts`(#239) |
| f5.md:69 | `settings/ui/general-settings-section.tsx:15` | `i18n-allow` 표시 | A로 재분류(#241 판정, 읽는 도구 없음), #243에서 삭제 |
| f5.md:96 | `processing-settings-form.tsx:264` | 같은 불변식 | f5.md:62와 같은 테스트(#239) |
| f5.md:106 | `demo/api/demo-tour-interceptor.ts:11` | pathOf = demo-read-only 규칙 | 코드 이전 `demo-read-only.ts` `stripApiPrefix`. 끝 `/` 처리는 호출부에 남겼다. 두 인터셉터의 경계 입력 표(#241) |
| f5.md:182 | `demo/model/upload-simulation.ts:20-27` | 단계 진행률 = worker | 검사 worker `test_structure.py::test_fe_demo_stage_progress_matches_process_meeting`(vad~persist 진입값과 순서, #239) |
| f5.md:184 | `upload-simulation.ts:54-58` | stt 75→90 | 위와 같은 테스트(#239) |
| f5.md:234 | `models/api/types.ts:3-6` | ModelsView 같은 모양 | 검사 be `structure.spec.ts` "GET /models 와이어 타입은 be ModelsView와 같은 모양이다"(#239) |
| f5.md:254 | `models/lib/format.ts:3-6` | 1000 기준 = worker | 검사 worker `test_disk.py::test_format_bytes_matches_fe_cases`와 fe 테스트가 같은 입력표 `format-bytes.cases.json`을 읽는다(반올림 경계는 뺐다, #239). 반올림 차이는 #240. 파일은 #241에서 `shared/lib/format-bytes.ts`로 옮겼다 |
| f5.md:261 | `models/lib/preset-need.ts:12-13` | STT 매핑 세 벌 | 코드 이전 `@damwha/contracts` `sttBackendFor`(be `models-view.ts`도 사용). contracts `stt-backend.test.cjs`(#241) |
| f5.md:269 | `models/lib/rows.ts:29` | hasActiveJob = actions의 active | 코드 이전 `rows.ts` `hasActiveJob` 하나로. `actions.test.ts`(#241) |
| f5.md:333 | `lens/lib/due-day.ts:3-6` | D-n 규칙 | 검사 `due-day.test.ts`(DST 경계·잘못된 문자열, #239) |

**부가 B 후보**(블록 분류는 B✓/D/D⚠이고 비고에 B 후보로 적힌 것, `codex-fe.md` §5 포함. §5의 나머지 세 행(PCM 포맷, `RecordingSnapshot`, 데모 진행)은 위 f1.md:102, f1.md:316, f5.md:182 행이 같이 다룬다)

| 출처 | 규칙 | 처리 |
|---|---|---|
| f1.md:375 a | `MAX_CAPTURE_MS × 32 = MAX_PCM_BYTES` | 검사 be `structure.spec.ts`(#239) |
| f1.md:375 b | CI에 `verify:worklet` | 이슈(#240). #239 대응표는 fe C 이슈로 넘긴다고 적었지만 #240에 빠져 있어, 보고서 작성 중 #240 코멘트로 더했다. CI에는 아직 없다 |
| f1.md:375 c | `CREATE_MEETING_TIMEOUT_MS = REQUEST_TIMEOUT_MS` | 검사 `source-rules.test.ts` "회의 생성 POST 상한은 녹음 요청 상한과 같다"(#239) |
| f1.md:375 d | lib 밖 `.onStatus =` 대입 0 | 검사 `source-rules.test.ts` "레코더의 onStatus 슬롯은 live-session이 한 번만 세운다"(#239) |
| f1.md:375 e | `uiLanguage` 이름 = desktop language-bridge | 검사 desktop `peers.test.ts` 브리지 대조(#239) |
| f4.md:422 a | brand-mark 도형 = favicon.svg | 검사 `source-rules.test.ts` "brand-mark.tsx의 도형·색은 favicon.svg와 같다"(#239). 같은 좌표계인 두 파일만 대조하고 나머지 넷은 D |
| f4.md:422 b | `meeting.tsx:624-627` 모달 열림이면 재생 단축키 양보 | 검사 `meeting.test.tsx` Space 테스트의 모달 구간(#239) |
| f4.md:422 c | `meeting.tsx:799-802` 재처리 실패 + 이전 전사면 플레이바 유지 | 검사 `meeting.test.tsx`(#239) |
| f4.md:422 d | `meeting.tsx:576-581` isFetching 중에는 판정하지 않음 | D⚠로 재분류. jsdom에서 stale 캐시와 진행 중 재조회가 겹치는 순간을 안정적으로 만들 수 없다. 주석 유지 |
| f4.md:422 e | `calendar.tsx:5-9` PageUp/Down | 검사 `calendar.test.tsx`(#239) |
| f4.md:422 f | `speaker-timeline.tsx:13-15` collapsed | 검사 `speaker-timeline.test.tsx`(#239) |
| codex-fe §5 | desktop이 부르는 `__damwha_desktop` 메서드 문자열 | 검사 desktop `peers.test.ts` "desktop이 부르는 __damwha_desktop 메서드는 fe가 노출한다"(#239) |
| codex-fe §5 | 데모 허용 요청 | 검사 be `structure.spec.ts` READ_POSTS 대조(#239) |

- 동작 변경이 필요해 이슈로만 뗀 B는 없다. 검사로 옮기면서 드러난 기존 동작 결함(최근 본 회의 쓰기 실패 뒤 순서, `?page=3oops`, 바이트 반올림 경계, 타임라인 열 어긋남)은 #240에 있다.
- 정리 PR(#242·#243)에서 변이가 통과해 B로 다시 분류하고 주석을 남긴 6곳은 §3 표에 있다(`create-i18n` 하나는 D로 판정). 검사 없이 남은 B다(§9).

## 5. C 처리 (스펙 §4.3)

| 위치(`0b21d906`) | 처리 | 어디서 |
|---|---|---|
| `meeting/api/types.ts:75-79,87-97,198-201,220`, `model/types.ts:125-126,170`, `mappers.ts` 기본값 | 수정. `capture_error`·`folder_id`·상세 `tags`·`tag_suggestions`·`is_me` 필수. 목록 필드는 `WireMeetingListRow`로 나눴고 변경 응답 경로의 기본값은 남겼다. 필드마다 be 근거를 본문 표에 적었다. 픽스처는 `wire-fixtures.ts` 팩토리로 | #241 |
| `settings/ui/override-section.tsx:47-52` | 수정. 렌더 중 이전 값 비교로 바꿔 `set-state-in-effect` 해제를 없앴다 | #241 |
| `meeting/model/data.ts:9-10` `SpeakerLane` | 수정. 다시 내보내기 제거 | #241 |
| `shared/api/client.ts:41-43` 바이트 포맷 사본 | 수정. `shared/lib/format-bytes.ts` 하나를 모델 카드와 업로드 507 문구가 같이 쓴다 | #241 |
| `meeting/api/types.ts:369-373` `LiveStopResponse.outcome` | 수정. `"finalized"` 추가 | #241 |
| `pages/meeting.tsx:381`·`:571` `set-state-in-effect` 해제 | #240. 주석이 "이슈 240"을 가리킨다(`meeting.tsx:365`·`:552`) | #243 |
| `pages/meeting.tsx:453` 이유 없는 해제 | #240·#236. `recorderStatus` 구독 코드는 건드리지 않고, 위 주석에 구독 이유와 결함 문장(이슈 236)을 적었다(`meeting.tsx:434`) | #243 |
| `meeting/ui/transcript-pane.tsx:444` `setTimeout(0)` 포커스 | #240(`transcript-pane.tsx:434`) | #242 |
| `meeting/api/meetings.ts:396` 렌즈 무효화 편승 | #240(`meetings.ts:379`) | #242 |
| `demo/lib/tour-steps.ts:204` `sleep(400)` | #240(`tour-steps.ts:201`) | #243 |
| `shared/api/api-base.ts:155` "같은 응답 두 번" 추정 | #240(`api-base.ts:152`) | #243 |
| 죽은 코드 `sealedByServer`, `SearchRequest`·`WireApiError`, `data.ts` `LENS_KINDS`, `transcribe_failed` 카드 경로, `--topbar-h`·`--content-max`, `MeetingStatusResponse`의 빠진 필드 | 지우지 않고 #240에 기록. 각 자리 주석이 "이슈 240"을 가리킨다(`live-recorder.ts:190`, `types.ts:283,307,340`, `data.ts:4`, `model/types.ts:49`, `index.css:177`) | #242, #243 |
| `meeting/ui/icons.tsx:8-9` "lucide-react가 들어오면 교체" | 문장 삭제 | #242 |

## 6. 검증

`dev` `55f188a3`, 2026-12-18.

| 명령 | 결과 |
|---|---|
| `pnpm fe lint` | 오류 0. 경고 1건(`saved-utterance-dashboard.tsx:62` `react-hooks/exhaustive-deps`)은 이 작업 범위 밖이다(스펙 §2 비목표) |
| `pnpm fe test` | 116 files / 1180 passed. #243에서 3회 연속 같은 결과 |
| `pnpm fe build` (`tsc -b` 포함) | 통과 |
| be `jest test/structure.spec.ts test/models-view.spec.ts` | 36 passed (#242·#243. #239는 19, #241은 be 전체 1224) |
| desktop `vitest run tests/contracts/peers.test.ts tests/app/quit-flow.test.ts tests/windows/shell-html.test.ts` | 171 passed (#242·#243. #239는 17, #241은 desktop 전체 1925) |
| worker `pytest tests/test_structure.py` | 26 passed (#242·#243. #239는 33, #241은 worker 전체 1118) |
| `pnpm --filter damwha-site test` (`sync-from-fe`가 fe CSS를 읽는다) | 30 passed (#242·#243) |
| 루트 `pnpm build` | 통과 |
| 루트 `pnpm lint` | 통과. fe 경고 1건은 위와 같다 |
| 루트 `pnpm test` | be 90 suites 1224, desktop 1925, fe 1180, cli 124, share 84+10, site 30, share-view 11, 전부 통과(첫 실행) |

be 로그의 `ERROR` 줄(`confirm failed`, `mcp add failed`, `reclaim failed`)은 실패 경로를 확인하는 테스트가 낸 것이다.

## 7. 완료 조건 (스펙 §7)

| 조건 | 판정 | 근거 |
|---|---|---|
| PR 1~4가 `dev`에 머지됐다 | 충족 | §1 |
| 분류표의 B 행마다 검사·코드 이전이 있거나, 없는 이유가 결과 보고서에 있다 | 충족 | §4. B 46행 전부와 부가 13건을 배정했다. D 재분류(f3.md:116, f4.md:422 d, f4.md:369 색상각)와 A 재분류(f5.md:69)는 이유를 적었다. 부가 B f1.md:375 b(`verify:worklet` CI)는 #240에 빠져 있던 것을 보고서 작성 중 더했다 |
| 추가한 검사마다 위반 확인 기록이 PR 본문에 있다 | 충족(예외 둘) | #239 "위반 확인 표"(codex 1·2차 변이 포함), #241 "지키는 테스트"와 리뷰 절(먼저 통과, 변이 FAIL). 예외: `field-styles.ts`는 영구 테스트 없이 임시 프로브로 전후를 대조했다, `.dark` 순서는 위반 변이를 돌리지 않았다 |
| §4.3의 C가 고쳐졌거나 해당 주석이 이슈 번호를 가리킨다 | 충족 | §5. `rg "이슈 2(36\|37\|38\|40)" fe/src`로 각 위치를 확인했다 |
| eslint `reportUnusedDisableDirectives`가 `"error"`다 | 충족 | `fe/eslint.config.js:20` `linterOptions: { reportUnusedDisableDirectives: "error" }`. #239에서 미사용 지시문 변이로 `Unused eslint-disable directive` 오류 확인 |
| A·B✓·D⚠ 처리 후 fe lint·test·tsc, 루트 build·test·lint, fe 소스를 읽는 상대 테스트가 통과한다 | 충족 | #243: `pnpm fe lint` 오류 0(기존 경고 1), `pnpm fe test` 116 files / 1180 passed, `pnpm fe build` ok, be structure·models-view 36, desktop peers·quit-flow·shell-html 171, worker `test_structure.py` 26, site 30. 루트 build·test·lint 통과(§6) |
| 결과 보고서에 적용 전후 비율과 분류별 처리 결과가 있다 | 충족 | §2·§3·§4·§5 |

## 8. 판정

작업 장부의 판정을 줄였다. 근거는 대부분 PR 본문에 있고, `/search/` 경계 판정은 장부에만 있다.

- 부가 B 후보 13건 중 11건을 PR 1 검사에 넣고, 1건(`verify:worklet` CI)은 fe C 이슈로 넘기고, 1건은 D⚠로 판정했다(#239).
- f2.md:145 `STALE_MS`는 worker #229가 이미 대조해 B✓. f3.md:116 메모 타이머 규칙은 D⚠.
- 바이트 포맷은 단위만이 아니라 반올림 경계를 뺀 입력표의 전체 출력을 대조한다. 경계 차이는 C 이슈.
- 화면 언어 다리 `uiLanguage.next/show`도 브리지 대조에 넣었다.
- 화자 색상각은 HSL·OKLCH 어느 쪽으로도 성립하지 않는다. 대비만 검사하고 색상각 문장은 D⚠로 고친다.
- i18n 대조는 새 파일 대신 `source-rules.test.ts`에 둔다.
- `meeting.tsx` 576-581은 jsdom에서 관찰할 신호가 없어 D⚠. 624-627은 처음엔 D⚠로 봤다가 모달 구간 테스트로 검사에 옮겼다.
- codex의 `/apisearch`·`/api/api/search`·절대 URL 지적은 세 번 거절했다. 실제 호출은 상대 경로 `/search`뿐이고 진짜 보호는 서버 `DemoReadOnlyGuard`다.
- 상수 사용처(태그 `>=`, timeout, 프리셋 램 문구 방향)는 소스 정규식 대조의 한계로 남긴다. 상수 일치만 지킨다.
- 서식에 민감한 대조(desktop 유니언 순서, 여러 줄 타입 등)는 그대로 둔다. 거짓 경보가 조용한 통과보다 낫다.
- 매퍼 기본값은 근거가 확인된 필드에서만 지우고, 목록 필드 기본값은 변경 응답 경로용으로 남긴다.
- 타임라인 열 어긋남은 동작 보존 리팩터라 지금 동작대로 고정하고 #240에 잠재 결함으로 적었다(앱의 호출처는 길이를 넘기지 않아 지금은 닿지 않는다).
- 데모 읽기 판정이 `/search/`도 통과시키는 것은 지금 동작대로 경계 표에 고정했다.
- `i18n-allow`는 A로 판정하고 PR 4에서 지운다.
- 포커스·팝오버 클래스 상수화는 영구 테스트 없이 임시 프로브로 확인했다. className 문자열 고정 테스트는 깨지기 쉽다.
- `stripApiPrefix` 추출이 be 구조 테스트의 fe 식 대조를 깨뜨려, 함수 본문 대조로 고쳤다.
- 옛 서버가 `tags`·`folder_id`·`is_me`를 빼는 경우의 호환은 받지 않는다. fe·be는 함께 나간다.
- `OverrideSection` 닫힘이 effect 뒤에서 렌더 중으로 앞당겨진 것은 수용한다. 최종 UI가 같다.
- `sttBackendFor`와 worker의 교차 대조는 하지 않는다. worker는 문자열이 아니라 클래스 분기다. 테스트 이름에서 그 주장을 뺐다.
- 픽스처 기본 id `m1`은 그대로 둔다.
- be jest models·live e2e의 간헐 실패는 dev 코드로도 재현돼 기존 flake로 판정했다.
- `live-banner`의 이슈 236 자리는 번호만 다는 것이 원칙이지만, 틀린 괄호 "(이미 실패했으니 빈 큐)"는 테스트된 실제 동작으로 바꿨다.
- 메모 재시도 타이머의 "같은 본문 두 번 PUT" 주석은 틀린 설명이라 지운 채로 둔다.
- be `capture_error` 덮어쓰기는 설계대로(stop이 브라우저 사유를 마지막에 쓴다)라 이슈로 올리지 않았다. `removeMeetingCaches`가 `saved-utterance-ids`를 남기는 것도 닿는 경로가 없어 올리지 않았다.
- `models/lib/actions.ts`에서 job 없이 `downloading`만 있는 행이 `cancel`인데 버튼이 없는 것은 결함이 아니다. embed·`llm_entry` 받기는 취소할 job이 없다.
- be `resolve-processing.spec`의 "언어만 덮어쓰면 `custom`" 단언은 fe 주석·테스트 PR인 #243에 넣지 않고, fe에 이유 주석을 되살렸다.

## 9. 남은 일

- #240: fe의 중·대 C, 동작 결함 후보(최근 본 회의 쓰기 실패, `?page=3oops`, 바이트 반올림 경계, 타임라인 열 어긋남, be `captureFailure` 상속 속성, `recorded_at` 타입), 죽은 코드, PR 3에서 더한 넷(요약 409 제목, `folderId | null`, `group-search-hits` 죽은 필터, `resolve-dialog` 닿지 않는 자기 제외).
- #236·#237·#238: 결함 수정.
- `verify:worklet`을 CI에 넣는 일(#240 코멘트).
- be `resolve-processing.spec`에 "언어만 덮어쓰면 `custom`·`preset_revision: null`" 단언을 더한다(#243 판정).
- 검사 없이 B로 남긴 6곳: `left-nav` 지워진 폴더 선택 해제, `meeting.tsx` 길이 대체, `lenses.ts` 완료 롤백, merge-dialog "ready/provisional만", share-button 데모 빌드, shared-links "disabled → 섹션 없음".
- 영구 테스트가 없는 코드 이전: `field-styles.ts`의 포커스·팝오버 클래스. `dropdown-menu.tsx`는 `POPOVER_SURFACE`를 쓰지 않고 클래스를 복사한다(#240 코멘트).
- `command-bar.test.tsx`의 문서 없는 "Phase 4 스펙 §6.9"(테스트 파일이라 범위 밖).
- #187의 나머지 범위: 소형 패키지(`cli/`, `share/`, `packages/`, `site/`).
