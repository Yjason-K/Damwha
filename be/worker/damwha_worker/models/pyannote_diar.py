"""pyannote/speaker-diarization-community-1 is gated on the hub.
The desktop app ships it in `Resources/models/` and points `DIARIZATION_MODEL_DIR` at it
(스펙 2026-09-30 §3.1) — that path needs no token and makes no hub call. Without it (terminal
`pnpm worker`) the model comes from the hub with `HF_TOKEN`, as before.
"""

from .. import errors
from . import bundle
from .base import DiarSegment
from .specs import DIARIZATION_MODEL


def _raise_auth_failure(model: str, exc: BaseException) -> None:
    """HF의 401·403을 서로 다른 PERMANENT로 바꿔 던진다. 그 밖의 실패는 그대로 둔다.

    pyannote 4.x의 `download_from_hf_hub`는 HTTP 오류를 안내문만 찍고 다시 던진다 — 예전 코드는
    그것을 잡지 않아 `errors.classify`가 "uncategorized" TRANSIENT로 받아 재시도만 반복했다.
    둘은 재시도로 풀리지 않고 필요한 조치가 다르다 (스펙 §8): 401은 토큰 재입력, 403은 게이트 모델의
    사용 조건 수락. 게이트 체인의 하위 모델도 같은 저장소 안이라 링크는 `model` 하나다.
    """
    status = errors.http_status(exc)
    if status == 401:
        raise errors.WorkerError(
            errors.HF_TOKEN_INVALID,
            f"Hugging Face rejected the token while loading {model!r} (401) — "
            "the HF token is missing or invalid; enter a valid token and restart the service",
            errors.ErrorKind.PERMANENT,
        ) from exc
    if status == 403:
        raise errors.WorkerError(
            errors.HF_GATE_NOT_ACCEPTED,
            f"access to the gated model {model!r} was refused (403) — accept its user "
            f"conditions at https://huggingface.co/{model} with the account that owns the token",
            errors.ErrorKind.PERMANENT,
        ) from exc


class SharedChunkFrames:
    """임베딩 모델 프록시 — 한 배치 안에서 같은 청크의 ResNet 프레임을 한 번만 계산한다.

    pyannote의 `get_embeddings`는 10초 청크마다 화자 슬롯 수(community-1은 3)만큼
    `(같은 파형, 슬롯 마스크)` 쌍을 내고, 임베딩 모델은 그 쌍마다 파형을 통째로 다시 통과시킨다.
    프레임은 파형만의 함수고 슬롯마다 다른 것은 통계 풀링의 가중치뿐이다 — 그래서 서로 다른
    파형만 `forward_frames`에 넣고 슬롯 수만큼 펼쳐 `forward_embedding`으로 풀링한다. 계산
    그래프는 같고 배치 구성만 다르다(실측 2026-12-15, M2: 18분 회의 diarize 94.7초 → 41.7초,
    세그먼트 110개 경계·라벨 전부 동일).

    같은 청크의 쌍은 이어서 오므로 이웃한 행만 비교한다. 배치 경계가 청크를 자르면 그 청크는
    두 번 계산될 뿐 결과는 같다.
    """

    def __init__(self, model) -> None:
        self._model = model

    def __getattr__(self, name):
        return getattr(self._model, name)

    def __call__(self, waveforms, weights=None):
        if weights is None or waveforms.shape[0] < 2:
            return self._model(waveforms, weights=weights)

        import torch

        repeats = (waveforms[1:] == waveforms[:-1]).flatten(1).all(dim=1)
        first = torch.cat([repeats.new_ones(1), ~repeats])
        frames = self._model.forward_frames(waveforms[first])
        return self._model.forward_embedding(frames[first.cumsum(0) - 1], weights=weights)


def share_chunk_frames(pipeline) -> None:
    """파이프라인의 임베딩 모델을 `SharedChunkFrames`로 감싼다."""
    embedding = getattr(pipeline, "_embedding", None)
    model = getattr(embedding, "model_", None)
    if hasattr(model, "forward_frames") and hasattr(model, "forward_embedding"):
        embedding.model_ = SharedChunkFrames(model)


