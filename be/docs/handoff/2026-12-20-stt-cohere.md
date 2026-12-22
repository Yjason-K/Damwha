# 작업 준비 — Cohere Transcribe 2 도입 영향도와 수정 범위

**작성** 2026-12-20 · **기준** `dev` `3e9038c2` · **이슈** #186 · **상태** 조사만 함, 코드 변경 없음

스파이크 수치와 의존성 대안은 #186에 있다. 여기에는 **그 뒤에 바뀐 것, 이슈에 없는 위험, 파일 단위 수정 범위,
작업 순서**를 적는다. 아래에서 "확인"은 코드·PyPI·HF에서 직접 본 것이고, 모델을 돌린 측정은 이번에 하지 않았다.

## 1. 결론

- **영향도는 중간이다.** 전사 엔진은 `Transcriber` 프로토콜 뒤에 있어 VAD·화자 분리·화자 식별·요약·렌즈 코드는
  그대로다. 대신 네 곳(contracts, worker, be, fe)의 모델 선택 규칙과 데스크톱 번들의 mlx 핀이 함께 바뀐다.
- **Whisper는 두고 선택지로 추가한다.** 프리셋 기본값은 바꾸지 않는다.
- **DB 마이그레이션은 필요 없다.** `whisper_model` 키를 유지하고 Cohere를 GPU 전용으로 막는다는 전제다.
- **위험은 UI가 아니라 두 곳에 있다.** mlx 버전업(기존 Whisper·요약 LLM도 같이 영향)과 Cohere 어댑터의 출력 변환이다.

## 2. #186 이후 새로 확인한 것

### 2.1 스파이크 조건이 바뀌었다

