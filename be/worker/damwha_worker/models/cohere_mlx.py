"""Cohere Transcribe 2 (mlx-audio `cohere_asr_v2`) STT 어댑터 — 도입 테스트(#186) 프로토타입.

mlx-audio 0.6.12 코드를 읽고 확인한 사실이 이 모듈의 규칙을 정한다 (근거는 각 상수 주석):

- `Model.generate`는 오디오를 35초 창으로 자른다(창 끝 5초 안에서 100 ms 평균 에너지 최소점).
  창마다 디코더를 **독립적으로** 돌리고(`max_tokens` 예산도 창마다), 창 텍스트를 이어 붙인 뒤
  정렬은 `ReferenceAligner.align_across`가 **호출 전체를 한 번에** 한다.
- 정렬 실패 단어는 `segments[*]["words"]`에서 빠지고 `STTOutput.unaligned_words`에
  `{"text": 단어, "index": 호출 안 단어 순번}`으로만 남는다. 실패는 꼬리 단위다:
  창이 하나면 `_align_row_spans`/`_time_words`가 실패하는 순간 **호출의 모든 단어**가
  unaligned가 되고(프레임 부족, 마지막 단어가 패딩에서 시작), 창이 여럿이면
  `_align_labels_across_chunks`가 정렬하지 못한 **뒤쪽 단어 전부**가 unaligned다.
  CTC 라벨이 없는 단어(구두점뿐 등)는 둘 다에서 빠진다 — 텍스트에만 남는다.
- 디코더가 창 하나에서 곧바로 EOS를 내면 그 창 텍스트는 ""다. 예외도 경고도 없다 —
  호출 출력이 통째로(또는 창 하나만큼) 사라지는 유일한 무음 경로가 이것이다.
- dither 잡음은 `mx.random.key(파형 길이)`로 만든다 → 같은 입력은 같은 출력. 같은 구간을
  그대로 다시 넣는 재시도는 결정적 실패를 못 고친다. 그래서 재시도는 구간을 쪼갠다.
- 단어에는 앞 공백이 없다. 공백 없는 언어 판정은 `language in ("ja","zh")`, `auto`면
  텍스트의 과반 글자가 한자·가나인지(`_is_chinese_or_japanese_script`)다 — 같은 규칙을 쓴다.
- confidence가 없다 → Word.confidence=None.
"""

from __future__ import annotations

import logging
import math
import time
import unicodedata
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace

from ..errors import INVALID_PAYLOAD, ErrorKind, WorkerError
from ..pipeline.stt_repetition import drop_repetition_loops
from ..pipeline.stt_stock_phrases import drop_stock_hallucination
from .base import AUTO_LANGUAGE, ProgressFn, SpeechSpan, Word, log_stt_filters
from .specs import COHERE_STT_MODEL, ModelSpec, spec_for

log = logging.getLogger("damwha_worker")


def _spec(model: str) -> ModelSpec | None:
    """받는 것(`download_model`)과 읽는 것이 갈리지 않게 받기 명세 한 곳에서 읽는다."""
    return spec_for("stt", model, "mlx") if model == COHERE_STT_MODEL else None


# payload의 language로 올 수 있는 값 (@damwha/contracts STT_LANGUAGES).
SUPPORTED_LANGUAGES = (AUTO_LANGUAGE, "ko", "en", "ja", "zh")

SAMPLE_RATE = 16_000
FRAME_MS = 10
# 창당 생성 토큰 상한. mlx-audio 기본값과 같다 — 명시하는 이유는 "예산 소진 = 반복 루프"
# 판정(TOKEN_BUDGET)이 이 값에 묶이기 때문이다. 35초 한국어 발화는 수백 토큰이면 끝난다.
MAX_TOKENS = 1024

# ── 긴 span 미리 자르기 ────────────────────────────────────────────────
# 검색 창: 목표 길이(max_chunk) 직전 5초. mlx-audio 내부 분할과 같은 폭이다.
SPLIT_SEARCH_MS = 5_000
# 단어 한가운데를 자를 위험 줄이기: 10 ms 프레임 하나가 아니라 **300 ms 이동 평균**이 가장
# 낮은 자리의 한가운데에서 자른다. 한국어 어절은 보통 200~500 ms라, 300 ms 동안 계속 조용한
# 자리는 어절 사이 쉼·숨 쉬는 자리일 가능성이 높다(어절 안의 짧은 폐쇄음 무음 10~80 ms는
# 300 ms 평균을 끌어내리지 못한다). 5초 검색 창이면 대화체에서 그런 쉼이 거의 항상 있다.
# 그래도 쉼 없이 이어지는 발화면 가장 덜 시끄러운 자리를 고른다 — 그 위험은 남는다.
SPLIT_SMOOTH_MS = 300

