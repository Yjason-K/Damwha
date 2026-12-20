import threading

import pytest

from damwha_worker import db
from damwha_worker.contracts import parse_payload
from damwha_worker.errors import ShutdownRequested
from damwha_worker.models.base import DiarSegment, SpeechSpan, Word
from damwha_worker.pipeline.ffmpeg import ProbeResult
from damwha_worker.pipeline.process_meeting import Models, run_process_meeting
from damwha_worker.storage import Storage
from tests.conftest import seed_job, seed_meeting, seed_speaker, seed_voiceprint
from tests.fakes import FakeDiarizer, FakeEmbedder, FakeTranscriber, FakeVAD


def _payload(meeting_id, audio_key, pv=0, threshold=0.7, min_speakers=None, max_speakers=None):
    return parse_payload(
        "process_meeting",
        {
            "schema_version": 1,
            "meeting_id": str(meeting_id),
            "audio_key": audio_key,
            "processing_version": pv,
            "reprocess": pv > 0,
            "models": {
                "whisper_model": "large-v3-turbo",
                "device": "cpu",
                "language": "ko",
                "diarization": {
                    "model": "d",
                    "min_speakers": min_speakers,
                    "max_speakers": max_speakers,
                },
                "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
            },
            "identify": {"threshold": threshold},
        },
    )


def _models():
    return Models(
        vad=FakeVAD([SpeechSpan(0, 2000)]),
        diarizer=FakeDiarizer(
            [DiarSegment("SPEAKER_00", 0, 1000), DiarSegment("SPEAKER_01", 1000, 2000)]
        ),
        embedder=FakeEmbedder([[1.0] + [0.0] * 191, [0.0, 1.0] + [0.0] * 190]),
        transcriber=FakeTranscriber([Word("안녕", 0, 500, 0.9), Word("반가워", 1100, 1500, 0.8)]),
    )


def _payload_v3(meeting_id, audio_key, summary_model, pv=0, threshold=0.7):
    return parse_payload(
        "process_meeting",
        {
            "schema_version": 3,
            "meeting_id": str(meeting_id),
            "audio_key": audio_key,
            "processing_version": pv,
            "reprocess": pv > 0,
            "models": {
                "whisper_model": "large-v3-turbo",
                "language": "ko",
                "devices": {"diarization": "cpu", "stt": "cpu"},
                "preset": "standard",
                "preset_revision": "2026-08-12.1",
                "summary_model": summary_model,
                "diarization": {"model": "d", "min_speakers": None, "max_speakers": None},
                "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
            },
            "identify": {"threshold": threshold},
        },
    )


def _payload_v5(meeting_id, audio_key, *, lens, summary, pv=0):
    return parse_payload(
        "process_meeting",
        {
            "schema_version": 5,
            "meeting_id": str(meeting_id),
            "audio_key": audio_key,
            "processing_version": pv,
            "reprocess": pv > 0,
            "models": {
                "whisper_model": "large-v3-turbo",
                "language": "ko",
                "devices": {"diarization": "cpu", "stt": "cpu"},
                "preset": "standard",
                "preset_revision": "2026-08-12.1",
                "summary_model": "mlx-community/Qwen3.5-27B-8bit",
                "diarization": {"model": "d", "min_speakers": None, "max_speakers": None},
                "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
            },
            "identify": {"threshold": 0.7, "suggest_threshold": 0.5},
            "followups": {"lens": lens, "summary": summary},
        },
    )


def _payload_v6(meeting_id, audio_key, *, summary_language, pv=0):
    return parse_payload(
        "process_meeting",
        {
            "schema_version": 6,
            "meeting_id": str(meeting_id),
            "audio_key": audio_key,
            "processing_version": pv,
            "reprocess": pv > 0,
            "models": {
                "whisper_model": "large-v3-turbo",
                "language": "ko",
                "devices": {"diarization": "cpu", "stt": "cpu"},
                "preset": "standard",
                "preset_revision": "2026-08-12.3",
                "summary_model": "mlx-community/Qwen3.5-27B-8bit",
                "summary_language": summary_language,
                "diarization": {"model": "d", "min_speakers": None, "max_speakers": None},
                "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
            },
            "identify": {"threshold": 0.7, "suggest_threshold": 0.5},
            "followups": {"lens": True, "summary": True},
        },
    )


