# 이슈 #187 — `fe/src` 주석 점검

**기준 커밋 `0b21d906` · D⚠ 65블록 · C 12블록**

대상 확장자와 제외 조건을 적용한 190개 파일에서 주석을 추출했다. 의심되는 주장은 FE 호출처와 BE·worker·desktop·공유 패키지 및 관련 설계 문서에 대조했다. 파일 수정, 테스트, 빌드는 하지 않았다.

집계 단위는 연속된 주석 블록이다. 한 블록에 문제가 여러 개 있어도 한 번만 세었다. 요청대로 완료된 작업·Phase 표기도 D⚠에 포함했다. 다만 모든 주석의 모든 문장을 독립적으로 검증한 것은 아니므로 아래 수치는 확인된 발견 수다.

## 1. 디렉터리별 집계

| `fe/src/` 기준 | D⚠ | C |
|---|---:|---:|
| `app/` | 3 | 0 |
| `features/demo/` | 7 | 1 |
| `features/lens/` | 1 | 0 |
| `features/meeting/api/` | 10 | 6 |
| `features/meeting/lib/` | 10 | 0 |
| `features/meeting/model/` | 3 | 0 |
| `features/meeting/ui/` | 8 | 0 |
| `features/models/` | 8 | 0 |
| `features/settings/` | 5 | 1 |
| `pages/` | 5 | 3 |
| `shared/api/` | 5 | 1 |
| 그 외 디렉터리·루트 CSS | 0 | 0 |
| **합계** | **65** | **12** |

## 2. D⚠ 낡은 주석

이하 FE 경로는 `fe/src/` 기준이며, 같은 디렉터리 안의 근거는 파일명만 적었다. `W/`는 `be/worker/damwha_worker/`다.

### `app/` — 3

| 위치 | 주장 → 실제 |
|---|---|
| `app-shell.tsx:106` | Phase 4 §6.9 표기. 현재 검색 안내 조건과 문구는 같은 파일 279행, `features/settings/lib/model-readiness.ts:57-68`. |
| `app-shell.tsx:122` | 팔레트 진입점이 레일 검색 필드 하나 → 키보드 단축키도 직접 연다. 110-124행. |
| `app-shell.tsx:151` | 제목 검색에는 태그·폴더만 적용 → 화자나 날짜 필터가 있으면 제목 그룹 자체를 만들지 않는다. 165-175행. |

### `features/demo/` — 7

| 위치 | 주장 → 실제 |
|---|---|
| `api/demo-tour-interceptor.ts:25` | 서버 페이지가 20건 → 기본값만 20건이다. 요약 카드는 2건 요청. `features/lens/api/lenses.ts:45,56-62`, `be/src/lenses/lenses.service.ts:19,387-390`. |
| `lib/tour-runner.ts:26` | 타깃을 일괄 3초 기다린다 → 러너는 즉시 DOM을 검사한다. 개별 prepare에 5초·15초 대기도 있다. `tour-runner.ts:119-126`, `tour-steps.ts:105,146`. |
| `lib/tour-runner.ts:156` | 재시작하면 투어 회의를 다시 숨긴다 → `lens-overview`·검색 캐시는 빠진다. 157-160행, `features/lens/api/lenses.ts:54`, `features/meeting/api/search.ts:77`. |
| `lib/tour-runner.ts:195` | 마지막 단계 넘김도 `onDestroyStarted`로 온다 → 별도 `onDoneClick`에서 직접 종료·이동한다. 190-197행. |
| `lib/tour-steps.ts:100` | 취소를 누르면 진짜 POST가 나간다 → 데모 인터셉터가 서버 전송 전에 거절한다. `shared/api/demo-read-only.ts:30-37`. |
| `model/upload-simulation.ts:21` | 워커 진행률 그대로, 단계당 최소 2.5초 → embed는 22~24초로 2초이며 실제 색인 job의 embed 시작은 20%다. 35-38행, `W/pipeline/index_meeting.py:30`. |
| `model/upload-simulation.ts:55` | 단계 내부 진행률이 변하는 예외는 STT뿐 → 실제 align도 90→95로 갱신한다. `W/pipeline/process_meeting.py:175-190`. |

### `features/lens/` — 1

- `model/meta.ts:4` — 작업 4에서 topic 탭을 추가한다는 계획이 남았다. 현재 세 종류는 5-11행에 고정돼 있고 주제는 `features/meeting/ui/insight-pane.tsx:362-372,744`의 요약 영역이다.

### `features/meeting/api/` — 10

