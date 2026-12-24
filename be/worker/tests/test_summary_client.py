import json
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpx
import pytest

from damwha_worker.errors import LLM_REQUEST_FAILED, ErrorKind, WorkerError
from damwha_worker.summary_client import SummaryClient


def _mount(monkeypatch, handler):
    """httpx.Client.stream을 handler로 대체한다."""

    @contextmanager
    def stream(self, method, url, **kw):
        yield handler(url, kw)

    monkeypatch.setattr(httpx.Client, "stream", stream)


def _sse(content: str, finish_reason: str | None) -> list[bytes]:
    """mlx_lm.server의 스트림 모양 — prefill 동안의 keepalive 주석, 조각, 종료 조각."""
    half = len(content) // 2
    choices = [
        {"delta": {"content": content[:half]}, "finish_reason": None},
        {"delta": {"content": content[half:]}, "finish_reason": None},
        {"delta": {}, "finish_reason": finish_reason},
    ]
    events = [f"data: {json.dumps({'choices': [c]})}\n\n".encode() for c in choices]
    return [b": keepalive 1/2\n\n", *events, b"data: [DONE]\n\n"]


def _ok(content: str, status: int = 200, finish_reason: str | None = "stop"):
    return httpx.Response(
        status,
        content=b"".join(_sse(content, finish_reason)),
        request=httpx.Request("POST", "http://x/chat/completions"),
    )


# LLM은 id가 아니라 1-based 인덱스로 경계를 지목한다 — 4B급 모델이 "utt_5626" 같은
# id 수백 개를 그대로 복사하다 지어내는 실패 모드를 없애기 위함.
BODY = {
    "topics": ["파이프라인 실행 순서"],
    "segments": [
        {
            "start_index": 1,
            "end_index": 2,
            "title": "티켓 등록 수정",
            "bullets": ["공유를 해드릴 것임"],
        }
    ],
}

UTTS = [{"id": "utt_1", "text": "가"}, {"id": "utt_2", "text": "나"}]


def test_summarize_parses_valid_response(monkeypatch):
    _mount(monkeypatch, lambda url, kw: _ok(json.dumps(BODY, ensure_ascii=False)))
    client = SummaryClient("http://x", None, 5.0, 8192)
    result = client.summarize(output_language="transcript", model="m", utterances=UTTS)
    assert result.topics == ["파이프라인 실행 순서"]
    assert result.segments[0].start_utterance_id == "utt_1"
    assert result.segments[0].end_utterance_id == "utt_2"


def test_summarize_prompts_with_indexes_not_ids(monkeypatch):
    # 프롬프트에는 utterance id 대신 1-based index가 실린다
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(BODY, ensure_ascii=False))

    _mount(monkeypatch, handler)
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    sent = captured["json"]["messages"][1]["content"]
    assert sent.splitlines()[:2] == ["1: 가", "2: 나"]
    assert "utt_1" not in sent
    system = captured["json"]["messages"][0]["content"]
    assert "start_index" in system and "utterance_id" not in system


def test_summarize_prompt_carries_speaker_but_not_ids_or_timestamps(monkeypatch):
    # 화자 이름은 싣고, 모델이 쓸 일 없는 speaker_id/start_ms/end_ms는 뺀다 —
    # 타임스탬프는 시스템 프롬프트가 금지하고 실제 값은 DB 행에서 파생된다
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(BODY, ensure_ascii=False))

    _mount(monkeypatch, handler)
    rows = [
        {
            "id": "utt_1",
            "speaker_id": "spk_19",
            "speaker_name": "강형욱",
            "text": "안녕하세요",
            "start_ms": 1234567,
            "end_ms": 1234890,
        },
        {
            "id": "utt_2",
            "speaker_id": "spk_20",
            "speaker_name": None,
            "text": "네",
            "start_ms": 1234900,
            "end_ms": 1235000,
        },
    ]
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=rows
    )
    sent = captured["json"]["messages"][1]["content"]
    # speaker_name이 없으면 speaker_id가 화자 자리를 대신한다 — 화자 구분은 남긴다
    assert sent.splitlines()[:2] == ["1 강형욱: 안녕하세요", "2 spk_20: 네"]
    assert "1234567" not in sent and "start_ms" not in sent
    assert "spk_19" not in sent


