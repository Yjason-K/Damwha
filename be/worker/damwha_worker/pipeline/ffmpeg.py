import errno
import json
import os
import subprocess
import tempfile
from collections.abc import Callable
from dataclasses import dataclass

from ..audio.wav_writer import repair_streaming_header
from ..errors import (
    CORRUPT_AUDIO,
    DISK_FULL,
    FFMPEG_MISSING,
    FFMPEG_TIMEOUT,
    NO_AUDIO_TRACK,
    PROBE_FAILED,
    SOURCE_MISSING,
    UNSUPPORTED_FORMAT,
    ErrorKind,
    WorkerError,
)

Runner = Callable[[list[str], float], subprocess.CompletedProcess]

# 벽시계 상한 (#104 WK-9). 없으면 멈춘 ffmpeg를 heartbeat가 계속 살려 job을 영원히 쥔다.
# normalize는 디코드 + FLAC 인코드라 10시간 회의도 실시간의 몇 배로 끝난다 — 느린 기계·디스크에서도
# 정상 파일을 실패시키지 않도록 넉넉히 둔다. 넘으면 TRANSIENT(재시도 상한이 있다).
# 진행 감시와 절대 상한을 나눌지는 #230.
NORMALIZE_TIMEOUT_SECONDS = 6 * 3600
PROBE_TIMEOUT_SECONDS = 300
# job.error·meeting.error에 남기는 메시지 상한. stderr는 끝의 몇 줄만 — 앞은 대개 잡음이다.
_MESSAGE_LIMIT = 500
_STDERR_TAIL_LINES = 3


def _run(cmd: list[str], timeout: float) -> subprocess.CompletedProcess:
    # 시간이 넘으면 subprocess.run이 자식을 kill하고 거둔 뒤 TimeoutExpired를 던진다.
    return subprocess.run(cmd, capture_output=True, timeout=timeout)


def _bin(name: str) -> str:
    # 호출 시점에 읽는다 — 데스크톱 앱이 번들 ffmpeg 경로를 env로 넘길 수 있게.
    # 번들 ffmpeg는 --disable-network 빌드라 URL이 아니라 로컬 경로만 받는다.
    return os.environ.get(f"{name.upper()}_BIN") or name


def _message(prefix: str, stderr: bytes | str | None) -> str:
    text = stderr.decode("utf-8", errors="replace") if isinstance(stderr, bytes) else stderr or ""
    tail = " | ".join([ln.strip() for ln in text.splitlines() if ln.strip()][-_STDERR_TAIL_LINES:])
    if not tail:
        return prefix[:_MESSAGE_LIMIT]
    room = _MESSAGE_LIMIT - len(prefix) - 2
    if len(tail) > room:
        # 끝을 남긴다 — 마지막 줄이 실제 원인이고 앞은 대개 잡음이다.
        tail = "…" + tail[-(room - 1) :]
    return f"{prefix}: {tail}"


def _invoke(runner: Runner, cmd: list[str], timeout: float) -> subprocess.CompletedProcess:
    try:
        return runner(cmd, timeout)
    except (FileNotFoundError, PermissionError) as e:
        # 실행 파일이 없거나 실행할 수 없다 — 다시 해도 같다. 설치·FFMPEG_BIN 설정 문제.
        raise WorkerError(
            FFMPEG_MISSING, _message(f"cannot run {cmd[0]}", str(e)), ErrorKind.PERMANENT
        ) from e
    except subprocess.TimeoutExpired as e:
        raise WorkerError(
            FFMPEG_TIMEOUT,
            f"{os.path.basename(cmd[0])} did not finish within {int(timeout)}s",
            ErrorKind.TRANSIENT,
        ) from e


def _disk_full(e: OSError) -> WorkerError:
    return WorkerError(DISK_FULL, _message("no space left on device", str(e)), ErrorKind.PERMANENT)


def _normalize_failure(stderr: bytes, src_path: str) -> WorkerError:
    """0이 아닌 ffmpeg 종료를 원인별로 나눈다. 분류는 자르기 전 전체 stderr로 한다.

    문구는 ffmpeg 9.0.1(번들과 같은 버전)에서 실측했다. 다른 버전은 다를 수 있어 best-effort다 —
    못 알아보면 예전처럼 corrupt_audio다.
    """
    text = stderr.decode("utf-8", errors="replace") if stderr else ""
    message = _message("ffmpeg normalize failed", text)
    if "No space left on device" in text:
        return WorkerError(DISK_FULL, message, ErrorKind.PERMANENT)
    # 9.x: "[flac @ …] No audio stream present."
    # 옛 빌드: "Output file #0 does not contain any stream"
    if "No audio stream present" in text or "does not contain any stream" in text:
        return WorkerError(NO_AUDIO_TRACK, message, ErrorKind.PERMANENT)
    if "Error opening input" in text and not os.path.exists(src_path):
        # 실행 사이에 원본이 사라졌다. 존재를 다시 확인해, 권한 등 다른 열기 실패와 가른다.
        return WorkerError(SOURCE_MISSING, message, ErrorKind.PERMANENT)
    return WorkerError(CORRUPT_AUDIO, message, ErrorKind.PERMANENT)


