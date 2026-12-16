import logging
import threading

from . import db

log = logging.getLogger("damwha_worker")


class Heartbeat:
    """beat가 0행을 갱신하면 소유권을 잃은 것이다 — 운영자 취소(BE가 job을 failed로)
    또는 reaper의 회수. 그때 `set_on_lost`로 걸어 둔 훅이 있으면 한 번 부르고 beat를
    멈춘다. 훅이 없던 순간에 잃은 소유권은 나중에 건 훅에 다시 전해지지 않는다. 워커는
    이 훅으로 자신이 띄운 LLM 서버를 내려, 취소 즉시 메모리를 돌려주고 진행 중 HTTP
    요청을 실패시킨다(결과는 소유권 가드에 막혀 `lost`로 버려진다).
    """

    def __init__(self, url: str, job_id: str, worker_id: str, interval: float) -> None:
        self._url = url
        self._job_id = job_id
        self._worker_id = worker_id
        self._interval = interval
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._on_lost = None
        self._lock = threading.Lock()

    def set_on_lost(self, callback) -> None:
        """None이면 해제 — 정상 완료 직후의 경합을 막는다."""
        with self._lock:
            self._on_lost = callback

    def _fire_lost(self) -> None:
        with self._lock:
            cb = self._on_lost
            self._on_lost = None
        log.warning(
            "job %s ownership lost (cancelled or reaped) — aborting in-flight work",
            self._job_id,
        )
        if cb is None:
            return
        try:
            cb()
        except Exception:  # noqa: BLE001 — 훅 실패는 로그만 남긴다, beat는 어느 쪽이든 여기서 끝난다
            log.warning("on_lost hook failed for job %s", self._job_id, exc_info=True)

    def _run(self) -> None:
        conn = None
        try:
            while not self._stop.is_set():
                if conn is None:
                    try:
                        # 별도 커넥션: psycopg 연결은 스레드 사이에 공유할 수 있지만 한
                        # 연결의 쿼리는 직렬화되고 트랜잭션·오류 상태를 같이 쓴다. 작업 연결의
                        # 긴 쿼리에 beat가 막히지 않고, 작업 쪽 트랜잭션·오류와 섞이지 않게
                        # 따로 연다.
                        conn = db.connect(self._url)
                    except Exception:  # noqa: BLE001 — connect 실패가 스레드를 죽이면 안 된다
                        log.warning(
                            "heartbeat connect failed for job %s (retry in %ss)",
                            self._job_id,
                            self._interval,
                            exc_info=True,
                        )
                        if self._stop.wait(self._interval):
                            break
                        continue
                if self._stop.wait(self._interval):
                    break
                try:
                    if db.heartbeat(conn, self._job_id, self._worker_id) == 0:
                        self._fire_lost()
                        break
                except Exception:  # noqa: BLE001 — a transient beat failure must not kill the heartbeat thread
                    log.warning(
                        "heartbeat failed for job %s (reconnect next interval)",
                        self._job_id,
                        exc_info=True,
                    )
                    try:
                        conn.close()
                    except Exception:  # noqa: BLE001
                        pass
                    conn = None
        finally:
            if conn is not None:
                conn.close()

    def __enter__(self) -> "Heartbeat":
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self._stop.set()
        self._thread.join(timeout=5)
