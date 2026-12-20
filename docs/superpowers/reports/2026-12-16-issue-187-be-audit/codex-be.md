# 이슈 #187 — be/src 주석 점검

기준 커밋 `51886327`의 `be/src` TypeScript 120개 파일을 훑었다. 주석은 지정한 방식으로 약 1,367줄이다. Python worker, FE, desktop, CLI, 공유 패키지와 관련 SQL도 대조했다.

**가장 주의할 부분은 라이브 녹음이다.** 이전 구현을 설명하는 주석이 현재의 데이터 무결성 규칙과 충돌한다. 시스템 오디오, 취소 UI, 모델 준비 상태에도 패키지 간 설명이 어긋난 곳이 있다.

파일은 수정하지 않았다. 아래 결함은 정적 코드 대조 결과이며 실행 재현과 Jest 실행은 하지 않았다.

## 1. 디렉터리별 집계

각 칸은 **블록 수 / 해당 주석 줄 근사**다. 혼합 블록은 해당 문장만 계산했다. C와 D⚠가 겹치는 경우 양쪽에 포함했다. SQL 문자열 내부의 `--` 주석은 별도 참고로만 다룬다.

| be/src 하위 | D⚠ | C |
|---|---:|---:|
| contracts | 5 / 8 | 5 / 8 |
| http | 1 / 1 | — |
| integrations | 3 / 3 | 1 / 2 |
| jobs | 1 / 1 | — |
| lenses | 4 / 6 | 1 / 3 |
| live | 12 / 21 | 2 / 3 |
| meetings | 6 / 7 | — |
| models | 1 / 1 | — |
| saved-utterances | — | 1 / 3 |
| search | 1 / 1 | — |
| shares | 5 / 7 | 1 / 3 |
| speakers | 1 / 4 | — |
| storage | 3 / 7 | 1 / 2 |
| summary | 1 / 1 | — |
| system | 6 / 12 | 1 / 1 |
| 나머지 | — | — |
| **합계** | **50 / 80** | **13 / 25** |

이하 별도 표기가 없는 경로는 `be/src/` 기준이다. `W/`는 `be/worker/damwha_worker/`, `F/`는 `fe/src/`다.

## 2. D⚠ — 낡거나 현재 동작과 다른 주석

### contracts · http · jobs

| 위치 | 주장과 실제 근거 |
|---|---|
| `contracts/job-payload.schema.ts:22` | Task 6 전까지 신규 enqueue도 v1. 현재 생성기는 `:224–228`의 v6이고 업로드도 `meetings/meetings.service.ts:146–149`에서 이를 사용한다. |
| `contracts/job-payload.schema.ts:187,191–192,316–318` | 세 블록 모두 시스템 오디오를 미래의 `mic` 구현으로 설명한다. 이미 `desktop/src/main.ts:1423–1427`에서 캡처하고 `F/features/meeting/lib/live-recorder.ts:626–645`에서 마이크와 혼합한다. 전송은 `browser`이며 `W/jobs.py:445–465`는 `mic`을 명시적으로 거절한다. |
| `contracts/model-catalog.ts:7` | `env.ts:9`의 Whisper enum 중복이라는 설명. 실제 `config/env.ts:34`는 두 모델만 허용하고 `packages/contracts/src/index.ts:31–39`는 여섯 모델이다. 같은 목록의 단순 중복으로 볼 수 없다. |
| `http/configure-http.ts:34` | `/api`, `/docs` 밖 GET은 전부 index.html. `:33–37`에서 정적 자산을 먼저 서빙하며 `/docs-json`도 제외한다. |
| `jobs/jobs.types.ts:41` | 시작 전 live job의 `committed_bytes`는 NULL. 현재 `live/live.service.ts:259–264`에서 enqueue와 같은 트랜잭션으로 0을 기록한다. NULL은 구버전 행에 해당한다. |

추가로 `jobs/jobs.repository.ts:236–237`의 SQL 주석은 `max_attempts=1`이 보통 재큐잉을 막는다고 설명한다. 실제 `:245,256`은 `interruptions`와 `type`만 판정한다. `W/db/queue.py:133–147`도 같다.

### integrations · lenses · summary

