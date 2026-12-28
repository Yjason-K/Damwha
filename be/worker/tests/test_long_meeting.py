import json
from datetime import date

import pytest
from psycopg import Connection
from pytest_httpx import HTTPXMock

from damwha_worker import db
from damwha_worker.contracts import ExtractLensesPayload
from damwha_worker.errors import ErrorKind, WorkerError
from damwha_worker.lens_client import LensClient
from damwha_worker.llm_windows import Utterance
from damwha_worker.pipeline.extract_lenses import run_extract_lenses
from damwha_worker.pipeline.summarize_meeting import _resolve_segments
from damwha_worker.summary_client import SummaryClient
from tests.conftest import seed_job, seed_meeting


def _rows() -> list[Utterance]:
    # 외부 모델: 캐시가 없는 경우의 보수적 UTF-8 예산. 두 구간, 렌즈만 직전 한 줄까지.
    return [
        {"id": f"utt_{i}", "text": "가" * 1333, "start_ms": i * 100, "end_ms": i * 100 + 50}
        for i in (2, 4, 7, 9)
    ]


def _event(content: str, finish: str | None = "stop") -> str:
    choice = {"delta": {"content": content}, "finish_reason": finish}
    return f"data: {json.dumps({'choices': [choice]})}\n\n"


def test_lens_overlap_persists_one_primary_and_maps_local_indexes(
    conn: Connection[dict[str, str]], httpx_mock: HTTPXMock
) -> None:
    mid = seed_meeting(conn, status="done")
    ids = [
        conn.execute(
            """INSERT INTO utterance(meeting_id, diar_label, start_ms, end_ms, text,
                                     status, order_index, processing_version)
               VALUES (%s, 'S0', %s, %s, %s, 'ok', %s, 0) RETURNING id""",
            (mid, row.get("start_ms"), row.get("end_ms"), row["text"], index),
        ).fetchall()[0]["id"]
        for index, row in enumerate(_rows())
    ]
    run = conn.execute(
        """INSERT INTO lens_extraction_run(meeting_id, processing_version, status, model)
           VALUES (%s, 0, 'queued', 'model') RETURNING id""",
        (mid,),
    ).fetchall()[0]["id"]
    payload = {
        "schema_version": 1,
        "meeting_id": mid,
        "processing_version": 0,
        "extraction_run_id": run,
        "model": "model",
    }
    jid = seed_job(conn, type="extract_lenses", meeting_id=mid, payload=payload)
    conn.execute("UPDATE lens_extraction_run SET job_id=%s WHERE id=%s", (jid, run))
    job = db.claim(conn, "w")
    assert job is not None
    for items in (
        [{"kind": "decision", "text": "출시", "primary_index": 2}],
        [
            {"kind": "decision", "text": "출시 결정", "primary_index": 1},
            {"kind": "action", "text": "공지", "primary_index": 3, "supporting_indexes": [1]},
        ],
    ):
        httpx_mock.add_response(
            json={"choices": [{"message": {"content": json.dumps({"items": items})}}]}
        )
    client = LensClient("http://local", None, 5, 8192)

    outcome = run_extract_lenses(
        conn, job, ExtractLensesPayload.model_validate(payload), client.extract, worker_id="w"
    )

    assert outcome == "committed"
    evidence = conn.execute(
        """SELECT kind, relation, utterance_id FROM lens_item i
           JOIN lens_evidence e ON e.lens_item_id=i.id ORDER BY kind, relation"""
    ).fetchall()
    assert [(e["kind"], e["relation"], e["utterance_id"]) for e in evidence] == [
        ("action", "primary", ids[3]),
        ("action", "supporting", ids[1]),
        ("decision", "primary", ids[1]),
    ]


def test_summary_windows_restore_times_and_vote_for_three_existing_tags(
    httpx_mock: HTTPXMock,
) -> None:
    for title, tags in (("앞", ["A", "B", "C"]), ("뒤", ["D", "A", "C"])):
        segment = {"title": title, "start_index": 1, "end_index": 99, "bullets": [title]}
        body = {"topics": ["공통", title], "segments": [segment], "tags": tags}
        httpx_mock.add_response(text=_event(json.dumps(body)))
    rows = _rows()
    result = SummaryClient("http://local", None, 5).summarize(
        model="model", utterances=rows, output_language="ko", tag_candidates=list("ABCD")
    )
    spans = _resolve_segments(result.segments, rows)
    assert [(s["start_ms"], s["end_ms"], s["bullets"]) for s in spans] == [
        (200, 450, ["앞"]),
        (700, 950, ["뒤"]),
    ]
    assert result.topics == ["공통", "앞", "뒤"]
    assert result.suggested_tags == ["A", "C", "B"]


