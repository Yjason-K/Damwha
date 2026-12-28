import json
from collections import Counter
from typing import Any

from pydantic import BaseModel, ConfigDict, ValidationError

from .contracts import NonEmptyText, SummaryLanguage, SummaryResponse, SummarySegmentCandidate
from .errors import (
    LLM_INVALID_RESPONSE,
    ErrorKind,
    WorkerError,
)
from .llm_chat import ChatClient, strip_code_fence
from .llm_windows import Prompt, Utterance
from .llm_windows import render_transcript as _render_transcript
from .output_language import output_language_instruction

# 모델은 utterance id가 아니라 1-based index로 경계를 지목한다. 4B급 로컬 모델은
# "utt_5626" 같은 id 수백 개를 그대로 복사하다 프롬프트에 없는 id를 지어내곤 한다
# (숫자 보간) — 작은 정수는 그 실패 모드가 없고 프롬프트도 짧아진다. 실제 id로의
# 역매핑은 이 클라이언트가 한다.
#
# 불릿 상한이 없으면 4B 모델이 한 구간에서 같은 불릿 묶음을 예산이 다할 때까지
# 되풀이할 수 있다(#277). "최대 5개"만 쓰면 모델이 5를 할당량으로 읽어 같은 불릿으로
# 채우므로, 적으면 덜 쓰고 많으면 구간을 나누라는 말까지 함께 싣는다.
_SUMMARY_SYSTEM_PROMPT_BASE = (
    "You are given a meeting transcript. Each line is one utterance, formatted as "
    "`<index> <speaker>: <text>`, in chronological order. "
    "Return a JSON object with exactly two keys: topics and segments. topics is an "
    "array of short phrases naming what was discussed. segments splits the "
    "conversation into consecutive chunks; each segment has exactly these fields: "
    "start_index, end_index, title, bullets. start_index and end_index must be "
    "index values from the supplied utterances, in the order given. Segments must "
    "not overlap: each segment starts after the previous one ends, and no index "
    "appears in two segments. "
    "bullets are short sentences restating what was said in that segment. "
    "Use at most 5 bullets per segment, fewer when little was said; when there is "
    "more to say, start a new segment instead. Never repeat a bullet. "
    "Do not output timestamps. Do not speculate. "
)


# 태그는 새로 짓지 않고 기존 목록에서만 고른다 — 매 회의 "배포"·"배포 일정" 같은 비슷한
# 이름이 늘어나면 태그로 묶어 보는 의미가 사라진다. 모델이 목록 밖 이름을 내면
# _pick_tags가 버린다. 후보가 없으면 이 문단 자체를 싣지 않는다.
_TAGS_INSTRUCTION = (
    "Also add a third key, tags: an array of at most {max_tags} names chosen from the "
    "existing tags listed after the transcript that clearly fit this whole conversation. "
    "Copy each name exactly as listed. Never invent a new tag. Use an empty array "
    "when none clearly fits. "
)
MAX_SUGGESTED_TAGS = 3


def _summary_system_prompt(output_language: SummaryLanguage, with_tags: bool) -> str:
    tags = _TAGS_INSTRUCTION.format(max_tags=MAX_SUGGESTED_TAGS) if with_tags else ""
    return (
        _SUMMARY_SYSTEM_PROMPT_BASE
        + tags
        + output_language_instruction("topics, title, and bullets", output_language)
    )


def _pick_tags(returned: Any, candidates: list[str]) -> list[str]:
    """모델이 고른 이름을 후보 표기로 되돌린다. 후보 밖·중복·비문자열은 버리고 상한에서 자른다."""
    if not isinstance(returned, list):
        return []
    by_key = {c.strip().lower(): c for c in candidates}
    picked: list[str] = []
    for name in returned:
        if not isinstance(name, str):
            continue
        match = by_key.get(name.strip().lstrip("#").strip().lower())
        if match is not None and match not in picked:
            picked.append(match)
    return picked[:MAX_SUGGESTED_TAGS]