| 위치 | 주장과 실제 근거 |
|---|---|
| `integrations/clients.ts:46` | 설정 손상 등은 미등록으로 읽지 않는다. `:47`은 종료 코드 1과 빈 stdout만 검사하고 stderr는 검사하지 않는다. 실제 클라이언트가 같은 형태의 다른 오류를 내는지는 (?) |
| `integrations/clients.ts:70`, `integrations/errors.ts:9` | 교체 도중 add 실패 시 이전 등록을 반드시 전달한다. `clients.ts:69–71`은 정상 반환된 비정상 종료만 처리한다. `run-command.ts:39–46`의 reject는 이 경로를 건너뛴다. |
| `lenses/lens-extraction.service.ts:60` | 취소가 화면에 미노출. `F/pages/meeting.tsx:394,756`, `F/features/meeting/ui/insight-pane.tsx:486,741`에 취소 동작이 있다. |
| `summary/summary.service.ts:93` | 취소가 운영자 직접 호출 전용. `F/pages/meeting.tsx:395,755`, `F/features/meeting/ui/insight-pane.tsx:552,706`에서 호출한다. |
| `lenses/lenses.service.ts:154–155` | `dismissed(archived)`로 두 상태를 섞어 설명한다. `lens.types.ts:5`가 둘을 구별하며 `lenses.repository.ts:179,217`도 각각 다른 값을 쓴다. |
| `lenses/lenses.repository.ts:176–177` | 사용자용 `archive()`와 비교한다. 현재 사용자 경로는 `lenses.controller.ts:65–72`, `lenses.repository.ts:215–217`의 `dismiss()`다. |
| `lenses/lenses.service.ts:291–293` | `mergeAiExtraction`이 worker-facing 경계라고 설명한다. 실제 저장은 `W/db/lenses.py:153–166,218`에서 직접 한다. TS 메서드 호출은 `be/test/lenses.e2e-spec.ts:654,690,712,728`에서만 발견했다. Python에는 dismissed 재생성 방지까지 있다. |

### live — 우선 정리 권장

| 위치 | 주장과 실제 근거 |
|---|---|
| `live/live.module.ts:20` | `main.ts`에 `useBodyParser`가 있다. 현재 `main.ts:17`이 호출하는 `http/configure-http.ts:25`에 있다. |
| `live/live.repository.ts:103–104` | 첫 POST 전 브라우저 종료 시 `last_input_at=NULL`. 시작부터 `live.service.ts:263` → `live.repository.ts:83`에서 `now()`를 기록한다. NULL 분기는 구버전 방어다. |
| `live/live-orphan.service.ts:105–108` | 즉시 stop하면 running job을 0바이트로 봉인해 worker에게 맡긴다. 현재 `live.service.ts:383–397`은 worker 상태와 무관하게 회의와 job을 삭제한다. |
| `live/live-orphan.service.ts:165–166`, `live/live.service.ts:399–400,443,477` | failed는 reaper가 worker를 잃었다고 판정한 job이다. `W/jobs.py:362–367`, `W/db/live.py:14–30`에서 정상적으로 감지한 미리보기 처리 실패도 같은 상태를 만든다. |
| `live/live.service.ts:294` | `missing_chunk`면 FE가 항상 빈 stop을 재시도한다. `F/features/meeting/lib/live-recorder.ts:940–959`는 서버 경계가 더 앞선 경우에만 재시도한다. |
| `live/live.service.ts:330–331` | 이후 모든 409는 값으로 반환한다. `:355–356`은 예외를 던져 롤백한다. 바로 아래 주석과도 충돌한다. |
| `live/live.service.ts:402` | finalize 가드가 거절할 때 이미 봉인이 커밋됐다. 이 시점은 `:404–417`의 트랜잭션 내부이며 커밋 이후 처리는 `:423`부터다. |
| `live/live.service.ts:453–454` | 스위퍼가 아직 파일 크기로 봉인 길이를 유도한다. 현재 `live-orphan.service.ts:104,147–155`는 `sealed_bytes` 또는 `committed_bytes`를 읽고 파일을 그 경계에 맞춘다. |
| `live/live.service.ts:477–478` | `jobs.complete`가 기존 error를 지운다. `jobs/jobs.repository.ts:66–69`는 status, progress, updated_at만 바꾼다. |
| `live/live.service.ts:584` | stop은 봉인만 하고 worker가 마무리한다. `:398–411,465–492`에서 queued·failed는 API가 즉시 마무리한다. |

### meetings · models · search