def _run_with_followups(conn, tmp_path, payload_for):
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        payload_for(mid),
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
        lens_llm_model="worker-env-model",
        summary_llm_model="worker-env-model",
    )
    assert out == "committed"
    rows = conn.execute(
        "SELECT type, payload FROM job WHERE meeting_id=%s "
        "AND type IN ('extract_lenses','summarize_meeting')",
        (mid,),
    ).fetchall()
    return {r["type"]: r["payload"]["output_language"] for r in rows}


def test_full_pipeline_with_identification(conn, tmp_path):
    # known speaker matches SPEAKER_00's centroid direction
    sid = seed_speaker(conn, enrollment_status="ready")
    seed_voiceprint(conn, speaker_id=sid, embedding=[1.0] + [0.0] * 191)

    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    storage = Storage(str(tmp_path))
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        _models(),
        storage,
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
    )
    assert out == "committed"
    utts = conn.execute(
        "SELECT diar_label, speaker_id, text FROM utterance "
        "WHERE meeting_id=%s ORDER BY order_index",
        (mid,),
    ).fetchall()
    assert utts[0]["diar_label"] == "SPEAKER_00" and utts[0]["speaker_id"] == sid
    # SPEAKER_01 now gets an auto-created provisional speaker (not None)
    prov = conn.execute(
        "SELECT id, name, enrollment_status FROM speaker WHERE enrollment_status='provisional'", ()
    ).fetchone()
    assert prov is not None and prov["name"].startswith("Speaker_")
    assert utts[1]["speaker_id"] == prov["id"]
    # EVERY label gets a cluster row — including the one identify bound outright.
    # The table is the meeting's diar_label→speaker record and the entry point for
    # a user correction, so an auto-linked label must not be invisible in it.
    cl = {
        c["diar_label"]: c
        for c in conn.execute(
            "SELECT diar_label, resolved_speaker_id, suggested_speaker_id "
            "FROM meeting_cluster WHERE meeting_id=%s",
            (mid,),
        ).fetchall()
    }
    assert sorted(cl) == ["SPEAKER_00", "SPEAKER_01"]
    assert cl["SPEAKER_00"]["resolved_speaker_id"] == sid
    assert cl["SPEAKER_01"]["resolved_speaker_id"] == prov["id"]
    # A bound cluster has nothing pending, and only minted speakers get a voiceprint.
    assert cl["SPEAKER_00"]["suggested_speaker_id"] is None
    vps = conn.execute(
        "SELECT speaker_id, source FROM voiceprint WHERE source='auto_cluster'"
    ).fetchall()
    assert [v["speaker_id"] for v in vps] == [prov["id"]]
    assert (
        conn.execute("SELECT duration_ms FROM meeting WHERE id=%s", (mid,)).fetchone()[
            "duration_ms"
        ]
        == 2000
    )


def _payload_v4(meeting_id, audio_key, *, threshold, suggest_threshold, pv=0):
    return parse_payload(
        "process_meeting",
        {
            "schema_version": 4,
            "meeting_id": str(meeting_id),
            "audio_key": audio_key,
            "processing_version": pv,
            "reprocess": pv > 0,
            "models": {
                "whisper_model": "large-v3-turbo",
                "language": "ko",
                "devices": {"diarization": "cpu", "stt": "cpu"},
                "preset": "standard",
                "preset_revision": "2026-08-12.1",
                "summary_model": "mlx-community/Qwen3.5-4B-8bit",
                "diarization": {"model": "d", "min_speakers": None, "max_speakers": None},
                "embedding": {"model": "speechbrain/spkrec-ecapa-voxceleb", "dimension": 192},
            },
            "identify": {"threshold": threshold, "suggest_threshold": suggest_threshold},
        },
    )


