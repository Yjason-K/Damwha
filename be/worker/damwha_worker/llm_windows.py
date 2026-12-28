"""전사를 자르기 전에 실제로 보낼 시스템·사용자 메시지의 크기를 판정한다."""

from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from typing import Final, NotRequired, TypedDict

from .errors import LLM_CONTEXT_EXCEEDED, ErrorKind, WorkerError
from .models.specs import SUMMARY_MODELS

# 모델 자체의 최대 길이가 아니라 로컬 운용 상한. 4B는 18,433토큰 웨비나에서
# 이미 출력이 반복됐다. 기본 출력 8 Ki와 채팅 템플릿 몫을 먼저 비워 둔다.
_CONTEXT: Final = 24_576
_TEMPLATE: Final = 256


class Utterance(TypedDict):
    id: str
    speaker_id: NotRequired[str | None]
    speaker_name: NotRequired[str | None]
    start_ms: NotRequired[int]
    end_ms: NotRequired[int]
    text: str


def render_transcript(utterances: list[Utterance]) -> str:
    """구간마다 1부터 매긴다. 화자명·발화문 안의 개행이 줄 번호를 밀지 않게 한다."""
    lines: list[str] = []
    for index, row in enumerate(utterances, 1):
        text = " ".join(row["text"].split())
        speaker = " ".join((row.get("speaker_name") or "").split()) or row.get("speaker_id")
        lines.append(f"{index} {speaker}: {text}" if speaker else f"{index}: {text}")
    lines.extend(("", f"Valid utterance indexes are 1..{len(utterances)}."))
    return "\n".join(lines)


def _bytes(text: str) -> int:
    return len(text.encode("utf-8"))


def _counter(model: str) -> Callable[[str], int]:
    """첫 다운로드 전이나 외부 서버라면 UTF-8 바이트로 보수적으로 센다."""
    if model not in SUMMARY_MODELS:
        return _bytes
    try:
        from huggingface_hub import try_to_load_from_cache
        from tokenizers import Tokenizer
    except ImportError:  # models extra 없는 외부 서버 운영
        return _bytes

    path = try_to_load_from_cache(model, "tokenizer.json")
    if not isinstance(path, str):
        return _bytes
    tokenizer: Tokenizer = Tokenizer.from_file(path)
    tokenizer.no_truncation()
    return lambda text: len(tokenizer.encode(text, add_special_tokens=False).ids)


@dataclass(frozen=True, slots=True)
class Prompt:
    model: str
    system: str
    max_tokens: int

    def windows[T](
        self,
        rows: list[T],
        render: Callable[[list[T]], str],
        *,
        overlap: int = 0,
        bisect: bool = False,
    ) -> list[list[T]]:
        """생성 전 모든 구간을 검사한다. 겹침은 새 발화를 밀어내지 않을 때만 더한다."""
        budget = _CONTEXT - self.max_tokens - _TEMPLATE

        @cache
        def counter() -> Callable[[str], int]:
            return _counter(self.model)

        def fits(part: list[T]) -> bool:
            # 반복 복구 때 겹침으로 실패한 입력 전체를 다시 만드는 경우까지 막는다.
            if bisect and len(part) == len(rows):
                return False
            user = render(part)
            if _bytes(self.system) + _bytes(user) <= budget:
                return True
            count = counter()
            return count(self.system) + count(user) <= budget

        parts: list[list[T]] = []

        def split(start: int, end: int) -> None:
            part = rows[start:end]
            if fits(part):
                for left in range(max(0, start - overlap), start):
                    if fits(rows[left:end]):
                        part = rows[left:end]
                        break
                parts.append(part)
                return
            if end - start <= 1:
                raise WorkerError(
                    LLM_CONTEXT_EXCEEDED,
                    "발화 하나가 모델의 입력 한도를 넘었어요. 녹음을 나눠 다시 올려 주세요.",
                    ErrorKind.PERMANENT,
                )
            mid = (start + end) // 2
            split(start, mid)
            split(mid, end)

        split(0, len(rows))
        return parts
