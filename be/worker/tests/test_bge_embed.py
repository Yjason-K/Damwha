import sys
import types
from array import array

import pytest


@pytest.fixture
def embedder_and_batches(monkeypatch):
    batches: list[list[str]] = []

    class SentenceTransformer:
        def __init__(self, name, **kw):
            pass

        def encode(self, texts, *, batch_size, **kw):
            assert batch_size == len(texts)
            batches.append(texts)
            return [array("d", [float(len(t))]) for t in texts]

    module = types.ModuleType("sentence_transformers")
    module.SentenceTransformer = SentenceTransformer
    monkeypatch.setitem(sys.modules, "sentence_transformers", module)
    from damwha_worker.models.bge_embed import BgeM3TextEmbedder

    return BgeM3TextEmbedder("BAAI/bge-m3"), batches


def test_vectors_come_back_in_input_order(embedder_and_batches):
    embedder, _ = embedder_and_batches
    lengths = [30, 1700, 5, 400, 0, 1200, 60]
    assert embedder.embed_texts(["가" * n for n in lengths]) == [[float(n)] for n in lengths]


def test_a_long_utterance_does_not_pad_the_short_ones(embedder_and_batches):
    embedder, batches = embedder_and_batches
    embedder.embed_texts(["가" * 10] * 20 + ["가" * 5000] + ["가" * 10] * 20)
    assert [[len(t) for t in batch] for batch in batches] == [[5000], [10] * 32, [10] * 8]


def test_no_texts_is_no_model_call(embedder_and_batches):
    embedder, batches = embedder_and_batches
    assert embedder.embed_texts([]) == []
    assert batches == []