def test_same_turn_keeps_distinct_tasks_but_not_repeated_copies(httpx_mock: HTTPXMock) -> None:
    task = {"kind": "action", "primary_index": 2, "text": "자료 발송"}
    items = [
        {**task, "supporting_indexes": [3]},
        {**task, "text": "공지 작성"},
        {**task, "supporting_indexes": [1, 2]},
        {**task, "due_at": "2027-01-04"},
    ]
    httpx_mock.add_response(text=_event(json.dumps({"items": items})))
    result = LensClient("http://local", None, 5).extract(
        model="model", utterances=_rows()[:3], output_language="ko"
    )
    assert [(i.text, i.supporting_utterance_ids, i.due_at) for i in result] == [
        ("자료 발송", ["utt_7", "utt_2"], None),
        ("공지 작성", [], None),
        ("자료 발송", [], date(2027, 1, 4)),
    ]


@pytest.mark.parametrize("method", ["extract", "summarize"])
def test_oversized_turn_fails_before_any_generation(method: str, httpx_mock: HTTPXMock) -> None:
    rows: list[Utterance] = [*_rows(), {"id": "utt_11", "text": "한" * 7000}]
    call = (
        LensClient("http://local", None, 5, 8192).extract
        if method == "extract"
        else SummaryClient("http://local", None, 5).summarize
    )
    with pytest.raises(WorkerError) as exc:
        call(model="model", utterances=rows, output_language="ko")
    assert exc.value.code == "llm_context_exceeded"
    assert exc.value.kind is ErrorKind.PERMANENT
    assert httpx_mock.get_requests() == []


@pytest.mark.parametrize("loop", [True, False])
def test_lens_replaces_repetition_or_length_with_a_complete_response(
    httpx_mock: HTTPXMock, loop: bool
) -> None:
    item = json.dumps({"kind": "action", "text": "발송", "primary_index": 1})
    if loop:
        # 3번째 동일 항목에서 중단해야 한다. 그 뒤에는 정상 종료 이벤트가 없다.
        httpx_mock.add_response(text=_event('{"items": [', None) + _event(item + ",", None) * 3)
    else:
        truncated = {"message": {"content": '{"items": ['}, "finish_reason": "length"}
        httpx_mock.add_response(json={"choices": [truncated]})
    httpx_mock.add_response(text=_event('{"items": []}'))
    items = LensClient("http://local", None, 5, 8192).extract(
        model="model", utterances=_rows()[:1], output_language="ko"
    )
    assert items == []
    initial, retry = [json.loads(r.content) for r in httpx_mock.get_requests()]
    assert initial["stream"] is True
    assert retry.pop("temperature") > 0
    assert initial == retry


def test_repeated_lens_retry_bisects_only_the_failed_window(httpx_mock: HTTPXMock) -> None:
    rows: list[Utterance] = [{"id": f"utt_{i}", "text": "가" * 700} for i in range(1, 9)]
    loop = json.dumps({"kind": "action", "primary_index": 1, "text": "반복"})

    def ok(index: int) -> str:
        item = {"kind": "promise", "text": "확인", "primary_index": index}
        return _event(json.dumps({"items": [item]}))

    httpx_mock.add_response(text=ok(4))
    for _ in range(2):
        httpx_mock.add_response(text=_event("[" + (loop + ",") * 3, None))
    # 두 번째 구간은 겹침을 포함해 3..8이다. 재분할 결과 3..5와 4..8.
    httpx_mock.add_response(text=ok(3))
    httpx_mock.add_response(text=ok(5))

    items = LensClient("http://local", None, 5).extract(
        model="model", utterances=rows, output_language="ko"
    )
    assert [item.primary_utterance_id for item in items] == ["utt_4", "utt_5", "utt_8"]