def test_band_match_mints_its_own_speaker_and_records_the_candidate(conn, tmp_path):
    # SPEAKER_00's centroid sits at cos≈0.707 from the known speaker: too close to
    # call. It must still get its own provisional speaker (so its utterances are
    # attributed) while the near-miss is parked for the user to confirm.
    known = seed_speaker(conn, enrollment_status="provisional")
    seed_voiceprint(conn, speaker_id=known, embedding=[1.0, 1.0] + [0.0] * 190)

    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload_v4(mid, "meetings/m/original.m4a", threshold=0.9, suggest_threshold=0.5),
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
    )
    assert out == "committed"

    cl = {
        c["diar_label"]: c
        for c in conn.execute(
            "SELECT diar_label, resolved_speaker_id, suggested_speaker_id, suggested_similarity "
            "FROM meeting_cluster WHERE meeting_id=%s",
            (mid,),
        ).fetchall()
    }
    row = cl["SPEAKER_00"]
    assert row["suggested_speaker_id"] == known
    assert row["suggested_similarity"] == pytest.approx(0.7071, abs=1e-3)
    # Its own speaker, not the suggested one — a suggestion never binds.
    assert row["resolved_speaker_id"] not in (None, known)


def test_pre_v4_payload_records_no_suggestion(conn, tmp_path):
    known = seed_speaker(conn, enrollment_status="provisional")
    seed_voiceprint(conn, speaker_id=known, embedding=[1.0, 1.0] + [0.0] * 190)

    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a", threshold=0.9),  # v1 — no band
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
    )
    suggested = conn.execute(
        "SELECT count(*) AS n FROM meeting_cluster "
        "WHERE meeting_id=%s AND suggested_speaker_id IS NOT NULL",
        (mid,),
    ).fetchone()["n"]
    assert suggested == 0


def test_stage_logs_emitted_with_counts(conn, tmp_path, caplog):
    mid = seed_meeting(conn, status="processing", audio_key="meetings/m/original.m4a")
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    with caplog.at_level("INFO", logger="damwha_worker"):
        run_process_meeting(
            conn,
            conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
            _payload(mid, "meetings/m/original.m4a"),
            _models(),
            Storage(str(tmp_path)),
            worker_id="w1",
            normalize_fn=lambda s, d: None,
            probe_fn=lambda p: ProbeResult(2000),
        )
    msgs = [r.getMessage() for r in caplog.records]
    text = "\n".join(msgs)
    # every stage logs a timed "done" line with elapsed_ms
    for stage in ("normalize", "vad", "diarize", "embed", "identify", "stt", "align", "persist"):
        assert any(f"stage={stage} done elapsed_ms=" in m for m in msgs), stage
    # counts (not content) are surfaced; start/total bracket the run
    assert "process_meeting start" in text
    assert "segments=2" in text and "words=2" in text and "utterances=2" in text
    # 신규 STT 관측 지표 — FakeVAD (0,2000) → pad/clamp 후 (0,2000) 1개
    assert "words=2 spans=1 clipped_ms=2000 duration_ms=2000" in text
    assert "process_meeting done outcome=committed total_ms=" in text


def test_stage_progress_recorded(conn, tmp_path):
    mid = seed_meeting(conn, status="processing", audio_key="meetings/m/original.m4a")
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
    )
    assert (
        conn.execute("SELECT stage FROM job WHERE id=%s", (jid,)).fetchone()["stage"] == "persist"
    )


def test_all_short_cluster_preserved_without_provisional_speaker(conn, tmp_path):
    # 전부 100ms 미만인 클러스터: cluster row는 centroid 없이 보존되고,
    # provisional speaker / zero voiceprint는 생성되지 않는다
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    models = Models(
        vad=FakeVAD([SpeechSpan(0, 40)]),
        diarizer=FakeDiarizer([DiarSegment("SPEAKER_00", 0, 50)]),
        embedder=FakeEmbedder([None]),  # <100ms → 임베딩 없음
        transcriber=FakeTranscriber([Word("짧다", 0, 40, 0.9)]),
    )
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(50),
    )
    assert out == "committed"
    cl = conn.execute(
        "SELECT centroid, resolved_speaker_id FROM meeting_cluster WHERE meeting_id=%s", (mid,)
    ).fetchall()
    assert len(cl) == 1
    assert cl[0]["centroid"] is None and cl[0]["resolved_speaker_id"] is None
    assert conn.execute("SELECT count(*) AS c FROM speaker", ()).fetchone()["c"] == 0
    assert conn.execute("SELECT count(*) AS c FROM voiceprint", ()).fetchone()["c"] == 0
    utt = conn.execute(
        "SELECT speaker_id, text FROM utterance WHERE meeting_id=%s", (mid,)
    ).fetchone()
    assert utt["speaker_id"] is None and utt["text"] == "짧다"