@dataclass
class ProbeResult:
    duration_ms: int


def probe(path: str, runner: Runner = _run) -> ProbeResult:
    cmd = [
        _bin("ffprobe"),
        "-hide_banner",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "json",
        path,
    ]
    proc = _invoke(runner, cmd, PROBE_TIMEOUT_SECONDS)
    if proc.returncode != 0:
        raise WorkerError(
            PROBE_FAILED, _message("ffprobe failed", proc.stderr), ErrorKind.PERMANENT
        )
    try:
        data = json.loads(proc.stdout or b"{}")
        duration = data["format"]["duration"]
    except (json.JSONDecodeError, KeyError, TypeError) as e:
        raise WorkerError(
            UNSUPPORTED_FORMAT, f"no duration in probe output: {e}", ErrorKind.PERMANENT
        ) from e
    if duration is None:
        raise WorkerError(UNSUPPORTED_FORMAT, "duration is null", ErrorKind.PERMANENT)
    return ProbeResult(duration_ms=int(float(duration) * 1000))


def normalize(src_path: str, dst_path: str, runner: Runner = _run) -> None:
    if not os.path.exists(src_path):
        raise WorkerError(
            SOURCE_MISSING, f"source audio not found: {src_path}", ErrorKind.PERMANENT
        )
    try:
        # 라이브 녹음이 크래시로 남긴 스트리밍 헤더(0xFFFFFFFF)를 실제 길이로 고친다.
        # ffmpeg는 그 값도 EOF까지 읽지만, 원본을 그대로 재생하는 API와 다른 리더까지 정확한
        # 헤더를 보게 한다. 모든 원본에 부르므로 같은 44바이트 배치(data가 36 오프셋)에 data 크기를
        # 파일보다 크게 적은 업로드 WAV도 고쳐진다. 그 밖의 파일은 건드리지 않는다.
        repair_streaming_header(src_path)
    except FileNotFoundError as e:
        # 확인과 복구 사이에 원본이 사라졌다.
        raise WorkerError(SOURCE_MISSING, str(e), ErrorKind.PERMANENT) from e
    except OSError as e:
        if e.errno == errno.ENOSPC:
            raise _disk_full(e) from e
        raise
    try:
        fd, temp_path = tempfile.mkstemp(
            prefix=f".{os.path.basename(dst_path)}.",
            suffix=".tmp",
            dir=os.path.dirname(dst_path) or ".",
        )
    except OSError as e:
        # 대상 쪽 실패는 원본 문제가 아니다 — 디스크 부족만 가르고 나머지는 그대로 올린다.
        if e.errno == errno.ENOSPC:
            raise _disk_full(e) from e
        raise
    os.close(fd)
    try:
        # FLAC 16 kHz mono s16: 무손실이라 PCM은 기존 WAV와 비트 단위로 동일하고
        # 디스크는 약 50% 줄어든다. libsndfile 네이티브 지원이라 임베딩 로더
        # (`models/audio_io.py` load_mono의 soundfile.read())가 그대로 읽는다.
        # -sample_fmt s16 필수 — 디코더가 float를 내주면 FLAC 인코더가 24비트를
        # 고르고(측정: 39.3MB vs s16 19.6MB), 그러면 s16 WAV 대비 1%밖에 안 줄어든다.
        # -f 명시 필수 — temp_path가 .tmp 접미사라 확장자 추론이 안 된다.
        cmd = [
            _bin("ffmpeg"),
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            src_path,
            "-ac",
            "1",
            "-ar",
            "16000",
            "-sample_fmt",
            "s16",
            "-c:a",
            "flac",
            "-compression_level",
            "5",
            "-f",
            "flac",
            temp_path,
        ]
        proc = _invoke(runner, cmd, NORMALIZE_TIMEOUT_SECONDS)
        if proc.returncode != 0:
            raise _normalize_failure(proc.stderr, src_path)
        probe(temp_path)
        try:
            os.replace(temp_path, dst_path)
        except OSError as e:
            if e.errno == errno.ENOSPC:
                raise _disk_full(e) from e
            raise
    except BaseException:
        # 정리 실패가 원래 오류를 덮지 않게 한다.
        try:
            os.unlink(temp_path)
        except OSError:
            pass
        raise
