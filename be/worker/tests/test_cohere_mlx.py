"""Cohere Transcribe 2 어댑터 — mlx 없이 도는 단위 테스트(순수 로직 + 가짜 모델)."""

import importlib
import logging
import sys
from types import SimpleNamespace

import pytest

from damwha_worker import errors
from damwha_worker.contracts import parse_models
from damwha_worker.models import cohere_mlx as cm
from damwha_worker.models.base import SpeechSpan, Word

# ── plan_cuts: 조용한 지점에서 자르기 ─────────────────────────────────


def _energy(span_ms: int, quiet_at_ms: list[int], quiet_len_ms: int = 400) -> list[float]:
    frames = [1.0] * (span_ms // 10)
    for q in quiet_at_ms:
        for f in range(q // 10, (q + quiet_len_ms) // 10):
            if f < len(frames):
                frames[f] = 0.0
    return frames


def test_plan_cuts_short_span_is_not_cut():
    assert cm.plan_cuts(_energy(30_000, []), 30_000, 35_000) == []
    assert cm.plan_cuts(_energy(35_000, []), 35_000, 35_000) == []


def test_plan_cuts_picks_the_quiet_stretch_inside_the_search_window():
    # 32.0~32.4초가 조용하다 → 그 한가운데 근처에서 자른다
    cuts = cm.plan_cuts(_energy(60_000, [32_000]), 60_000, 35_000)
    assert len(cuts) == 1
    # 400 ms 쉼 안의 300 ms 창 중 마지막(동점→늦은 쪽)의 한가운데 = 32.25초 — 쉼 가장자리가 아니다
    assert 32_150 <= cuts[0] <= 32_300


def test_plan_cuts_ignores_quiet_outside_the_window():
    # 20초의 쉼은 창(30~35초) 밖 → 쓰지 않는다. 창 안이 균일하면 늦은 쪽(목표 근처)
    cuts = cm.plan_cuts(_energy(60_000, [20_000]), 60_000, 35_000)
    assert 30_000 <= cuts[0] <= 35_000


def test_plan_cuts_every_piece_fits_max_chunk_for_a_148s_span():
    span = 147_800
    energy = _energy(span, [31_000, 64_000, 97_000, 131_000])
    cuts = cm.plan_cuts(energy, span, 35_000)
    bounds = [0, *cuts, span]
    pieces = [b - a for a, b in zip(bounds, bounds[1:], strict=False)]
    assert all(0 < p <= 35_000 for p in pieces)
    assert cuts == sorted(cuts)
    # 쉼마다 잘렸다
    for q, c in zip([31_000, 64_000, 97_000, 131_000], cuts, strict=True):
        assert q <= c <= q + 400


def test_plan_cuts_does_not_cut_a_single_quiet_frame_inside_speech():
    # 10 ms짜리 폐쇄음 무음(단어 안)보다 300 ms 쉼을 고른다
    energy = [1.0] * 6_000
    energy[3_300] = 0.0  # 33.0초: 한 프레임만 조용
    for f in range(3_100, 3_140):  # 31.0~31.4초: 400 ms 쉼
        energy[f] = 0.05
    cuts = cm.plan_cuts(energy, 60_000, 35_000)
    assert 31_000 <= cuts[0] <= 31_400


def test_split_in_parts_halves_near_the_middle():
    energy = _energy(20_000, [9_000])
    cuts = cm.split_in_parts(energy, 20_000, 2)
    assert len(cuts) == 1 and 9_000 <= cuts[0] <= 9_400
    assert len(cm.split_in_parts(_energy(40_000, []), 40_000, 4)) == 3


# ── 의심 판정 ──────────────────────────────────────────────────────


def test_suspect_reasons():
    ok = cm.PieceResult(text="안녕하세요 오늘 회의를 시작하겠습니다")
    assert cm.suspect_reason(ok, 5_000) is None
    assert cm.suspect_reason(cm.PieceResult(error="boom"), 5_000) == "error"
    assert cm.suspect_reason(cm.PieceResult(text=""), 3_000) == "empty"
    # 짧은 구간의 빈 출력은 VAD 오검출일 수 있다 — 의심하지 않는다
    assert cm.suspect_reason(cm.PieceResult(text=""), 1_000) is None
    # 30초 구간에 글자 10개 = 초당 0.33자 → 창 하나가 통째로 빠진 모양
    assert cm.suspect_reason(cm.PieceResult(text="가" * 10), 30_000) == "sparse"
    assert cm.suspect_reason(cm.PieceResult(text="가" * 40), 30_000) is None
    looped = cm.PieceResult(text="네 " * 500, hit_token_budget=True)
    assert cm.suspect_reason(looped, 30_000) == "token_budget"
    gap = cm.PieceResult(text="가" * 200, empty_windows_ms=[35_000])
    assert cm.suspect_reason(gap, 70_000) == "empty_window"


# ── 공백 규칙 ──────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("language", "text", "want"),
    [
        ("ko", "안녕하세요", False),
        ("en", "hello", False),
        ("ja", "こんにちは", True),
        ("zh", "你好", True),
        ("auto", "안녕하세요 여러분", False),
        ("auto", "こんにちは世界", True),
        ("auto", "你好 hello world", False),  # 글자 과반이 라틴 → 공백 있음
    ],
)
def test_no_space_language(language, text, want):
    assert cm.no_space_language(language, text) is want


# ── 정렬 실패 단어 되살리기 ───────────────────────────────────────────


def test_revive_unaligned_tail_after_last_timed_word():
    # mlx-audio는 정렬 못 한 **뒤쪽** 단어를 index(호출 안 순번)와 함께 준다
    timed = [("하나", 1_000, 1_400), ("둘", 1_500, 1_800)]
    unaligned = [{"text": "셋", "index": 2}, {"text": "넷넷", "index": 3}]
    out, n = cm.revive_unaligned(timed, unaligned, 500, 4_800)
    assert n == 2
    assert [w[0] for w in out] == ["하나", "둘", "셋", "넷넷"]
    # 1.8~4.8초를 글자 수 1:2로 나눈다
    assert out[2] == ("셋", 1_800, 2_800)
    assert out[3] == ("넷넷", 2_800, 4_800)


def test_revive_unaligned_whole_call():
    unaligned = [{"text": t, "index": i} for i, t in enumerate(["가", "나", "다", "라"])]
    out, n = cm.revive_unaligned([], unaligned, 10_000, 14_000)
    assert n == 4
    assert out == [
        ("가", 10_000, 11_000),
        ("나", 11_000, 12_000),
        ("다", 12_000, 13_000),
        ("라", 13_000, 14_000),
    ]


def test_revive_unaligned_in_the_middle_between_neighbours():
    timed = [("a", 0, 100), ("c", 900, 1_000)]
    out, n = cm.revive_unaligned(timed, [{"text": "b", "index": 1}], 0, 2_000)
    assert n == 1 and out == [("a", 0, 100), ("b", 100, 900), ("c", 900, 1_000)]


def test_revive_unaligned_bad_index_goes_last():
    out, n = cm.revive_unaligned([("a", 0, 100)], [{"text": "z", "index": 99}], 0, 500)
    assert n == 1 and out == [("a", 0, 100), ("z", 100, 500)]


def test_revive_unaligned_nothing_to_do():
    timed = [("a", 0, 100)]
    assert cm.revive_unaligned(timed, [], 0, 500) == (timed, 0)


def test_count_anomalies():
    words = [Word("a", 0, 100, None), Word("b", 100, 100, None), Word("c", 50, 60, None)]
    assert cm.count_anomalies(words) == (1, 1)


# ── STTOutput 변환 ──────────────────────────────────────────────────


def _out(segments, text=None, unaligned=None, gen=10):
    return SimpleNamespace(
        text=text if text is not None else " ".join(s["text"] for s in segments),
        segments=segments,
        unaligned_words=unaligned,
        generation_tokens=gen,
        alignment_error=None,
    )


def test_result_from_output_shifts_times_to_absolute_ms():
    out = _out(
        [
            {
                "start": 0.0,
                "end": 5.0,
                "text": "안녕 하세요",
                "words": [
                    {"word": "안녕", "start": 0.5, "end": 0.9},
                    {"word": "하세요", "start": 1.0, "end": 1.62},
                ],
            }
        ]
    )
    r = cm.result_from_output(out, 60_000, 5_000, 1024)
    assert r.timed == [("안녕", 60_500, 60_900), ("하세요", 61_000, 61_620)]
    assert r.n_windows == 1 and r.empty_windows_ms == [] and not r.hit_token_budget


def test_result_from_output_flags_an_empty_internal_window_and_budget():
    out = _out(
        [
            {"start": 0.0, "end": 34.0, "text": "가나다", "words": []},
            {"start": 34.0, "end": 70.0, "text": "", "words": []},
        ],
        gen=2048,
    )
    r = cm.result_from_output(out, 0, 70_000, 1024)
    assert r.empty_windows_ms == [36_000]
    assert r.hit_token_budget


# ── 오케스트레이션 (가짜 run_piece) ─────────────────────────────────


def _flat_energy(start, end):
    return [1.0] * ((end - start) // 10)


def _speech(start, end, *, words_per_s=3, prefix="w"):
    """[start,end] 구간에 초당 words_per_s 단어를 정렬된 상태로 돌려주는 가짜 결과."""
    n = max(1, (end - start) * words_per_s // 1000)
    step = (end - start) // n
    timed = [(f"{prefix}{i}말", start + i * step, start + i * step + step // 2) for i in range(n)]
    return cm.PieceResult(text=" ".join(t for t, _, _ in timed), timed=timed)


def test_transcribe_spans_splits_long_span_and_keeps_absolute_times():
    seen = []

    def run_piece(s, e):
        seen.append((s, e))
        return _speech(s, e)

    spans = [SpeechSpan(1_000, 4_000), SpeechSpan(10_000, 157_800)]
    words, st = cm.transcribe_spans(
        spans, "ko", run_piece, _flat_energy, max_chunk_ms=35_000, split_long=True, retry=True
    )
    assert seen[0] == (1_000, 4_000)
    assert all(e - s <= 35_000 for s, e in seen)
    assert seen[1][0] == 10_000 and seen[-1][1] == 157_800
    assert st["n_split_from"] == 1 and st["n_calls"] == len(seen) == 6
    assert st["n_retried"] == 0 and st["n_lost"] == 0
    assert all(w.text.startswith(" ") and w.confidence is None for w in words)
    assert all(1_000 <= w.start_ms <= 157_800 for w in words)
    assert st["n_words"] == len(words)
    for key in (
        "start_ms",
        "end_ms",
        "n_words",
        "n_unaligned",
        "n_fallback_words",
        "text_chars",
        "attempts",
        "suspect",
        "lost",
        "elapsed_s",
    ):
        assert key in st["calls"][0]


def test_raw_mode_passes_span_whole_and_records_stats():
    seen = []

    def run_piece(s, e):
        seen.append((s, e))
        return cm.PieceResult(text="")  # 147초 출력 통째 유실 재현

    words, st = cm.transcribe_spans(
        [SpeechSpan(0, 147_800)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=False,
        retry=False,
    )
    assert seen == [(0, 147_800)] and words == []
    c = st["calls"][0]
    assert c["suspect"] and c["lost"] and c["attempts"] == 1
    assert st["n_lost"] == 1 and st["n_split_from"] == 0


def test_retry_splits_a_suspect_call_and_recovers(caplog):
    seen = []

    def run_piece(s, e):
        seen.append((s, e))
        if e - s > 20_000:  # 긴 입력에서만 결정적으로 비는 모델
            return cm.PieceResult(text="")
        return _speech(s, e)

    words, st = cm.transcribe_spans(
        [SpeechSpan(0, 30_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    c = st["calls"][0]
    assert c["suspect"] and not c["lost"] and c["attempts"] == 2
    assert c["suspect_reason"] == "empty" and c["final_reason"] is None
    assert len(seen) == 3  # 원래 1번 + 반쪽 2번
    assert words and st["n_retried"] == 1 and st["n_lost"] == 0


def test_retry_gives_up_marks_lost_and_logs(caplog):
    def run_piece(s, e):
        return cm.PieceResult()  # 매번 빈 출력 (매번 예외인 경우는 아래에서 다시 던진다)

    with caplog.at_level(logging.WARNING, logger="damwha_worker"):
        words, st = cm.transcribe_spans(
            [SpeechSpan(0, 20_000)],
            "ko",
            run_piece,
            _flat_energy,
            max_chunk_ms=35_000,
            split_long=True,
            retry=True,
        )
    c = st["calls"][0]
    # 1 + 반쪽 + 앞뒤 문맥 + 4분의 1 + 밀린 반쪽
    assert words == [] and c["lost"] and c["attempts"] == 5
    assert "still suspect" in caplog.text


def test_retry_skips_levels_with_too_short_pieces():
    calls = []

    def run_piece(s, e):
        calls.append((s, e))
        return cm.PieceResult(text="")

    _, st = cm.transcribe_spans(
        [SpeechSpan(0, 6_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    # 6초: 쪼개는 단계는 조각이 4초 미만이라 건너뛰고, 앞뒤 문맥 시도만 한다
    assert st["calls"][0]["attempts"] == 2 and calls == [(0, 6_000), (0, 11_000)]


def test_unaligned_words_are_revived_inside_the_call():
    def run_piece(s, e):
        return cm.PieceResult(
            text="하나 둘 셋",
            timed=[("하나", s + 100, s + 400)],
            unaligned=[{"text": "둘", "index": 1}, {"text": "셋", "index": 2}],
        )

    words, st = cm.transcribe_spans(
        [SpeechSpan(5_000, 7_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    assert [w.text for w in words] == [" 하나", " 둘", " 셋"]
    assert all(5_000 <= w.start_ms <= w.end_ms <= 7_000 for w in words)
    assert st["n_unaligned"] == 2 and st["n_fallback_words"] == 2
    assert st["calls"][0]["n_fallback_words"] == 2
    assert st["calls"][0]["unaligned_words"] == ["둘", "셋"]
    assert st["calls"][0]["fallback_chars"] == 2


def test_japanese_words_get_no_leading_space():
    def run_piece(s, e):
        return cm.PieceResult(
            text="こんにちは世界", timed=[("こんにちは", s, s + 500), ("世界", s + 500, s + 900)]
        )

    words, _ = cm.transcribe_spans(
        [SpeechSpan(0, 1_000)],
        "ja",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    assert "".join(w.text for w in words) == "こんにちは世界"


def test_repetition_loop_is_dropped_and_progress_reported():
    def run_piece(s, e):
        loop = [("네", s + i, s + i) for i in range(50)]
        return cm.PieceResult(text="회의 " + "네 " * 50, timed=[("회의", s, s + 300), *loop])

    progress = []
    words, st = cm.transcribe_spans(
        [SpeechSpan(0, 2_000), SpeechSpan(3_000, 4_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=False,
        on_progress=lambda d, t: progress.append((d, t)),
    )
    assert [w.text for w in words] == [" 회의", " 회의"]
    assert st["n_repetition_dropped"] == 100
    assert st["n_zero_len"] == 100 and progress == [(2_000, 3_000), (3_000, 3_000)]


# ── CohereMlx 생성자 ────────────────────────────────────────────────


def test_constructor_validates():
    t = cm.CohereMlx("cohere-transcribe-2")
    assert t.max_chunk_ms == 35_000 and t.split_long and t.retry
    assert t.memory_limit_bytes is None and t.last_stats == {}
    with pytest.raises(ValueError, match="unknown"):
        cm.CohereMlx("large-v3")
    with pytest.raises(ValueError, match="max_chunk_s"):
        cm.CohereMlx("cohere-transcribe-2", max_chunk_s=60)


# ── contracts · registry ────────────────────────────────────────────


def _process_payload(model: str, stt: str) -> dict:
    return {
        "schema_version": 5,
        "meeting_id": "mtg_1",
        "audio_key": "meetings/x/original.wav",
        "processing_version": 0,
        "reprocess": False,
        "models": {
            "whisper_model": model,
            "language": "ko",
            "devices": {"diarization": "cpu", "stt": stt},
            "preset": "custom",
            "preset_revision": None,
            "summary_model": "mlx-community/Qwen3.5-4B-8bit",
            "diarization": {"model": "d", "min_speakers": None, "max_speakers": None},
            "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
        },
        "identify": {"threshold": 0.8, "suggest_threshold": 0.6},
        "followups": {"lens": True, "summary": True},
    }


def test_contract_accepts_cohere_model():
    assert parse_models(_process_payload("cohere-transcribe-2", "gpu")).whisper_model == (
        "cohere-transcribe-2"
    )


@pytest.fixture
def registry(monkeypatch):
    """test_structure의 방식 그대로: 무거운 모듈을 가짜로 끼우고 registry를 새로 import한다."""

    def fake(module: str, cls: str) -> None:
        mod = type(sys)(f"damwha_worker.models.{module}")
        setattr(
            mod, cls, type(cls, (), {"__init__": lambda self, *a, **k: None, "backend": module})
        )
        monkeypatch.setitem(sys.modules, mod.__name__, mod)

    fake("whisper_mlx", "MlxWhisper")
    fake("whisper_faster", "FasterWhisper")
    fake("ecapa_embed", "EcapaEmbedder")
    fake("pyannote_diar", "PyannoteDiarizer")
    silero = type(sys)("damwha_worker.models.silero_vad")
    silero.SileroVAD = silero.StreamingSileroVAD = type("Vad", (), {})
    monkeypatch.setitem(sys.modules, silero.__name__, silero)
    device = type(sys)("damwha_worker.models.device")
    device.torch_device = lambda d: d
    monkeypatch.setitem(sys.modules, device.__name__, device)
    import damwha_worker.models as models_pkg

    name = "damwha_worker.models.registry"
    monkeypatch.setitem(sys.modules, name, None)
    monkeypatch.delitem(sys.modules, name)
    monkeypatch.setattr(models_pkg, "registry", None, raising=False)
    monkeypatch.delattr(models_pkg, "registry")
    return importlib.import_module(name)


@pytest.mark.parametrize("builder", ["build_models", "build_live_models"])
def test_registry_builds_cohere_on_gpu(registry, builder):
    settings = type("S", (), {"hf_token": None, "diarization_model_dir": None})()
    process = _process_payload("cohere-transcribe-2", "gpu")
    payload = process if builder == "build_models" else {"process": process}
    models = getattr(registry, builder)(payload, settings)
    assert isinstance(models.transcriber, cm.CohereMlx)


@pytest.mark.parametrize("builder", ["build_models", "build_live_models"])
def test_registry_rejects_cohere_on_cpu(registry, builder):
    settings = type("S", (), {"hf_token": None, "diarization_model_dir": None})()
    process = _process_payload("cohere-transcribe-2", "cpu")
    payload = process if builder == "build_models" else {"process": process}
    # 다른 백엔드로 내리지 않고(재현성), 다시 돌려도 같은 payload라 PERMANENT다.
    with pytest.raises(errors.WorkerError, match="only on the MLX GPU") as exc:
        getattr(registry, builder)(payload, settings)
    assert exc.value.code == errors.INVALID_PAYLOAD
    assert exc.value.kind is errors.ErrorKind.PERMANENT


def test_retry_halves_keep_unaligned_index_within_each_half():
    """쪼갠 조각의 unaligned index는 조각 안 순번이다 — 이을 때 앞 조각 단어 수만큼 밀어야
    되살린 단어가 제 조각의 이웃 사이에 놓인다."""

    def run_piece(s, e):
        if e - s > 20_000:
            return cm.PieceResult(text="")
        return cm.PieceResult(
            text="앞 중 끝 " + "다" * 60,  # sparse 판정을 넘길 만큼의 텍스트
            timed=[("앞", s + 100, s + 500), ("끝", s + 900, s + 1_200)],
            unaligned=[{"text": "중", "index": 1}],
        )

    words, st = cm.transcribe_spans(
        [SpeechSpan(0, 30_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    assert [w.text for w in words] == [" 앞", " 중", " 끝"] * 2
    for i in (1, 4):  # 되살린 "중"은 같은 조각의 "앞"과 "끝" 사이
        assert words[i - 1].end_ms == words[i].start_ms
        assert words[i].end_ms == words[i + 1].start_ms
    assert st["calls"][0]["n_fallback_words"] == 2


def test_when_all_attempts_are_suspect_a_loop_is_not_chosen():
    def run_piece(s, e):
        if e - s > 20_000:  # 원래 호출: 예산을 다 쓴 반복 루프(글자는 많다)
            return cm.PieceResult(
                text="네 " * 300, timed=[("네", s, s)] * 300, hit_token_budget=True
            )
        return cm.PieceResult(text="가", timed=[("가", s, s + 200)])  # 조각들은 sparse

    words, st = cm.transcribe_spans(
        [SpeechSpan(0, 30_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    c = st["calls"][0]
    assert c["lost"] and c["suspect_reason"] == "token_budget" and c["final_reason"] == "sparse"
    assert {w.text for w in words} == {" 가"}


# ── Nano 실측 실패 모양 (rec2 595–743 s, 2026-12-21) ─────────────────
# 5창 raw 호출에서 창 하나(32.5 s)가 1024토큰 반복 루프(1028자, 초당 31.7자)로 축퇴했고,
# 호출 전체 토큰은 1659라 '1024 × 창 수' 예산 판정을 못 넘었다. 정렬은 그 뒤 1017단어를 놓쳤다.


def test_a_looping_window_inside_a_multi_window_call_is_suspect():
    out = _out(
        [
            {"start": 0.0, "end": 31.0, "text": "가" * 200, "words": []},
            {"start": 31.0, "end": 63.46, "text": "네네 " * 514, "words": []},
            {"start": 63.46, "end": 95.0, "text": "다" * 210, "words": []},
        ],
        gen=1400,
    )
    r = cm.result_from_output(out, 0, 95_000, 1024)
    assert not r.hit_token_budget
    assert r.loop_windows_ms == [32_460]
    assert cm.suspect_reason(r, 95_000) == "loop"


def test_normal_fast_speech_window_is_not_a_loop():
    out = _out(
        [
            {"start": 0.0, "end": 30.0, "text": "가" * 360, "words": []},
            {"start": 30.0, "end": 60.0, "text": "가" * 300, "words": []},
        ]
    )
    r = cm.result_from_output(out, 0, 60_000, 1024)  # 초당 12자 — 빠른 말
    assert r.loop_windows_ms == [] and cm.suspect_reason(r, 60_000) is None


def test_mostly_unaligned_call_is_suspect():
    many = [{"text": "말", "index": i} for i in range(1, 40)]
    r = cm.PieceResult(text="말 " * 40, timed=[("말", 0, 200)], unaligned=many)
    assert cm.suspect_reason(r, 20_000) == "unaligned"
    few = cm.PieceResult(text="말 " * 40, timed=[("말", 0, 200)] * 36, unaligned=many[:4])
    assert cm.suspect_reason(few, 20_000) is None


def test_loop_reason_is_not_preferred_when_all_attempts_are_suspect():
    def run_piece(s, e):
        if e - s > 20_000:
            # 루프 단어가 서로 다르고 길이가 있어 반복 필터를 통과한다 — 고르면 그대로 남는다
            timed = [(f"루{i}", s + i * 90, s + i * 90 + 80) for i in range(300)]
            return cm.PieceResult(
                text=" ".join(t for t, _, _ in timed), timed=timed, loop_windows_ms=[30_000]
            )
        return cm.PieceResult(text="가", timed=[("가", s, s + 200)])

    words, st = cm.transcribe_spans(
        [SpeechSpan(0, 30_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    assert st["calls"][0]["suspect_reason"] == "loop"
    assert {w.text for w in words} == {" 가"}


# ── 문맥 재시도 (Nano 실측: rec2 658–690 s) ─────────────────────────
# 조각을 아무리 잘게 나눠도 첫 조각이 같은 시각(658.15 s)에서 시작하면 계속 루프였고,
# 앞뒤 5초 문맥을 붙인 호출은 복구됐다(probe). 쪼개기는 조각 시작을 바꾸지 못한다.


def test_context_retry_recovers_when_splitting_keeps_the_same_start():
    seen = []

    def run_piece(s, e):
        seen.append((s, e))
        if s == 10_000:  # 이 시각에서 시작하는 입력은 길이와 무관하게 루프
            return cm.PieceResult(text="네" * 900, hit_token_budget=True)
        return _speech(s, e)

    words, st = cm.transcribe_spans(
        [SpeechSpan(10_000, 40_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    c = st["calls"][0]
    assert c["attempts"] == 3 and not c["lost"] and c["final_reason"] is None
    assert seen[-1] == (5_000, 45_000)  # 앞뒤 5초 문맥
    # 문맥 구간의 단어는 버리고 조각 안 단어만 남긴다(중간점 기준)
    assert words and all(10_000 <= (w.start_ms + w.end_ms) // 2 < 40_000 for w in words)


def test_clip_to_piece_keeps_midpoints_inside_and_revives_first():
    res = cm.PieceResult(
        text="a b c d",
        timed=[("a", 4_000, 4_500), ("b", 9_800, 10_400), ("c", 12_000, 12_500)],
        unaligned=[{"text": "d", "index": 3}],
    )
    out = cm.clip_to_piece(res, 10_000, 14_000, 5_000, 19_000, " ")
    # b의 중간점 10.1 s는 안, a는 밖. d는 c 뒤~문맥 끝(19 s)에 되살아나 중간점 15.75 s → 밖
    assert [t for t, _, _ in out.timed] == ["b", "c"]
    assert out.text == "b c" and out.unaligned == [] and out.n_prerevived == 0
    out2 = cm.clip_to_piece(res, 10_000, 19_000, 5_000, 19_000, " ")
    assert [t for t, _, _ in out2.timed] == ["b", "c", "d"] and out2.n_prerevived == 1


def test_a_loop_in_one_half_keeps_the_retry_suspect():
    def run_piece(s, e):
        if e - s > 20_000 or s == 0:  # 원래 호출과 첫 반쪽은 창 루프
            return cm.PieceResult(
                text="가" * 400, timed=[("가", s, s + 100)], loop_windows_ms=[e - s]
            )
        return _speech(s, e)

    _, st = cm.transcribe_spans(
        [SpeechSpan(0, 30_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    # 반쪽은 첫 조각의 루프를 물려받아 의심. 문맥(0 미만은 0)·4분의 1·밀린 반쪽도
    # 모두 s==0 조각을 가져 루프 → 끝까지 의심
    assert st["calls"][0]["attempts"] == 5 and st["calls"][0]["lost"]


def test_context_retry_counts_words_it_revived():
    def run_piece(s, e):
        if s == 10_000:
            return cm.PieceResult(text="네" * 900, hit_token_budget=True)
        r = _speech(s, e)
        # 문맥 호출: 한가운데 단어 5개만 정렬 실패로 돌려준다(의심 기준 10단어·20% 아래)
        mid = len(r.timed) // 2
        r.unaligned = [
            {"text": t, "index": mid + i} for i, (t, _, _) in enumerate(r.timed[mid : mid + 5])
        ]
        r.timed = r.timed[:mid] + r.timed[mid + 5 :]
        return r

    words, st = cm.transcribe_spans(
        [SpeechSpan(10_000, 40_000)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
    )
    c = st["calls"][0]
    assert c["attempts"] == 3 and not c["lost"]
    assert c["n_fallback_words"] == 5 and st["n_fallback_words"] == 5


# ── 재시도·되살리기 경로의 결함 (codex 검토, 2026-12-21) ─────────────


def _run(run_piece, span=(0, 30_000), **kw):
    return cm.transcribe_spans(
        [SpeechSpan(*span)],
        "ko",
        run_piece,
        _flat_energy,
        max_chunk_ms=35_000,
        split_long=True,
        retry=True,
        **kw,
    )


@pytest.mark.parametrize("failure", ["raises", "empty"])
def test_a_failed_piece_is_not_hidden_by_its_neighbours(failure):
    # 원래 호출은 빈 출력. 재시도에서 0 ms에서 시작하는 조각만 실패하고 나머지는 정상 발화다.
    # 나머지 글자 수로 "정상" 판정이 나면 그 조각의 발화가 경고 없이 빠진다.
    def run_piece(s, e):
        if e - s == 30_000:
            return cm.PieceResult()
        if s == 0:
            if failure == "raises":
                raise RuntimeError("boom")
            return cm.PieceResult()
        return _speech(s, e)

    _, st = _run(run_piece)
    c = st["calls"][0]
    assert c["lost"] and c["final_reason"] is not None


def test_unaligned_words_of_a_retry_piece_stay_inside_that_piece():
    cuts = []

    def run_piece(s, e):
        if e - s == 30_000:
            return cm.PieceResult()
        if s == 0:
            cuts.append(e)
            # 앞 조각의 마지막 단어는 5초에서 끝난다
            return cm.PieceResult(
                text="가 " * 60, timed=[(f"a{i}", i * 80, i * 80 + 60) for i in range(60)]
            )
        r = _speech(s, e)
        r.unaligned = [{"text": "앞", "index": 0}, {"text": "머리", "index": 1}]
        return r

    words, st = _run(run_piece)
    assert st["calls"][0]["attempts"] == 2 and not st["calls"][0]["lost"]
    revived = [w for w in words if w.text.strip() in ("앞", "머리")]
    assert len(revived) == 2
    assert all(w.start_ms >= cuts[0] for w in revived)


def test_clip_to_piece_keeps_the_unaligned_verdict():
    # 문맥 호출이 전부 정렬 실패면, 균등 보간한 시각으로 "복구"된 것으로 치면 안 된다
    res = cm.PieceResult(
        text=" ".join(["말"] * 40),
        unaligned=[{"text": "말", "index": i} for i in range(40)],
    )
    out = cm.clip_to_piece(res, 10_000, 40_000, 5_000, 45_000, " ")
    assert cm.suspect_reason(out, 30_000) == "unaligned"


def test_clip_to_piece_clamps_word_times_to_the_piece():
    res = cm.PieceResult(text="b c", timed=[("b", 9_800, 10_400), ("c", 13_700, 14_200)])
    out = cm.clip_to_piece(res, 10_000, 14_000, 5_000, 19_000, " ")
    assert out.timed == [("b", 10_000, 10_400), ("c", 13_700, 14_000)]


def test_context_retry_does_not_reach_past_the_end_of_the_audio():
    seen = []

    def run_piece(s, e):
        seen.append((s, e))
        if s == 10_000:
            return cm.PieceResult(text="네" * 900, hit_token_budget=True)
        return _speech(s, e)

    _run(run_piece, span=(10_000, 40_000), audio_end_ms=40_000)
    assert seen[-1] == (5_000, 40_000)


def test_snapshot_uses_the_spec_revision_and_patterns(monkeypatch):
    from damwha_worker.models import specs

    seen = {}
    hub = type(sys)("huggingface_hub")
    hub.snapshot_download = lambda **kw: seen.update(kw) or "/x"
    monkeypatch.setitem(sys.modules, "huggingface_hub", hub)

    assert cm.CohereMlx("cohere-transcribe-2")._snapshot(local_files_only=True) == "/x"

    spec = specs.spec_for("stt", "cohere-transcribe-2", "mlx")
    assert seen["repo_id"] == spec.repo_id
    assert seen["revision"] == spec.revision
    assert tuple(seen["allow_patterns"]) == spec.allow_patterns
    assert seen["local_files_only"] is True


# ── 복구되지 않는 예외, 언어 검증, 재시도 로그 ──────────────────────────


def test_a_piece_whose_every_call_raises_reraises_the_last_exception():
    # Metal 메모리 부족처럼 계속 나는 오류 — 삼키면 회의가 빈 전사로 done이 된다.
    raised = []

    def run_piece(s, e):
        raised.append(RuntimeError(f"metal: out of memory {len(raised)}"))
        raise raised[-1]

    with pytest.raises(RuntimeError) as exc:
        _run(run_piece)
    assert len(raised) > 1  # 재시도는 했다
    assert exc.value is raised[-1]


def test_a_single_call_that_raises_is_reraised_when_retry_is_off():
    boom = RuntimeError("boom")

    def run_piece(s, e):
        raise boom

    with pytest.raises(RuntimeError) as exc:
        cm.transcribe_spans(
            [SpeechSpan(0, 30_000)], "ko", run_piece, _flat_energy,
            max_chunk_ms=35_000, split_long=True, retry=False,
        )
    assert exc.value is boom


def test_an_exception_followed_by_a_good_retry_is_recovered():
    n = {"calls": 0}

    def run_piece(s, e):
        n["calls"] += 1
        if n["calls"] == 1:
            raise RuntimeError("transient")
        return _speech(s, e)

    words, st = _run(run_piece)
    assert words
    assert st["n_retried"] == 1 and st["n_lost"] == 0


def test_exceptions_mixed_with_empty_output_stay_on_the_lost_path():
    # 한 번이라도 모델이 출력을 냈다면(빈 출력 포함) 계속 나는 오류로 보지 않는다.
    def run_piece(s, e):
        if e - s == 30_000:
            return cm.PieceResult()
        raise RuntimeError("boom")

    _, st = _run(run_piece)
    assert st["n_lost"] == 1


def test_every_piece_is_judged_on_its_own_calls():
    # 앞 조각이 정상이었다고 뒤 조각의 "전부 예외"가 가려지지 않는다.
    def run_piece(s, e):
        if e > 30_000:  # 둘째 span에 닿는 호출 전부(앞 문맥을 붙인 재시도 포함)
            raise RuntimeError("second span is broken")
        return _speech(s, e)

    with pytest.raises(RuntimeError, match="second span is broken"):
        cm.transcribe_spans(
            [SpeechSpan(0, 30_000), SpeechSpan(30_000, 60_000)], "ko", run_piece, _flat_energy,
            max_chunk_ms=35_000, split_long=True, retry=True,
        )


def test_unsupported_language_fails_permanently_before_the_model_loads(monkeypatch):
    # 언어 목록이 생기기 전에 저장된 자유 문자열. 재시도해도 같은 payload다.
    t = cm.CohereMlx("cohere-transcribe-2")
    monkeypatch.setattr(t, "_ensure_model", lambda: pytest.fail("model must not load"))

    with pytest.raises(errors.WorkerError) as exc:
        t.transcribe("x.wav", "한국어", [SpeechSpan(0, 1000)])
    assert exc.value.code == errors.INVALID_PAYLOAD
    assert exc.value.kind is errors.ErrorKind.PERMANENT
    assert "한국어" in str(exc.value)


def test_recovered_retries_are_logged_without_transcript_text(caplog):
    n = {"calls": 0}

    def run_piece(s, e):
        n["calls"] += 1
        if n["calls"] == 1:
            return cm.PieceResult()  # 빈 출력 → 의심 → 재시도
        return _speech(s, e, prefix="비밀단어")

    with caplog.at_level(logging.WARNING, logger="damwha_worker"):
        words, st = _run(run_piece, span=(12_000, 42_000))
    assert words and st["n_retried"] == 1
    recovered = [r.getMessage() for r in caplog.records if "recovered" in r.getMessage()]
    assert len(recovered) == 1
    assert "12000-42000 ms" in recovered[0] and "empty" in recovered[0]
    assert "비밀단어" not in caplog.text


# ── codex 리뷰(PR 2)에서 나온 두 경우 ────────────────────────────────


def test_clip_to_piece_keeps_an_empty_inner_window_suspect():
    # 문맥 호출(최대 45초)은 모델 안에서 창 둘로 나뉜다. 한 창이 통째로 비었으면 남은 글자가
    # 많아도 "복구"가 아니다 — 그 창의 발화가 빠졌다.
    res = _speech(5_000, 40_000)
    res.empty_windows_ms = [10_000]
    out = cm.clip_to_piece(res, 10_000, 45_000, 5_000, 50_000, " ")
    assert cm.suspect_reason(out, 35_000) == "empty_window"


def test_a_loop_hidden_behind_another_reason_is_not_preferred():
    # 쪼갠 재시도의 앞 조각은 빈 출력, 뒤 조각은 긴 반복 루프 — 합친 결과의 사유는 앞 조각의
    # "empty"다. 사유만 보면 루프가 아닌 후보로 뽑혀 글자가 가장 많다는 이유로 채택된다.
    # 두 낱말이 번갈아 도는 루프 — 같은 낱말의 연속만 지우는 마지막 반복 필터는 못 잡는다.
    loop = [("반복" if i % 2 else "루프") for i in range(400)]
    loop_text = " ".join(loop)

    def run_piece(s, e):
        if e - s == 30_000:
            return _speech(s, e, words_per_s=0)  # 원 호출: 글자가 거의 없다(sparse)
        if s == 0:
            return cm.PieceResult()
        return cm.PieceResult(text=loop_text, hit_token_budget=True,
                              timed=[(t, s + i * 10, s + i * 10 + 5) for i, t in enumerate(loop)])

    words, st = _run(run_piece)
    c = st["calls"][0]
    assert c["lost"]
    assert "반복" not in "".join(w.text for w in words)
