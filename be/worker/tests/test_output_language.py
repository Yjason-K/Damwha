import json
from contextlib import contextmanager

import httpx
import pytest

from damwha_worker.lens_client import LensClient
from damwha_worker.output_language import output_language_instruction
from damwha_worker.summary_client import SummaryClient

# 이 설정이 생기기 전의 프롬프트 끝 문장. transcript일 때 한 글자도 달라지면 안 된다
# (다국어 스펙 §5.3).
OLD_SUMMARY_TAIL = "Write topics, title, and bullets in the language of the transcript."
OLD_LENS_TAIL = "Write text in the language of the transcript."

# 이 설정이 생기기 전(커밋 600de2e)의 시스템 프롬프트 전체 — 그대로 옮겨 왔다:
#   git show 600de2e:be/worker/damwha_worker/summary_client.py  (_SUMMARY_SYSTEM_PROMPT)
#   git show 600de2e:be/worker/damwha_worker/lens_client.py     (_EXTRACTION_SYSTEM_PROMPT)
# transcript일 때 지금 프롬프트가 이것과 바이트 단위로 같아야 한다
# (다국어 스펙 §5.3, global-constraints). 요약 프롬프트는 그 뒤 불릿 상한·반복 금지를
# 일부러 넣었다(#277) — 아래는 그 판의 전문이다.
OLD_SUMMARY_SYSTEM_PROMPT = (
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
    "Do not output timestamps. Do not speculate. Write topics, title, and bullets in the "
    "language of the transcript."
)

# 렌즈 프롬프트는 그 뒤 결정·할 일·약속의 정의와 confidence를 일부러 넣었다(mtg_25 오탐,
# 2026-10). 아래는 그 판의 전문이고, 이 테스트가 지키는 것은 여전히 "transcript일 때 언어
# 지시가 본문을 바꾸지 않는다"는 성질이다.
OLD_EXTRACTION_SYSTEM_PROMPT = (
    "You are given a meeting transcript. The Speakers section lists one speaker per "
    "line as `<speaker_id> <name>`. After it, each transcript line is one utterance, "
    "formatted as `<index> <speaker name>: <text>`, in chronological order. "
    "Return a JSON object with only an items array. Each item must be an action, "
    "decision, or promise and have exactly these fields: kind, text, "
    "assignee_speaker_id (nullable), due_at (nullable), primary_index, "
    "supporting_indexes, confidence, due_text (nullable). "
    "An action is a task someone is asked to do or agrees to do. A decision is a "
    "choice the participants settle on about what they will do next, such as "
    "adopting a plan, picking an option, or fixing a date; it must change what "
    "happens after the conversation. A promise is a commitment one speaker makes "
    "to another. Opinions, impressions, claims about the world, general "
    "observations, questions (including rhetorical ones), hypotheticals, jokes, "
    "and quotations are none of these, however firmly they are worded. "
    "Recordings that are not working meetings, such as talk shows, lectures, "
    "interviews, podcasts, or casual chats, usually contain none; return an empty "
    "items array for them unless a participant explicitly commits to something. "
    "confidence is high, medium, or low: how sure you are that the item really is "
    "the stated kind. "
    "Choose the exact primary utterance. primary_index and "
    "every supporting index must be index values from the transcript, and "
    "assignee_speaker_id must be a speaker_id from the Speakers section (not a "
    "name) or null. due_text is the deadline or the date the item is set for, copied word for word "
    'from the utterance without translating it, including words like "next week"; use '
    "null when no date is stated. Write due_at as a YYYY-MM-DD calendar date. "
    "When an utterance "
    'states a relative deadline ("today", "next Thursday"), resolve it against '
    "the Meeting date line at the top of the transcript; if it cannot be resolved, "
    "use null. Do not "
    "speculate or return duplicates. Write text in the language of the transcript."
)


def test_instruction_per_language():
    assert output_language_instruction("text", "transcript") == OLD_LENS_TAIL
    assert output_language_instruction("text", "ko") == (
        "Write text in Korean, even if the transcript is in another language."
    )
    assert output_language_instruction("text", "en") == (
        "Write text in English, even if the transcript is in another language."
    )


def _capture(monkeypatch, body):
    captured = {}

    def post(self, url, **kw):
        captured.update(kw)
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": json.dumps(body)}}]},
            request=httpx.Request("POST", url),
        )

    @contextmanager
    def stream(self, method, url, **kw):  # 요약은 스트림으로 받는다
        captured.update(kw)
        choice = {"delta": {"content": json.dumps(body)}, "finish_reason": "stop"}
        yield httpx.Response(200, text=f"data: {json.dumps({'choices': [choice]})}\n\n")

    monkeypatch.setattr(httpx.Client, "post", post)
    monkeypatch.setattr(httpx.Client, "stream", stream)
    return captured


UTTS = [{"id": "utt_1", "text": "가"}]


@pytest.mark.parametrize(
    ("lang", "tail"),
    [
        ("transcript", OLD_SUMMARY_TAIL),
        (
            "en",
            "Write topics, title, and bullets in English, "
            "even if the transcript is in another language.",
        ),
    ],
)
def test_summary_prompt_ends_with_the_instruction(monkeypatch, lang, tail):
    captured = _capture(monkeypatch, {"topics": [], "segments": []})
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        model="m", utterances=UTTS, output_language=lang
    )
    system = captured["json"]["messages"][0]["content"]
    assert system.endswith(tail)
    assert system.count("Write ") == 1  # 언어 지시가 두 번 들어가지 않는다


@pytest.mark.parametrize(
    ("lang", "tail"),
    [
        ("transcript", OLD_LENS_TAIL),
        ("ko", "Write text in Korean, even if the transcript is in another language."),
    ],
)
def test_lens_prompt_ends_with_the_instruction(monkeypatch, lang, tail):
    captured = _capture(monkeypatch, {"items": []})
    LensClient("http://x", None, 5.0, 8192).extract(
        model="m", utterances=UTTS, output_language=lang
    )
    system = captured["json"]["messages"][0]["content"]
    assert system.endswith(tail)


def test_summary_prompt_is_byte_identical_to_the_pre_change_prompt_for_transcript(monkeypatch):
    captured = _capture(monkeypatch, {"topics": [], "segments": []})
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        model="m", utterances=UTTS, output_language="transcript"
    )
    system = captured["json"]["messages"][0]["content"]
    assert system == OLD_SUMMARY_SYSTEM_PROMPT


def test_lens_prompt_is_byte_identical_to_the_pre_change_prompt_for_transcript(monkeypatch):
    captured = _capture(monkeypatch, {"items": []})
    LensClient("http://x", None, 5.0, 8192).extract(
        model="m", utterances=UTTS, output_language="transcript"
    )
    system = captured["json"]["messages"][0]["content"]
    assert system == OLD_EXTRACTION_SYSTEM_PROMPT


def test_output_language_is_required(monkeypatch):
    _capture(monkeypatch, {"items": []})
    with pytest.raises(TypeError):
        SummaryClient("http://x", None, 5.0, 8192).summarize(  # type: ignore[call-arg]
            model="m", utterances=UTTS
        )
