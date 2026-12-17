"""어댑터 계약 테스트 — 실모델 없이 sys.modules stub으로 kwargs를 검증한다."""

import logging
import sys
import types
from typing import Literal, assert_never

import pytest

from damwha_worker.models.base import SpeechSpan
from tests.word_boundaries import WORD_BOUNDARY_CASES

SPANS = [SpeechSpan(500, 3_200), SpeechSpan(4_000, 9_900)]
FLAT_S = [0.5, 3.2, 4.0, 9.9]


def _install_fake_mlx(monkeypatch, calls, loads=None, word_texts=(" 안녕",)):
    fake_core = types.ModuleType("mlx.core")
    fake_core.set_memory_limit = lambda n: None
    fake_core.array = lambda a: ("mx", a)
    fake_mlx = types.ModuleType("mlx")
    fake_mlx.core = fake_core

    fake_audio = types.ModuleType("mlx_whisper.audio")

    def load_audio(file, sr=16000):
        if loads is not None:
            loads.append((file, sr))
        return ["pcm", file]

    fake_audio.load_audio = load_audio

    fake_whisper = types.ModuleType("mlx_whisper")

    def transcribe(audio, **kwargs):
        calls.append({"audio": audio, **kwargs})
        # 실제 mlx_whisper.transcribe는 감지/지정된 언어를 결과에 되돌려준다.
        return {
            "language": kwargs.get("language") or "ko",
            "segments": [
                {
                    "words": [
                        {"word": text, "start": 0.5, "end": 0.9, "probability": 0.9}
                        for text in word_texts
                    ]
                }
            ],
        }

    fake_whisper.transcribe = transcribe
    fake_whisper.audio = fake_audio
    monkeypatch.setitem(sys.modules, "mlx", fake_mlx)
    monkeypatch.setitem(sys.modules, "mlx.core", fake_core)
    monkeypatch.setitem(sys.modules, "mlx_whisper", fake_whisper)
    monkeypatch.setitem(sys.modules, "mlx_whisper.audio", fake_audio)
    # 스냅샷 해석은 캐시 우선 헬퍼를 타고 진짜 hub 캐시를 읽는다 (스펙 §6.6-b) — 이 계약
    # 테스트는 그 자리를 대신하고, 어댑터가 **경로를** 넘기는지만 본다.
    from damwha_worker.models.whisper_mlx import MlxWhisper

    monkeypatch.setattr(
        MlxWhisper, "_snapshot", lambda self, local_files_only: f"/snapshots/{self._repo}"
    )


def _install_fake_faster(monkeypatch, calls, segment_ends=(0.9,), word_texts=(" 안녕",)):
    fake_fw = types.ModuleType("faster_whisper")

    class WhisperModel:
        def __init__(self, size, device=None, compute_type=None, local_files_only=False):
            # 캐시 우선 (스펙 §6.6-b) — 첫 시도는 언제나 오프라인이다.
            assert local_files_only is True

        def transcribe(self, wav_path, **kwargs):
            calls.append(kwargs)
            segments = [
                types.SimpleNamespace(
                    start=end - 0.4,
                    end=end,
                    words=[
                        types.SimpleNamespace(word=text, start=end - 0.4, end=end, probability=0.9)
                        for text in word_texts
                    ],
                )
                for end in segment_ends
            ]
            return iter(segments), None

    fake_fw.WhisperModel = WhisperModel
    monkeypatch.setitem(sys.modules, "faster_whisper", fake_fw)


@pytest.mark.parametrize("backend", ["mlx", "faster"])
@pytest.mark.parametrize("language, word_texts, expected", WORD_BOUNDARY_CASES)
def test_issue_102_adapters_preserve_word_boundaries(
    monkeypatch, backend: Literal["mlx", "faster"], language, word_texts, expected
):
    calls = []
    # Whitespace-only model words are still discarded; retained words are lossless.
    raw_words = [*word_texts, " \t"]
    match backend:
        case "mlx":
            _install_fake_mlx(monkeypatch, calls, word_texts=raw_words)
            from damwha_worker.models.whisper_mlx import MlxWhisper

            transcriber = MlxWhisper("large-v3-turbo")
        case "faster":
            _install_fake_faster(monkeypatch, calls, word_texts=raw_words)
            from damwha_worker.models.whisper_faster import FasterWhisper

            transcriber = FasterWhisper("large-v3-turbo")
        case unreachable:
            assert_never(unreachable)

    words = transcriber.transcribe("a.wav", language)

    assert [w.text for w in words] == word_texts
    assert "".join(w.text for w in words).strip() == expected


