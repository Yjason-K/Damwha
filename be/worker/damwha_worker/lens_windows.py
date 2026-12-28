"""렌즈 반복을 감지하고 실패한 구간만 더 작게 다시 추출한다."""

import json
import logging
from collections.abc import Callable, Iterator

from .contracts import LensCandidate
from .llm_chat import GenerationStalled
from .llm_windows import Prompt, Utterance

log = logging.getLogger("damwha_worker")


def repeating_items(content: str) -> bool:
    """닫힌 항목만 비교한다. 조각 경계나 본문의 중괄호는 JSON 경계가 아니다."""
    pos = content.find("[") + 1
    if not pos:
        return False
    decoder = json.JSONDecoder()
    previous = None
    streak = 0
    while pos < len(content):
        if content[pos] in " \r\n\t,":
            pos += 1
            continue
        try:
            item, pos = decoder.raw_decode(content, pos)
        except json.JSONDecodeError:
            return False  # 아직 열려 있다. 최종 검증은 응답 전체를 대상으로 한다.
        if not isinstance(item, dict) or not {"kind", "primary_index", "text"} <= item.keys():
            return False
        key = (
            item["kind"],
            item["primary_index"],
            item["text"],
            item.get("assignee_speaker_id"),
            item.get("due_at"),
        )
        streak = streak + 1 if previous == key else 1
        if streak == 3:
            return True
        previous = key
    return False


def extract_windows(
    prompt: Prompt,
    utterances: list[Utterance],
    render: Callable[[list[Utterance]], str],
    extract: Callable[[Prompt, str, list[Utterance]], list[LensCandidate]],
) -> list[LensCandidate]:
    def responses() -> Iterator[list[LensCandidate]]:
        for rows in prompt.windows(utterances, render, overlap=2):
            try:
                yield extract(prompt, render(rows), rows)
            except GenerationStalled:
                if len(rows) < 2:
                    raise
                # 302발화 실측에서 온도를 바꾼 응답도 반복했다. 한 단계만 허용한다.
                log.warning("lens generation stalled twice — splitting %d turns", len(rows))
                for part in prompt.windows(rows, render, overlap=2, bisect=True):
                    yield extract(prompt, render(part), part)

    candidates: list[LensCandidate] = []
    previous: set[tuple[str, str]] = set()
    for items in responses():
        # 앞 구간과 겹치는 키만 제거한다. 같은 발화에서 나온 서로 다른 할 일을
        # 한 응답 안에서도 키만 보고 지우면 안 된다.
        candidates.extend(
            item for item in items if (item.kind, item.primary_utterance_id) not in previous
        )
        previous.update((item.kind, item.primary_utterance_id) for item in items)
    return candidates
