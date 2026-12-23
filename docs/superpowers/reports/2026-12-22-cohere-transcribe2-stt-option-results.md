# Cohere Transcribe 2 전사 모델 선택지 추가 — 결과 (#186)

- 작성일: 2026-12-22
- 스펙: [`specs/2026-12-22-cohere-transcribe2-stt-option-design.md`](../specs/2026-12-22-cohere-transcribe2-stt-option-design.md)
- 계획: [`plans/2026-12-22-cohere-transcribe2-stt-option.md`](../plans/2026-12-22-cohere-transcribe2-stt-option.md)
- 브랜치 (각각 앞의 것 위에 쌓았다, 대상은 `dev`):
  1. `chore/mlx-0.32.5` — mlx 버전업과 문서 이동
  2. `feat/issue-186-cohere-worker` — 워커 어댑터, 받기 명세, 배선
  3. `feat/issue-186-cohere-option` — 계약, be, fe, CLI 테스트, 문서
- 측정 기기: Apple M4 Pro 48 GB. 16 GB 맥(M2)의 전체 경로 측정은 [도입 테스트 결과 §3.4.1](2026-12-21-cohere-transcribe2-adoption-test-results.md)에 있다.

## 1. 완료 기준별 판정

| # | 기준 (스펙 §5) | 판정 | 근거 |
|---|---|---|---|
| 1 | 2B를 고르지 않은 상태에서 테스트가 통과하고 Whisper 전사·요약이 버전업 전과 같이 끝난다 | 충족 | §2, §3 |
| 2 | 설정에서 2B를 고르면 다운로드가 뜨고, 업로드한 한국어 녹음이 요약·렌즈까지 `done` | 충족 (API로 확인, 화면 조작은 하지 않음) | §4 |
| 3 | 라이브 녹음 10분 이상 | **미확인** | 마이크가 필요하다. 사용자와 함께 한다 |
| 4 | 2B + CPU는 어느 경로로도 400, 워커에 닿으면 재시도 없이 실패 | 충족 | §4, 워커 테스트 |
| 5 | 앱의 다운로드로 받은 2B가 네트워크 없이 적재되어 전사가 끝난다 | 충족 | §4 |
| 6 | 모델 목록에 faster 행이 없고, 사용 중이면 삭제가 409 | 충족 | §4 |
| 7 | 패키징한 데스크톱 앱에서 2번 | **미확인** | 번들용 파이썬 빌드가 새 핀으로 통과하는 것까지만 봤다(§2) |
| 8 | 결과 문서 | 이 문서 | |

## 2. PR 1 — mlx 0.31.2 → 0.32.5

같은 녹음(rec2, 25.6분)을 버전업 전후에 `large-v3-turbo`로 한 번씩 돌렸다. 참조는 클로바 기계 전사다.

| | mlx 0.31.2 | mlx 0.32.5 |
|---|---|---|
| CER | 14.11% | 14.08% |
| 전사 시간 | 101.8초 | 94.2초 |
| 단어 수 | 3,525 | 3,525 |

두 출력의 글자 차이는 0.33%다. 멈춤 신호(CER +1%p, 시간 +20%)에 해당하지 않는다. 실행은 각 1회다.

- 함께 움직인 것: mlx-audio 0.6.12 추가, transformers 5.12.1 → 5.14.1, sounddevice 0.5.3 등(`uv.lock`).
- 전체 경로 스모크(일회용 DB, turbo, 요약 4B): `process_meeting`·`extract_lenses`·`summarize_meeting` 모두 `done`. 검색 임베딩(bge-m3)도 벡터를 낸다.
- `desktop/scripts/mlx-pin.txt`: PyPI의 0.32.5 `macosx_15_0_arm64` 휠 주소·해시와 대조해 넣었다. `desktop/scripts/build-python.sh`가 새 핀으로 끝까지 돈다(exit 0).
- 스모크는 `SMOKE.md`의 스크립트 대신 도입 테스트의 전체 경로 벤치로 돌렸다(dev DB를 쓰지 않기 위해). 화자 등록 스모크는 돌리지 않았다.

## 3. 테스트

PR 3 브랜치 끝에서:

| 대상 | 명령 | 결과 |
|---|---|---|
| 전체 빌드 | `pnpm build` | 통과 |
| 전체 테스트 | `pnpm test` | be 1243, fe 1195, desktop 1926, cli 169, site 58, share 107, contracts 13, share-format 28, share-view 17 — 실패 0 |
| 워커 | `cd be/worker && uv run pytest -q` | 1200 통과 |
| 워커 lint | `uv run ruff check .` | 통과 (`ruff format --check`는 `dev`부터 16개 파일이 걸려 기준에서 뺐다) |
| fe 타입·lint | `tsc -b`, `eslint .` | 통과 (기존 경고 1건) |

각 코드 작업은 실패하는 테스트를 먼저 확인하고 고쳤다. 어댑터의 "전 호출 예외 → 다시 던짐"과 언어 검증은 구현 줄을 지우는 변이로 테스트가 실패하는 것을 확인했다.

## 4. dev 환경에서 끝까지 확인

API를 `:3100`에 띄우고(사용자의 실사용 앱이 `:3000`을 쓰고 있었다) dev DB와 워커로 확인했다. dev DB는 비어 있었고, 확인 뒤 처리 설정을 원래 값으로 되돌렸다. 회의 `mtg_1`이 dev DB에 남아 있다.