def test_speaker_bounds_reach_diarizer(conn, tmp_path):
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    payload = _payload(mid, "meetings/m/original.m4a", min_speakers=2, max_speakers=3)
    diarizer = FakeDiarizer([DiarSegment("SPEAKER_00", 0, 1000)])
    models = Models(
        vad=FakeVAD([SpeechSpan(0, 1000)]),
        diarizer=diarizer,
        embedder=FakeEmbedder([None]),
        transcriber=FakeTranscriber([Word("a", 0, 500, 0.9)]),
    )
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        payload,
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(1000),
    )
    assert out == "committed"
    assert diarizer.last_bounds == (2, 3)


def test_near_duplicate_clusters_merged_before_persist(conn, tmp_path):
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    same = [1.0] + [0.0] * 191
    near = [1.0, 0.05] + [0.0] * 190  # cos ≈ 0.999
    other = [0.0, 1.0] + [0.0] * 190
    models = Models(
        vad=FakeVAD([SpeechSpan(0, 30000)]),
        diarizer=FakeDiarizer(
            [
                DiarSegment("SPEAKER_00", 0, 10000),
                DiarSegment("SPEAKER_01", 10000, 20000),
                DiarSegment("SPEAKER_02", 20000, 30000),
            ]
        ),
        embedder=FakeEmbedder([same, near, other]),
        transcriber=FakeTranscriber(
            [Word("a", 1000, 2000, 0.9), Word("b", 11000, 12000, 0.9), Word("c", 21000, 22000, 0.9)]
        ),
    )
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(30000),
    )
    assert out == "committed"
    labels = {
        r["diar_label"]
        for r in conn.execute(
            "SELECT diar_label FROM meeting_cluster WHERE meeting_id=%s", (mid,)
        ).fetchall()
    }
    assert labels == {"SPEAKER_00", "SPEAKER_02"}
    utt_labels = [
        r["diar_label"]
        for r in conn.execute(
            "SELECT diar_label FROM utterance WHERE meeting_id=%s ORDER BY order_index", (mid,)
        ).fetchall()
    ]
    assert utt_labels == ["SPEAKER_00", "SPEAKER_00", "SPEAKER_02"]


def test_run_process_meeting_uses_custom_prefix(conn, tmp_path):
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
        default_speaker_prefix="화자",
    )
    names = [r["name"] for r in conn.execute("SELECT name FROM speaker", ()).fetchall()]
    assert names and all(n.startswith("화자_") for n in names)


def test_partial_stt_failure_marks_transcribe_failed_per_segment(conn, tmp_path):
    # words가 비어있지 않아도(부분 STT 실패) VAD speech와 겹치는 무발화 세그먼트는
    # silence가 아니라 transcribe_failed여야 한다. 수정 전 코드는 words가 있으면
    # failed_spans를 아예 전달하지 않아 SPEAKER_01이 silence로 위장된다.
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    models = Models(
        vad=FakeVAD([SpeechSpan(1100, 1900)]),  # SPEAKER_01 구간에서 speech 감지
        diarizer=FakeDiarizer(
            [
                DiarSegment("SPEAKER_00", 0, 1000),
                DiarSegment("SPEAKER_01", 1000, 2000),
                DiarSegment("SPEAKER_02", 2000, 3000),
            ]
        ),
        embedder=FakeEmbedder(
            [
                [1.0] + [0.0] * 191,
                [0.0, 1.0] + [0.0] * 190,
                [0.0, 0.0, 1.0] + [0.0] * 189,
            ]
        ),
        transcriber=FakeTranscriber([Word("안녕", 0, 500, 0.9)]),  # words 비어있지 않음
    )
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(3000),
    )
    assert out == "committed"
    rows = conn.execute(
        "SELECT diar_label, status FROM utterance WHERE meeting_id=%s ORDER BY order_index",
        (mid,),
    ).fetchall()
    by_label = {r["diar_label"]: r["status"] for r in rows}
    assert by_label["SPEAKER_00"] == "ok"
    assert by_label["SPEAKER_01"] == "transcribe_failed"  # 수정 전: "silence"
    assert by_label["SPEAKER_02"] == "silence"