| 위치 | 주장 → 실제 |
|---|---|
| `live.ts:42` | 회의에 딸린 캐시를 전부 지운다 → 47-54행에 `saved-utterance-ids`가 없다. `features/saved-utterance/api/saved-utterances.ts:23-30`. |
| `live.ts:184` | 청크 요청만 인터셉터를 우회하고 오류 본문은 버린다 → stop도 409를 허용하며, 공통 오류 객체도 본문을 보존한다. 205,243행, `shared/api/client.ts:118-120`. |
| `meetings.ts:265` | 재색인 JSDoc이 취소 함수 위에 남았다. 실제 재색인은 291-299행, 취소는 267행. |
| `meetings.ts:376` | 409는 다른 모델로 요약 중인 경우 → 회의가 done이 아니어도 409다. `be/src/summary/summary.service.ts:50-63`. |
| `meetings.ts:391` | 렌즈에 별도 상태 신호가 없어 요약 갱신에 의존 → `lenses.ts:35-56`에 done 전환 감지와 extraction 상태 폴링이 있다. BE도 `meeting-stages.ts:41-47`에서 lens 상태를 제공한다. |
| `types.ts:228` | 전체 status 응답 JSDoc이 `SearchIndexStatus` 앞에 있다. 실제 전체 응답은 265행. |
| `types.ts:237` | 요약 생성 상태가 search_index와 같은 모양 → 전자는 model, 후자는 updated_at을 갖는다. 230-244행, `be/src/meetings/meetings.service.ts:316-318`. |
| `types.ts:248` | Phase 6b-3 표기 잔존. 현재 계산 근거는 `W/db/queue.py:86-88`. |
| `types.ts:261` | skipped면 앞으로도 후속 행이 생기지 않는다 → 미룬 작업은 수동으로 만들 수 있다. `be/src/meetings/meeting-stages.ts:30-38`, `meetings.ts:356-365`. |
| `types.ts:357` | 라이브 시작이 업로드와 같은 필드 → audio·recorded_at은 없고 defer 값도 boolean이다. 358-366행, `meetings.ts:110-125`. |

### `features/meeting/lib/` — 10

| 위치 | 주장 → 실제 |
|---|---|
| `desktop-bridge.ts:106` | Phase 1 참조가 남았다. 현재 호출 계약은 110-169행과 `desktop/src/windows/recording-bridge.ts:153-164`. |
| `export-transcript.ts:7` | 병합 블록 최대 400자 → 붙이기 전 길이만 검사하므로 601자도 가능하다. `../api/mappers.ts:178-184`, `mappers.test.ts:805-806`. |
| `export-transcript.ts:24` | 10시간을 넘으면 시간 자릿수가 늘어난다 → 최소 두 자리이므로 100시간부터다. 22,29행. |
| `live-recorder.ts:21` | 권한 프롬프트에는 의도적으로 제한이 없다 → 시작 시 getUserMedia는 30초 제한이다. 40,376-386행. ACK 자체의 5초와 구분해야 한다. |
| `live-recorder.ts:539` | 장치 전환 공백은 capture_gap으로 남는다 → 2초 초과만 기록하고 기존 원인이 있으면 보존한다. `be/src/live/live.service.ts:23,360-362,538-540`. |
| `live-recorder.ts:816` | release 첫 문장이 트랙 정지 → 타이머·시스템 감시 정리와 선택적 flush를 거쳐 정지한다. 978-1012행. |
| `live-session.ts:23` | postStop 계약이 `Promise<void>` → `Promise<PostResult>`다. `live-recorder.ts:336-345`, `../api/live.ts:246-248`. |
| `live-session.ts:154` | 살아 있는 녹음만 새 시작을 막고 clear 호출처는 회의 화면뿐 → 시작 예약·준비 중 캡처도 막으며 오류 화면도 정리한다. 417-420행, `app/route-error.tsx:63`. |
| `live-session.ts:332` | 첫 await 이전에 반드시 예약 → 미확인 stop이 있으면 243-244행에서 먼저 await한다. 실제 상위 예약은 417-431행이다. |
| `pcm-convert.ts:5` | 서버가 파일 크기로 다음 오프셋을 안다 → 기준은 DB의 `job.committed_bytes`다. `be/src/live/live.service.ts:482-490,519-532`. |

### `features/meeting/model/` — 3