| 확인 | 결과 |
|---|---|
| `GET /models` | 2B는 `mlx` 행 하나. faster 행 없음 |
| `POST /models/download` `(stt, cohere-transcribe-2, faster)` | 400 `invalid_model` |
| `POST /models/delete` → `download` (`mlx`) | 삭제 job `done` → 다운로드가 진행률을 보이며 `done`, `installed: yes`. 캐시에는 명세의 10개 파일만 있다 |
| `PUT /settings/processing` 2B + `stt: cpu` | 400 `whisper_model 'cohere-transcribe-2' requires devices.stt='gpu' (got 'cpu')` |
| 업로드 오버라이드 `{preset: light, whisper_model: 2B}` | 같은 400 |
| 재처리 `{processing: {whisper_model: 2B, devices: {stt: cpu}}}` | 같은 400 |
| 2B + gpu 저장 뒤 rec2 업로드 (워커는 `HF_HUB_OFFLINE=1`) | `process_meeting` → `index_meeting`·`extract_lenses`·`summarize_meeting` 모두 `done`. 발화 289개 |
| 같은 회의 재처리 (2B) | `processing_version` 1로 다시 `done` |
| 설정이 2B일 때 2B 삭제 | 409 `model_in_use_by_settings` |

설정 화면의 동작(전사 GPU 스위치 잠금, GPU 비적격 기기에서 항목 비활성)은 fe 테스트로만 확인했고 브라우저에서 눌러 보지는 않았다.

## 5. 독립 리뷰에서 나온 것

- **설계(codex).** 카탈로그 확장이 워커의 명세 생성을 깨는 점과 실패 판정 규칙의 모호함을 구현 전에 고쳤다(스펙 머리의 설계 리뷰 항목).
- **PR 2(codex).** 실제 결함 두 건을 고쳤다. 문맥을 붙인 재시도(최대 45초)에서 모델 내부 창 하나가 통째로 비어도 복구로 채택되던 것, 그리고 쪼갠 재시도의 앞 조각이 빈 출력이고 뒤 조각이 반복 루프일 때 "루프 아님"으로 뽑히던 것이다. 수정 뒤에도 rec2(3,800단어)와 rec5(6,455단어)의 전사는 수정 전과 단어·시각까지 같다.
- **PR 3(codex).** 병합을 막을 결함은 없었다. 세 가지를 보강했다: 저장된 값이 2B + 전사 CPU일 때(옮겨 온 DB) 전사 GPU 스위치가 꺼진 채 잠기던 것을 풀었고, 지원 백엔드 대조 테스트가 TS 표의 전개 구문을 못 보고 통과하던 것과 명세 행 중복을 못 잡던 것을 막았다. codex는 i18n 리소스와 demo·seed 데이터는 끝까지 추적하지 못했다고 밝혔다. Whisper 모델 이름을 손으로 적은 곳은 be의 프리셋·설정·payload 스키마뿐이고 모두 카탈로그를 따른다.
- **그대로 둔 것.** 한 구간의 모든 시도가 반복 루프면 그중 글자가 가장 많은 결과를 전사에 넣는다(`lost` 경고와 마지막 반복 필터는 걸린다). 도입 테스트에서 측정한 동작이고 실제 실패 3건은 모두 복구됐지만, 서로 다른 낱말이 번갈아 도는 루프는 반복 필터를 통과할 수 있다.

## 6. 스펙에서 달라진 것

- **옛 자유 문자열 언어.** 언어 목록 도입 전에 저장된 값(`한국어`, `kor` 등)이 2B에 닿으면 모델을 올리기 전에 `invalid_payload`(PERMANENT)로 닫는다. 스펙에 없던 방어다.
- **오류 코드.** 2B + CPU와 명세 없는 전사 모델 job은 새 코드 없이 `invalid_payload`를 쓴다.
- **"전 시도 예외"의 판정.** 결과 객체에 예외를 싣지 않고 조각마다 모델 호출 수와 예외 수를 세어 판정한다.
- **fe 모델 카드.** `rows.ts`·`preset-need.ts`는 고치지 않았다. 기존 규칙으로 2B의 `mlx` 행을 찾는다. 전사 장치가 CPU인 설정에서는 2B 행 라벨에 기존 규칙대로 "· GPU용"이 붙는다.

## 7. 되돌릴 때

2B를 저장한 뒤 옛 앱으로 내리면 저장된 설정을 읽지 못해 기본값(`large-v3-turbo`)으로 돌아간다. 큐에 남은 2B job은 옛 워커에서 `invalid_payload`로 실패한다. 받아 둔 모델 파일(약 4.3 GB)은 HF 캐시에 남는다. 다음 릴리스 노트에 적는다.

## 8. 남은 것

- 라이브 10분 녹음(기준 3)과 패키징한 앱에서의 확인(기준 7).
- 설정 화면을 브라우저에서 직접 눌러 보는 확인.
- `lost` 구간의 화면 전달(별도 이슈로 등록할지 사용자 결정), 반복 필터 보강, 메모리 캐시 한도는 범위 밖이다(스펙 §2).
- 워커의 job claim 중복(#271)은 이 작업과 무관하게 열려 있다. 이번 dev 확인의 두 번 처리에서는 나오지 않았다.
- 모델 라이선스: 빌더 점검 때 Hugging Face API로 확인한 값은 Apache-2.0, 게이트 없음이다. 이번 다운로드도 저장소 접근 조건 없이 끝났다. 모델 카드 본문은 다시 읽지 않았다.