# ── 의심 호출 판정 ────────────────────────────────────────────────────
# prepare_stt_spans는 pad 200 ms로 맞닿은 span만 합치므로 한 span 안의 무음은 400 ms 미만이다
# — span은 거의 전부 발화다. 한국어 대화는 초당 4~7 음절이므로:
EMPTY_MIN_MS = 1_500  # 이보다 긴 구간에서 텍스트 0자 = 의심 (짧은 건 VAD 오검출일 수 있다)
SPARSE_MIN_MS = 5_000  # 이보다 긴 구간에서
SPARSE_MAX_CHARS_PER_S = 1.0  # 공백 뺀 글자가 초당 1자 미만 = 의심 (창 하나가 빈 경우를 잡는다)
# 반복 루프 창: 창마다 따로 본다. 호출 전체 토큰으로는 못 잡는다 — Nano 실측(rec2 595–743 s)에서
# 5창 호출의 한 창(32.5 s)이 1024토큰·1028자(초당 31.7자)로 축퇴했는데 호출 합계는 1659토큰이었다.
# 정상 발화는 실측 초당 4.8–8자, 빠른 한국어도 12자 안팎이다.
LOOP_MIN_WINDOW_MS = 5_000
LOOP_MIN_CHARS_PER_S = 20.0
# 정렬 실패가 많으면 단어 시각이 보간뿐이다(같은 실측: 루프 창 뒤 1017단어가 통째로 unaligned).
# 잘게 쪼개 다시 부르면 루프 창이 다른 조각과 분리돼 나머지는 정상 정렬될 수 있다.
UNALIGNED_MIN_WORDS = 10
UNALIGNED_MAX_SHARE = 0.2
LOOP_REASONS = frozenset({"token_budget", "loop"})
# 재시도는 **입력의 창 위치를 바꾸는** 시도들이다. Nano 실측(rec2 658–690 s, probe 10가지 분할)에서
# 루프는 길이보다 경계에 민감했다: 첫 조각이 658.15 s에서 시작하는 분할(2·3·4·5등분, 반쪽 −25%)은
# 길이 7.5~32 s 모두 루프였고, 앞뒤 5초 문맥(±5 s)과 반쪽 +25%만 복구됐다.
# 쪼개기만으로는 조각 시작이 그대로라 같은 소리가 같은 자리에 온다 —
# 그래서 쪼개기 사이에 문맥·밀린 경계 시도를 섞는다.
# 순서: 반쪽 → 앞뒤 문맥 → 4분의 1 → 반쪽 경계를 +25% 민 것. 의심 아닌 첫 결과에서 멈춘다.
RETRY_MIN_PIECE_MS = 4_000  # 쪼개는 시도에서 조각이 이보다 짧아지면 그 시도를 건너뛴다
RETRY_CONTEXT_MS = 5_000
RETRY_SHIFT = 0.25
RETRY_PLAN: tuple[tuple[str, float], ...] = (
    ("parts", 2),
    ("context", RETRY_CONTEXT_MS),
    ("parts", 4),
    ("shift", RETRY_SHIFT),
)

TimedWord = tuple[str, int, int]  # (text, start_ms, end_ms) — 절대 시각


@dataclass
class PieceResult:
    """모델 호출 한 번(또는 쪼갠 조각들을 이은 것)의 결과. 시각은 절대 ms."""

    text: str = ""
    timed: list[TimedWord] = field(default_factory=list)
    unaligned: list[dict] = field(default_factory=list)  # [{"text","index"}], index는 호출 안 순번
    generation_tokens: int = 0
    n_windows: int = 1  # mlx-audio 내부 35초 창 수
    empty_windows_ms: list[int] = field(default_factory=list)  # 텍스트가 빈 내부 창들의 길이
    hit_token_budget: bool = False
    loop_windows_ms: list[int] = field(default_factory=list)  # 반복 루프로 보이는 창들의 길이
    n_prerevived: int = 0  # 문맥 시도에서 잘라 내기 전에 이미 되살린 단어 수
    error: str | None = None  # 예외 문자열
    alignment_error: str | None = None
    # 정렬 실패 단어를 이미 제 조각 경계 안에서 되살려 timed에 넣었다(unaligned는 집계용)
    settled: bool = False
    # 쪼갠 조각 중 하나라도 의심이면 그 이유 — 나머지 조각의 글자 수에 묻히지 않게
    piece_reason: str | None = None