def test_summarize_prompt_folds_newlines_inside_an_utterance(monkeypatch):
    # 한 utterance가 여러 줄이 되면 인덱스와 줄이 어긋난다
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(BODY, ensure_ascii=False))

    _mount(monkeypatch, handler)
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript",
        model="m",
        utterances=[{"id": "utt_1", "text": "가\n나"}, {"id": "utt_2", "text": "다"}],
    )
    sent = captured["json"]["messages"][1]["content"]
    assert sent.splitlines()[:2] == ["1: 가 나", "2: 다"]


def test_summarize_unwraps_code_fence(monkeypatch):
    fenced = "```json\n" + json.dumps(BODY, ensure_ascii=False) + "\n```"
    _mount(monkeypatch, lambda url, kw: _ok(fenced))
    client = SummaryClient("http://x", None, 5.0, 8192)
    assert client.summarize(
        output_language="transcript", model="m", utterances=UTTS
    ).topics == ["파이프라인 실행 순서"]


def test_summarize_sends_transcript_unescaped(monkeypatch):
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(BODY, ensure_ascii=False))

    _mount(monkeypatch, handler)
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript",
        model="m",
        utterances=[{"id": "utt_1", "text": "한글"}, {"id": "utt_2", "text": "둘"}],
    )
    user_message = captured["json"]["messages"][1]["content"]
    assert "한글" in user_message  # \uXXXX 이스케이프가 아니라 원문 그대로


def test_summarize_caps_generation_with_max_tokens(monkeypatch):
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(BODY, ensure_ascii=False))

    _mount(monkeypatch, handler)
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert captured["json"]["max_tokens"] == 8192


def test_summarize_defaults_missing_key_to_empty_list(monkeypatch):
    _mount(monkeypatch, lambda url, kw: _ok(json.dumps({"segments": BODY["segments"]})))
    result = SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert result.topics == []
    assert result.segments[0].end_utterance_id == "utt_2"


def test_summarize_maps_5xx_to_transient(monkeypatch):
    _mount(monkeypatch, lambda url, kw: _ok("{}", status=503))
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0, 8192).summarize(
            output_language="transcript", model="m", utterances=[]
        )
    assert exc.value.kind is ErrorKind.TRANSIENT


def test_summarize_maps_invalid_json_to_permanent(monkeypatch):
    _mount(monkeypatch, lambda url, kw: _ok("not json at all"))
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0, 8192).summarize(
            output_language="transcript", model="m", utterances=[]
        )
    assert exc.value.kind is ErrorKind.PERMANENT


def test_summarize_sends_max_tokens(monkeypatch):
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(BODY, ensure_ascii=False))

    _mount(monkeypatch, handler)
    SummaryClient("http://x", None, 5.0, max_tokens=4096).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert captured["json"]["max_tokens"] == 4096


def test_summarize_does_not_retry_a_rejected_response(monkeypatch):
    # 되먹임 재시도는 없다. 같은 프롬프트를 temperature=0 서버에 다시 던지면 같은
    # 바이트가 돌아오고, 관리형 서버는 prompt cache까지 비어 있어 prefill을 통째로
    # 다시 태운다 — 실패를 늦출 뿐 결과는 같다.
    calls = []
    broken = {"topics": [], "segments": [{"start_index": 1}]}

    def handler(url, kw):
        calls.append(kw)
        return _ok(json.dumps(broken))

    _mount(monkeypatch, handler)
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0).summarize(
            output_language="transcript", model="m", utterances=UTTS
        )
    assert exc.value.kind is ErrorKind.PERMANENT
    assert len(calls) == 1


def test_summarize_clamps_an_out_of_range_index(monkeypatch):
    """범위 밖 인덱스는 요약을 버리지 않고 마지막 발화로 자른다.

    mtg_16(발화 4개, 그중 하나가 녹음의 72%)에서 27B 모델이 "index 10"을 지목해
    요약이 통째로 실패했다. 모델은 줄 수가 아니라 내용으로 나누기 때문에, 발화가
    몇 개 없고 내용이 길면 없는 인덱스를 지어낸다. 경계 하나 때문에 제목·불릿까지
    잃는 것보다 경계를 범위 안으로 접는 편이 낫다 — 시간은 어차피 DB에서 파생된다.
    """
    invented = {
        "topics": [],
        "segments": [{"start_index": 1, "end_index": 99, "title": "t", "bullets": ["b"]}],
    }
    _mount(monkeypatch, lambda url, kw: _ok(json.dumps(invented)))
    result = SummaryClient("http://x", None, 5.0).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert result.segments[0].start_utterance_id == "utt_1"
    assert result.segments[0].end_utterance_id == "utt_2"
    assert result.segments[0].bullets == ["b"]