class PyannoteDiarizer:
    def __init__(
        self, model: str, hf_token: str | None, device: str, *, bundle_dir: str | None = None
    ) -> None:
        import torch
        from pyannote.audio import Pipeline

        from . import downloads

        if bundle_dir and model == DIARIZATION_MODEL:
            # 앱 번들 (스펙 2026-09-30 §3.1). pyannote 4.x는 폴더 checkpoint면 hub를 부르지 않는다
            # (core/pipeline.py·model.py·plda.py의 isdir 분기) — 토큰도 캐시 우선 컨텍스트도
            # 필요 없다.
            if not bundle.bundle_complete(bundle_dir):
                raise errors.WorkerError(
                    errors.DIARIZATION_BUNDLE_MISSING,
                    f"the bundled diarization model at {bundle_dir!r} is incomplete — "
                    "reinstall the app",
                    errors.ErrorKind.PERMANENT,
                )
            pipeline = Pipeline.from_pretrained(bundle_dir)
            if pipeline is None:
                raise RuntimeError(
                    f"the bundled diarization model at {bundle_dir!r} failed to load — "
                    "reinstall the app"
                )
            # 적재가 실제로 끝난 뒤에만 `ready`를 쓴다 — 먼저 쓰면 실패가 "준비됨"으로 보인다.
            downloads.mark_ready(model)
        else:
            # pyannote.audio 4.x renamed the auth param: use_auth_token → token
            # 캐시 우선 (스펙 §6.6-b). `from_pretrained`에도 `local_files_only`가 없다 — 훅이 hub
            # 호출에 끼워 넣는다. 게이트 체인의 하위 모델까지 같은 컨텍스트 안에서 적재되므로
            # 한 번의 시도로 3-모델 체인 전체가 오프라인이 된다.
            try:
                pipeline = downloads.load_cache_first(
                    model, lambda **_: Pipeline.from_pretrained(model, token=hf_token)
                )
            except Exception as exc:
                _raise_auth_failure(model, exc)
                raise
            if pipeline is None:
                # from_pretrained returns None when the license isn't accepted / token is bad
                raise RuntimeError(
                    f"failed to load gated diarization model {model!r} — "
                    "check HF_TOKEN and that the model license is accepted on HuggingFace"
                )
        # device는 registry가 torch_device()로 이미 검증한 'mps'|'cpu' — 폴백 없음 (spec §6)
        self._device = device
        self._pipeline = pipeline.to(torch.device(device))
        share_chunk_frames(self._pipeline)

    @classmethod
    def from_pipeline(cls, pipeline, device: str = "cpu") -> "PyannoteDiarizer":
        """테스트용 — 게이트 모델 없이 호출 계약을 검증한다."""
        self = cls.__new__(cls)
        self._device = device
        self._pipeline = pipeline
        return self

    def diarize(
        self, wav_path: str, min_speakers: int | None = None, max_speakers: int | None = None
    ) -> list[DiarSegment]:
        from .audio_io import load_mono_tensor

        # pyannote의 경로 입력은 내부 Audio가 torchaudio.load() → torchcodec를 탄다
        # (ffmpeg 9에서 dlopen 실패). in-memory 파형 dict은 그 디코더를 건너뛴다 —
        # pyannote가 경고문에서 직접 안내하는 우회로다. 파형은 (channel, time).
        wav, sr = load_mono_tensor(wav_path)
        bounds = {
            k: v
            for k, v in (("min_speakers", min_speakers), ("max_speakers", max_speakers))
            if v is not None
        }
        output = self._pipeline({"waveform": wav.unsqueeze(0), "sample_rate": sr}, **bounds)
        if self._device == "mps":
            import torch

            # torch는 끝난 추론의 GPU 메모리를 캐시로 쥐고 있고 MLX의 메모리 상한에는 잡히지 않는다.
            # 같은 프로세스가 이어서 전사 모델을 올리므로 여기서 돌려준다 (#285). 실측 2026-12-23
            # (M2 16GB, 31분 회의, 각 3회 평균): 프로세스 메모리 피크 12.7 → 10.8GiB.
            torch.mps.empty_cache()
        # pyannote 4.x returns a DiarizeOutput dataclass; .speaker_diarization is
        # the Annotation. Older versions return the Annotation directly.
        annotation = getattr(output, "speaker_diarization", output)
        segments: list[DiarSegment] = []
        for turn, _, label in annotation.itertracks(yield_label=True):
            segments.append(DiarSegment(str(label), int(turn.start * 1000), int(turn.end * 1000)))
        segments.sort(key=lambda s: s.start_ms)
        return segments
