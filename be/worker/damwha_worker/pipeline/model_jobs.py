"""모델 받기·삭제 job 본체 (모델 다운로드 관리 스펙 §7).

받기는 D1의 받기 명세(`models/specs.py`)로 `snapshot_download`를 부르기만 한다. 디스크 사전 점검,
진행 보고(`model_readiness`), 무진행 감시는 `models/downloads.py`의 훅이 맡는다 — 이 파일은 그 위에
취소와 job 마무리만 얹는다.
"""

from __future__ import annotations

import errno
import logging
import os
import shutil

from .. import db, errors
from ..models import bundle, cache_scan, downloads, specs
from .stage import enter_stage

log = logging.getLogger("damwha_worker")

_DELETABLE = ("stt", "summary")


def _snapshot(**kwargs):
    from huggingface_hub import snapshot_download  # models extra — 부모에서는 import하지 않는다

    return snapshot_download(**kwargs)


def _spec_or_refuse(payload):
    """명세가 없어도 되는 것은 env로 바꾼 고정·렌즈 모델뿐이다. 전사 모델은 명세가 전부라,
    없는 조합(Cohere + faster 등)을 `payload.name`이라는 저장소로 받거나 지우러 가지 않는다."""
    spec = specs.spec_for(payload.role, payload.name, payload.backend)
    if spec is None and payload.role == "stt":
        raise errors.WorkerError(
            errors.INVALID_PAYLOAD,
            f"no download spec for stt model {payload.name!r} on backend {payload.backend!r}",
            errors.ErrorKind.PERMANENT,
        )
    return spec


def _download_kwargs(payload, hf_token):
    spec = _spec_or_refuse(payload)
    if spec is None:
        # 명세 없는 모델: env가 고정·렌즈 모델을 표 밖 저장소로 바꾼 경우.
        return {"repo_id": payload.name, "token": hf_token}
    kw = {"repo_id": spec.repo_id, "revision": spec.revision, "token": hf_token}
    if spec.allow_patterns is not None:
        kw["allow_patterns"] = list(spec.allow_patterns)
    return kw


def run_download_model(conn, job, payload, *, worker_id, hf_token, diarization_model_dir=None,
                       snapshot=None) -> str:
    job_id = job["id"]
    # 재queue된 job에 이미 취소가 찍혀 있을 수 있다 (스펙 §7.1).
    if db.stop_requested(conn, job_id):
        raise downloads.DownloadCancelled(payload.name)
    enter_stage(conn, job_id, worker_id, "download_model", 0)
    if payload.name == specs.DIARIZATION_MODEL and diarization_model_dir:
        # 앱이 싣고 온 모델이다 (스펙 2026-09-30 §3.3). 업그레이드 전 토큰 시절에 넣은 job이
        # 여기 온다 — 토큰 없이 게이트 저장소를 부르면 401로 실패하므로 받지 않고 끝낸다.
        # 번들이 깨졌어도 hub로 가지 않는다: 401이 "인터넷 연결" 문구로 보일 뿐이고, 필요한 조치는
        # 재설치다. 번들 경로가 없는 터미널 `pnpm worker`만 아래 hub 경로를 탄다.
        if not bundle.bundle_complete(diarization_model_dir):
            raise errors.WorkerError(
                errors.DIARIZATION_BUNDLE_MISSING,
                f"the bundled diarization model at {diarization_model_dir!r} is incomplete — "
                "reinstall the app",
                errors.ErrorKind.PERMANENT,
            )
        downloads.mark_ready(payload.name)
        return "committed" if db.complete_job(conn, job_id, worker_id) else "lost"
    kwargs = _download_kwargs(payload, hf_token)
    try:
        with downloads.cancel_when(lambda: db.stop_requested(conn, job_id)):
            (snapshot or _snapshot)(**kwargs)
    except OSError as exc:
        if exc.errno == errno.ENOSPC:
            raise errors.WorkerError(
                errors.DISK_FULL, "디스크 공간이 부족해요 — 받는 도중 디스크가 찼어요.",
                errors.ErrorKind.PERMANENT,
            ) from exc
        raise
    return "committed" if db.complete_job(conn, job_id, worker_id) else "lost"


def run_delete_model(conn, job, payload, *, worker_id, lens_models, summary_fallback,
                     cache_root=None) -> str:
    """전사·요약 모델 하나를 캐시에서 지운다 (스펙 §7.3). 여기서 던지는 WorkerError는
    PERMANENT다. 재시도 정책은 handler(`jobs.py` DeleteModelHandler) 몫이다."""
    job_id = job["id"]
    if payload.role not in _DELETABLE:
        raise errors.WorkerError(
            errors.MODEL_NOT_DELETABLE, f"role {payload.role!r} cannot be deleted",
            errors.ErrorKind.PERMANENT,
        )
    enter_stage(conn, job_id, worker_id, "delete_model", 0)
    # API가 넣을 때 검사했어도 그 사이 새 job이 들어올 수 있다. 판정은 API와 같은 SQL 함수
    # `model_job_refs`(마이그레이션 027)다.
    users = db.model_job_refs(conn, payload.role, payload.name, payload.backend,
                              lens_models, summary_fallback, job_id)
    if users:
        raise errors.WorkerError(
            errors.MODEL_IN_USE, f"in use by {', '.join(users)}", errors.ErrorKind.PERMANENT,
        )
    spec = _spec_or_refuse(payload)
    repo = spec.repo_id if spec is not None else payload.name
    root = cache_root or cache_scan.hub_cache_dir()
    path = os.path.join(root, cache_scan.repo_folder(repo))
    if os.path.isdir(path):
        try:
            shutil.rmtree(path)
        except OSError as exc:
            # errors.classify에 맡기면 uncategorized TRANSIENT로 떨어진다 — 권한 등은
            # 재시도해도 같은 자리에서 진다(스펙 §7.3·§8). readiness key는 성공했을 때만
            # 지운다 — 여기서 건드리지 않는다.
            raise errors.WorkerError(
                errors.MODEL_DELETE_FAILED, f"{repo}: {exc}", errors.ErrorKind.PERMANENT,
            ) from exc
    db.remove_model_readiness_key(conn, repo)
    return "committed" if db.complete_job(conn, job_id, worker_id) else "lost"
