# Damwha 백엔드 — 백로그 (알려진 후속 이슈)

> 살아있는 문서. 출하 후 발견된 개선/수정 후보를 잊지 않도록 기록한다. 날짜 스냅샷이 아니므로 계속 개정한다.
> 스펙/플랜은 사후 편집하지 않으므로(규약), 이미 출하된 기능의 델타는 여기 또는 코드 + 살아있는 문서에 기록한다.

---

## 검색(Phase 2) 후속 — 코드 리뷰 지적 (등록 2026-06-27)

검색 설계 스펙 `superpowers/specs/2026-06-26-damwha-search-design.md`에 대한 리뷰에서 나온 5건.
**검색 기능은 이미 구현·머지 완료**이므로, 스펙(동결 스냅샷)이 아니라 실제 `src/search/` 코드를 대조한 뒤 유효성을 확정해야 한다. 아래 지적은 리뷰 원문 기준이다. **5건 모두 `cf88ba02`(2026-07-06, `fix(search): harden Phase 2 search`)에서 해결됐다** — 2026-12-09 코드 대조로 확인(#174).

| # | 우선 | 위치(스펙) | 지적 | 제안된 수정 | 상태 |
|---|---|---|---|---|---|
| S1 | P1 | L246 (sem arm) | 필터형 HNSW 검색에 `hnsw.ef_search`/iterative scan 미설정. 기본 `ef_search=40` < `cand_k`(기본 100, 최대 500). ANN 필터는 인덱스 스캔 후 적용 → 날짜·참석자 필터 시 결과 심각 부족 가능, `hasMore=false`도 부정확해질 수 있음. | pgvector ≥ 0.8 + `SET LOCAL hnsw.iterative_scan = strict_order`, `ef_search`/`max_scan_tuples` 정책 명시, 필터별 recall 테스트 추가. ([pgvector filtering](https://github.com/pgvector/pgvector#filtering)) | 해결 — `search.service.ts`가 트랜잭션 로컬로 `hnsw.iterative_scan=strict_order`, `hnsw.ef_search=max(candK, 40)` 설정 |
| S2 | P1 | L318 | 쿼리 벡터를 dimension만 검사하고 model 불일치는 미검증. 동일 1024차원 타 모델 반환 시 서로 다른 벡터공간을 비교하면서 `semantic=true`. | `model === SEARCH_EMBEDDING_MODEL`, 벡터 개수, 각 벡터 길이, NaN/Infinity 검증 후 실패 시 degrade. | 해결 — `embed.client.ts`가 model·dimension·벡터 개수·길이·유한성을 검증하고 어긋나면 degrade |
| S3 | P2 | L107 | DB는 `vector(1024)` 고정인데 `IndexMeetingPayload.dimension`/`SEARCH_EMBEDDING_DIM`은 임의 정수 허용. 설정 실수 하나로 색인 잡 영구 실패. | Phase 2에선 `dimension`을 literal `1024`로 제한 + DB `CHECK (dimension = 1024)`, 또는 실제 가변 차원 설계로 전환. | 해결 — `job-payload.schema.ts` `z.literal(1024)`, `contracts.py` `Literal[1024]`, `env.ts` refine, DB `CHECK`(`005_search_hardening.sql`) |
| S4 | P2 | L238, L282 | keyword·semantic·browse SQL이 `meeting.status='done'` 또는 `u.processing_version = m.processing_version`을 확인 안 함. 재처리 중/실패한 회의의 이전 utterance가 계속 검색됨. | **정책 결정**: 가용성 우선이면 의도를 명시, 최신 확정 결과만이면 두 조건을 SQL에 추가. | 해결(최신 확정본만) — `search.repository.ts` `filterSql`에 `m.status = 'done'`과 `processing_version` 일치 조건 |
| S5 | P2 | L202 | `/search` 입력 검증 규칙 부재(예시·기본값만). 잘못된 날짜·ID 형식이 DB 오류로 전파 가능. | `limit` 정수 범위, ISO 날짜, ID 형식(^mtg_[1-9][0-9]* 등), 배열 최대 길이, `dateFrom < dateTo`, 검색어 최대 길이 검증 + 실패 시 400 명시. | 해결 — `search.service.ts` `validateQuery()`가 q 길이·limit·ISO 날짜·`dateFrom < dateTo`·ID 형식·배열 길이를 검증, 실패 시 400 |

---

## 빌드 — 마이그레이션 복사 비멱등 (등록 2026-06-27)

> 아래 본문은 등록 당시 상태다. 현재 상태는 이 절 끝의 `상태` 줄을 본다.

`package.json`의 `build`가 `cp -r src/database/migrations dist/database/migrations`를 쓰는데, `dist/`를 먼저 비우지 않아 **반복 빌드 시 비멱등**이다. `nest-cli.json`에 `compilerOptions.deleteOutDir`가 없어(`nest build` 기본 false) `dist/`가 청소되지 않는다.

- **증상(로컬 증분 빌드):** 1차 빌드는 `dist/database/migrations/`에 정상 안착 → 새 마이그레이션 추가 후 청소 없이 재빌드하면 새 파일이 `dist/database/migrations/migrations/`(중첩)로 들어가고 최상위 사본은 stale → `npm start`의 migrate가 새 마이그레이션을 조용히 누락.
- **영향 범위:** fresh-checkout CI/prod는 기존 `dist/`가 없어 무해. 영향은 특정 마이그레이션이 아니라 **모든 마이그레이션**(증분 로컬 빌드 한정).
- **수정안:** `nest-cli.json`에 `"compilerOptions": { "deleteOutDir": true }` 추가, 또는 build 스크립트를 `rm -rf dist && nest build && cp -r ...`로. (즐겨찾기 003 작업에서 발견, 해당 기능과 무관한 선행 이슈 → 별도 처리.)
- 상태: **해결** — `6c1238d6`(2026-07-06)이 `nest-cli.json`에 `deleteOutDir`를 넣었고, `32532e55`(2026-08-21)가 `assets`(`database/migrations/*.sql`)를 더했다. 그 뒤로는 `nest build`가 마이그레이션을 직접 복사하는데, build 스크립트의 `cp -r`이 남아 매 빌드마다 `dist/database/migrations/migrations/` 중첩 사본을 만들었다(`migrate.ts`는 최상위 `.sql`만 읽어 동작엔 무해, 앱 번들엔 실림). #174에서 `cp -r`을 지워 `"build": "nest build"`만 남겼다.

---

## 워커 — enroll_speaker 빌드 경로 KeyError (등록 2026-06-28)

> 아래 본문은 등록 당시 상태다. 현재 상태는 이 절 끝의 `상태` 줄을 본다.

`enroll_speaker`는 실 워커(`__main__.main()`) 경로에서 **모델 빌드 단계 `KeyError`로 깨진다.** enqueue 측 `buildEnrollSpeakerPayload`(`src/contracts/job-payload.schema.ts`)가 만드는 payload는 `models` 키가 없는데(`speaker_id`/`audio_key`/`embedding`만), `main()`의 비-`index_meeting` 분기가 enroll도 `registry.build_models(payload, settings)`로 처리하고 `build_models`는 첫 줄에서 `m = payload["models"]`를 요구한다.

- **증상:** 실제 enroll job이 워커 main 경로로 돌면 빌드 단계에서 `KeyError: 'models'`. 지금까지 enroll은 `run_enroll_speaker`를 직접 호출하는 유닛테스트(`test_enroll_speaker.py`)로만 검증돼 미발견.
- **현재 완화(2026-06-28 모델-빌드 실패 처리 작업):** 빌드를 `handle_job`의 guarded try 안으로 옮긴 수정으로 이 `KeyError`는 **워커를 죽이지 않고 graceful-fail**(uncategorized→TRANSIENT→requeue 후 attempts 소진 시 `fail_enroll`, speaker `failed`)로 떨어진다. 즉 **크래시-안전성은 확보됐으나 enroll은 여전히 기능적으로 동작하지 않는다.**
- **수정안:** enroll 전용 빌더(예: `registry.build_embedder(payload, settings)` = `EcapaEmbedder(payload["embedding"]["model"], settings.device)`)를 추가하고 `main()`이 enroll 타입엔 이 빌더를 주입. process_meeting은 payload의 device, enroll은 payload에 device가 없으므로 `settings.device` 사용(ECAPA는 내부적으로 CPU — CLAUDE.md 참고). **검증:** fake 모델로는 빌더 선택만 확인 가능하고, enroll이 실제로 voiceprint를 적재하는지는 실모델 smoke 필요.
- 상태: **해결** — `46a3d8b7`(2026-07-06)이 `registry.build_embedder(payload, settings)`를 추가했고(ECAPA는 `"cpu"` 고정), `wiring.py`의 `build_embedder`를 거쳐 `jobs.py`의 `EnrollSpeakerHandler`가 `ctx.build_embedder()`로 쓴다.

---

## 렌즈 추출 — 긴 회의가 LLM 컨텍스트를 넘김 (등록 2026-07-22)

`run_extract_lenses`(`worker/damwha_worker/pipeline/extract_lenses.py`)는 회의의 **모든 발화를 한 요청에 담아** LLM에 보낸다. 분할·요약·윈도잉이 없어서 긴 회의는 모델 컨텍스트를 넘겨 실패한다.

- **증상(실측, 2026-07-22):** 997발화·111,030자인 `mtg_3`의 추출 job이 HTTP 400 `input length (420309 tokens) exceeds the model's maximum context`로 실패. 4xx라 PERMANENT로 분류되어 재시도 없이 1회 실패(`lens_client.py`의 상태코드 분기). 분류 자체는 의도대로 동작한 것이며, 실패 지점은 페이로드 크기다.
- **부분 완화(같은 날 `13dd6ae`):** 발화 직렬화를 `ensure_ascii=False`로 바꿔 한글이 `\uXXXX`로 나가지 않게 했다. 이스케이프만으로 토큰이 몇 배 불어 있었으므로 위 420k라는 숫자는 **수정 전 값**이다. 266발화인 `mtg_4`는 이 수정 이후 1회 시도로 성공했다.
- **미확인:** 완화 이후 `mtg_3`가 통과하는지 **측정하지 않았다.** 다음 작업의 첫 단계는 재측정이어야 한다 — 통과하면 이 항목은 "발화 수가 더 많은 회의"로 범위가 좁혀지고, 여전히 실패하면 아래 분할 설계가 필요하다.
- **수정안 후보:**
  - 발화 페이로드 축소: 현재 `id`/`speaker_id`/`speaker_name`/`text`/`start_ms`/`end_ms`를 모두 싣는다. 추출에 불필요한 필드를 빼면 토큰이 줄어든다.
  - 발화를 배치로 나눠 여러 번 호출하고 후보를 병합. **주의:** 배치 경계를 넘는 맥락(앞 발화에서 정해진 담당자 등)이 끊기고, 배치마다 같은 항목이 중복 추출될 수 있다. 병합 규칙(`classifyAiMerge`)은 `(kind, primary utterance)`로 매칭하므로 서로 다른 primary를 가리키는 중복은 걸러지지 않는다.
  - 컨텍스트 초과를 호출 전에 감지해 명시적 오류(또는 자동 분할)로 처리. 지금은 LLM의 400 응답에 의존한다.
- **연관:** 활성 AI 항목은 primary 근거를 반드시 유지해야 하므로(마이그레이션 `014`), 분할 추출을 도입하면 부분 결과 병합이 이 불변식을 깨지 않는지 확인해야 한다.
- **범위:** 로드맵 `superpowers/specs/2026-07-14-lens-platform-roadmap-design.md`의 작업 2(자동 추출 워커) 스펙에 없는 **설계 추가**다. 코드 수정 전에 브레인스토밍→스펙이 필요하다.
- 상태: **미수정**

---

## STT — Whisper 반복 루프의 발생 자체는 못 막았다 (등록 2026-08-13)

`drop_repetition_loops`(`worker/damwha_worker/pipeline/stt_repetition.py`)는 디코더 축퇴 출력을 어댑터 출력에서 **걷어내지만, 발생 자체를 막지 못한다.** 근본 원인이 upstream Whisper의 가드 상호작용이라 우리 층에서 고칠 수 없었다(경위는 `reports/2026-08-13-stt-repetition-loop.md`, 실측은 `../worker/SMOKE.md`).

- **미해결:** 루프가 **비결정적**이다. 같은 파일·같은 파라미터로도 매 run 다른 span에서 터진다 — 문제 span을 격리 호출한 72회에서는 0건, 207-clip 배치에서는 run당 1–5건. MLX 수치 비결정성을 의심하지만 **확증하지 않았다.**
- **다음 단계 후보:** 같은 배치를 `devices.stt=cpu`(faster-whisper)로 돌려 결정적인지 본다. CPU가 결정적이면 MLX 쪽이 원인이라는 근거가 된다. 재현하려면 필터를 우회해야 하므로 어댑터가 아니라 `mlx_whisper.transcribe`를 직접 호출하는 진단 스크립트가 필요하다.
- **감시 지표:** 필터가 제거하는 양이 늘면 발생률이 오른 것이다. 지금은 회의 29분(207 span)에서 run당 1–5 span, 각 224토큰 상한까지.
- **하지 말 것:** `no_speech_threshold=None`. 반복 판정은 살아나지만 무음 스킵도 함께 꺼져 강연 CER이 5.07% → 8.82%로 악화된다(측정 후 기각, 모듈 주석에 근거 있음).
- 상태: **완화만 적용** (출력 필터링)

---

## STT — Qwen3-ASR 도입 판단 (등록 2026-08-13)

`mlx-community/Qwen3-ASR-1.7B-bf16`을 `large-v3-turbo` 대안으로 검토했다. **측정은 끝났고 결론은 "도입 근거 약함"이다.** 판단만 남았다.

| 오디오 | turbo (루프 수정 후) | qwen17 |
|---|---|---|
| 강연 17분 · 단일 화자 | 5.22% | **4.59%** |
| 회의 29분 · 다화자 | **25.98%** | 26.19% |

- **근거:** 실사용처인 회의에서 동률이다. 이기는 것은 깨끗한 단일 화자 오디오뿐인데, 대가로 2배 느린 디코딩과 **word timestamp 부재**가 붙는다 — mlx-audio의 `STTOutput.segments`는 발화 구간이 아니라 청크 경계라, `Transcriber` 계약을 채우려면 `Qwen3-ForcedAligner-0.6B` 2단 체인이 필요하고 그쪽은 5분 제한이 있어 VAD span 단위 정렬이 강제된다.
- **Qwen에 유리한 관측:** qwen17은 3회 모두 출력이 완전히 동일했다(12,293자, CER 26.19%). turbo는 같은 조건에서 2.9%p 퍼진다. payload 재현성을 설계 가치로 두는 저장소에서 무의미한 차이는 아니나, 3회로 결정성을 단정할 수 없다.
- **재검토 트리거:** ForcedAligner 없이 word timestamp를 얻는 경로가 생기거나, 다화자 오디오 성능이 개선될 때.
- **주의:** 두 참조 전사(유튜브 자동 자막·Clova Note) 모두 ASR 출력이다. 위 수치는 절대 정확도가 아니라 상대 비교다.
- 상태: **보류** (`eval_stt.py`의 `qwen17`/`qwen06` 런은 남겨둠)

---

## 화자 식별 — RC3/RC4/RC5 후속 (등록 2026-08-15)

동일 오디오를 두 번 올린 mtg_2/mtg_3이 서로 다른 화자로 등록되는 증상에서 출발한 진단.
**RC1(provisional을 식별 대상에 포함)과 RC2(임계값 재설정)는 이 작업에서 출하**했다 —
마이그레이션 `018`, payload wire **v4**(`identify.suggest_threshold`), `IDENTIFY_THRESHOLD` 0.7 → **0.8**,
`IDENTIFY_SUGGEST_THRESHOLD` **0.6** 신설. 아래 셋은 같은 진단에서 나왔지만 범위 밖으로 미뤘다.

측정 도구는 `worker/scripts/eval_speaker_id.py`(읽기 전용 DB 리플레이, `--halves`로 라벨 없는 임계값 실측).
정답 라벨은 `worker/scripts/eval_speaker_labels.json` — 현재 mtg_2/mtg_3(동일 파일)만 확정이고,
**mtg_1의 7개 클러스터는 미라벨**이라 아래 판단들의 정밀도를 제한한다.

### RC5 — 구버전 잔존 화자가 식별을 오염시킨다 (P1, 셋 중 가장 급함)

reprocess는 `meeting_cluster`를 통째로 지우지만 `utterance`는 보존한다(마이그레이션 `013`). 그래서
persist의 GC 조건(`NOT EXISTS utterance`)에 걸리지 않아 구버전 provisional 화자가 **영구 잔존**하고,
그 `auto_cluster` voiceprint도 `source_cluster_id`만 NULL이 된 채 살아남는다.

- **측정(현 DB):** 화자 22명 중 **11명이 구버전에만 연결**된 잔존물.
- **RC1과의 상호작용이 진짜 문제다.** mtg_3의 SPEAKER_00 centroid에 대해 유사도 **1.0000인 voiceprint가 5개**
  (spk_23, spk_12, spk_8, spk_14, spk_10) 존재하고 그중 3개는 구버전 잔존물이다. 자동 연결은 동점 중
  인덱스가 먼저 주는 하나에 붙으므로, 실제 리플레이에서 mtg_3은 현행 화자 spk_23이 아니라 **구버전 spk_8에 바인딩**됐다.
  "같은 사람을 찾는다"는 성립하지만 중복 5개는 여전히 안 합쳐지므로, **RC5를 두면 RC1이 낼 수 있는 효과가 상한에 걸린다.**
- **수정 방향(택1 이상):** ① persist GC 조건에 "현행 processing_version의 utterance"를 쓰도록 좁히기
  ② 구버전 utterance만 참조하는 provisional 화자를 정리하는 마이그레이션/정비 잡
  ③ `voiceprint`에서 `source_cluster_id IS NULL`이 된 `auto_cluster` 행을 식별 후보에서 제외.
  ③은 가장 좁고 되돌리기 쉬운 완화이며 ①/②와 독립적이다.
- 상태: **해결(식별 후보 제외)** — #175. ③을 `source`가 아니라 **참조 기준**으로 고쳐 적용했다:
  `_nearest_voiceprint`(`worker/damwha_worker/pipeline/identify.py`)가 "provisional이고, utterance가 가리키지만
  현행 버전 utterance도 `meeting_cluster`(결합·제안)도 가리키지 않는" 화자를 후보에서 뺀다.
  `source='auto_cluster' AND source_cluster_id IS NULL`로 거르면 안 되는 이유 둘: resolve의 upsert는
  `speaker_id`만 바꾸고 `source`는 `auto_cluster`로 두므로 사용자가 확정한 화자의 성문이 재처리 뒤 빠지고,
  재처리가 같은 provisional에 다시 결합하면 그 화자의 유일한 성문이 빠진다. 2026-12-21 로컬 DB 실측으로
  후보 성문 19개 중 고아 `auto_cluster`가 9개, 그중 8개가 **ready** 화자 것이었다 — `source` 기준이었다면
  확정 화자 8명이 식별에서 사라졌다. 새 조건이 이 DB에서 빼는 행은 0개(잔존 화자 0명, 아래 RC4와 같은 실측).
  ①·②(잔존 화자 정리·UI 숨김)는 하지 않았다 — 구버전 `utterance.speaker_id` FK가 ON DELETE 없이 막고 있어
  정리하려면 렌즈 근거의 화자 표시를 잃는다. 잔존 화자는 화자 목록에 계속 보인다.

### RC3 — 회의 내 과분할 클러스터를 병합하지 않는다 (P2)

`identify_clusters`는 회의의 모든 클러스터를 persist **이전에** 조회하므로, 같은 회의 안의 두 클러스터는
서로 매칭될 수 없다. 한 사람이 두 라벨로 쪼개지면 무조건 화자 2명으로 등록된다.

- **측정:** mtg_1의 SPEAKER_00~SPEAKER_01이 raw cosine **0.942**(저장된 centroid 기준). 2.3시간 회의에서
  각각 23초/35초짜리 단어 파편("그", "네", "그래서")뿐이라 맞장구/크로스토크가 쪼개진 동일 인물로 보인다.
  길이 가중 centroid(RC2에서 출하)를 적용하면 같은 쌍이 0.696으로 내려가 판단이 더 애매해진다.
- **리플레이:** `eval_speaker_id.py`의 `link-provisional+merge (RC3)` 행이 이 정책을 모사한다. thr=0.80에서
  전체 화자 수가 9 → 8로 준다.
- **선결 조건:** mtg_1 라벨. 지금 라벨로는 병합이 옳은지 그른지 채점이 안 된다 —
  **라벨 없이 켜지 말 것.**
- 상태: **미수정**

### RC4 — 발화 0건 클러스터가 화자로 등록된다 (P2)

전사 결과가 하나도 없는 클러스터도 provisional 화자 + voiceprint를 만든다. 쓰레기 centroid가
식별 후보 풀에 들어간다.

- **측정(현 DB):** 3건. `mtg_1/SPEAKER_02`(발화 16개가 전부 `silence`/`transcribe_failed`, `ok` 0건),
  `mtg_2/SPEAKER_01`·`mtg_3/SPEAKER_01`(발화 0건, 0.0초). 뒤 둘은 UI의 화자 목록에 "말한 적 없는 화자"로 뜬다.
- **수정 방향:** persist에서 `ok` 발화가 0건인 클러스터는 화자/voiceprint를 만들지 않고 cluster 행만 보존.
  경계값(최소 발화 길이/개수)은 `eval_speaker_id.py`의 health 섹션으로 정한다.
- **주의:** 클러스터 행 자체는 남겨야 한다. 지우면 사용자가 그 라벨을 수동으로 화자에 붙일 방법이 사라진다.
- 상태: **해결** — #175. `persist_process_meeting`(`worker/damwha_worker/db/meetings.py`)이 `ok` 발화가 0건인
  라벨에는 화자·성문을 만들지 않고 미해결 `meeting_cluster` 행만 남긴다. 경계는 "ok 0건"으로 두었다 —
  2026-12-21 `eval_speaker_id.py` health는 현 DB에서 phantom 0건·stranded 0명이라 더 높은 경계를 정할 데이터가
  없다(라벨 파일의 mtg_2/mtg_3도 현 DB에 없어 policy 채점 불가). 이미 만들어진 0발화 화자는 정리하지 않는다.

### 보류 — 임베딩 평균 차감(centering)

RC2에서 검토했고 **현 데이터 규모에서는 기각**했다. corpus 평균 임베딩 norm이 0.676으로 raw cosine이
전 쌍에서 부풀려지는 것은 사실이나, 평균 자체가 불안정하다: 클러스터 1개를 빼면 평균 방향이 cos 0.992로
유지되는 반면 **회의 1개(mtg_1)를 빼면 cos 0.813**으로 흔들리고, 문제의 mtg_1/05~06 쌍 점수가
0.318 → 0.652로 이동한다. n=11에서는 평균이 "모델의 편향"이 아니라 "어떤 회의가 들어있는지"를 담는다.
고정하면 이 3개 녹음의 특이성을 박제하고, 질의 시점에 계산하면 회의를 추가할 때마다 같은 화자쌍 점수가 바뀐다.

- **대신 한 것:** centroid를 **길이 가중 평균**으로 바꿨다(`centroids_by_label`). mtg_1 기준 서로 다른
  화자쌍 최댓값 0.674 → 0.619, 평균 norm 0.723 → 0.691, 그리고 최소 길이 필터와 달리 **어떤 클러스터도
  centroid를 잃지 않는다**(필터는 7개 중 3개를 탈락시켰다).
- **재검토 트리거:** 서로 다른 녹음 환경의 회의가 20건 이상 쌓였을 때. `eval_speaker_id.py`의 `centered`
  변형과 leave-one-meeting-out 안정성을 다시 재면 된다.
- 상태: **기각(현시점)**

---

## 라이브 녹음 브라우저 캡처 — 설계 §12 유보 항목 (등록 2026-09-06)

`docs/superpowers/specs/2026-09-05-live-recording-design.md` §12("하지 않는 것")이 이번 구현 범위 밖으로
명시적으로 미룬 항목들. 스펙은 날짜 스냅샷이라 고치지 않고, 후속 작업 후보로 여기 남긴다.

- **라이브 녹음 HTTPS** — 브라우저와 워커 Mac을 분리하면 `http://192.168.x.x`가 secure
  context가 아니라 `navigator.mediaDevices`가 undefined다. mkcert/Caddy 또는 Tailscale.
  (설계 §10.1)
- **라이브 녹음 IndexedDB spool** — 지금은 메모리 버퍼라 탭이 죽으면 미전송분을 잃는다.
  같은 Mac에서는 1~2초라 감수했다. (설계 §2.9)
- **시스템 오디오 멀티 트랙** — 브라우저 마이크와 워커의 시스템 오디오는 clock이 달라 한
  WAV에 append할 수 없다. source별 트랙 + sample-clock 메타데이터가 필요하다. (설계 §10.3)
- **Screen Wake Lock** — 시스템 슬립에서 AudioContext가 멈춘다. (설계 §10.4)
- **청크 해시 receipt** — 지금은 "회의 하나에 producer는 브라우저 하나"를 전제한다.
  다중 클라이언트가 생기면 이 전제부터 다시 본다. (설계 §10.2)

### 결정 기록 — AudioWorklet 로딩은 `?worker&url`, `new URL(..., import.meta.url)`이 아니다

Vite 문서가 명시한 표준 패턴은 `new URL('./pcm-worklet.ts', import.meta.url)`이다. 이 프로젝트는
그 대신 `import pcmWorkletUrl from "./pcm-worklet.ts?worker&url"`(`fe/src/features/meeting/lib/live-recorder.ts`)를
쓴다 — 표준 패턴을 기각한 이유:

`new URL(...)`은 Vite의 "정적 분석 가능한 URL은 에셋으로 처리한다" 규칙을 타지만, `.ts` 파일은
Vite의 에셋 목록에도 `assetsInclude`에도 없다. 그 경로를 태우면 **트랜스파일 없이 원본 TypeScript
소스를 그대로 복사**한 파일의 URL을 돌려준다 — `declare global` 같은 TS 전용 구문이 그대로 남아
브라우저가 파싱조차 못 한다. 이것이 위험한 이유는 **빌드가 에러 없이 성공**한다는 점이다: `pnpm fe
build`는 초록불이고, 손상은 `ctx.audioWorklet.addModule(url)`이 실제 브라우저에서 그 URL을 가져와
파싱을 시도하는 순간에만 드러난다 — jsdom에는 `AudioContext`가 없어 어떤 자동화 테스트도 이 경로를
실행하지 않는다(아래 SMOKE.md 체크리스트 항목이 이 공백을 메우는 이유).

`?worker&url`은 대상을 Rollup 워커 빌드로 한 번 더 태워 TS→JS 트랜스파일을 거친 뒤 그 산출물의
URL만 돌려준다(Worker를 생성하지 않는다 — `AudioWorkletNode`가 필요한 건 URL이지 Worker 인스턴스가
아니다). 검증은 `pnpm fe build` 후 `dist/assets/`에 실제 `.js` 파일이 나오는지로 했다.
`fe/src/features/meeting/lib/pcm-worklet.ts`는 `addModule()`로 로드되는 별도 컨텍스트라 앱 번들의
import를 쓸 수 없다는 제약도 같이 걸려 있다 — 상수를 복제해 유지한다.

---

## 큐 — 취소와 `mark_processing`의 경합 (등록 2026-09-19, **고쳐서 출하됨**)

Electron Phase 4 Part 2의 통합 검증(P4-C7) 중에 실측한 결함이다. **Phase 4 범위 밖의
웹 흐름 결함**이라 여기에 남긴다 — 고친 커밋은 `0859727`(`be/worker/damwha_worker/db/queue.py`).

`mark_processing`에 job 가드가 없었다. 취소가 `claim()`과 이 호출 사이에 들어오면, 취소는
`job.status`와 `meeting.status`만 바꾸고 `current_job_id`·`processing_version`은 그대로 두므로
meeting 가드(`id=%s AND current_job_id=%s AND processing_version=%s`)를 그냥 통과했다. 그러면
이 UPDATE가 `markCancelled`가 쓴 `failed`를 `processing`으로 되돌린다.

- **그 뒤 회의는 도달 불가다.** 취소는 409(진행 중인 job이 없다), 재처리도 409(status가
  done/failed가 아니다). 사람이 화면에서 빠져나올 길이 없다.
- **창이 넓다.** `jobs.py`의 `build_models()`가 이 호출보다 앞이라, 모델을 받아야 하면
  claim~`mark_processing` 사이가 분 단위로 벌어진다.
- 수정은 같은 파일의 `set_stage`·`heartbeat`가 이미 쓰는 규칙을 그대로 건 것이다 —
  `AND EXISTS (SELECT 1 FROM job WHERE id=%s AND status='running')`. `worker_id` 대신
  `job.status`를 보는 이유는 이 호출부가 `worker_id`를 들고 있지 않고, 취소·reaper·재처리
  셋 다 job을 `running` 밖으로 내보내기 때문이다.

**후속으로 볼 것:** 같은 경합이 취소 쪽에도 있다 — 취소가 `current_job_id`를 비우지 않으므로,
job을 `running` 밖으로 내보내는 다른 경로(reaper·재처리)와 meeting 가드만 보는 다른 UPDATE가
있는지 한 번 훑을 값이 있다.

## 라이브 회의의 제목이 버려진다 (등록 2026-09-20, P3)

Phase 5 통합 검증 회차에서 관측했다 — 완료 기준은 아니다. 증거는
[Phase 5 결과 §5](../../docs/superpowers/reports/2026-09-19-electron-phase-5-operational-hardening-results.md)에 있다.

"새 회의 기록하기 → 실시간 녹음" 대화상자의 제목 칸에 `C9 probe`를 넣고 시작하면 사이드바는
그 제목을 보여주지만, 실제로 생성된 행의 제목은 폴백인 `녹음 2026-09-20 16:10`이었다.

같은 회차에서 **서버 쪽 세션이 녹음 시작보다 약 55초 늦게 생기는 것**도 함께 관측됐다
(`POST /api/meetings/live` → `enqueued job ... type=live_session`). 그 전까지 화면은
"첫 발화를 기다리고 있어요"였고 DB에는 회의 행도 `live_session` 행도 없었다. 제목이 그
지연 생성 경로에서 떨어지는지 같이 본다.

## 재처리의 상태 확인이 트랜잭션 밖이다 (등록 2026-09-24, P3)

Phase 6b-3 코덱스 스펙 리뷰 #1의 앞 절반. `MeetingsService.reprocess`
(`be/src/meetings/meetings.service.ts:223`)는 회의가 `done`/`failed`인지 트랜잭션 **밖에서** 보고,
`bumpVersionForReprocess`(`meetings.repository.ts:215`)는 상태를 다시 보지 않는다. 재처리 요청 둘이
동시에 들어오면 job 둘이 enqueue되고 늦은 쪽이 `current_job_id`가 된다. 밀려난 job은 끝까지 돈다.

- 6b-3이 막은 것은 그 경합의 **끝** 하나다 — 밀려난 job이 중단 한도를 태울 때 회수가 새 실행의
  회의를 `failed`로 덮던 것(세 벌의 `fail_meetings`에 `current_job_id` 가드, 스펙 §6.1).
- 남은 것: 중복 enqueue 자체, 밀려난 job의 결과 쓰기(`processing_version` 가드가 막는지 확인 필요).
- 고칠 방향: 트랜잭션 안에서 `SELECT … FOR UPDATE`로 상태를 다시 보거나, `bumpVersionForReprocess`가
  `WHERE status IN ('done','failed')`를 걸고 0행이면 409.

## `--once` 스캔이 실패해도 worker를 재시작한다 — 같은 신분의 자식 둘 (등록 2026-09-24, P3)

Phase 6b-3 코덱스 스펙 리뷰 #2. `desktop/src/services/supervisor.ts:544`의 `reapOwnOnceBefore`는 스캔
실패·예외에도 재시작을 계속한다(Phase 5의 의도 — 스캔은 재시작을 막지 않는다). `WORKER_ID`는 앱 실행
내내 같으므로(`config.ts`의 `RUN_WORKER_ID`), 옛 supervisor의 `--once` 자식이 살아남은 채 새
supervisor가 뜨면 새 supervisor의 자기 고아 회수(`__main__.py:132`)가 그 자식의 job을 거둔다
(`interruptions` +1). 새 자식이 재claim한 뒤 옛 자식의 늦은 heartbeat·stage·실패·반납은 신분이 같아
소유권 가드(`locked_by=%s AND status='running'`)를 통과한다.

- 6b-3이 키우지 않았다 — 옛 규칙에서도 같은 겹침이 `attempts`를 먹었다.
- 고칠 방향: 스캔 실패 시 재시작을 막거나(가용성 비용), 실행별 펜싱(claim이 발급하는 토큰을 모든 소유권
  가드에 더한다).

---

## 업로드 처리 시간 — 재 본 것과 기각한 것 (등록 2026-12-15)

앱 `worker.log`의 단계별 시간(M2 16GB, large-v3-turbo·mlx)으로는 12.7분 회의 161초 중 diarize 66초(41%)·STT 79초(49%)·화자 임베딩 13초다. 그 밖의 단계는 합쳐 5초가 안 된다.

- **출하 — diarize 청크 프레임 공유**(`worker/damwha_worker/models/pyannote_diar.py`의 `SharedChunkFrames`). diarize 시간의 85%가 WeSpeaker 임베딩이었고, pyannote가 같은 10초 청크를 화자 슬롯 3개마다 ResNet에 다시 통과시키고 있었다. 18분 회의(`mtg_21`) diarize 94.7초 → 41.7초, 세그먼트 110개의 경계·라벨 전부 동일.
- **기각 — temperature 사다리 단축.** `bench_stt_batching.py --temperatures`로 `mtg_34`(영어 음성을 `ko`로 디코딩, 앞 139초 발화)를 쟀다. 기본 사다리 127.8초·반복 루프 0건, `(0, 0.2)` 73.2초·필터가 109단어 제거, `(0,)` 42.1초지만 "기억나는 거"가 수십 번 반복되는 루프가 `drop_repetition_loops`를 **통과**했다. 이 파일에서는 폴백이 출력을 구한다 — `1976f520`의 "폴백 출력은 어차피 버려진다"는 관측은 파일에 따라 다르다.
- **기각 — diarize와 STT 병렬 실행.** 둘 다 GPU를 쓴다. `mtg_21`에서 순차 44.5 + 160.8 = 205.3초, 스레드로 동시에 돌리면 벽시계 235.5초(diarize 92.9초, STT 235.5초). 출력은 같고 더 느리다.
- **남은 후보:** STT가 clip마다 30초 창으로 올림해 디코딩한다(`mtg_34` 낭비 배수 2.27). span 묶기는 `1976f520`에서 창 48 → 44(1.09배)로 재서 효과가 작았다.
- **출하 — 색인 배치를 길이로 묶기**(2026-12-23, `bge_embed.py`의 `_length_batches`). 긴 발화 하나가 배치 32개를 같은 길이로 패딩시켜 발화 33~37개 색인에 59~74초가 걸렸다. 합성 문장(M2, CPU)으로 길이가 섞인 36개 31.7초 → 6.4초, 60자 이하 150개 3.2초로 동일, 벡터 동일. 배치를 8로 고정하면 각각 9.0초·4.0초라 짧은 발화에서 오히려 느려진다.
- **출하 — 요약 먼저, 빈 전사는 렌즈 LLM 생략**(2026-12-23). 후속 job은 요약 → 색인 → 렌즈 순으로 돈다. 총 시간은 같고 요약이 색인·렌즈를 기다리지 않는다.
- **출하 — 화자 분리 뒤 torch GPU 캐시 비우기**(2026-12-23, #285). 31분 회의(`mtg_28`, M2 16GB, large-v3-turbo)를 적용 전후로 번갈아 3회씩 쟀다. 프로세스 메모리 피크 평균 12.7 → 10.8GiB, 스왑으로 밀려난 양 12.6 → 9.8GiB. 전사는 303초 → 296초(-2.3%)로 회차 편차와 비슷해 속도 개선으로 보지 않는다. 화자 분리 구간 1,272개는 전부 같고, 전사문은 적용 전끼리도 매번 약 1% 다르며 전후 차이도 그 범위다.
- 상태: **프레임 공유, 색인 배치, 후속 job 순서, 빈 전사 생략, GPU 캐시 비우기 출하**
