## be/src 점검 보고

기준 커밋 `51886327`, 테스트 제외. 파일 120개 · 10,175줄 · 주석 1,367줄(**13%**).
서브에이전트 2개(디렉터리 분할)로 전 분류를 매기고, codex(gpt-6.3-astra)로 be/src 전체를 D⚠·C·결함만 따로 훑었다. 개수는 근사다.

### 분류별 개수 (서브에이전트 기준, 블록)

| 분류 | 블록 | 처리 |
| --- | ---: | --- |
| A 코드 반복 | 90 | 삭제 |
| B 강제 가능(미강제) | 32 | 검사 추가 후 삭제 |
| B✓ 이미 테스트가 강제 | 135 | 규칙 문장만 삭제, 섞인 "왜"는 남김 |
| C 우회 정당화 | 20 | 아래 표 |
| D 표현 불가한 왜 | 199 | 유지 |
| D⚠ 낡은 D | **약 55** (서브에이전트 14 + codex 50, 겹침 약 10) | 고침 |

desktop(31%)과 달리 be는 주석 비율이 낮고 D가 절반이다. 무게는 **D⚠와 결함**에 있다. desktop 때처럼 codex가 D⚠를 훨씬 많이 찾았다(겹침 약 10건). 특히 live에서 봉인 방식이 바뀐 뒤의 주석이 대거 낡았다.

be에는 eslint가 없다(`lint` 스크립트 없음). 검사 후보는 tsc·jest·구조 테스트·`@damwha/contracts`다.

### 동작 결함 (codex가 찾고 코드로 확인)

| # | 위치 | 무엇 | 판정 |
| --- | --- | --- | --- |
| 1 | `meetings/meetings.service.ts:245-252` + `shares/shares.repository.ts:105-108` | 회의 삭제 시 `markActiveRevokePending`이 `status='active'`만 고른다. 이미 `revoke_pending`인 공유(오프라인에서 공유 중지)는 결과에서 빠져 응답이 `share_revoke:'none'`이 되고 FE 경고가 사라진다. 원격 링크는 아직 살아 있을 수 있다(스위퍼는 따로 이어 감). | **확인. 사용자 오안내** → #210 |
| 2 | `integrations/clients.ts:66-71` + `run-command.ts:39-46` | `replace:true`로 남의 등록을 지운 뒤 add가 타임아웃·실행 실패로 **reject**되면 `previous`를 싣는 경로를 건너뛴다. 주석("되돌릴 수 있게 이전 명령을 싣는다")이 비정상 종료 코드만 다룬다. 이전 등록이 사라지고 복구 안내도 없다. | **확인** → #211 |
| 3 | `meetings/meetings.service.ts:375-391` | 처리 취소가 job type을 보지 않는다. 녹음 중 `POST /meetings/:id/cancel`이면 live_session job을 취소하고 회의를 failed로 만든다. 컨트롤러 설명은 process_meeting 취소다. | **확인. 의도인지 판단 필요** → #212 |
| 4 | `meetings/meetings.repository.ts:85-87` | 목록의 `preview_summary`는 버전 조건이 없다. 상세(`summary/summary.repository.ts:17`)는 현재 버전만 본다. 재처리 중 목록 카드에 옛 요약이 보인다. | **확인. 영향 낮음** |
| 5 | `config/env.ts:52-53` | `IDENTIFY_SUGGEST_THRESHOLD <= IDENTIFY_THRESHOLD` 규칙이 job 스키마 `.refine`(`job-payload.schema.ts:86`)에만 있고 env에는 없다. 생성기(`:249-251`)는 재검증하지 않아 역전된 env면 worker가 job을 거절한다. → 기동 시 env에서 거르면 B가 된다. | **확인. env를 손으로 바꿀 때만** |
| — | 그 밖의 codex 주장 (미확인) | ⑤ 화자 미리듣기가 옛 버전 발화를 고를 수 있음(`speakers.repository.ts:31-36`), ⑦ 전사 페이지 조회 중 재처리 시 `next_offset` 정체(`meetings.repository.ts:223-236`), ⑧ 미리보기 실패를 `preview_worker_lost`로 표시(`live.service.ts:476-484`), ⑨ WAV 헤더 짧은 쓰기 미검사(`live-audio.service.ts:46,128`) | 적용 단계에서 확인 |

### B — 검사 후보 (묶음별)

1. **패키지·런타임을 넘는 값** — 손으로 맞춘 사본이고 대조 검사가 없다.
   - `live/live.service.ts:29-31` capture 실패 코드 ↔ `fe/.../live-banner.tsx:91-94`. → `@damwha/contracts`로 옮기면 `Record<Code,string>`이 빠진 키를 잡는다.
   - `live/live.service.ts:21-27`·`storage/live-audio.service.ts:6-9` PCM 상수 ↔ fe `pcm-convert.ts:7`, worker `tail_source.py`.
   - `shares/shares.repository.ts:163-168` SQL의 `interval '30 days'` ↔ contracts `SHARE_DURATION_DAYS` 최댓값.
   - `speakers/speakers.repository.ts:72-86` provisional 화자 조건 ↔ worker `db/meetings.py:204-208`. `models-view.spec.ts:224`처럼 상대 소스를 읽어 대조.
   - `models/models-view.ts:15-16` 멈춤 상수(세 번째 사본, 테스트가 대조 중) → contracts로.