# ── 순수 함수 ─────────────────────────────────────────────────────────


def plan_cuts(
    frame_energy: Sequence[float],
    span_ms: int,
    max_chunk_ms: int,
    *,
    search_ms: int = SPLIT_SEARCH_MS,
    smooth_ms: int = SPLIT_SMOOTH_MS,
    frame_ms: int = FRAME_MS,
) -> list[int]:
    """span 안의 자를 지점(span 시작 기준 ms, 오름차순)을 고른다. 모든 조각은 max_chunk_ms 이하.

    매 단계 [pos+max_chunk-search, pos+max_chunk] 안에서 smooth_ms 이동 평균 에너지가 가장
    낮은 자리의 한가운데를 자른다(동점이면 늦은 쪽 — 조각을 길게). frame_energy는 프레임별
    평균 제곱 에너지다.
    """
    if span_ms <= max_chunk_ms:
        return []
    n = len(frame_energy)
    prefix = [0.0]
    for e in frame_energy:
        prefix.append(prefix[-1] + float(e))
    w = max(1, smooth_ms // frame_ms)
    cuts: list[int] = []
    pos = 0
    while span_ms - pos > max_chunk_ms:
        hi = pos + max_chunk_ms
        lo = max(pos + 1, hi - search_ms)
        # 이동 평균 창 [f, f+ww) 전체가 [lo, hi] 안에 들게 한다
        f_lo, f_hi = lo // frame_ms, hi // frame_ms
        ww = max(1, min(w, f_hi - f_lo))
        best_f, best_e = None, math.inf
        for f in range(f_lo, f_hi - ww + 1):
            if f + ww > n:
                break
            e = (prefix[f + ww] - prefix[f]) / ww
            if e <= best_e:
                best_f, best_e = f, e
        cut = hi if best_f is None else (best_f * frame_ms + ww * frame_ms // 2)
        cut = min(max(cut, pos + 1), hi)
        cuts.append(cut)
        pos = cut
    return cuts


def split_in_parts(frame_energy: Sequence[float], span_ms: int, parts: int) -> list[int]:
    """재시도용: span을 대략 parts등분하되 각 경계는 조용한 지점으로(목표 ±20% 안)."""
    if parts <= 1:
        return []
    target = span_ms / parts
    max_chunk = math.ceil(target * 1.2)
    search = max(1, math.ceil(target * 0.4))
    return plan_cuts(frame_energy, span_ms, max_chunk, search_ms=search)


def suspect_reason(res: PieceResult, duration_ms: int) -> str | None:
    """의심 호출이면 이유, 아니면 None. 근거는 모듈 머리 주석과 각 상수 주석."""
    if res.error is not None:
        return "error"
    if res.piece_reason is not None:
        return res.piece_reason
    if res.hit_token_budget:
        return "token_budget"  # 반복 루프 — 창 예산을 다 썼다
    if res.loop_windows_ms:
        return "loop"  # 창 하나가 사람이 낼 수 없는 글자 밀도
    chars = text_chars(res.text)
    if chars == 0:
        return "empty" if duration_ms >= EMPTY_MIN_MS else None
    if any(ms >= EMPTY_MIN_MS for ms in res.empty_windows_ms):
        return "empty_window"  # 내부 35초 창 하나가 통째로 빈 것 (raw 모드에서만 가능)
    if duration_ms >= SPARSE_MIN_MS and chars / (duration_ms / 1000) < SPARSE_MAX_CHARS_PER_S:
        return "sparse"
    n_unaligned = len(res.unaligned)
    n_words = len(res.timed) if res.settled else n_unaligned + len(res.timed)
    if n_unaligned >= UNALIGNED_MIN_WORDS and n_unaligned > UNALIGNED_MAX_SHARE * n_words:
        return "unaligned"
    return None


def has_loop(res: PieceResult, reason: str | None) -> bool:
    """반복 루프가 섞인 결과인가. 사유만 보면 안 된다 — 쪼갠 조각을 이은 결과의 사유는 첫 조각의
    것이라, 앞 조각이 빈 출력이고 뒤 조각이 루프면 사유는 "empty"다."""
    return reason in LOOP_REASONS or res.hit_token_budget or bool(res.loop_windows_ms)


def text_chars(text: str) -> int:
    return sum(1 for c in text if not c.isspace())


def _is_cjk_char(char: str) -> bool:
    # mlx_audio cohere_asr_v2/alignment.py::_is_chinese_or_japanese_char 와 같은 범위
    cp = ord(char)
    return (
        (0x4E00 <= cp <= 0x9FFF)
        or (0x3400 <= cp <= 0x4DBF)
        or (0x20000 <= cp <= 0x2A6DF)
        or (0x2A700 <= cp <= 0x2B73F)
        or (0x2B740 <= cp <= 0x2B81F)
        or (0x2B820 <= cp <= 0x2CEAF)
        or (0xF900 <= cp <= 0xFAFF)
        or (0x2F800 <= cp <= 0x2FA1F)
        or (0x3040 <= cp <= 0x30FF)
        or (0x31F0 <= cp <= 0x31FF)
        or (0xFF66 <= cp <= 0xFF9F)
    )


def no_space_language(language: str, text: str) -> bool:
    """mlx-audio의 no_space 규칙: ja·zh, 또는 auto이고 글자의 과반이 한자·가나."""
    if language in ("ja", "zh"):
        return True
    if language in (AUTO_LANGUAGE, None):
        letters = [c for c in text if unicodedata.category(c).startswith("L")]
        return 2 * sum(_is_cjk_char(c) for c in letters) > len(letters)
    return False


def revive_unaligned(
    timed: Sequence[TimedWord],
    unaligned: Sequence[dict],
    call_start_ms: int,
    call_end_ms: int,
) -> tuple[list[TimedWord], int]:
    """정렬 실패 단어를 이웃 정렬 단어 사이(없으면 호출 경계)에 글자 수 비례로 배치해 되살린다.

    순서는 unaligned의 `index`(호출 안 단어 순번)로 복원한다. 정렬 단어가 나머지 자리를 순서대로
    채운다. 범위를 벗어난 index는 끝에 붙인다. 반환: (전체 단어, 되살린 수).
    """
    if not unaligned:
        return list(timed), 0
    n = len(timed) + len(unaligned)
    slots: list[TimedWord | str | None] = [None] * n
    tail: list[str] = []
    for u in sorted(unaligned, key=lambda u: u.get("index", n)):
        i = u.get("index")
        if isinstance(i, int) and 0 <= i < n and slots[i] is None:
            slots[i] = u["text"]
        else:
            tail.append(u["text"])
    it = iter(timed)
    for i in range(n):
        if slots[i] is None:
            nxt = next(it, None)
            if nxt is None:
                break
            slots[i] = nxt
    rest = list(it)  # index가 어긋나 남은 정렬 단어 — 순서대로 뒤에
    seq: list[TimedWord | str] = [s for s in slots if s is not None] + rest + tail

    out: list[TimedWord] = []
    revived = 0
    i = 0
    while i < len(seq):
        if not isinstance(seq[i], str):
            out.append(seq[i])  # type: ignore[arg-type]
            i += 1
            continue
        j = i
        while j < len(seq) and isinstance(seq[j], str):
            j += 1
        run: list[str] = seq[i:j]  # type: ignore[assignment]
        left = out[-1][2] if out else call_start_ms
        right = seq[j][1] if j < len(seq) else call_end_ms  # type: ignore[index]
        left = max(left, call_start_ms)
        right = max(min(right, call_end_ms), left)
        weights = [max(1, text_chars(t)) for t in run]
        total = sum(weights)
        acc = 0
        for t, wgt in zip(run, weights, strict=True):
            s = left + (right - left) * acc // total
            acc += wgt
            e = left + (right - left) * acc // total
            out.append((t, s, e))
            revived += 1
        i = j
    return out, revived


def clip_to_piece(
    res: PieceResult, start: int, end: int, ctx_start: int, ctx_end: int, sep: str
) -> PieceResult:
    """앞뒤 문맥을 붙여 부른 결과에서 [start, end) 조각의 단어만 남긴다.

    정렬 실패 단어는 문맥 경계 안에서 먼저 되살린 뒤(시각이 있어야 자를 수 있다) 중간점으로
    자른다. 텍스트는 남긴 단어로 다시 만든다 — 의심 판정이 조각 안의 글자만 보게.
    """
    timed, _ = revive_unaligned(res.timed, res.unaligned, ctx_start, ctx_end)
    revived_ids = {id(t) for t in timed} - {id(t) for t in res.timed}
    inside = [t for t in timed if start <= (t[1] + t[2]) // 2 < end]
    # 중간점이 안이어도 가장자리는 조각 밖일 수 있다 — 조각 경계로 맞춘다
    kept = [(t[0], max(t[1], start), min(t[2], end)) for t in inside]
    revived = [t[0] for t in inside if id(t) in revived_ids]
    return PieceResult(
        text=sep.join(t[0] for t in kept),
        timed=kept,
        # 보간으로 되살린 단어는 정렬 실패로 계속 센다 — 의심 판정(unaligned)이 살아 있게
        unaligned=[{"text": t, "index": i} for i, t in enumerate(revived)],
        generation_tokens=res.generation_tokens,
        n_windows=res.n_windows,
        hit_token_budget=res.hit_token_budget,
        loop_windows_ms=list(res.loop_windows_ms),  # 문맥 쪽 루프여도 보수적으로 의심한다
        # 빈 창도 같다 — 지우면 창 하나가 통째로 빈 문맥 호출이 복구로 채택된다
        empty_windows_ms=list(res.empty_windows_ms),
        error=res.error,
        alignment_error=res.alignment_error,
        n_prerevived=len(revived),
        settled=True,
    )


def count_anomalies(words: Sequence[Word]) -> tuple[int, int]:
    """(길이 0 이하 단어 수, 앞 단어보다 먼저 시작하는 단어 수)."""
    zero = sum(1 for w in words if w.end_ms <= w.start_ms)
    ooo = sum(1 for a, b in zip(words, words[1:], strict=False) if b.start_ms < a.start_ms)
    return zero, ooo


def result_from_output(out, offset_ms: int, duration_ms: int, max_tokens: int) -> PieceResult:
    """mlx-audio STTOutput(조각 기준 초) → PieceResult(절대 ms)."""
    segments = getattr(out, "segments", None) or []
    timed: list[TimedWord] = []
    empty_windows: list[int] = []
    loop_windows: list[int] = []
    for seg in segments:
        seg_ms = round((seg["end"] - seg["start"]) * 1000)
        seg_chars = text_chars(str(seg.get("text", "")))
        if seg_chars == 0:
            empty_windows.append(seg_ms)
        elif seg_ms >= LOOP_MIN_WINDOW_MS and seg_chars / (seg_ms / 1000) >= LOOP_MIN_CHARS_PER_S:
            loop_windows.append(seg_ms)
        for w in seg.get("words") or []:
            timed.append(
                (
                    w["word"],
                    offset_ms + round(w["start"] * 1000),
                    offset_ms + round(w["end"] * 1000),
                )
            )
    gen = int(getattr(out, "generation_tokens", 0) or 0)
    n_windows = max(1, len(segments))
    return PieceResult(
        text=getattr(out, "text", "") or "",
        timed=timed,
        unaligned=list(getattr(out, "unaligned_words", None) or []),
        generation_tokens=gen,
        n_windows=n_windows,
        # 창이 하나뿐이면 '빈 창' = '빈 호출'이라 empty 판정에 맡긴다
        empty_windows_ms=empty_windows if n_windows > 1 else [],
        hit_token_budget=gen >= max_tokens * n_windows,
        loop_windows_ms=loop_windows,
        alignment_error=getattr(out, "alignment_error", None),
    )


def settle(res: PieceResult, start: int, end: int) -> PieceResult:
    """조각 하나의 정렬 실패 단어를 **그 조각의 경계 안에서** 되살리고, 조각 단위로 의심을 판정한다.

    이은 뒤에 되살리면 실패 단어가 다른 조각의 시간대로 퍼지고, 이은 뒤에 판정하면 실패한
    조각이 나머지 조각의 글자 수에 묻힌다.
    """
    reason = suspect_reason(res, end - start)
    timed, revived = revive_unaligned(res.timed, res.unaligned, start, end)
    return replace(
        res, timed=timed, n_prerevived=res.n_prerevived + revived, settled=True, piece_reason=reason
    )


def _concat(results: Sequence[PieceResult], sep: str) -> PieceResult:
    """settle을 거친 조각 결과를 잇는다."""
    merged = PieceResult(n_windows=0, settled=True)
    for r in results:
        if r.text:
            merged.text = f"{merged.text}{sep}{r.text}" if merged.text else r.text
        merged.timed.extend(r.timed)
        merged.unaligned.extend(r.unaligned)  # 집계용 — 시각은 이미 timed에 있다
        merged.generation_tokens += r.generation_tokens
        merged.n_windows += r.n_windows
        merged.hit_token_budget = merged.hit_token_budget or r.hit_token_budget
        merged.loop_windows_ms.extend(r.loop_windows_ms)
        merged.n_prerevived += r.n_prerevived
        if merged.piece_reason is None:
            merged.piece_reason = r.piece_reason
        if r.alignment_error:
            prev = merged.alignment_error
            merged.alignment_error = f"{prev} {r.alignment_error}" if prev else r.alignment_error
    return merged


RunPiece = Callable[[int, int], PieceResult]  # (abs start_ms, abs end_ms) → 결과
Energy = Callable[[int, int], Sequence[float]]  # (abs start_ms, abs end_ms) → 10 ms 프레임 에너지


def transcribe_spans(
    spans: Sequence[SpeechSpan],
    language: str,
    run_piece: RunPiece,
    energy: Energy,
    *,
    max_chunk_ms: int,
    split_long: bool,
    retry: bool,
    on_progress: ProgressFn | None = None,
    audio_end_ms: int | None = None,
) -> tuple[list[Word], dict]:
    """span들을 전사한다(모델 호출은 run_piece로 주입). 반환: (단어, last_stats 일부)."""
    calls: list[dict] = []
    words: list[Word] = []
    stock_dropped: list[str] = []
    n_split_from = 0
    total_ms = sum(s.end_ms - s.start_ms for s in spans)
    done_ms = 0

    def run_bounds(bounds: list[int]) -> PieceResult:
        results = [settle(_guarded(a, b), a, b) for a, b in zip(bounds, bounds[1:], strict=False)]
        sep = "" if no_space_language(language, "".join(r.text for r in results)) else " "
        return _concat(results, sep)

    def retry_attempt(kind: str, arg: float, start: int, end: int) -> PieceResult | None:
        """재시도 하나. 해당 없음(조각이 너무 짧음)이면 None."""
        dur = end - start
        if kind == "parts":
            if dur / arg < RETRY_MIN_PIECE_MS:
                return None
            cuts = split_in_parts(energy(start, end), dur, int(arg))
            return run_bounds([start, *(start + c for c in cuts), end])
        if kind == "shift":
            cut = start + int(dur * (0.5 + arg))
            if min(cut - start, end - cut) < RETRY_MIN_PIECE_MS:
                return None
            return run_bounds([start, cut, end])
        # context: 앞뒤로 문맥을 붙여 부르고 조각 안 단어만 남긴다
        # 문맥은 실제 오디오 안에서만 — 넘기면 되살릴 때 없는 구간까지 보간한다
        ctx_start, ctx_end = max(0, start - int(arg)), end + int(arg)
        if audio_end_ms is not None:
            ctx_end = max(end, min(ctx_end, audio_end_ms))
        res = _guarded(ctx_start, ctx_end)
        sep = "" if no_space_language(language, res.text) else " "
        return clip_to_piece(res, start, end, ctx_start, ctx_end, sep)

    # 조각 하나를 처리하는 동안의 모델 호출 수와 그중 예외로 끝난 수.
    model_calls = {"n": 0, "raised": 0, "last_exc": None}

    def _guarded(start: int, end: int) -> PieceResult:
        model_calls["n"] += 1
        try:
            return run_piece(start, end)
        except Exception as exc:  # noqa: BLE001 — 의심 호출로 기록하고 재시도한다
            model_calls["raised"] += 1
            model_calls["last_exc"] = exc
            log.warning("cohere stt call %d-%d ms raised: %r", start, end, exc)
            return PieceResult(error=repr(exc))

    for span in spans:
        if split_long and span.end_ms - span.start_ms > max_chunk_ms:
            dur_ms = span.end_ms - span.start_ms
            cuts = plan_cuts(energy(span.start_ms, span.end_ms), dur_ms, max_chunk_ms)
            n_split_from += 1
        else:
            cuts = []
        bounds = [span.start_ms, *(span.start_ms + c for c in cuts), span.end_ms]
        for start, end in zip(bounds, bounds[1:], strict=False):
            dur = end - start
            t0 = time.perf_counter()
            model_calls.update(n=0, raised=0, last_exc=None)
            res = _guarded(start, end)
            reason = suspect_reason(res, dur)
            first_reason = reason
            attempts = 1
            tried = [(res, reason)]
            if reason is not None and retry:
                for kind, arg in RETRY_PLAN:
                    alt = retry_attempt(kind, arg, start, end)
                    if alt is None:
                        continue
                    attempts += 1
                    alt_reason = suspect_reason(alt, dur)
                    tried.append((alt, alt_reason))
                    if alt_reason is None:
                        break
            if model_calls["raised"] == model_calls["n"]:
                # 모델이 한 번도 출력을 내지 못했다(메모리 부족처럼 계속 나는 오류). 삼키면 회의가
                # 빈 전사로 done이 된다 — Whisper 경로처럼 job을 실패시켜 분류·재시도에 맡긴다.
                raise model_calls["last_exc"]
            # 의심 아닌 첫 시도를 쓴다. 전부 의심이면 루프 아닌 것 중 글자가 가장 많은 것.
            chosen, reason = next(((r, why) for r, why in tried if why is None), (None, None))
            if chosen is None:
                pool = [t for t in tried if not has_loop(t[0], t[1])] or tried
                chosen, reason = max(pool, key=lambda t: text_chars(t[0].text))
            lost = reason is not None
            if lost:
                log.warning(
                    "cohere stt call %d-%d ms still suspect after %d attempt(s) (%s); "
                    "kept %d chars — this stretch may be missing from the transcript",
                    start,
                    end,
                    attempts,
                    reason,
                    text_chars(chosen.text),
                )
            elif attempts > 1:
                log.warning(
                    "cohere stt call %d-%d ms recovered after %d attempt(s) (%s)",
                    start,
                    end,
                    attempts,
                    first_reason,
                )

            if chosen.settled:
                timed, revived = chosen.timed, chosen.n_prerevived
            else:
                timed, revived = revive_unaligned(chosen.timed, chosen.unaligned, start, end)
            space = "" if no_space_language(language, chosen.text) else " "
            call_words = [
                Word(text=space + t, start_ms=s, end_ms=e, confidence=None)
                for t, s, e in timed
                if t.strip()
            ]
            if revived:
                log.warning(
                    "cohere stt call %d-%d ms: %d word(s) had no alignment; "
                    "their times are interpolated",
                    start,
                    end,
                    revived,
                )
            zero, ooo = count_anomalies(call_words)
            kept = drop_stock_hallucination(call_words)
            if call_words and not kept:
                stock_dropped.append("".join(w.text for w in call_words).strip())
            words.extend(kept)
            calls.append(
                {
                    "start_ms": start,
                    "end_ms": end,
                    "n_words": len(call_words),
                    "n_unaligned": len(chosen.unaligned),
                    "n_fallback_words": revived,
                    # 대체가 없었다면 조용히 빠졌을 발화의 양·예시 (정렬 실패 단어 그대로)
                    "unaligned_words": [u["text"] for u in chosen.unaligned],
                    "fallback_chars": sum(text_chars(u["text"]) for u in chosen.unaligned),
                    "text_chars": text_chars(chosen.text),
                    "attempts": attempts,
                    "suspect": first_reason is not None,
                    "lost": lost,
                    "elapsed_s": round(time.perf_counter() - t0, 3),
                    "suspect_reason": first_reason,
                    "final_reason": reason,
                    "n_windows": chosen.n_windows,
                    "generation_tokens": chosen.generation_tokens,
                    "alignment_error": chosen.alignment_error,
                    "n_zero_len": zero,
                    "n_out_of_order": ooo,
                }
            )
        done_ms += span.end_ms - span.start_ms
        if on_progress is not None:
            on_progress(done_ms, total_ms)

    cleaned = drop_repetition_loops(words)
    log_stt_filters(stock_dropped, len(words) - len(cleaned))
    stats = {
        "calls": calls,
        "n_calls": len(calls),
        "n_split_from": n_split_from,
        "n_retried": sum(1 for c in calls if c["attempts"] > 1),
        "n_lost": sum(1 for c in calls if c["lost"]),
        "n_words": len(cleaned),
        "n_unaligned": sum(c["n_unaligned"] for c in calls),
        "n_fallback_words": sum(c["n_fallback_words"] for c in calls),
        "n_zero_len": sum(c["n_zero_len"] for c in calls),
        "n_out_of_order": sum(c["n_out_of_order"] for c in calls),
        "n_stock_dropped_segments": len(stock_dropped),
        "n_repetition_dropped": len(words) - len(cleaned),
    }
    return cleaned, stats


# ── 모델 배선 (얇게) ──────────────────────────────────────────────────


class CohereMlx:
    def __init__(
        self,
        model: str,
        *,
        max_chunk_s: float = 35.0,
        split_long: bool = True,
        retry: bool = True,
        memory_limit_bytes: int | None = None,
    ) -> None:
        spec = _spec(model)
        if spec is None:
            raise ValueError(f"unknown cohere stt model {model!r}; expected {COHERE_STT_MODEL!r}")
        if not 0 < max_chunk_s <= 35.0:
            # 35초를 넘으면 mlx-audio가 조각을 다시 35초 창으로 쪼갠다 — 미리 자르는 의미가 없다
            raise ValueError("max_chunk_s must be in (0, 35]")
        self._spec = spec
        self._repo = spec.repo_id
        self.max_chunk_ms = int(max_chunk_s * 1000)
        self.split_long = split_long
        self.retry = retry
        self.memory_limit_bytes = memory_limit_bytes
        self._model = None
        self.last_stats: dict = {}

    def _snapshot(self, local_files_only: bool) -> str:
        from huggingface_hub import snapshot_download

        return snapshot_download(
            repo_id=self._spec.repo_id,
            revision=self._spec.revision,
            allow_patterns=list(self._spec.allow_patterns),
            local_files_only=local_files_only,
        )

    def _ensure_model(self) -> float:
        """모델을 한 번 적재한다. 이번에 적재에 쓴 초를 돌려준다(이미 있으면 0)."""
        if self._model is not None:
            return 0.0
        from mlx_audio.stt import load

        from .downloads import load_cache_first

        t0 = time.perf_counter()
        # 로컬 스냅샷 **경로**로 적재한다 — hub 이름 적재는 오프라인에서 실패한다.
        path = load_cache_first(self._repo, self._snapshot)
        self._model = load(path)
        return time.perf_counter() - t0

    @staticmethod
    def _read_audio(wav_path: str):
        import numpy as np
        from mlx_audio.stt.utils import load_audio

        return np.asarray(load_audio(wav_path, sr=SAMPLE_RATE), dtype=np.float32)

    def transcribe(
        self,
        wav_path: str,
        language: str,
        speech_spans: list[SpeechSpan] | None = None,
        *,
        on_progress: ProgressFn | None = None,
    ) -> list[Word]:
        if language not in SUPPORTED_LANGUAGES:
            # 언어 목록이 생기기 전에 저장된 자유 문자열(`한국어`, `kor`)이 여기까지 올 수 있다.
            # 모델이 호출마다 같은 오류를 내므로 재시도 없이 닫는다.
            raise WorkerError(
                INVALID_PAYLOAD,
                f"cohere-transcribe-2 does not take language {language!r}; "
                f"expected one of {', '.join(SUPPORTED_LANGUAGES)}",
                ErrorKind.PERMANENT,
            )
        self.last_stats = {
            "calls": [],
            "n_calls": 0,
            "n_split_from": 0,
            "n_retried": 0,
            "n_lost": 0,
            "n_words": 0,
            "n_unaligned": 0,
            "load_s": 0.0,
            "peak_mlx_bytes": 0,
        }
        if speech_spans is not None and not speech_spans:
            return []

        import os

        import mlx.core as mx
        import numpy as np

        limit = self.memory_limit_bytes
        if limit is None:
            limit = int(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") * 0.5)
        mx.set_memory_limit(limit)
        mx.reset_peak_memory()

        load_s = self._ensure_model()
        audio = self._read_audio(wav_path)  # 오디오는 한 번만 읽는다
        total_ms = len(audio) * 1000 // SAMPLE_RATE
        spans = speech_spans if speech_spans is not None else [SpeechSpan(0, total_ms)]

        def samples(start_ms: int, end_ms: int):
            return audio[start_ms * SAMPLE_RATE // 1000 : end_ms * SAMPLE_RATE // 1000]

        def energy(start_ms: int, end_ms: int) -> list[float]:
            x = samples(start_ms, end_ms)
            hop = SAMPLE_RATE * FRAME_MS // 1000
            n = len(x) // hop
            if n == 0:
                return []
            return np.mean(x[: n * hop].reshape(n, hop) ** 2, axis=1).tolist()

        def run_piece(start_ms: int, end_ms: int) -> PieceResult:
            out = self._model.generate(
                mx.array(samples(start_ms, end_ms)),
                language=language,  # "auto"는 그대로 — mlx-audio가 <|unklang|>로 바꾼다
                transcript_mode="verbatim",
                word_timestamps=True,
                max_tokens=MAX_TOKENS,
            )
            return result_from_output(out, start_ms, end_ms - start_ms, MAX_TOKENS)

        words, stats = transcribe_spans(
            spans,
            language,
            run_piece,
            energy,
            max_chunk_ms=self.max_chunk_ms,
            split_long=self.split_long,
            retry=self.retry,
            on_progress=on_progress,
            audio_end_ms=total_ms,
        )
        stats["load_s"] = round(load_s, 3)
        stats["peak_mlx_bytes"] = int(mx.get_peak_memory())
        self.last_stats = stats
        return words