class _LlmSegment(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start_index: int
    end_index: int
    title: NonEmptyText
    bullets: list[NonEmptyText]


class _LlmSummaryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # topics/segments 생략 허용 — contracts.SummaryResponse와 같은 이유
    topics: list[NonEmptyText] = []
    segments: list[_LlmSegment] = []
    # 모양을 묻지 않고 받아둔다 — 후보를 주지 않았는데 tags를 내거나, 문자열·객체
    # 배열처럼 엉뚱한 모양으로 내도 그 때문에 요약 전체가 PERMANENT로 죽으면 안 된다.
    # 쓸 값은 _pick_tags가 후보와 맞는 문자열만 골라낸다.
    tags: Any = []


def _map_indexes(
    parsed: _LlmSummaryResponse, ids: list[str], tag_candidates: list[str]
) -> SummaryResponse:
    """모델이 지목한 인덱스를 실제 id로 옮긴다. 범위 밖은 **자른다**.

    한때 여기서 PERMANENT로 거절했는데, mtg_16(발화 4개 · 그중 하나가 녹음의 72%)이
    그 판단을 뒤집었다: 모델은 줄 수가 아니라 내용으로 나누기 때문에 발화가 몇 개
    없고 내용이 길면 "index 10" 같은 없는 경계를 지목한다. 같은 회의를 네 번 돌려
    네 번 다 같은 자리에서 죽었다 — 재시도로 넘어갈 성질이 아니다. 경계 하나 때문에
    제목·불릿까지 통째로 잃는 대신 범위 안으로 접는다. 구간의 실제 시간은 어차피
    _resolve_segments가 DB 행에서 파생시키므로, 접힌 경계도 없는 시간을 만들지 않는다.
    """
    last = len(ids)
    segments: list[SummarySegmentCandidate] = []
    for seg in parsed.segments:
        start = min(max(seg.start_index, 1), last)
        end = min(max(seg.end_index, 1), last)
        segments.append(
            SummarySegmentCandidate(
                start_utterance_id=ids[start - 1],
                end_utterance_id=ids[end - 1],
                title=seg.title,
                bullets=list(seg.bullets),
            )
        )
    return SummaryResponse(
        topics=list(parsed.topics),
        segments=segments,
        suggested_tags=_pick_tags(parsed.tags, tag_candidates),
    )


# 프롬프트에 싣는 것은 화자와 발화문뿐이다. mtg_22(624 utterance) 실측: 발화
# 텍스트 자체는 16,485자인데 직렬화된 프롬프트는 87,577자(44,863토큰)였다 — 81%가
# 스캐폴딩이라 4B 모델로도 prefill에만 285초가 걸렸고, 900초 HTTP 타임아웃을 생성
# 도중에 맞았다. 사라진 몫은 전부 모델이 쓸 일 없는 필드였다:
#   * start_ms/end_ms — 시스템 프롬프트가 타임스탬프 출력을 금지하고 있고, 실제
#     시간은 _resolve_segments가 DB 행에서 파생시킨다.
#   * 발화별 speaker_id — speaker_name과 중복이다. 이름이 없을 때만 화자 자리를 대신한다.
# 남은 두 필드를 JSON 객체 배열 대신 한 줄 텍스트로 싣는다(45,081자 → 22,617자).
# 회의록은 원래 `화자: 발화` 꼴이라 모델에게도 JSON 배열보다 자연스러운 형태다.
class SummaryClient(ChatClient):
    def summarize(
        self,
        *,
        model: str,
        utterances: list[Utterance],
        output_language: SummaryLanguage,
        tag_candidates: list[str] | None = None,
    ) -> SummaryResponse:
        candidates = list(tag_candidates or [])
        suffix = ""
        if candidates:
            suffix = "\n\nExisting tags: " + json.dumps(candidates, ensure_ascii=False)
        system = _summary_system_prompt(output_language, with_tags=bool(candidates))
        prompt = Prompt(model, system, self.max_tokens)

        def render(rows: list[Utterance]) -> str:
            return _render_transcript(rows) + suffix

        results: list[SummaryResponse] = []
        for rows in prompt.windows(utterances, render):
            content = self.complete(prompt, render(rows))
            try:
                parsed = _LlmSummaryResponse.model_validate(json.loads(strip_code_fence(content)))
                results.append(_map_indexes(parsed, [u["id"] for u in rows], candidates))
            except (json.JSONDecodeError, ValidationError) as exc:
                raise WorkerError(LLM_INVALID_RESPONSE, str(exc), ErrorKind.PERMANENT) from exc
        if len(results) == 1:
            return results[0]
        votes = Counter(tag for result in results for tag in result.suggested_tags)
        return SummaryResponse(
            topics=list(dict.fromkeys(topic for result in results for topic in result.topics)),
            segments=[seg for result in results for seg in result.segments],
            suggested_tags=[tag for tag, _ in votes.most_common(MAX_SUGGESTED_TAGS)],
        )