2. **API는 공유 `app_setting` 행을 쓰지 않는다** — `system/model-readiness.ts:5-6`, `capabilities.ts:83`, `models/models.service.ts:15-16`. 그런데 `settings/settings.repository.ts:12-16 putValue(key: string)`는 아무 key나 받는다. → key 타입을 처리 설정 union으로 좁힌다(tsc).
3. **구조 테스트**
   - live 경로에서 `StorageService.save()` 금지(`storage/live-audio.service.ts:26-27`).
   - `settings/presets`는 `import type`으로만(`contracts/job-payload.schema.ts:6-7`).
   - utterance를 읽는 SQL은 `processing_version`으로 거른다(`meetings.repository.ts:157,188,241`, `search.repository.ts:30-31`). 예외는 allowlist.
   - `integrations/`는 클라이언트 설정 파일을 직접 쓰지 않는다(`clients.ts:11`).
4. **테스트 없는 동작**
   - `config/env.ts:95-97` `maxUploadBytes()`는 `loadEnv()`를 부르지 않는다 → DATABASE_URL 없이 부르는 케이스.
   - `live/live.service.ts:314-319` 잘못된 `X-Capture-Elapsed`도 stop은 200 → e2e 한 건.
5. **헬퍼로 없앨 것** — `search/search.repository.ts:27-29` 파라미터 번호표. 이미 틀렸다(5개라 적고 6개 씀). push하며 자리를 돌려주는 헬퍼로 바꾸면 주석이 필요 없다.
6. **결함 5** — 임계값 순서를 env 스키마에서 `.refine`.

### C — 우회 정당화

| 위치 | 무엇 | 처리안 | 난이도 |
| --- | --- | --- | --- |
| `storage/disk-full.filter.ts:41-71` + `app.module.ts:54-64` | "useClass면 죽는다"며 useFactory + `(this as unknown as …).httpAdapterHost =` 캐스트. 설치된 `BaseExceptionFilter`는 `httpAdapterHost`를 `@Optional() @Inject()` 프로퍼티 주입으로 받는다(`base-exception-filter.js` 끝). 두 패스가 모두 지적 | `useClass`로 바꾸고 캐스트·생성자 삭제. e2e로 확인 | 소 |
| `live/live.service.ts:57-64,113-124,359,468,537`, `live-orphan.service.ts:141-146` | 버전 024 이전 세션(`committed_bytes` NULL) 호환 분기. 테스트 0건 | 이슈 분리: 그런 행이 없음을 확인하고 삭제, 남기면 e2e | 소~중 |
| `system/capabilities.ts:55-68` | `CAPABILITIES_*` env 경로. 넣어 주던 compose는 b8ca13e2에서 걷혔다 | env 읽기 삭제, spec 정리 | 소 |
| `contracts/job-payload.schema.ts:187,191,316` | `'mic'`은 "나중에" 시스템 오디오 자리. 시스템 오디오는 이미 desktop이 잡아 fe에서 섞고 `browser`로 보낸다. worker는 `mic`을 거절 | 주석을 현행으로, `mic` 제거 여부는 이슈 | 중 |
| `contracts/model-catalog.ts:4-11` | 순환 때문에 둔 재수출, "env.ts의 WHISPER_MODEL 중복은 건드리지 않는다". env는 2개, contracts는 6개로 이미 다른 목록 | env가 contracts에서 직접 import. 부분집합이 의도면 계약 테스트 | 소 |
| `lenses/lens-extraction.service.ts:37-38`, `summary/summary.service.ts:55-56` | 진행 중 run이 다른 언어여도 그대로 돌려준다(언어 열 없음) | 언어 열 마이그레이션 이슈 | 중 |
| `lenses/lens.types.ts:40-42`, `saved-utterances.types.ts:13-16` | `recorded_at` NOT NULL 뒤 도달 불가 COALESCE 유지 | 정렬 회귀 테스트 후 단순화 | 소~중 |
| `shares/shares.repository.ts:137-141` | 크론 틱 지연을 30초 여유로 흡수 | `next_revoke_at` 저장 또는 정책으로 고정 + 시계 테스트 | 중 |
| `search/search.repository.ts:101-103` | 쓰지 않는 `candK`를 대칭 때문에 받음 | 시그니처에서 제거 | 소 |
| `config/env.ts:55-61` | "Phase 2는 1024 고정" 메시지 | 단계 이름 대신 스키마 근거로 | 소 |
| `speakers/speakers.repository.ts:136-140` | 처리 job이 하나라도 돌면 화자 삭제를 막음("single-user tool") | 유지 또는 이슈 | 대 |
| 경계 | `integrations/cli-link.ts:69-70` rename 경합 수용(플랫폼 제약), `meetings.service.ts:55-56` 2월 31일을 DB 오류로 400 변환, `storage/*.ts`의 변명 없는 `any` 3곳 | D 또는 소 | — |