def test_shutdown_before_normalize_raises_without_side_effects(conn, tmp_path):
    # shutdown 확인은 mark_processing/normalize보다 먼저 — 아무 부작용 없이 반납된다
    mid = seed_meeting(
        conn, status="uploaded", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    ev = threading.Event()
    ev.set()
    normalize_calls = []
    with pytest.raises(ShutdownRequested):
        run_process_meeting(
            conn,
            conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
            _payload(mid, "meetings/m/original.m4a"),
            _models(),
            Storage(str(tmp_path)),
            worker_id="w1",
            normalize_fn=lambda s, d: normalize_calls.append(1),
            probe_fn=lambda p: ProbeResult(2000),
            shutdown_event=ev,
        )
    assert normalize_calls == []  # ffmpeg 미실행
    assert (
        conn.execute("SELECT status FROM meeting WHERE id=%s", (mid,)).fetchone()["status"]
        == "uploaded"  # mark_processing 미도달
    )


def test_stt_receives_prepared_spans(conn, tmp_path):
    # VAD (100,900),(1000,1600) → pad 200 → (0,1100),(800,1800) → 병합 (0,1800)
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    models = Models(
        vad=FakeVAD([SpeechSpan(100, 900), SpeechSpan(1000, 1600)]),
        diarizer=FakeDiarizer(
            [DiarSegment("SPEAKER_00", 0, 1000), DiarSegment("SPEAKER_01", 1000, 2000)]
        ),
        embedder=FakeEmbedder([[1.0] + [0.0] * 191, [0.0, 1.0] + [0.0] * 190]),
        transcriber=FakeTranscriber([Word("안녕", 0, 500, 0.9), Word("반가워", 1100, 1500, 0.8)]),
    )
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
    )
    assert out == "committed"
    assert models.transcriber.calls == 1
    assert models.transcriber.received_spans == [SpeechSpan(0, 1800)]


def test_empty_vad_skips_stt_and_yields_silence(conn, tmp_path):
    # VAD 0개 → transcriber 호출 생략, failed_spans=[]이므로 전 세그먼트 silence
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    models = Models(
        vad=FakeVAD([]),
        diarizer=FakeDiarizer(
            [DiarSegment("SPEAKER_00", 0, 1000), DiarSegment("SPEAKER_01", 1000, 2000)]
        ),
        embedder=FakeEmbedder([[1.0] + [0.0] * 191, [0.0, 1.0] + [0.0] * 190]),
        transcriber=FakeTranscriber([Word("환각", 0, 500, 0.9)]),  # 호출되면 안 됨
    )
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
    )
    assert out == "committed"
    assert models.transcriber.calls == 0
    rows = conn.execute(
        "SELECT status, text FROM utterance WHERE meeting_id=%s ORDER BY order_index", (mid,)
    ).fetchall()
    assert len(rows) == 2
    assert all(r["status"] == "silence" and r["text"] is None for r in rows)


def test_v3_payload_summary_model_wins_over_worker_env(conn, tmp_path):
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload_v3(mid, "meetings/m/original.m4a", "mlx-community/Qwen3.5-27B-8bit"),
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
        summary_llm_model="worker-env-model",
    )
    assert out == "committed"
    row = conn.execute("SELECT model FROM meeting_summary WHERE meeting_id=%s", (mid,)).fetchone()
    assert row["model"] == "mlx-community/Qwen3.5-27B-8bit"


def test_v1_payload_falls_back_to_worker_env_summary_model(conn, tmp_path):
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),  # v1 — summary_model 없음
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
        summary_llm_model="worker-env-model",
    )
    assert out == "committed"
    row = conn.execute("SELECT model FROM meeting_summary WHERE meeting_id=%s", (mid,)).fetchone()
    assert row["model"] == "worker-env-model"