def test_mlx_calls_once_per_clip_with_guards(monkeypatch):
    # mlx-whisper의 다중 clip seek 루프는 일부 clip 출력을 드랍한다(로컬 재현).
    # clip마다 개별 호출해야 하며, 매 호출에 가드 kwargs가 포함되어야 한다.
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    words = MlxWhisper("large-v3-turbo").transcribe("a.wav", "ko", SPANS)
    assert [c["clip_timestamps"] for c in calls] == [[0.5, 3.2], [4.0, 9.9]]
    for kwargs in calls:
        assert kwargs["condition_on_previous_text"] is False
        assert kwargs["hallucination_silence_threshold"] == 2.0
        assert kwargs["word_timestamps"] is True
    # 호출 결과는 clip 순서대로 이어붙인다 (fake는 호출당 단어 1개 반환)
    assert [w.text for w in words] == [" 안녕", " 안녕"]


def test_mlx_none_spans_omits_clip(monkeypatch):
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    MlxWhisper("large-v3-turbo").transcribe("a.wav", "ko")
    (kwargs,) = calls
    assert "clip_timestamps" not in kwargs


def test_faster_passes_guards_and_clip(monkeypatch):
    calls = []
    _install_fake_faster(monkeypatch, calls)
    from damwha_worker.models.whisper_faster import FasterWhisper

    words = FasterWhisper("large-v3-turbo").transcribe("a.wav", "ko", SPANS)
    (kwargs,) = calls
    assert kwargs["clip_timestamps"] == FLAT_S
    assert kwargs["condition_on_previous_text"] is False
    assert kwargs["hallucination_silence_threshold"] == 2.0
    assert kwargs["word_timestamps"] is True
    assert [w.text for w in words] == [" 안녕"]


def test_faster_none_spans_omits_clip(monkeypatch):
    calls = []
    _install_fake_faster(monkeypatch, calls)
    from damwha_worker.models.whisper_faster import FasterWhisper

    FasterWhisper("large-v3-turbo").transcribe("a.wav", "ko")
    (kwargs,) = calls
    assert "clip_timestamps" not in kwargs


def test_mlx_empty_spans_skips_library_and_returns_empty(monkeypatch):
    # 빈 리스트 = '발화 없음' — clip_timestamps=[]가 전체 오디오로 해석되는 것을 방어
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    assert MlxWhisper("large-v3-turbo").transcribe("a.wav", "ko", []) == []
    assert calls == []


def test_faster_empty_spans_skips_library_and_returns_empty(monkeypatch):
    calls = []
    _install_fake_faster(monkeypatch, calls)
    from damwha_worker.models.whisper_faster import FasterWhisper

    assert FasterWhisper("large-v3-turbo").transcribe("a.wav", "ko", []) == []
    assert calls == []


# --- 진행 보고: clip/segment 하나가 끝날 때마다 (처리된 오디오 ms, 총 오디오 ms) ---
# SPANS 길이: 2700ms + 5900ms = 8600ms


def test_mlx_reports_progress_after_each_clip(monkeypatch):
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    seen = []
    MlxWhisper("large-v3-turbo").transcribe(
        "a.wav", "ko", SPANS, on_progress=lambda done, total: seen.append((done, total))
    )
    assert seen == [(2_700, 8_600), (8_600, 8_600)]


def test_mlx_whole_file_reports_no_progress(monkeypatch):
    # spans=None(전체 파일)은 진행 단위를 모른다 — 지어내지 않는다
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    seen = []
    MlxWhisper("large-v3-turbo").transcribe(
        "a.wav", "ko", on_progress=lambda done, total: seen.append((done, total))
    )
    assert seen == []


def test_faster_reports_progress_as_segments_stream(monkeypatch):
    # faster-whisper는 clip을 한 번에 받고 segment 제너레이터를 흘린다 —
    # segment 끝 위치(절대 오디오 시각)를 clip 누적 ms로 환산해 보고한다.
    calls = []
    _install_fake_faster(monkeypatch, calls, segment_ends=(3.2, 9.9))
    from damwha_worker.models.whisper_faster import FasterWhisper

    seen = []
    FasterWhisper("large-v3-turbo").transcribe(
        "a.wav", "ko", SPANS, on_progress=lambda done, total: seen.append((done, total))
    )
    assert seen == [(2_700, 8_600), (8_600, 8_600)]