`eslint-disable`·`@ts-ignore`·`@ts-expect-error`·TODO·FIXME는 없다.

### D⚠ — 낡은 주석

**표본 확인한 것** (코드로 대조함)
- `live/live.service.ts:453-454`: "스위퍼는 아직 파일 크기로 봉인 길이를 유도". 지금은 `committed_bytes`/`sealed_bytes`(`live-orphan.service.ts:139-155`). 그 결과 `pcmSize()`(`storage/live-audio.service.ts:61`)는 테스트만 부르는 죽은 코드다.
- `live/live.service.ts:330-331`: "이 뒤의 모든 409는 던지지 않고 값으로". `:355`가 던진다(바로 위 주석이 그 의도를 설명함).
- `search/search.repository.ts:27`: 파라미터 5개 → 6개.
- `meetings/meetings.repository.ts:311`: "reprocess: bump version…"이 `lockById` 위에 붙어 있다. 실제는 `bumpVersionForReprocess`(`:364`).
- `contracts/job-payload.schema.ts:22`: "Task 6 전까지 신규 enqueue도 v1". 지금 생성기는 v6.
- `storage/disk-full.filter.ts:19-20`: "APP_FILTER가 없다". `app.module.ts:60-64`에 이 필터가 있다.
- `jobs/jobs.repository.ts:236-237`: "`max_attempts=1`이 보통 그것을 보장". 지금 판정은 `interruptions`와 `type`만 본다.
- `config/env.ts:76`: "DEMO_READ_ONLY는 문서화용". `share-enabled.ts`·`integrations-enabled.ts`가 env 값을 실제로 쓴다.

**나머지 (근거 file:line 있음, 적용 PR에서 하나씩 대조)**
- live: `live.module.ts:20`(useBodyParser 위치), `live.repository.ts:103-104`(시작부터 `last_input_at=now()`), `live-orphan.service.ts:105-108`(즉시 stop은 삭제한다), `:165-166`·`live.service.ts:399-400,443,477`(failed는 미리보기 실패로도 생김), `live.service.ts:294,402,477-478,584`
- meetings: `meetings.service.ts:93`(확장자 검증 없음), `:203-204`(날짜만도 허용), `:257`, `meetings.repository.ts:339`(worker 함수 이름 바뀜), `meeting-stages.ts:24`(수동 생성 가능)
- shares: `share-enabled.ts:6`, `shares.repository.ts:104`, `share-snapshot.ts:6`, `share-client.ts:73-74`·`shares.service.ts:157-158`(`replaced:false`도 있음), `shares.service.ts:237,258`("Task 11")
- lenses·summary: `lens-extraction.service.ts:60`·`summary.service.ts:93`(취소 UI가 있다), `lenses.service.ts:154-155`, `lenses.repository.ts:176-177`, `lenses.service.ts:291-293`(실제 병합은 worker `db/lenses.py`가 함. TS 쪽은 테스트에서만 호출 — 아래 곁가지)
- system: `capabilities.service.ts:11,19-20`, `capabilities.ts:55-57,98-99`, `model-readiness.ts:8-9,21-22`
- 그 밖: `contracts/model-catalog.ts:4,7`, `http/configure-http.ts:34`, `jobs/jobs.types.ts:41`, `integrations/clients.ts:46,70`·`errors.ts:9`, `speakers.repository.ts:72-76`, `storage/live-audio.service.ts:121-123`, `storage/upload-options.ts:8-9`, `models/model-jobs.ts:56`·`storage/disk-full.filter.ts:39`(커밋 안 된 task-N-report 참조), `models/models.service.ts:198`

### 곁가지

1. **렌즈 병합의 두 구현.** `lenses/lenses.service.ts mergeAiExtraction`은 be/test에서만 호출되고, 실제 저장은 worker `db/lenses.py:153-218`이 한다(dismissed 재생성 방지까지 있음). TS 테스트가 통과해도 실제 정책과 갈라질 수 있다. 공통 fixture를 양쪽에서 검증하거나 TS 쪽을 지운다. **판단 필요.**
2. `storage/live-audio.service.ts:61 pcmSize()` 죽은 코드(위 D⚠).

### 교차 검증

- **D⚠는 이번에도 패스마다 다르게 나왔다.** 서브에이전트 14건, codex 50건, 겹침 약 10건. codex는 상대 패키지(worker·fe·share)와 대조한 것을, 서브에이전트는 끊어진 문서 참조(task-N-report)를 잘 잡았다. 표본 8건은 모두 맞았다.
- **결함은 codex만 찾았다**(서브에이전트 둘 다 "확정 결함 없음"). 9건 중 5건을 코드로 확인했다.
- C는 둘이 대체로 겹쳤다. `disk-full` 캐스트는 양쪽이 독립으로 근본 수정 후보로 짚었다.