- `data.ts:4` — 전역 대시보드의 메타데이터 출처라고 하지만 `features/lens/ui/lens-dashboard.tsx:5,98-100`은 자체 `model/meta`를 쓴다. 이 파일의 소비자는 `../ui/insight-pane.tsx:25,254`.
- `types.ts:2` — W1–W4 작업자용 고정 계약과 변경 금지 지시가 남았다. 현재 계약에는 이후 추가된 폴더·태그·캡처 이력도 들어 있다. 125-155,171-188행.
- `types.ts:51` — `transcribe_failed` 카드가 sources 하나로 온다 → 매퍼가 해당 행을 건너뛰고 `ok` 카드만 만든다. `../api/mappers.ts:172-174,193`.

### `features/meeting/ui/` — 8

| 위치 | 주장 → 실제 |
|---|---|
| `left-nav.tsx:31` | 하단에 profile이 있다 → 현재는 데모 투어 버튼과 ThemeMenu다. 346-354행. |
| `live-banner.tsx:11` | 워커가 첫 샘플 시각을 recorded_at에 기록 → 첫 청크를 받은 API가 DB의 now()로 기록한다. `be/src/live/live.service.ts:536`, `be/src/meetings/meetings.repository.ts:346`. |
| `live-banner.tsx:18` | 워커 사망을 90~120초 안에 감지 → 마지막 박동에서 90초 초과다. 30초 주기라 사망 시점 기준 정상 관측 범위는 대략 60~90초에 폴링 지연이 더해진다. 29,36-46행, `W/config.py:76`. |
| `live-banner.tsx:54` | stage null이면 아직 claim 전 → claim과 capture stage 설정은 별도 작업이다. `W/db/queue.py:13-20`, `W/pipeline/live_session.py:140`. |
| `live-banner.tsx:59` | stop은 플래그만 찍으므로 워커 없이는 무효 → 비실행 job은 API가 직접 finalize한다. `be/src/live/live.service.ts:386-403`. |
| `live-banner.tsx:81` | 실패 시 서버에 그때까지 녹음이 있다 → 미전송 큐와 자투리는 아직 로컬에 있을 수 있다. `../lib/live-recorder.ts:714-722,908-923`. |
| `live-banner.tsx:119` | 실패하면 이미 빈 큐 → 실패 후 큐를 남기며 마지막 연속 경계까지만 봉인한다. `../lib/live-recorder.ts:908-916`. |
| `live-banner.tsx:250` | 서버 사유 열거에 `preview_worker_lost`가 빠졌다. 실제 문구는 273행, 생성은 `be/src/live/live.service.ts:467`. |

### `features/models/` — 8

완료된 D2 단계·최종 리뷰 표기가 다음 여덟 블록에 남았다. 기능 설명 자체가 틀렸다는 뜻은 아니다.

- `api/types.ts:10,36,45` — job 및 남은 용량 계약.
- `lib/rows.ts:29,61,85,102,108` — 진행 중 job 판정·표시·요약 행 계약.

현행 근거는 `lib/actions.ts:9-17`, `lib/rows.ts:30,64-65,115`. D2가 구현 단계명이라는 근거는 `docs/superpowers/specs/2026-09-25-model-download-management-design.md:20,51-53`.

### `features/settings/` — 5

- `api/settings.ts:20` — Phase 4 표기와 다운로드 중에만 폴링한다는 설명. `watch`도 폴링을 켠다. 29-43행, `pages/meeting.tsx:112-114`.
- `api/types.ts:7` — 공유 enum 네 개 → 현재 여섯 개다. 12-27행, `packages/contracts/src/index.ts:23-61,95-96`.
- `api/types.ts:41` — Phase 4 표기와 worker·embed만 쓴다는 설명. `llm_entry`도 진행 훅을 설치한다. `W/llm_entry.py:57`, `desktop/src/services/model-readiness.ts:5`.
- `lib/model-readiness.ts:4` — Phase 4 표기 잔존. 현행 판정은 18-44행.
- `lib/presets.ts:15` — 프리셋 이름만 저장 요청에 보낸다 → 전사 언어와 요약 언어도 보낸다. `ui/processing-settings-form.tsx:310-312`.

### `pages/meeting.tsx` — 5

| 행 | 주장 → 실제 |
|---|---|
| 120 | Phase 5와 30·90·210·450초 백오프 → 이 수치는 누적 시도 시각이다. 개별 대기는 30·60·120·240초. `W/db/queue.py:77,88`. |
| 196 | Phase 6b-3 표기 잔존. 현재 우선순위는 129,196-200행. |
| 242 | Phase 4·P4-C6 표기 잔존. 현재 다운로드 표시는 244-246행. |
| 430 | stop은 봉인만 하고 워커가 마무리 → 폐기·API 직접 완료도 있다. `be/src/live/live.service.ts:373-403`. |
| 481 | orphan sweep이 90초 안에 정상 finalize → 90초는 만료 기준이고 스캔은 30초마다다. 0바이트·실행 상태에 따라 결과도 다르다. `be/src/live/live-orphan.service.ts:13,34,102-106,159-163`. |