def test_faster_progress_inside_a_clip_counts_partial(monkeypatch):
    # 첫 clip(500~3200) 중간 1500ms 지점 → 1000ms 처리
    calls = []
    _install_fake_faster(monkeypatch, calls, segment_ends=(1.5,))
    from damwha_worker.models.whisper_faster import FasterWhisper

    seen = []
    FasterWhisper("large-v3-turbo").transcribe(
        "a.wav", "ko", SPANS, on_progress=lambda done, total: seen.append((done, total))
    )
    assert seen == [(1_000, 8_600)]


def test_faster_whole_file_reports_no_progress(monkeypatch):
    calls = []
    _install_fake_faster(monkeypatch, calls)
    from damwha_worker.models.whisper_faster import FasterWhisper

    seen = []
    FasterWhisper("large-v3-turbo").transcribe(
        "a.wav", "ko", on_progress=lambda done, total: seen.append((done, total))
    )
    assert seen == []


def test_mlx_loads_audio_once_regardless_of_clip_count(monkeypatch):
    # clip마다 경로를 넘기면 mlx_whisper가 호출마다 파일 전체를 ffmpeg로 재디코드한다.
    # 디코드는 1회여야 하고, 이후 호출은 그 배열을 재사용해야 한다.
    calls, loads = [], []
    _install_fake_mlx(monkeypatch, calls, loads)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    MlxWhisper("large-v3-turbo").transcribe("a.flac", "ko", SPANS)
    assert loads == [("a.flac", 16000)]
    assert len(calls) == 2


def test_mlx_passes_decoded_array_not_path(monkeypatch):
    # 경로 문자열을 그대로 넘기면 라이브러리가 다시 디코드한다 — mx.array를 넘겨
    # 라이브러리 내부의 str 분기와 numpy→mx 변환을 둘 다 건너뛴다.
    calls, loads = [], []
    _install_fake_mlx(monkeypatch, calls, loads)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    MlxWhisper("large-v3-turbo").transcribe("a.flac", "ko", SPANS)
    for kwargs in calls:
        assert kwargs["audio"] == ("mx", ["pcm", "a.flac"])


# --- 언어: `auto`는 whisper 자동 감지(language=None)로 번역된다 ---


def test_mlx_explicit_language_passes_through(monkeypatch):
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    MlxWhisper("large-v3-turbo").transcribe("a.wav", "ko", SPANS)
    assert [c["language"] for c in calls] == ["ko", "ko"]


def test_mlx_auto_detects_once_then_reuses_for_later_clips(monkeypatch):
    # mlx_whisper는 language=None인 호출마다 파일 앞 30초로 언어를 다시 감지한다.
    # clip마다 개별 호출하는 구조라 그대로 두면 감지가 clip 수만큼 반복된다
    # (73-clip 파일이면 인코더 forward 73회). 첫 호출 결과를 재사용한다.
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    MlxWhisper("large-v3-turbo").transcribe("a.wav", "auto", SPANS)
    assert calls[0]["language"] is None
    assert [c["language"] for c in calls[1:]] == ["ko"]


def test_mlx_auto_whole_file_passes_none(monkeypatch):
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    from damwha_worker.models.whisper_mlx import MlxWhisper

    MlxWhisper("large-v3-turbo").transcribe("a.wav", "auto")
    (kwargs,) = calls
    assert kwargs["language"] is None


def test_faster_explicit_language_passes_through(monkeypatch):
    calls = []
    _install_fake_faster(monkeypatch, calls)
    from damwha_worker.models.whisper_faster import FasterWhisper

    FasterWhisper("large-v3-turbo").transcribe("a.wav", "ko", SPANS)
    (kwargs,) = calls
    assert kwargs["language"] == "ko"


def test_faster_auto_passes_none(monkeypatch):
    # faster-whisper는 한 호출 안에서 스스로 한 번만 감지한다 — 재사용 배선 불필요.
    calls = []
    _install_fake_faster(monkeypatch, calls)
    from damwha_worker.models.whisper_faster import FasterWhisper

    FasterWhisper("large-v3-turbo").transcribe("a.wav", "auto", SPANS)
    (kwargs,) = calls
    assert kwargs["language"] is None


