import shutil
import subprocess

import pytest

from damwha_worker.errors import ErrorKind, WorkerError
from damwha_worker.pipeline import ffmpeg


def ok_proc(stdout=b"", returncode=0, stderr=b""):
    return subprocess.CompletedProcess(args=[], returncode=returncode, stdout=stdout, stderr=stderr)


def _src(tmp_path, name="a.m4a"):
    """normalize는 원본이 있는지 먼저 본다 — 가짜 runner 테스트도 실제 파일을 둔다."""
    path = tmp_path / name
    if not path.exists():
        path.write_bytes(b"x")
    return str(path)


def test_probe_parses_duration_ms():
    captured = {}

    def runner(cmd, timeout):
        captured["cmd"] = cmd
        return ok_proc(stdout=b'{"format": {"duration": "12.345"}}')

    res = ffmpeg.probe("/x/a.m4a", runner=runner)
    assert res.duration_ms == 12345
    assert "ffprobe" in captured["cmd"][0]


def test_probe_failure_is_permanent():
    def runner(cmd, timeout):
        return ok_proc(returncode=1)

    with pytest.raises(WorkerError) as ei:
        ffmpeg.probe("/x/bad", runner=runner)
    assert ei.value.kind.value == "PERMANENT"


def test_probe_missing_duration_is_permanent():
    def runner(cmd, timeout):
        return ok_proc(stdout=b'{"format": {}}')

    with pytest.raises(WorkerError):
        ffmpeg.probe("/x/a", runner=runner)


def test_normalize_builds_16k_mono_flac_command(monkeypatch, tmp_path):
    captured = {}

    def runner(cmd, timeout):
        captured["cmd"] = cmd
        return ok_proc()

    monkeypatch.setattr(ffmpeg, "probe", lambda path: ffmpeg.ProbeResult(1))

    ffmpeg.normalize(_src(tmp_path), str(tmp_path / "n.flac"), runner=runner)
    cmd = captured["cmd"]
    assert "-ar" in cmd and "16000" in cmd and "-ac" in cmd and "1" in cmd
    # -f 명시는 필수다 — 임시 파일이 .tmp 접미사라 확장자 추론이 안 된다
    assert cmd[cmd.index("-f") + 1] == "flac"
    assert cmd[cmd.index("-c:a") + 1] == "flac"
    # s16 명시가 없으면 FLAC 인코더가 24비트를 골라 s16 WAV 대비 1%밖에 안 줄어든다
    assert cmd[cmd.index("-sample_fmt") + 1] == "s16"
    assert cmd[-1] != str(tmp_path / "n.flac")


def test_normalize_probes_temp_file_then_atomically_replaces_destination(monkeypatch, tmp_path):
    destination = tmp_path / "normalized.wav"
    calls = []
    real_replace = ffmpeg.os.replace

    monkeypatch.setattr(
        ffmpeg,
        "probe",
        lambda path: calls.append(("probe", path)) or ffmpeg.ProbeResult(1),
    )

    def _replace(src, dst):
        calls.append(("replace", src, dst))
        real_replace(src, dst)

    monkeypatch.setattr(ffmpeg.os, "replace", _replace)

    ffmpeg.normalize(
        _src(tmp_path),
        str(destination),
        runner=lambda cmd, timeout: calls.append(("ffmpeg", cmd)) or ok_proc(),
    )

    temp_path = calls[0][1][-1]
    assert temp_path != str(destination)
    assert calls[1] == ("probe", temp_path)
    assert calls[2] == ("replace", temp_path, str(destination))


def test_normalize_removes_temp_file_when_probe_fails(monkeypatch, tmp_path):
    removed = []
    monkeypatch.setattr(
        ffmpeg,
        "probe",
        lambda path: (_ for _ in ()).throw(WorkerError("x", "bad", ErrorKind.PERMANENT)),
    )
    monkeypatch.setattr(ffmpeg.os, "unlink", lambda path: removed.append(path))

    with pytest.raises(WorkerError):
        ffmpeg.normalize(
            _src(tmp_path), str(tmp_path / "normalized.wav"), runner=lambda cmd, timeout: ok_proc()
        )

    assert len(removed) == 1