def test_summarize_clamps_a_zero_or_negative_index(monkeypatch):
    invented = {
        "topics": [],
        "segments": [{"start_index": 0, "end_index": 1, "title": "t", "bullets": ["b"]}],
    }
    _mount(monkeypatch, lambda url, kw: _ok(json.dumps(invented)))
    result = SummaryClient("http://x", None, 5.0).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert result.segments[0].start_utterance_id == "utt_1"


def test_summarize_prompt_states_the_index_range(monkeypatch):
    """모델에게 고를 수 있는 인덱스가 몇까지인지 알려 준다.

    범위를 말해 주지 않으면 발화가 4개뿐인 회의에서도 10을 지목한다(mtg_16).
    자르기(clamp)가 안전망이라면 이쪽은 애초에 어긋나지 않게 하는 쪽이다.
    """
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(BODY, ensure_ascii=False))

    _mount(monkeypatch, handler)
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    sent = captured["json"]["messages"][1]["content"]
    # 발화 줄은 그대로 1번부터 시작한다 — 범위 안내는 전사 뒤에 붙는다.
    assert sent.startswith("1: 가\n2: 나")
    assert "1..2" in sent


def test_summarize_calls_the_server_once(monkeypatch):
    calls = []

    def handler(url, kw):
        calls.append(kw)
        return _ok("not json at all")

    _mount(monkeypatch, handler)
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0).summarize(
            output_language="transcript", model="m", utterances=[]
        )
    assert exc.value.kind is ErrorKind.PERMANENT
    assert len(calls) == 1


def test_summarize_retries_a_truncated_response_once_with_temperature(monkeypatch):
    # 예산 소진의 실측 원인은 반복 루프였다(#277). greedy는 같은 루프를 되풀이하므로
    # 두 번째 요청만 temperature를 올린다 — 나머지 본문은 같아야 prompt cache를 탄다.
    calls = []

    def handler(url, kw):
        calls.append(kw["json"])
        if len(calls) == 1:
            return _ok('{"topics": ["a"], "segm', finish_reason="length")
        return _ok(json.dumps(BODY, ensure_ascii=False), finish_reason="stop")

    _mount(monkeypatch, handler)
    result = SummaryClient("http://x", None, 5.0).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert result.topics == ["파이프라인 실행 순서"]
    assert len(calls) == 2
    first, second = calls
    assert "temperature" not in first
    assert second.pop("temperature") > 0
    assert second == first


def test_summarize_gives_up_when_the_retry_is_truncated_too(monkeypatch):
    calls = []

    def handler(url, kw):
        calls.append(kw)
        return _ok('{"topics": ["a"], "segm', finish_reason="length")

    _mount(monkeypatch, handler)
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0).summarize(
            output_language="transcript", model="m", utterances=[]
        )
    assert exc.value.kind is ErrorKind.PERMANENT
    assert "max_tokens" in exc.value.message
    assert len(calls) == 2


def test_summarize_retries_a_loop_that_outlasts_the_timeout():
    """타임아웃은 응답 전체가 아니라 서버가 조용한 시간에 걸린다 (#283).

    M2 16GB의 4B는 8192토큰에 약 10분이 걸린다. 응답을 통째로 기다리면 루프가 예산을
    다 쓰기 전에 300초가 먼저 지나 재시도가 시작되지 못했다. 시간이 검증 대상이라 실제
    소켓으로 조각을 나눠 보낸다 — 조각 간격은 타임아웃보다 짧고 합은 그보다 길다.
    """
    timeout, gap = 1.0, 0.25
    replies = [
        _sse('{"topics": ["a"], "segm', "length"),
        _sse(json.dumps(BODY, ensure_ascii=False), "stop"),
    ]
    temperatures = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            events = replies[len(temperatures)]
            temperatures.append(body.get("temperature"))
            self.send_response(200)
            self.end_headers()
            if not body.get("stream"):  # 스트림이 아니면 서버는 끝날 때까지 조용하다
                time.sleep(gap * len(events))
                return
            for event in events:
                time.sleep(gap)
                self.wfile.write(event)
                self.wfile.flush()

        def log_message(self, *args):
            pass

    assert gap * len(replies[0]) > timeout
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            result = SummaryClient(
                f"http://127.0.0.1:{server.server_port}", None, timeout
            ).summarize(output_language="transcript", model="m", utterances=UTTS)
        finally:
            server.shutdown()
            thread.join()
    assert result.topics == ["파이프라인 실행 순서"]
    assert temperatures[0] is None
    assert temperatures[1] > 0