@pytest.mark.parametrize(
    ("lens", "summary"),
    [(False, False), (False, True), (True, False)],
)
def test_v5_deferred_followups_are_not_queued(conn, tmp_path, lens, summary):
    # 미룬 쪽은 job도 상태 행도 만들지 않는다 — 사용자가 나중에 API로 직접 건다.
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload_v5(mid, "meetings/m/original.m4a", lens=lens, summary=summary),
        _models(),
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
        lens_llm_model="worker-env-model",
        summary_llm_model="worker-env-model",
    )
    assert out == "committed"

    lens_jobs = conn.execute(
        "SELECT count(*) AS n FROM job WHERE type='extract_lenses' AND meeting_id=%s", (mid,)
    ).fetchone()["n"]
    lens_runs = conn.execute(
        "SELECT count(*) AS n FROM lens_extraction_run WHERE meeting_id=%s", (mid,)
    ).fetchone()["n"]
    summary_jobs = conn.execute(
        "SELECT count(*) AS n FROM job WHERE type='summarize_meeting' AND meeting_id=%s", (mid,)
    ).fetchone()["n"]
    summary_rows = conn.execute(
        "SELECT count(*) AS n FROM meeting_summary WHERE meeting_id=%s", (mid,)
    ).fetchone()["n"]

    assert (lens_jobs, lens_runs) == ((1, 1) if lens else (0, 0))
    assert (summary_jobs, summary_rows) == ((1, 1) if summary else (0, 0))


def test_v6_followups_inherit_summary_language(conn, tmp_path):
    got = _run_with_followups(
        conn,
        tmp_path,
        lambda mid: _payload_v6(mid, "meetings/m/original.m4a", summary_language="en"),
    )
    assert got == {"extract_lenses": "en", "summarize_meeting": "en"}


def test_v5_followups_are_transcript(conn, tmp_path):
    got = _run_with_followups(
        conn,
        tmp_path,
        lambda mid: _payload_v5(mid, "meetings/m/original.m4a", lens=True, summary=True),
    )
    assert got == {"extract_lenses": "transcript", "summarize_meeting": "transcript"}


def test_stt_progress_logged_and_written_between_stage_bounds(conn, tmp_path, caplog, monkeypatch):
    # 전사 중간 보고가 콘솔 로그 + job.progress(75→90 구간) 양쪽에 나타나야 한다
    mid = seed_meeting(conn, status="processing", audio_key="meetings/m/original.m4a")
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    stage_writes: list[tuple[str, int]] = []
    real_set_stage = db.set_stage

    def spy(conn_, job_id, worker_id, stage, progress):
        stage_writes.append((stage, progress))
        return real_set_stage(conn_, job_id, worker_id, stage, progress)

    monkeypatch.setattr(db, "set_stage", spy)

    models = _models()
    models.transcriber = FakeTranscriber(
        [Word("안녕", 0, 500, 0.9), Word("반가워", 1100, 1500, 0.8)],
        progress_steps=[(1_000, 2_000), (2_000, 2_000)],
    )
    with caplog.at_level("INFO", logger="damwha_worker"):
        run_process_meeting(
            conn,
            conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
            _payload(mid, "meetings/m/original.m4a"),
            models,
            Storage(str(tmp_path)),
            worker_id="w1",
            normalize_fn=lambda s, d: None,
            probe_fn=lambda p: ProbeResult(2000),
        )
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert "stage=stt running units=1/1 audio_ms=1000/2000 pct=50" in text
    # stt 진입(75) 이후 중간 갱신이 75~90 사이로 기록된다
    assert ("stt", 82) in stage_writes
    assert ("stt", 90) in stage_writes
    assert stage_writes.index(("stt", 75)) < stage_writes.index(("stt", 82))


def test_stt_drives_a_console_progress_bar(conn, tmp_path, monkeypatch):
    # 전사 stage는 TTY 진행 바를 열고 clip마다 갱신한다(비TTY면 바 자체가 no-op)
    from contextlib import contextmanager

    from damwha_worker.pipeline import process_meeting as pm

    mid = seed_meeting(conn, status="processing", audio_key="meetings/m/original.m4a")
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    opened: list[str] = []
    updates: list[tuple[float, str]] = []

    class RecordingBar:
        def update(self, fraction, text=""):
            updates.append((fraction, text))

    @contextmanager
    def fake_progress_bar(label, **_kwargs):
        opened.append(label)
        yield RecordingBar()

    monkeypatch.setattr(pm.console, "progress_bar", fake_progress_bar)

    models = _models()
    models.transcriber = FakeTranscriber(
        [Word("안녕", 0, 500, 0.9)], progress_steps=[(1_000, 2_000), (2_000, 2_000)]
    )
    run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(2000),
    )
    assert opened == ["stt"]
    assert [f for f, _ in updates] == [0.5, 1.0]