def test_normalize_failure_is_permanent(tmp_path):
    def runner(cmd, timeout):
        return ok_proc(returncode=1)

    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(_src(tmp_path), str(tmp_path / "n.wav"), runner=runner)
    assert ei.value.kind.value == "PERMANENT"


def test_normalize_repairs_a_streaming_wav_header_before_ffmpeg(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(
        ffmpeg, "repair_streaming_header", lambda path: calls.append(("repair", path)) or True
    )
    monkeypatch.setattr(ffmpeg, "probe", lambda path: ffmpeg.ProbeResult(1))
    ffmpeg.normalize(
        _src(tmp_path, "live.wav"),
        str(tmp_path / "n.flac"),
        runner=lambda cmd, timeout: calls.append(("ffmpeg", cmd)) or ok_proc(),
    )
    assert calls[0] == ("repair", str(tmp_path / "live.wav"))
    assert calls[1][0] == "ffmpeg"


def test_probe_uses_ffprobe_bin_env(monkeypatch):
    monkeypatch.setenv("FFPROBE_BIN", "/custom/path/ffprobe")
    captured = {}

    def runner(cmd, timeout):
        captured["cmd"] = cmd
        return ok_proc(stdout=b'{"format": {"duration": "1.0"}}')

    ffmpeg.probe("/x/a.m4a", runner=runner)
    assert captured["cmd"][0] == "/custom/path/ffprobe"


def test_normalize_uses_ffmpeg_bin_env(monkeypatch, tmp_path):
    monkeypatch.setenv("FFMPEG_BIN", "/custom/path/ffmpeg")
    # 재귀 probe(temp_path)는 모듈 기본 runner를 탄다(기존 동작) — 실제 ffprobe를
    # 부르지 않도록 스텁한다.
    monkeypatch.setattr(ffmpeg, "probe", lambda path: ffmpeg.ProbeResult(1))
    captured = {}

    def runner(cmd, timeout):
        captured["cmd"] = cmd
        return ok_proc()

    ffmpeg.normalize(_src(tmp_path), str(tmp_path / "n.flac"), runner=runner)
    assert captured["cmd"][0] == "/custom/path/ffmpeg"


def test_bins_default_to_plain_names_without_env(monkeypatch, tmp_path):
    monkeypatch.delenv("FFPROBE_BIN", raising=False)
    monkeypatch.delenv("FFMPEG_BIN", raising=False)

    probe_captured = {}

    def probe_runner(cmd, timeout):
        probe_captured["cmd"] = cmd
        return ok_proc(stdout=b'{"format": {"duration": "1.0"}}')

    ffmpeg.probe("/x/a.m4a", runner=probe_runner)
    assert probe_captured["cmd"][0] == "ffprobe"

    monkeypatch.setattr(ffmpeg, "probe", lambda path: ffmpeg.ProbeResult(1))
    normalize_captured = {}

    def normalize_runner(cmd, timeout):
        normalize_captured["cmd"] = cmd
        return ok_proc()

    ffmpeg.normalize(_src(tmp_path), str(tmp_path / "n.flac"), runner=normalize_runner)
    assert normalize_captured["cmd"][0] == "ffmpeg"


# ── #104 WK-9: 실패 분류·타임아웃·stderr 정리 ──────────────────────────────────────

NO_AUDIO = (
    b"[flac @ 0x7a6301c500] No audio stream present.\n"
    b"[out#0/flac @ 0x7a63004600] Could not write header (incorrect codec parameters ?): "
    b"Invalid argument\n"
)


def _normalize_err(tmp_path, stderr, monkeypatch=None):
    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(
            _src(tmp_path),
            str(tmp_path / "n.flac"),
            runner=lambda cmd, timeout: ok_proc(returncode=234, stderr=stderr),
        )
    return ei.value


@pytest.mark.parametrize(
    "stderr, code",
    [
        (NO_AUDIO, "no_audio_track"),
        (b"Output file #0 does not contain any stream\n", "no_audio_track"),
        (b"[flac @ 0x1] Error writing trailer: No space left on device\n", "DISK_FULL"),
        (b"Error opening input files: Invalid data found when processing input\n", "corrupt_audio"),
    ],
)
def test_normalize_classifies_ffmpeg_failures_by_stderr(tmp_path, stderr, code):
    err = _normalize_err(tmp_path, stderr)
    assert err.code == code
    assert err.kind == ErrorKind.PERMANENT


def test_normalize_message_is_the_trimmed_stderr_tail_not_a_repr(tmp_path):
    noise = b"".join(b"line %d\n" % i for i in range(50))
    err = _normalize_err(tmp_path, noise + b"\xff\xfe broken utf8\n" + b"x" * 2000 + b"\n")
    assert "b'" not in str(err) and "\\n" not in str(err)
    assert len(err.message) <= 500
    assert "line 0" not in err.message  # 앞부분(배너·잡음)은 버린다
    assert err.message.startswith("ffmpeg normalize failed")


def test_normalize_empty_stderr_still_has_a_message(tmp_path):
    err = _normalize_err(tmp_path, b"")
    assert err.code == "corrupt_audio" and err.message


def test_normalize_missing_source_is_source_missing_before_running(tmp_path):
    ran = []
    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(
            str(tmp_path / "gone.m4a"),
            str(tmp_path / "n.flac"),
            runner=lambda cmd, timeout: ran.append(cmd) or ok_proc(),
        )
    assert ei.value.code == "source_missing" and ei.value.kind == ErrorKind.PERMANENT
    assert ran == []


def test_normalize_source_removed_while_running_is_source_missing(tmp_path):
    src = _src(tmp_path)

    def runner(cmd, timeout):
        import os

        os.unlink(src)
        return ok_proc(
            returncode=254,
            stderr=b"[in#0 @ 0x1] Error opening input: No such file or directory\n",
        )

    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(src, str(tmp_path / "n.flac"), runner=runner)
    assert ei.value.code == "source_missing"


@pytest.mark.parametrize(
    "exc", [FileNotFoundError(2, "No such file"), PermissionError(13, "denied")]
)
def test_missing_or_unrunnable_binary_is_permanent_and_names_it(monkeypatch, tmp_path, exc):
    monkeypatch.setenv("FFMPEG_BIN", "/nope/ffmpeg")
    monkeypatch.setenv("FFPROBE_BIN", "/nope/ffprobe")

    def runner(cmd, timeout):
        raise exc

    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(_src(tmp_path), str(tmp_path / "n.flac"), runner=runner)
    assert ei.value.code == "ffmpeg_missing" and ei.value.kind == ErrorKind.PERMANENT
    assert "/nope/ffmpeg" in ei.value.message
    assert not list(tmp_path.glob(".n.flac.*"))  # 임시 파일을 치웠다

    with pytest.raises(WorkerError) as ei:
        ffmpeg.probe(str(tmp_path / "a.m4a"), runner=runner)
    assert ei.value.code == "ffmpeg_missing" and "/nope/ffprobe" in ei.value.message


def test_timeouts_are_bounded_and_transient(tmp_path):
    seen = []

    def runner(cmd, timeout):
        seen.append(timeout)
        raise subprocess.TimeoutExpired(cmd, timeout)

    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(_src(tmp_path), str(tmp_path / "n.flac"), runner=runner)
    assert ei.value.code == "ffmpeg_timeout" and ei.value.kind == ErrorKind.TRANSIENT
    with pytest.raises(WorkerError) as ei:
        ffmpeg.probe(str(tmp_path / "a.m4a"), runner=runner)
    assert ei.value.code == "ffmpeg_timeout"
    # 10시간 회의를 실시간의 몇 배로만 풀어도 끝나는 넉넉한 상한 (정상 파일을 실패시키지 않게).
    assert seen == [ffmpeg.NORMALIZE_TIMEOUT_SECONDS, ffmpeg.PROBE_TIMEOUT_SECONDS]
    assert ffmpeg.NORMALIZE_TIMEOUT_SECONDS >= 6 * 3600


def test_default_runner_kills_a_hung_process():
    import sys
    import time

    t0 = time.monotonic()
    with pytest.raises(subprocess.TimeoutExpired):
        ffmpeg._run([sys.executable, "-c", "import time; time.sleep(30)"], 0.5)
    assert time.monotonic() - t0 < 10


def test_probe_failure_message_is_trimmed(tmp_path):
    def runner(cmd, timeout):
        return ok_proc(returncode=1, stderr=b"a\n" * 1000 + b"last line\n")

    with pytest.raises(WorkerError) as ei:
        ffmpeg.probe("/x/bad", runner=runner)
    assert ei.value.code == "probe_failed" and "last line" in ei.value.message
    assert len(ei.value.message) <= 500 and "b'" not in ei.value.message


def test_disk_full_around_the_subprocess_is_disk_full(monkeypatch, tmp_path):
    """임시 파일 생성·교체 같은 파일 작업의 ENOSPC도 디스크 부족이다 — 미분류 TRANSIENT가 아니다."""
    import errno

    def _mkstemp(**kw):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(ffmpeg.tempfile, "mkstemp", _mkstemp)
    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(_src(tmp_path), str(tmp_path / "n.flac"), runner=lambda c, t: ok_proc())
    assert ei.value.code == "DISK_FULL"

    monkeypatch.undo()
    monkeypatch.setattr(ffmpeg, "probe", lambda path: ffmpeg.ProbeResult(1))

    def _replace(a, b):
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(ffmpeg.os, "replace", _replace)
    dst = tmp_path / "n.flac"
    dst.write_bytes(b"old")
    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(_src(tmp_path), str(dst), runner=lambda c, t: ok_proc())
    assert ei.value.code == "DISK_FULL"
    assert dst.read_bytes() == b"old"  # 기존 결과는 그대로
    assert not list(tmp_path.glob(".n.flac.*"))


def test_cleanup_failure_does_not_mask_the_original_error(monkeypatch, tmp_path):
    def _unlink(path):
        raise PermissionError(13, "denied")

    monkeypatch.setattr(ffmpeg.os, "unlink", _unlink)
    err = _normalize_err(tmp_path, NO_AUDIO)
    assert err.code == "no_audio_track"


FFMPEG = shutil.which("ffmpeg")


@pytest.mark.skipif(FFMPEG is None, reason="ffmpeg not on PATH")
def test_real_ffmpeg_failures_are_classified(tmp_path):
    video = tmp_path / "video.mp4"
    subprocess.run(
        [
            FFMPEG,
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=duration=1:size=64x64",
            "-c:v",
            "mpeg4",
            str(video),
        ],
        check=True,
    )
    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(str(video), str(tmp_path / "n.flac"))
    assert ei.value.code == "no_audio_track"

    junk = tmp_path / "junk.m4a"
    junk.write_bytes(bytes(range(256)) * 16)
    with pytest.raises(WorkerError) as ei:
        ffmpeg.normalize(str(junk), str(tmp_path / "n2.flac"))
    assert ei.value.code == "corrupt_audio"
    assert not list(tmp_path.glob(".n*.flac.*"))


def test_long_stderr_keeps_its_final_line(tmp_path):
    """끝 줄들이 상한을 넘으면 앞을 잘라야 한다 — 마지막 진단 줄이 실제 원인이다."""
    err = _normalize_err(tmp_path, b"A" * 2000 + b"\n" + b"final reason here\n")
    assert err.message.startswith("ffmpeg normalize failed: ")
    assert err.message.endswith("final reason here")
    assert len(err.message) <= 500


def test_missing_destination_dir_is_not_a_missing_source(monkeypatch, tmp_path):
    """임시 파일 자리가 사라진 것은 원본 문제가 아니다 — source_missing으로 끝내지 않는다."""

    def _mkstemp(**kw):
        raise FileNotFoundError(2, "No such file or directory", kw.get("dir"))

    monkeypatch.setattr(ffmpeg.tempfile, "mkstemp", _mkstemp)
    with pytest.raises(FileNotFoundError):
        ffmpeg.normalize(
            _src(tmp_path), str(tmp_path / "gone" / "n.flac"), runner=lambda c, t: ok_proc()
        )
