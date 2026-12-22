"""Inside the worker package this module is imported only inside function bodies (the
builders in `wiring.py`, `embed_service`'s lazy text embedder); the smoke scripts import it
directly. The test suite never imports it — so the heavy/gated model imports stay out of CI.

Model selection is the PAYLOAD's responsibility (reproducibility): the diarization
model, embedding model, whisper model, and per-stage devices all come from the
payload (normalized via `parse_models`). The STT backend follows `devices.stt`
(gpu → mlx-whisper, cpu → faster-whisper). Settings provide only infra: the bundled
diarization folder and, off-app, the HF token.
"""

from .. import errors
from ..config import Settings
from ..contracts import parse_models
from ..pipeline.process_meeting import Models
from .device import torch_device
from .ecapa_embed import EcapaEmbedder
from .pyannote_diar import PyannoteDiarizer
from .silero_vad import SileroVAD
from .specs import COHERE_STT_MODEL


def _build_transcriber(m):
    if m.whisper_model == COHERE_STT_MODEL:
        # mlx-audio 구현뿐이다 — CPU 경로가 없다. 조용히 다른 백엔드로 내리지 않는다(재현성).
        if m.devices.stt != "gpu":
            # API가 400으로 먼저 막는다. 여기 닿은 payload는 다시 돌려도 같으므로 PERMANENT.
            raise errors.WorkerError(
                errors.INVALID_PAYLOAD,
                f"{COHERE_STT_MODEL} runs only on the MLX GPU path; "
                f"got devices.stt={m.devices.stt!r} (expected 'gpu')",
                errors.ErrorKind.PERMANENT,
            )
        from .cohere_mlx import CohereMlx

        return CohereMlx(m.whisper_model)
    if m.devices.stt == "gpu":
        from .whisper_mlx import MlxWhisper  # ImportError → classify가 PERMANENT

        return MlxWhisper(m.whisper_model)
    from .whisper_faster import FasterWhisper

    return FasterWhisper(m.whisper_model)


def build_models(payload: dict, settings: Settings) -> Models:
    m = parse_models(payload)
    transcriber = _build_transcriber(m)

    diar_device = torch_device(m.devices.diarization)
    return Models(
        vad=SileroVAD(),
        diarizer=PyannoteDiarizer(
            m.diarization.model,
            settings.hf_token,
            diar_device,
            bundle_dir=settings.diarization_model_dir,
        ),
        embedder=EcapaEmbedder(m.embedding.model, "cpu"),  # ECAPA는 CPU 고정 (기존 사유 유지)
        transcriber=transcriber,
    )


def build_embedder(payload: dict, settings: Settings) -> EcapaEmbedder:
    # enroll payload엔 models 블록 없음; ECAPA는 CPU 고정
    return EcapaEmbedder(payload["embedding"]["model"], "cpu")


def build_text_embedder(settings: Settings):
    from .bge_embed import BgeM3TextEmbedder

    return BgeM3TextEmbedder(settings.search_embedding_model)


def build_live_models(payload: dict, settings: Settings):
    """live_session payload → 세션 자식이 상주시킬 세 모델. pyannote는 안 뜬다 (설계 §2.2·§5.1)."""
    from ..pipeline.live_session import LiveModels
    from .silero_vad import StreamingSileroVAD

    m = parse_models(payload["process"])
    transcriber = _build_transcriber(m)
    return LiveModels(
        transcriber=transcriber,
        embedder=EcapaEmbedder(m.embedding.model, "cpu"),
        vad=StreamingSileroVAD(),
    )