def test_summarize_treats_a_stream_cut_before_the_end_as_transient(monkeypatch):
    # 서버가 생성 도중 죽으면 연결이 종료 조각 없이 닫힌다 — 잘린 JSON 탓이 아니다
    _mount(monkeypatch, lambda url, kw: _ok('{"topics": ["a"], "segm', finish_reason=None))
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0).summarize(
            output_language="transcript", model="m", utterances=UTTS
        )
    assert exc.value.code == LLM_REQUEST_FAILED
    assert exc.value.kind is ErrorKind.TRANSIENT


def test_summarize_treats_a_timeout_as_permanent(monkeypatch):
    # 관리형 서버는 job마다 내려가 prompt cache가 비어 있다 — 재시도는 prefill을
    # 통째로 다시 태우고 같은 자리에서 죽는다
    def handler(url, kw):
        raise httpx.TimeoutException("timed out")

    _mount(monkeypatch, handler)
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0).summarize(
            output_language="transcript", model="m", utterances=UTTS
        )
    assert exc.value.kind is ErrorKind.PERMANENT


def test_summarize_treats_a_connection_error_as_transient(monkeypatch):
    def handler(url, kw):
        raise httpx.ConnectError("connection refused")

    _mount(monkeypatch, handler)
    with pytest.raises(WorkerError) as exc:
        SummaryClient("http://x", None, 5.0).summarize(
            output_language="transcript", model="m", utterances=UTTS
        )
    assert exc.value.kind is ErrorKind.TRANSIENT


def _capture(monkeypatch, body):
    captured = {}

    def handler(url, kw):
        captured.update(kw)
        return _ok(json.dumps(body, ensure_ascii=False))

    _mount(monkeypatch, handler)
    return captured


def test_summarize_without_tag_candidates_does_not_mention_tags(monkeypatch):
    captured = _capture(monkeypatch, BODY)
    result = SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert "tags" not in captured["json"]["messages"][0]["content"]
    assert "Existing tags" not in captured["json"]["messages"][1]["content"]
    assert result.suggested_tags == []


def test_summarize_lists_tag_candidates_after_the_transcript(monkeypatch):
    captured = _capture(monkeypatch, BODY)
    SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript",
        model="m",
        utterances=UTTS,
        tag_candidates=["주간회의", "예산"],
    )
    system = captured["json"]["messages"][0]["content"]
    user = captured["json"]["messages"][1]["content"]
    assert "Never invent a new tag" in system
    assert user.splitlines()[-1] == 'Existing tags: ["주간회의", "예산"]'
    # 인덱스 범위 줄이 태그 목록보다 앞에 남는다 — 발화 줄 번호와 어긋나지 않게
    assert user.splitlines()[:2] == ["1: 가", "2: 나"]


def test_summarize_keeps_only_listed_tags_in_their_listed_spelling(monkeypatch):
    body = {**BODY, "tags": ["#api", "예산", "새로 지은 태그", "API", "주간회의", "예산 "]}
    _capture(monkeypatch, body)
    result = SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript",
        model="m",
        utterances=UTTS,
        tag_candidates=["API", "예산", "주간회의", "채용"],
    )
    # 후보 밖 이름은 버리고, 대소문자·#·공백 차이는 후보 표기로 맞추고, 중복은 한 번, 최대 3개
    assert result.suggested_tags == ["API", "예산", "주간회의"]


def test_summarize_tolerates_tags_key_when_none_were_asked(monkeypatch):
    # extra="forbid"라도 시키지 않은 tags 키 때문에 요약 전체가 죽으면 안 된다
    _capture(monkeypatch, {**BODY, "tags": ["아무거나"]})
    result = SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=UTTS
    )
    assert result.topics == ["파이프라인 실행 순서"]
    assert result.suggested_tags == []


@pytest.mark.parametrize("tags", ["주간회의", [{"name": "주간회의"}], None, [1, "주간회의"]])
def test_summarize_survives_malformed_tags(monkeypatch, tags):
    # tags 모양이 틀려도 요약은 살린다 — 문자열만, 후보와 맞는 것만 남긴다
    _capture(monkeypatch, {**BODY, "tags": tags})
    result = SummaryClient("http://x", None, 5.0, 8192).summarize(
        output_language="transcript", model="m", utterances=UTTS, tag_candidates=["주간회의"]
    )
    assert result.topics == ["파이프라인 실행 순서"]
    assert result.suggested_tags == (["주간회의"] if isinstance(tags, list) and 1 in tags else [])