class _DiarSaysBVoiceIsA(FakeEmbedder):
    def __init__(self, vectors, voice):
        super().__init__(vectors)
        self._voice = voice

    def embed(self, wav_path, segments):
        if len(segments) == len(self._vectors):
            return self._vectors
        return [self._voice for _ in segments]


def test_backchannel_word_run_reabsorbed_via_embedding(conn, tmp_path):
    # 겹침 없는 0.4초 B run("말고")이 앞뒤 A 사이에 끼어 있고, 그 구간의 임베딩이
    # A centroid에 가까우면 흡수된다 — 시간 휴리스틱(겹침 필요)만으로는 못 잡는 케이스
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")

    v_a = [1.0] + [0.0] * 191
    v_b = [0.0, 1.0] + [0.0] * 190
    models = Models(
        vad=FakeVAD([SpeechSpan(0, 9000)]),
        diarizer=FakeDiarizer(
            [
                DiarSegment("SPEAKER_00", 0, 4000),
                DiarSegment("SPEAKER_01", 4000, 4800),
                DiarSegment("SPEAKER_00", 4800, 9000),
            ]
        ),
        # diarization은 "말고"를 SPEAKER_01로 잘랐지만 실제 목소리는 A다 — centroid 계산
        # (diar 세그먼트 3개 호출)은 [A, B, A], 판정자의 단일 스팬 호출은 A 목소리를 받는다
        embedder=_DiarSaysBVoiceIsA([v_a, v_b, v_a], v_a),
        transcriber=FakeTranscriber(
            [
                Word("집에", 1000, 1500, 0.9),
                Word(" 가지", 2000, 2500, 0.9),
                Word(" 말고", 4200, 4600, 0.9),
                Word(" 일하자", 5000, 5500, 0.9),
            ]
        ),
    )
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(9000),
    )
    assert out == "committed"
    utts = conn.execute(
        "SELECT diar_label, text, status FROM utterance "
        "WHERE meeting_id=%s AND status='ok' ORDER BY order_index",
        (mid,),
    ).fetchall()
    # 회수된 뒤 SPEAKER_00의 두 세그먼트(간격 400ms)는 한 발언으로 합쳐진다
    assert [u["diar_label"] for u in utts] == ["SPEAKER_00"]
    assert utts[0]["text"] == "집에 가지 말고 일하자"


def _run_empty_diarization(conn, tmp_path, models):
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    out = run_process_meeting(
        conn,
        conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
        _payload(mid, "meetings/m/original.m4a"),
        models,
        Storage(str(tmp_path)),
        worker_id="w1",
        normalize_fn=lambda s, d: None,
        probe_fn=lambda p: ProbeResult(6000),
    )
    assert out == "committed"
    return mid