| 항목 | 스파이크 (12-11) | 지금 | 할 일 |
|---|---|---|---|
| mlx-audio | 0.6.10 | 0.6.12 (12-15) | **0.6.12를 쓴다.** 0.6.11에서 단어 정렬 코드가 새로 쓰였다([#1295](https://github.com/Blaizzy/mlx-audio/pull/1295), [#1301](https://github.com/Blaizzy/mlx-audio/pull/1301)). Cohere 코드는 0.6.11과 0.6.12가 같다 |
| HF 저장소 | 12-11 시점 | 12-14에 수정됨, `e7a14c47621a0b2f905fe22e42f601ac0e218201` | 리비전을 고정한다. 무엇이 바뀌었는지는 미확인 |
| filelock | 4.2.1 | 0.6.12는 `>=4.3.0` 요구 | `-P filelock==4.3.0` |

→ 이슈의 **타임스탬프 수치(+0.14초, 길이 0인 단어 0개)는 0.6.12에 그대로 적용할 수 없다.** 다시 잰다.

`uv lock`은 임시 복사본에서 0.6.10·0.6.11·0.6.12 모두 성공했다. 바뀌는 패키지 목록은 이슈와 같고 filelock만
4.3.0이다. `huggingface-hub`와 `tokenizers`는 바뀌지 않는다. 설치와 실행은 하지 않았다.

### 2.2 어댑터에서 틀리기 쉬운 것

1. **단어 앞 공백이 없다 (확인).** Whisper는 단어에 앞 공백을 붙여 주고 `align.py`는 `"".join(w.text)`로 잇는다.
   Cohere는 공백을 뗀 단어를 준다. 그대로 넣으면 한국어·영어 전사가 **전부 붙어 나온다.** 어댑터가 공백을 붙인다.
   일본어·중국어는 붙이지 않는다(#102와 같은 문제).
2. **정렬에 실패한 단어는 사라진다 (확인).** 실패한 단어는 `words`에 없고 `text`와 `unaligned_words`에만 남는다.
   우리는 단어만 쓰므로 발화가 조용히 빠진다. 구간 시각을 나눠 배정하는 대체 처리와 로그가 필요하다.
   기호만 있는 단어는 `unaligned_words`에도 안 남는다.
3. **4초 미만 구간.** 모델 카드는 짧은 VAD 구간을 합치고 언어를 명시하라고 권한다. `prepare_stt_spans`는
   200ms 패딩으로 겹치는 구간만 합친다. Cohere용 병합이 필요한지 측정해서 정한다.
4. **`auto` 언어.** 감지한 언어를 돌려주지 않아 `whisper_mlx.py`처럼 첫 결과를 재사용할 수 없다. 구간마다
   다시 감지하므로 짧은 구간에서 언어가 흔들릴 수 있다.
5. **확률이 없다.** `confidence=None`이면 `drop_stock_hallucination`은 아무것도 버리지 않는다. 즉 이 필터는
   Cohere에서 꺼진 것과 같다. 기침·키보드 소리 구간으로 환각이 나오는지 따로 본다.

### 2.3 이슈의 범위 설정과 코드가 어긋나는 것

- **라이브 전사.** 이슈는 범위 밖이라고 했지만 `build_live_models`가 같은 `whisper_model`을 읽는다
  (`registry.py:58`). 설정에서 Cohere를 고르면 라이브도 Cohere가 된다. 가만히 두면 제외되지 않는다.
- **CPU 조합.** `devices.stt=cpu`는 faster-whisper로 간다. Cohere는 MLX 전용이라 돌 수 없다. `light` 프리셋이
  `stt: cpu`라서 `--preset light --whisper-model cohere…`만으로도 이 조합이 된다.
- **CLI.** 이슈에는 영향 없음이지만 `WHISPER_MODELS`를 그대로 받으므로 CLI와 MCP에 새 값이 자동으로 열린다.

## 3. 먼저 정할 것

| # | 질문 | 추천 | 이유 |
|---|---|---|---|
| 1 | 라이브에도 쓰나 | **같이 쓴다.** 단, 짧은 클립 측정을 통과할 때만 | 따로 두면 "Cohere일 때 라이브는 어떤 Whisper?" 규칙이 생기고, 그 모델의 다운로드·삭제 보호(`model_job_refs`)까지 바꿔야 한다 |
| 2 | Cohere + CPU | **API가 400으로 거절**, UI는 전사 GPU 스위치를 켠 채 잠근다 | `gpu`를 CPU로 바꿔 주지 않는 기존 규칙과 같다 |
| 3 | `whisper_model` 이름을 바꾸나 | **유지**, 값 `cohere-transcribe-2`만 추가 | 이름을 바꾸면 payload v7, 저장된 설정, SQL 함수, CLI 옵션까지 번진다 |
| 4 | 기본값 전환 | **안 한다** | 실제 회의 비교 뒤 따로 결정한다 |

1번이 작업량을 가장 크게 바꾼다.

## 4. 수정 범위 (추천안 기준)

| 영역 | 파일 | 내용 | 위험 |
|---|---|---|---|
| contracts | `packages/contracts/src/index.ts` | 모델 값 추가, "이 모델이 이 장치를 지원하나" 규칙 | 낮음 |
| worker 의존성 | `pyproject.toml`, `uv.lock` | mlx 0.32.5, mlx-audio 0.6.12, sounddevice 0.5.3 | **높음** — Whisper·요약 LLM 회귀 |
| worker 어댑터 | `models/cohere_mlx.py` (신규) | 로딩, 구간별 호출, 단어 변환, 대체 처리 | **높음** — §2.2 |
| worker 배선 | `models/registry.py` | 배치·라이브 빌더 두 곳의 분기 | 중간 |
| worker 명세 | `models/specs.py`, `contracts.py` | 저장소·리비전·받을 파일·크기, `WhisperModel` 값. `_stt_specs`는 모든 모델에 faster 행을 만드므로 예외 처리 | 중간 |
| be | `settings/processing-config.ts`, `settings/resolve-processing.ts` | Cohere + CPU 거절 | 중간 |
| be | `models/model-jobs.ts`, `models/models-view.ts` | faster용 Cohere의 다운로드 요청과 목록 행 제외 | 중간 |
| fe | `features/settings/lib/presets.ts`, `ui/processing-settings-form.tsx` | 라벨, GPU 스위치 잠금 | 낮음 |
| desktop | `scripts/mlx-pin.txt` | 아래 핀 | 중간 — 번들 재검증 |
| 평가·문서 | `scripts/eval_stt.py`, `docs/MODELS.md`, `be/CLAUDE.md` | `cohere` 런, 모델 표, STT 백엔드 설명 | 낮음 |

**제품 코드·설정은 약 14개 파일**이고 테스트가 더해진다. 같이 고쳐야 하는 테스트:
`test_structure.py`(장치→백엔드 대조), `test_model_specs.py`, `models-view.spec.ts`, `resolve-processing.spec.ts`,
`processing-config.spec.ts`, fe 설정 폼 테스트.

**안 바뀌는 것:** DB 스키마, `job` payload 버전(값만 추가), 화자 분리·식별, 요약·렌즈, 검색, 공유.

**되돌릴 때:** Cohere를 저장한 뒤 옛 앱으로 내리면 저장된 설정을 못 읽어 기본값(large-v3-turbo)으로 돌아간다
(`settings.service.ts:19`). 큐에 남은 Cohere 작업은 옛 워커에서 실패한다.

`mlx-pin.txt`에 넣을 값 (PyPI에서 확인):

```
VERSION=0.32.5
mlx https://files.pythonhosted.org/packages/bc/0f/7627a22bb471231c4e0c4bd0e451d30920a3dd7e4b51f09ebbb2b0a5eb02/mlx-0.32.5-cp312-cp312-macosx_15_0_arm64.whl 2d6eb9f9253459670177caada380e6ff7bada9fadd86344ed02465d1d0fc6cef
mlx-metal https://files.pythonhosted.org/packages/28/1a/7c90ef75e831b9cc8ce01b8461d04b05ce9579318c77723131e1097ddfc6/mlx_metal-0.32.5-py3-none-macosx_15_0_arm64.whl 4d1803083d1d04092ebb0fdbc1e204bbc6c4c1ddce3732a2409b33ff3b04e26c
```

## 5. 작업 순서

1. **§3의 네 가지를 정하고 spec을 쓴다.** contracts와 패키징이 바뀌므로 `docs/superpowers/` 기록 대상이다.
2. **재측정 (저장소 밖 venv, 0.6.12).** 여기서 막히면 멈춘다.
   - 참조 전사 CER이 스파이크(3.37%)와 비슷한가
   - **VAD 구간 단위로 돌려도** 그 수치가 나오는가. 스파이크의 CER은 파일을 통째로 넣은 값이라 실제 경로와 다르다
   - `unaligned_words`가 나오는 비율, 길이 0이거나 순서가 뒤집힌 단어
   - 0.3~4초 클립, 기침·키보드·무음 구간의 출력
3. **PR 1 — 의존성만.** mlx·mlx-audio 버전업, `mlx-pin.txt`, Whisper·요약·임베딩·화자 분리 회귀, 번들 검사.
   Cohere와 분리해 두면 회귀가 났을 때 원인이 하나다.
4. **PR 2 — worker.** 어댑터, 명세, 배선. 공백과 정렬 실패 테스트를 먼저 쓴다.
5. **PR 3 — contracts·be·fe.** 선택지를 여는 단계라 마지막에 넣는다. worker의 목록 대조 테스트가 contracts를
   읽으므로 `WHISPER_MODELS` 값 추가는 worker 사본과 같은 PR에 둔다.
6. **실제 회의로 끝까지 확인.** 다운로드 → 전사 → 화자 → 요약, 라이브 1회, Whisper와 비교한 결과 문서.

## 6. 시작 전 준비물

- 모델 4.3 GB. 이 맥(M4 Pro 48 GB)의 기본 HF 캐시에는 아직 없다.
- 스파이크에 쓴 37분 48초 녹음과 참조 전사. 스파이크는 M2 16 GB에서 했고, 이 맥에 파일이 있는지는 확인하지 못했다.
- 메모리는 16 GB 맥에서도 확인한다. 스파이크 피크는 Cohere 4.72 GB, Whisper large-v3 3.85 GB였다.
- 받을 파일은 지정한다. 저장소에 `tests/audio/` 샘플이 섞여 있다. `alignment_tokenizer/`는 꼭 포함한다.

## 7. 지켜볼 것

- 숫자를 한글로 푸는 경향(8 → "여덟")이 검색·요약에 주는 영향. 구현은 범위 밖, 측정만 한다.
- 용어 사전(#128)은 Cohere에서 할 수 없다. 모델이 프롬프트와 어휘 지정을 지원하지 않는다.
- Gemma 4(#165)도 mlx 버전업이 필요할 수 있다. PR 1을 먼저 끝내면 같이 쓸 수 있다.