### `shared/api/` — 5

- `api-base.ts:121` — 30초 안에 실패 반환을 보장한다고 하지만 요청 완료 후에만 기한을 검사한다. 123-128,193-196행.
- `client.ts:39` — Task 9와 “이 파일에 있는 formatBytes”가 남았다. 실제 위치는 `features/meeting/ui/new-meeting-dialog.tsx:153`.
- `client.ts:55` — `shell-hints.ts:78`은 옛 줄 번호다. `desktop/src/windows/shell-hints.ts:70`.
- `client.ts:124`, `demo-read-only.ts:19` — GET 외 전부 차단한다는 두 블록. HEAD·OPTIONS·POST /search도 허용한다. `demo-read-only.ts:7-15`, `be/src/common/demo-read-only.guard.ts:18-19`.

## 3. C 우회 정당화

| 위치 | 우회하는 것 | 처리안 | 난이도 |
|---|---|---|---|
| `features/demo/lib/tour-steps.ts:204` | 검색 완료를 debounce + 150ms로 추정 | 해당 질의의 결과·빈 상태·오류를 기다린다. | 중 |
| `features/meeting/api/types.ts:76` | 옛 픽스처 때문에 capture_error 선택화 | 필수 nullable로 바꾸고 픽스처 보완 | 소 |
| 같은 파일 `:88` | NOT NULL folder_id 선택화 | 픽스처 기본 폴더 제공 | 소 |
| 같은 파일 `:93` | 다른 응답·픽스처 때문에 목록 집계 선택화 | 목록 전용 타입 분리 | 중 |
| 같은 파일 `:199` | tag_suggestions 픽스처 호환 | 빈 배열 기본값으로 픽스처 갱신 | 소 |
| 같은 파일 `:220` | is_me 픽스처 호환 | 기본 false 제공, 필수화 | 소 |
| `features/meeting/api/meetings.ts:396` | 렌즈 상태가 없던 때의 요약 동기화 편승 | 독립 렌즈 훅의 전환·폴링 검증 후 중복 무효화 제거 | 중 |
| `features/settings/ui/override-section.tsx:47` | prop 동기화를 이유로 lint 해제 | reset 경계를 명시하거나 렌더 중 이전 값 비교 | 소 |
| `pages/meeting.tsx:380` | 오디오 초기화를 이유로 lint 해제 | 상태별 오디오 컴포넌트와 상태 수명 일치 | 중 |
| 같은 파일 `:453` | 구독 상태 초기화 lint 해제 | 외부 저장소 구독 또는 상태 파생 | 중 |
| 같은 파일 `:570` | seek 동기화를 이유로 lint 해제 | 미디어 이벤트와 표시 상태 갱신 경로 통합 | 중 |
| `shared/api/api-base.ts:155` | 감독자의 늦은 장애 감지를 동일 응답 두 번으로 추정 | 감독자의 준비 상태·세대 신호로 판정 | 대 |

마지막 항목은 현행 설계에 명시된 휴리스틱이므로 제거하려면 데스크톱 계약 변경이 필요하다.

Radix 포커스 반환 대기, Worklet 번들 방식, 장치 변경 대응, ACK 상한, 정상적인 서버 상태 폴링은 라이브러리 제약이나 명시된 장애 복구 계약으로 판단해 C에서 제외했다.

## 4. 곁가지 — 동작 결함

### 확정 — 정적 코드 경로로 확인

**① 캡처 실패 후 마무리 중 워커가 죽으면 취소 버튼이 사라진다.**

1. 장치 복구 실패 등으로 `recorderStatus.failed`가 설정된다.
2. 종료 요청이 봉인에 성공하고 워커가 마무리하기 전에 멈춘다.
3. heartbeat가 stale이어도 실패 분기가 먼저 반환한다. 종료 버튼은 disabled이고 녹음 취소 버튼에 도달하지 못한다.

근거는 `features/meeting/ui/live-banner.tsx:111-122,143-153`, `pages/meeting.tsx:451-467,765-776`. `fe/CLAUDE.md:88-90`의 마무리 중 취소 접근성 요구와 충돌한다.

**② 데모 렌즈 요약 건수에 숨긴 회의가 포함될 수 있다.**