def _stock_segments(words_per_segment):
    """세그먼트마다 (단어, 확률) 목록. 상투구 필터가 세그먼트 단위로 도는지 본다."""
    return [
        [
            {"word": f" {t}", "start": 0.5 + i * 0.4, "end": 0.9 + i * 0.4, "probability": p}
            for i, (t, p) in enumerate(seg)
        ]
        for seg in words_per_segment
    ]


STOCK_CASE = [
    [("감사합니다.", 0.3)],  # 단독 환각 — 버린다
    [("도와주셔서", 0.3), ("감사합니다.", 0.3)],  # 문장의 일부 — 남긴다
    [("감사합니다.", 0.98)],  # 확신한 실제 인사 — 남긴다
]


def test_mlx_drops_stock_hallucination_per_segment(monkeypatch, caplog):
    calls = []
    _install_fake_mlx(monkeypatch, calls)
    import mlx_whisper

    segs = _stock_segments(STOCK_CASE)
    monkeypatch.setattr(
        mlx_whisper,
        "transcribe",
        lambda audio, **kw: {"language": "ko", "segments": [{"words": s} for s in segs]},
    )
    from damwha_worker.models.whisper_mlx import MlxWhisper

    with caplog.at_level(logging.INFO, logger="damwha_worker"):
        words = MlxWhisper("large-v3-turbo").transcribe("a.wav", "ko", SPANS[:1])
    assert [w.text for w in words] == [" 도와주셔서", " 감사합니다.", " 감사합니다."]
    # 버린 세그먼트는 운영 로그로 보인다 — 기준값이 진짜 인사를 자르는지 확인할 단서
    assert "stt dropped 1 stock-phrase segment(s): 감사합니다." in caplog.text


def test_faster_drops_stock_hallucination_per_segment(monkeypatch, caplog):
    calls = []
    _install_fake_faster(monkeypatch, calls)
    import faster_whisper

    segs = _stock_segments(STOCK_CASE)

    def transcribe(self, wav_path, **kwargs):
        return iter(
            types.SimpleNamespace(
                start=s[0]["start"],
                end=s[-1]["end"],
                words=[types.SimpleNamespace(**w) for w in s],
            )
            for s in segs
        ), None

    monkeypatch.setattr(faster_whisper.WhisperModel, "transcribe", transcribe)
    from damwha_worker.models.whisper_faster import FasterWhisper

    with caplog.at_level(logging.INFO, logger="damwha_worker"):
        words = FasterWhisper("large-v3-turbo").transcribe("a.wav", "ko", SPANS[:1])
    assert [w.text for w in words] == [" 도와주셔서", " 감사합니다.", " 감사합니다."]
    assert "stt dropped 1 stock-phrase segment(s): 감사합니다." in caplog.text


def test_stt_filter_log_is_silent_when_nothing_is_dropped(caplog):
    from damwha_worker.models.base import log_stt_filters

    with caplog.at_level(logging.INFO, logger="damwha_worker"):
        log_stt_filters([], 0)
    assert caplog.text == ""


def test_stt_filter_log_counts_repetition_words(caplog):
    from damwha_worker.models.base import log_stt_filters

    with caplog.at_level(logging.INFO, logger="damwha_worker"):
        log_stt_filters([], 223)
    assert "stt dropped 223 repetition-loop word(s)" in caplog.text


def test_faster_whisper_runs_int8_on_cpu(monkeypatch):
    # gpu STT는 mlx-whisper가 맡는다 — faster-whisper는 cpu(int8) 경로 하나뿐이다.
    # test_offline_load.py는 huggingface_hub이 없는 CI venv에서 통째로 skip되므로 여기 둔다.
    seen = []
    fake_fw = types.ModuleType("faster_whisper")

    class WhisperModel:
        def __init__(self, size, device=None, compute_type=None, local_files_only=False):
            seen.append((device, compute_type))

    fake_fw.WhisperModel = WhisperModel
    monkeypatch.setitem(sys.modules, "faster_whisper", fake_fw)
    from damwha_worker.models.whisper_faster import FasterWhisper

    FasterWhisper("large-v3-turbo")

    assert seen == [("cpu", "int8")]