| 위치 | 주장과 실제 근거 |
|---|---|
| `meetings/meetings.service.ts:93` | MIME·확장자·크기를 검증한다. `:103–105`는 MIME만 검사하고 `storage/upload-options.ts:34`가 크기를 제한한다. `storage/storage.service.ts:17–22`는 확장자를 정제하지만 허용 목록 검증은 없다. |
| `meetings/meetings.service.ts:203–204` | `recorded_at`은 datetime이어야 한다. `:217`, `common/iso8601.ts:20,33–39`는 날짜만 있는 값도 허용한다. |
| `meetings/meetings.service.ts:257` | 쿼리가 하나라도 있으면 페이지 응답. `meetings.controller.ts:83–85`는 `limit`, `cursor`만 판정한다. |
| `meetings/meetings.repository.ts:311` | 다음 메서드가 버전 증가와 상태 초기화를 한다. `:312–315`는 행 잠금만 한다. 실제 변경은 `:364–367`이다. |
| `meetings/meetings.repository.ts:339` | worker의 `get_stop_requested`를 참조한다. 현재 이름은 `W/db/live.py:52–78`의 `get_live_input_state`다. |
| `meetings/meeting-stages.ts:24` | 완료 후 후속 행이 없으면 앞으로도 생기지 않는다. 자동 생성에만 맞는 설명이다. `lenses/lens-extraction.service.ts:41–54`, `summary/summary.service.ts:73–87`에서 나중에 수동 생성할 수 있다. `cli/src/wait.ts:26–27`의 skipped 종결은 타당하다. |
| `models/models.service.ts:198` | attempts>0인 queued는 반드시 TRANSIENT 재시도다. `jobs/jobs.repository.ts:144–145,241–245`, `W/db/queue.py:133–138`의 중단 회수도 해당 상태를 만든다. |
| `search/search.repository.ts:27` | 공유 필터가 파라미터 5개를 소비한다. `:29,32–42,57`에는 folderIds까지 6개다. |

### shares · speakers · storage

| 위치 | 주장과 실제 근거 |
|---|---|
| `shares/share-enabled.ts:6` | 앱에서만 공유가 켜진다. `:8–9`는 loopback과 비데모만 검사한다. `config/env.ts:21,77` 기본값으로 독립 API도 활성화된다. |
| `shares/shares.repository.ts:104` | 로컬 키를 지우면 링크가 죽는다. `shares.service.ts:283–292`에서 원격 철회가 실패할 수 있고 `share/src/app.ts:149–153`은 원격 객체가 남아 있으면 계속 제공한다. |
| `shares/share-snapshot.ts:6` | 내부 ID는 `speaker_key`만 담는다. `:16,64,95`에 `assignee_speaker_id`도 있다. 외부 페이로드에서는 `share-payload.ts:65`가 ref로 변환한다. |
| `shares/share-client.ts:73–74`, `shares/shares.service.ts:157–158` | 교체 응답 시 기존 링크가 항상 막힌다고 단정한다. `share/src/app.ts:70–71,95–97,145`는 `replaced:false`도 반환한다. BE도 `shares.service.ts:189–190`에서 이 경우를 별도 처리한다. |
| `speakers/speakers.repository.ts:73–76` | `db.py`의 GC를 참조하며 구버전 발화가 남은 화자가 다음 persist에서 정리된다고 설명한다. 실제 `W/db/meetings.py:204–208`과 `speakers.repository.ts:83–86` 모두 옛 발화도 참조로 인정한다. |
| `storage/disk-full.filter.ts:19–20` | `app.module.ts`에 APP_FILTER가 없다. 현재 `app.module.ts:61–63`에서 이 필터를 직접 등록한다. |
| `storage/live-audio.service.ts:121–123` | 크기 불일치도 재처리 시 복구된다는 설명. `W/audio/wav_writer.py:86–104`는 실제 파일 크기를 기준으로 제한적으로 수정한다. 유실된 PCM 복구나 DB 봉인 길이 검증은 하지 않는다. |
| `storage/upload-options.ts:8–9` | 이미 정상 디코딩된 이름은 그대로 둔다. `:12`에서 모든 입력을 latin1 바이트로 바꾼다. 변환 결과가 유효한 UTF-8이면 원문과 달라도 반환된다. |

### system