def test_empty_diarization_keeps_words_under_one_unresolved_speaker(conn, tmp_path):
    # pyannote가 세그먼트를 하나도 내지 않아도 VAD·STT가 찾은 전사는 버리지 않는다(#101).
    # VAD 구간을 한 화자로 묶되, 여러 화자가 섞였을 수 있는 그 centroid로는 등록 화자에
    # 결합하거나 성문을 만들지 않는다 — 클러스터는 미식별로 남아 사용자가 고친다.
    sid = seed_speaker(conn, enrollment_status="ready")
    seed_voiceprint(conn, speaker_id=sid, embedding=[1.0] + [0.0] * 191)
    models = Models(
        vad=FakeVAD([SpeechSpan(0, 1500), SpeechSpan(3000, 5000)]),
        diarizer=FakeDiarizer([]),
        # 호출되면 등록 화자와 정확히 일치하는 목소리 — 결합되면 안 된다
        embedder=FakeEmbedder([[1.0] + [0.0] * 191]),
        transcriber=FakeTranscriber(
            [
                Word("안녕", 100, 600, 0.9),
                Word(" 패딩", 1550, 1700, 0.8),  # 원본 VAD 구간 사이(STT 패딩) 단어
                Word(" 반가워", 3200, 3800, 0.7),
            ]
        ),
    )
    mid = _run_empty_diarization(conn, tmp_path, models)

    utts = conn.execute(
        "SELECT diar_label, speaker_id, text, status FROM utterance "
        "WHERE meeting_id=%s ORDER BY order_index",
        (mid,),
    ).fetchall()
    assert " ".join(u["text"] for u in utts) == "안녕 패딩 반가워"
    assert {u["diar_label"] for u in utts} == {"SPEAKER_00"}
    assert all(u["status"] == "ok" and u["speaker_id"] is None for u in utts)
    clusters = conn.execute(
        "SELECT diar_label, centroid, resolved_speaker_id, suggested_speaker_id "
        "FROM meeting_cluster WHERE meeting_id=%s",
        (mid,),
    ).fetchall()
    assert clusters == [
        {
            "diar_label": "SPEAKER_00",
            "centroid": None,
            "resolved_speaker_id": None,
            "suggested_speaker_id": None,
        }
    ]
    assert conn.execute("SELECT count(*) AS n FROM voiceprint").fetchone()["n"] == 1
    assert (
        conn.execute(
            "SELECT count(*) AS n FROM speaker WHERE enrollment_status='provisional'"
        ).fetchone()["n"]
        == 0
    )


def test_empty_diarization_and_empty_vad_yields_no_utterances(conn, tmp_path):
    models = Models(
        vad=FakeVAD([]),
        diarizer=FakeDiarizer([]),
        embedder=FakeEmbedder([]),
        transcriber=FakeTranscriber([Word("환각", 0, 500, 0.9)]),  # 호출되면 안 됨
    )
    mid = _run_empty_diarization(conn, tmp_path, models)
    assert models.transcriber.calls == 0
    assert (
        conn.execute("SELECT count(*) AS n FROM utterance WHERE meeting_id=%s", (mid,)).fetchone()[
            "n"
        ]
        == 0
    )
    assert (
        conn.execute(
            "SELECT count(*) AS n FROM meeting_cluster WHERE meeting_id=%s", (mid,)
        ).fetchone()["n"]
        == 0
    )


def test_stage_logs_carry_no_utterance_text_or_absolute_path(conn, tmp_path, caplog):
    # 단계 로그의 detail은 카운트·ID만 — 발화 텍스트·절대경로를 남기지 않는다(프라이버시).
    secret = "민감한발화XYZ"
    mid = seed_meeting(
        conn, status="processing", processing_version=0, audio_key="meetings/m/original.m4a"
    )
    jid = seed_job(conn, meeting_id=mid, payload={})
    conn.execute("UPDATE meeting SET current_job_id=%s WHERE id=%s", (jid, mid))
    db.claim(conn, "w1")
    models = Models(
        vad=FakeVAD([SpeechSpan(0, 900)]),
        diarizer=FakeDiarizer([DiarSegment("SPEAKER_00", 0, 1000)]),
        embedder=FakeEmbedder([[1.0] + [0.0] * 191]),
        transcriber=FakeTranscriber(
            [Word(secret, 0, 500, 0.9)], progress_steps=[(500, 1000), (1000, 1000)]
        ),
    )
    with caplog.at_level("INFO", logger="damwha_worker"):
        out = run_process_meeting(
            conn,
            conn.execute("SELECT * FROM job WHERE id=%s", (jid,)).fetchone(),
            _payload(mid, "meetings/m/original.m4a"),
            models,
            Storage(str(tmp_path)),
            worker_id="w1",
            normalize_fn=lambda s, d: None,
            probe_fn=lambda p: ProbeResult(1000),
        )
    assert out == "committed"
    messages = [r.getMessage() for r in caplog.records]
    assert any("stage=align done" in m for m in messages), messages
    assert any("stage=stt done" in m for m in messages), messages
    assert any("stage=stt running" in m for m in messages), messages
    for m in messages:
        assert secret not in m
        assert str(tmp_path) not in m
