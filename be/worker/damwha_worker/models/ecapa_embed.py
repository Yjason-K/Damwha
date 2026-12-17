"""Implements the `Embedder` protocol: one 192-d voiceprint vector per diar segment,
or None when the clip is too short to embed reliably.
The worker normalizes to 16 kHz mono, which is what ECAPA expects.
"""

from .base import DiarSegment

_SR = 16000
_DIM = 192  # spkrec-ecapa-voxceleb embedding dimension. 쓰는 곳이 없다 (#230)
_MIN_EMBED_MS = 100  # 이보다 짧은 클립은 임베딩 신뢰 불가 → None


def too_short_for_embedding(n_samples: int, sr: int) -> bool:
    return n_samples < int(_MIN_EMBED_MS / 1000 * sr)


class EcapaEmbedder:
    def __init__(self, model: str, device: str) -> None:
        from speechbrain.inference.speaker import EncoderClassifier

        from .downloads import load_cache_first

        # ECAPA is tiny; run it on CPU even when the pipeline device is 'mps' —
        # SpeechBrain's MPS op-coverage is unreliable and the speedup here is
        # marginal. pyannote (diarization) and mlx-whisper still use the GPU.
        run_device = "cpu" if device == "mps" else device
        # 캐시 우선 (스펙 §6.6-b). `from_hparams`에는 `local_files_only` 같은 인자가 없다 —
        # 훅이 이 컨텍스트 동안 hub 호출에 끼워 넣는다. speechbrain은 파일 10개를 각각
        # `hf_hub_download`로 묻는데, 먹통 네트워크에서 그것이 파일당 대기로 쌓인다(실측 101.8초).
        self._encoder = load_cache_first(
            model,
            lambda **_: EncoderClassifier.from_hparams(
                source=model, run_opts={"device": run_device}
            ),
        )
        # 마지막으로 로드한 파형 캐시. align의 임베딩 판정자가 같은 파일로 짧은 스팬마다
        # embed를 부르는데, 매번 전체 파일을 디코딩하지 않기 위함이다. 캐시는 경로로만
        # 맞춘다 — live_session은 클립마다 `seg_<seq>.wav`를 새로 써서 넘기고, 클립이
        # 실패해 seq가 안 오르면 같은 경로에 다른 내용이 오고, 이 캐시가 앞 클립의 파형을
        # 돌려준다 (#234).
        self._audio_cache: tuple[str, object, int] | None = None

    def embed(self, wav_path: str, segments: list[DiarSegment]) -> list[list[float] | None]:
        import torch

        from .audio_io import load_mono

        if self._audio_cache is not None and self._audio_cache[0] == wav_path:
            _, audio, sr = self._audio_cache
        else:
            audio, sr = load_mono(wav_path)
            self._audio_cache = (wav_path, audio, sr)

        out: list[list[float] | None] = []
        for seg in segments:
            start = int(seg.start_ms / 1000 * sr)
            end = int(seg.end_ms / 1000 * sr)
            clip = audio[start:end]
            if too_short_for_embedding(clip.size, sr):
                out.append(None)
                continue
            tensor = torch.from_numpy(clip).float().unsqueeze(0)
            emb = self._encoder.encode_batch(tensor).squeeze().tolist()
            out.append(emb)
        return out