| 위치 | 주장과 실제 근거 |
|---|---|
| `system/capabilities.service.ts:11` | worker 재시작이 새로고침 한 번에 반영된다. `:12,38–40`은 30초 동안 이전 값을 반환한다. |
| `system/capabilities.service.ts:19–20`, `system/capabilities.ts:98–99` | worker 보고는 항상 MPS 실측값이며 Rosetta를 걸러낸다. `W/capabilities.py:78–92,115–124`는 별도 프로세스 측정 실패 시 아키텍처 추정으로 돌아간다. |
| `system/capabilities.ts:55–57` | compose가 호스트 Mac 사양을 env로 전달한다. 현재 `deploy/demo/docker-compose.yml:25–38`에는 해당 주입이 없다. `desktop/src/config/config.ts:310–337`도 다른 방식으로 실행 환경을 구성한다. |
| `system/model-readiness.ts:8–9` | desktop의 `services/model-readiness.ts`가 psql로 직접 읽는다. 실제 SQL은 `desktop/src/main.ts:1182`, 파서는 `desktop/src/services/model-readiness.ts:81`이다. |
| `system/model-readiness.ts:21–22` | 진행 갱신은 bytes와 state만 싣는 부분 merge다. `W/models/downloads.py:227–233`은 attempt·started_at도 넣으며 `W/db/core.py:123,139–152`는 기본값을 채워 엔트리 전체를 교체한다. |

## 3. C — 우회 정당화 및 유예

| 위치 | 무엇 | 처리안 | 난이도 |
|---|---|---|---|
| `contracts/job-payload.schema.ts:22` | Task 6까지라는 만료된 유예 | v1 읽기 호환 목적만 남김 | 소 |
| 같은 파일 `:187,191–192,316–318` | 미래 시스템 오디오용 `mic` 자리 세 곳 | 현재 browser 혼합 경로로 설명 통일. legacy wire 제거 여부는 별도 이슈 | 중 |
| `contracts/model-catalog.ts:7` | enum 중복은 건드리지 않는다는 선언 | env 허용 범위가 의도된 부분집합인지 결정하고 계약 검사 추가 | 소 |
| `integrations/cli-link.ts:69–70` | 재검사와 rename 사이 경합을 의도된 한계로 수용 | 파일 소유권 보장 수준을 별도 이슈로 분리. 삭제 경합도 함께 검토 | 대 |
| `lenses/lens.types.ts:40–42` | 정렬 변경 위험 때문에 도달 불가능한 fallback 유지 | 정렬·커서 회귀 테스트 후 SQL 단순화 | 중 |
| `saved-utterances/saved-utterances.types.ts:14–16` | 동일한 recorded_at fallback 유예 | 위 작업과 함께 처리 | 중 |
| `live/live-orphan.service.ts:11–12` (?) | 90초를 90회 연속 실패로 정당화 | 실제 경과시간 기준 명시. FE 재시도 지연과 요청 시간 포함 경계 테스트 | 소 |
| `live/live.service.ts:294` (?) | 누락 청크를 빈 stop 재시도로 마무리 | 미전송 오디오 폐기 조건과 실패 표시를 FE·BE 통합 테스트로 고정 | 중 |
| `shares/shares.repository.ts:138–140` | cron 경계 누락을 30초 여유로 보정 | 다음 실행 가능 시각을 명시하거나 허용 오차를 정책으로 고정하고 시계 테스트 | 중 |
| `storage/disk-full.filter.ts:57–58` | readonly 필드를 이중 캐스트로 우회 | `:69`의 강제 대입을 제거할 수 있도록 기본 예외 처리 위임 구조 분리 | 중 |
| `system/capabilities.service.ts:11` (?) | 30초 캐시를 새로고침 반영 근거로 설명 | TTL 만료·worker 교체 테스트와 일치하도록 보장 범위 정리 | 소 |

