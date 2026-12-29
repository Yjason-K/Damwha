"""#327 유휴 감독자만 받는 힌트. 알림 자체는 작업도, 선점 허가도 아니다."""

import importlib
import logging
import socket
import subprocess
import threading
import time
from dataclasses import dataclass
from typing import Final
from uuid import UUID

import psycopg

from . import capabilities

log = logging.getLogger("damwha_worker")
TTL: Final = 30.0
_JOB_TYPES: Final = {"live": "live_session", "upload": "process_meeting"}


def prepare_child(mode: str, fd: int) -> str | None:
    """다운로드 훅 설치 후, DB 연결 전. 부모가 준비를 취소하거나 죽으면 선점 없이 끝난다."""
    with socket.socket(fileno=fd) as control:
        control.settimeout(TTL)
        if mode == "upload":
            importlib.import_module("pyannote.audio.pipelines")
        importlib.import_module("speechbrain.inference.speaker")
        importlib.import_module("silero_vad")
        try:
            control.sendall(b"ready")
            if control.recv(1) == b"G":
                return _JOB_TYPES[mode]
        except OSError:
            log.debug("preparation channel closed", exc_info=True)
        return None


@dataclass(frozen=True, slots=True)
class _Standby:
    token: UUID
    deadline: float
    proc: subprocess.Popen[bytes]
    control: socket.socket

    def discard(self) -> None:
        # 선점 전이라 저장할 결과도, 정리할 작업도 없다. import 중이라도 즉시 회수한다.
        self.control.close()
        self.proc.kill()
        self.proc.wait()


class Startup:
    """감독자 스레드 하나만 슬롯을 변경한다. 작업에 넘긴 프로세스는 이 슬롯에 남지 않는다."""

    def __init__(self, argv: list[str]) -> None:
        self._argv = argv
        self._listening = False
        self._standby: _Standby | None = None
        self._pending: list[str] = []
        self._busy = False

    def close(self) -> None:
        self._pending.clear()
        if self._standby is not None:
            self._standby.discard()
            self._standby = None

    def listen(self, conn: psycopg.Connection) -> None:
        self.close()
        self._busy = False
        try:
            conn.execute("LISTEN damwha_start")
        except psycopg.Error:
            self._listening = False
            log.warning("worker LISTEN unavailable; using queue polling", exc_info=True)
        else:
            self._listening = True

    def _start(self, mode: str, token: UUID) -> None:
        if self._standby and self._standby.token == token:
            return
        self.close()
        if not capabilities.can_prepare_worker():
            return
        parent, child = socket.socketpair()
        try:
            with child:
                parent.setblocking(False)
                fd = child.fileno()
                proc = subprocess.Popen(
                    [*self._argv, "--prepare", mode, str(fd)],
                    pass_fds=(fd,),
                    start_new_session=True,
                )
        except OSError:
            parent.close()
            raise
        self._standby = _Standby(token, time.monotonic() + TTL, proc, parent)

    def _idle(self) -> None:
        # 같은 패킷에 열린 뒤 취소된 요청까지 들어올 수 있다. 마지막 유효 요청만 시작한다.
        request = None
        for payload in self._pending:
            action, _, raw = payload.partition(":")
            try:
                token = UUID(raw)
            except ValueError:
                continue
            if action == "cancel":
                if request and request[1] == token:
                    request = None
                if self._standby and self._standby.token == token:
                    self._standby.discard()
                    self._standby = None
            elif action in _JOB_TYPES:
                request = (action, token)
        self._pending.clear()
        if request:
            self._start(*request)
        elif self._standby and (
            self._standby.proc.poll() is not None
            or time.monotonic() >= self._standby.deadline
            or not capabilities.can_prepare_worker()
        ):
            self.close()

    def wait(self, conn: psycopg.Connection, shutdown: threading.Event, interval: float) -> None:
        """LISTEN 뒤 큐를 먼저 확인한 호출자만 여기 온다. 힌트는 다음 빈 큐 확인 뒤 적용한다."""
        if not self._listening:
            shutdown.wait(interval)
            return
        try:
            if self._busy:
                # 작업 중 도착한 옛 모달 요청으로 뒤늦게 준비하지 않는다. job은 다시 peek한다.
                self._busy = False
                if list(conn.notifies(timeout=0)):
                    return
            self._idle()
            deadline = time.monotonic() + interval
            if self._standby:
                deadline = min(deadline, self._standby.deadline, time.monotonic() + 2)
            while not shutdown.is_set() and (left := deadline - time.monotonic()) > 0:
                batch = list(conn.notifies(timeout=min(left, 0.5), stop_after=1))
                if batch:
                    self._pending = [n.payload for n in batch if n.payload != "job"]
                    return
        except psycopg.Error:
            self.close()
            self._listening = False
            log.warning("worker notification failed; checking queue", exc_info=True)
        except OSError:
            self.close()
            log.warning("worker preparation failed; using regular startup", exc_info=True)

    def take(self) -> subprocess.Popen[bytes] | None:
        """준비가 끝난 경우에만 승인한다. 아직 import 중이면 기다리지 않고 일반 자식을 쓴다."""
        self._busy = True
        self._pending.clear()
        slot = self._standby
        if slot is None:
            return None
        self._standby = None
        try:
            if (
                time.monotonic() < slot.deadline
                and capabilities.can_prepare_worker()
                and slot.control.recv(5) == b"ready"
            ):
                slot.control.sendall(b"G")
                slot.control.close()
                return slot.proc
        except OSError:
            log.debug("prepared child not ready; using regular startup", exc_info=True)
        slot.discard()
        return None