투어 회의의 렌즈 항목이 첫 두 건 밖에 있는 상태에서 업로드 전에 목록을 연다. 서버 total은 전체를 세지만 인터셉터는 현재 페이지에서 제거한 수만 뺀다.

근거는 `features/demo/api/demo-tour-interceptor.ts:58-77`, `features/lens/api/lenses.ts:45,56-62`, `features/lens/ui/lens-overview.tsx:41-64`, `be/src/lenses/lenses.service.ts:139-146`. 숨김 요구는 `docs/superpowers/specs/2026-09-04-demo-guided-tour-design.md:164`, 요약 건수 계약은 `fe/docs/feature-notes.md:15`.

**③ 데모 재시작 직후 이전 투어 회의가 다시 보일 수 있다.**

업로드 완료 후 렌즈 요약이나 검색 결과를 캐시하고 60초 안에 투어를 재시작한다. uploaded는 false가 되지만 해당 키를 무효화하지 않아 기존 결과가 재사용된다.

근거는 `features/demo/lib/tour-runner.ts:154-160`, `features/demo/ui/tour-launch-button.tsx:20`, `features/demo/model/upload-simulation.ts:93-99`, `shared/api/query-client.ts:7`, `pages/meeting-list.tsx:245`. 투어 설계 §4.5의 재시작 숨김 요구와 충돌한다.

**④ 데스크톱 최초 연결 30초 상한이 엄밀히 지켜지지 않는다.**

기한 직전 시작한 `__api` 요청이 3초 가까이 걸리면 30초를 넘긴 성공도 인정하고 오류 표시가 늦어진다.

근거는 `shared/api/api-base.ts:121-128,193-196`, `main.tsx:24-38`, `docs/superpowers/specs/2026-11-30-issue-122-stable-ui-origin-design.md:85`.

### (?) 추가 확인 필요

- **요약 생성 409 오안내** — 상세를 열어둔 사이 다른 창에서 재처리를 시작하고 기존 화면에서 요약을 요청하면, 상태 충돌도 다른 모델 진행 중으로 표시될 수 있다. `features/meeting/api/meetings.ts:376-382`, `be/src/summary/summary.service.ts:50-63`. 해당 경쟁 상황의 UX 설계까지 확인하지 못했다.
- **삭제 후 저장 발언 ID 캐시 잔존** — 저장한 발언이 있는 회의를 삭제해도 해당 ID 집합이 남는다. `features/meeting/api/live.ts:47-54`, `features/meeting/ui/transcript-pane.tsx:337`, `features/saved-utterance/api/saved-utterances.ts:25`. 실제 사용자에게 잘못 표시되는 경로는 미확인이다.

400자 병합 초과는 `fe/docs/superpowers/specs/2026-07-13-merge-block-display-cap-design.md:28-32`와 기존 테스트가 허용하므로 동작 결함에서 제외했다.

## 5. B 후보 — 패키지 간 계약

검색한 구조 테스트에서 직접 대조를 찾지 못한 후보들이다.

| 계약 | 대조 대상 |
|---|---|
| PCM 샘플레이트·프레임 크기 | `features/meeting/lib/pcm-convert.ts:2-3` ↔ `W/audio/source.py:20-21` |
| 데스크톱 녹음 스냅숏 필드·종결 문자열 | `features/meeting/lib/live-session.ts:80-94` ↔ `desktop/src/app/meeting-detection.ts:41-53` |
| 데모 단계명·진행률 | `features/demo/model/upload-simulation.ts:28-38` ↔ `W/pipeline/process_meeting.py:85-223`, `index_meeting.py:30` |
| 브리지 메서드 문자열 | `features/meeting/lib/desktop-bridge.ts:110-169` ↔ `desktop/src/app/detection-host.ts:20`, `desktop/src/windows/recording-bridge.ts:153-164` |
| 데모 허용 요청 집합 | `shared/api/demo-read-only.ts:7-15` ↔ `be/src/common/demo-read-only.guard.ts:18-19` |

청크 크기·캡처 오류 코드·heartbeat·모델 정체 시간·embed writer·종료 시간 예산은 기존 `be/test/structure.spec.ts`, `be/worker/tests/test_structure.py`, `desktop/tests/contracts/peers.test.ts`에 대조가 있어 제외했다.

**우선순위는 녹음 종료 불변식 → 데모 캐시·집계 → 잘못된 런타임 설명 → 완료된 작업 표기 정리 순을 권한다.** 특히 `live-banner.tsx`와 `live-session.ts`는 다음 에이전트가 그대로 따를 경우 이미 해결한 녹음 안정성 문제를 다시 만들 위험이 크다.