`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `as any`, 명시적인 TODO·FIXME는 해당 TS 범위 검색에서 발견하지 못했다. 플랫폼 제약을 설명하는 정상적인 타임아웃과 임시 파일 사용 자체는 C로 세지 않았다.

## 4. 곁가지 — 실제 동작 결함 후보

### 높음

**① 오프라인 공유 철회 후 회의 삭제 시 대기 사실 누락**

공유 생성 → 오프라인 전환 → 공유 중지로 `revoke_pending` → 회의 삭제.

`meetings/meetings.service.ts:245–252`는 `markActiveRevokePending`의 반환 행만 처리한다. `shares/shares.repository.ts:107–108`은 active만 선택하므로 기존 pending은 빠진다. `shares.service.ts:239`가 `share_revoke:'none'`을 반환하고 `F/features/meeting/ui/transcript-pane.tsx:257`의 경고도 사라진다.

원격 링크는 여전히 살아 있을 수 있다. 스위퍼의 후속 철회는 별개로 남는다.

**② 연동 교체 실패 시 기존 등록 복구 정보 유실**

`replace:true` → 기존 등록 remove 성공 → add가 시간 초과 또는 실행 실패로 reject.

`integrations/clients.ts:66–71`에서 이전 명령 전달을 건너뛴다. `run-command.ts:39–46`, `integrations.controller.ts:15–18`이 근거다. `F/features/integrations/ui/integrations-section.tsx:60–65`도 previous가 있어야 복구 안내를 표시한다.

**③ (?) 처리 취소 API가 라이브 녹음도 종료할 수 있음**

녹음 중 `POST /meetings/:id/cancel` 호출. `meetings.controller.ts:194`는 process_meeting 취소로 설명하지만 `meetings.service.ts:385–391`은 job type을 검사하지 않는다. `live/live.service.ts:259–264`에서 current job은 live_session이다.

따라서 meeting이 failed가 되고 이후 append는 `live.service.ts:524–525`에서 거절된다. 의도적인 라이브 취소 지원인지 확인이 필요하다.

### 중간

**④ 재처리 중 이전 요약이 목록에 노출**

요약 완료 → 재처리 → 새 요약 생성 전 목록 조회.

`meetings/meetings.repository.ts:85–87`의 preview_summary에는 버전 조건이 없다. `:366`은 버전만 올리고 `summary/summary.repository.ts:17`의 상세 조회는 이전 요약을 숨긴다. `F/features/meeting/ui/meeting-card.tsx:104–106,175–182`는 이전 요약을 표시할 수 있다.

**⑤ (?) 구버전 발화가 화자 미리듣기에 선택됨**

재처리 후 이전 발화가 현재 발화보다 길면 `speakers/speakers.repository.ts:31–36`에서 이전 구간이 선택된다. `W/db/meetings.py:96,170–190`은 클러스터를 교체하면서 발화를 버전별로 유지한다. `F/features/speaker/api/speakers.ts:39`가 이 좌표를 사용한다.

**⑥ 식별 임계값 역전 설정이 worker까지 전달됨**

`IDENTIFY_THRESHOLD=0.5`, `IDENTIFY_SUGGEST_THRESHOLD=0.6`으로 실행하면 `config/env.ts:52–53`이 각각 허용한다. `contracts/job-payload.schema.ts:225–253`은 생성 결과를 재검증하지 않고 `jobs/jobs.repository.ts:16–18`이 저장한다. `W/contracts.py:189–191,578`에서 거절된다.

**⑦ (?) 전사 페이지 조회 중 재처리하면 next_offset이 전진하지 않음**

COUNT 직후 재처리로 버전이 변경되면 `meetings/meetings.repository.ts:223–236`의 두 쿼리가 서로 다른 버전을 볼 수 있다. 이전 total은 양수이고 새 rows가 비면 `meetings.service.ts:292–297`에서 요청 offset을 그대로 돌려준다. `cli/src/mcp/tools.ts:255,265–270`의 페이지 순회 계약과 충돌한다.

**⑧ (?) 미리보기 처리 실패가 worker 유실로 오안내됨**

`W/db/live.py:14–30`의 실제 미리보기 실패 뒤 stop하면 `live/live.service.ts:476–484`는 사유를 구분하지 않고 `preview_worker_lost`를 기록한다. FE는 `F/features/meeting/ui/live-banner.tsx:273`에서 이 코드로 사용자 안내를 고른다.

**⑨ (?) WAV 헤더 부분 쓰기 검증 누락**

`storage/live-audio.service.ts:46,128`의 헤더 쓰기는 `bytesWritten`을 검사하지 않는다. PCM 쓰기 `:108–109`와 다르다. 짧은 쓰기가 발생하면 `W/audio/wav_writer.py:86–95`의 복구 조건도 충족하지 못할 수 있다.

---

## 5. 우선순위 제안

1. **별도 결함 이슈** — 공유 철회 상태 누락, 연동 복구 정보 유실, 라이브 취소 범위.
2. **주석 정리 우선** — live의 봉인·실패·0바이트 처리, 시스템 오디오, 취소 UI.
3. **계약 검사 후보** — Whisper env 허용 목록과 공유 카탈로그 관계, 식별 임계값 순서, Python의 실제 렌즈 병합 정책과 TS 테스트용 구현의 일치 여부.

특히 마지막 렌즈 병합은 TS 테스트가 통과해도 실제 Python 저장 정책과 달라질 수 있다. 공통 입력·기대 결과 fixture를 양쪽에서 검증하는 편이 주석 유지보다 효과적이다.