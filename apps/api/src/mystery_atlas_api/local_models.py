"""Pinned ONNX encoders. All book text stays local for retrieval."""

from functools import lru_cache
from pathlib import Path
from threading import Lock

import numpy as np
from tokenizers import Tokenizer

from .config import get_settings

DIMENSION = 1024
_MODEL_LOCK = Lock()


def model_dir(name):
    return Path(get_settings().retrieval_dir) / name


def installed():
    return all(
        (model_dir(name) / "model_int8.onnx").is_file()
        and (model_dir(name) / "tokenizer.json").is_file()
        for name in ("bge-m3", "reranker")
    )


class Encoder:
    def __init__(self, name: str):
        import onnxruntime as ort

        self.name = name
        root = model_dir(name)
        self.tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=512)
        self.tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
        options = ort.SessionOptions()
        options.intra_op_num_threads = max(1, min(8, get_settings().retrieval_threads))
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(
            str(root / "model_int8.onnx"), options, providers=["CPUExecutionProvider"]
        )
        self.names = {x.name for x in self.session.get_inputs()}
        self.lock = Lock()

    def encode(self, texts, batch=12):
        order = sorted(
            range(len(texts)),
            key=lambda n: len(texts[n][-1] if isinstance(texts[n], tuple) else texts[n]),
        )
        result = np.empty((len(texts), DIMENSION if self.name == "bge-m3" else 1), dtype=np.float32)
        for start in range(0, len(order), batch):
            ids = order[start : start + batch]
            with self.lock:
                encoded = self.tokenizer.encode_batch([texts[i] for i in ids])
                inputs = {
                    name: np.asarray([getattr(e, field) for e in encoded], dtype=np.int64)
                    for name, field in (
                        ("input_ids", "ids"),
                        ("attention_mask", "attention_mask"),
                        ("token_type_ids", "type_ids"),
                    )
                    if name in self.names
                }
                out = self.session.run(None, inputs)[0]
            if self.name == "bge-m3":
                if out.ndim == 3:
                    out = out[:, 0, :]
                out = out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)
            if not np.isfinite(out).all():
                raise ValueError("invalid local model output")
            result[ids] = out.reshape(len(ids), -1)
        return result


@lru_cache(maxsize=2)
def _load(name):
    return Encoder(name)


def encoder(name):
    with _MODEL_LOCK:
        return _load(name)


def groups(passages):
    """Pack nearby short paragraphs, never cross chapter boundaries or alter citations."""
    current = []
    size = 0
    for p in passages:
        if current and (
            p.chapter != current[0].chapter or size + len(p.text) > 510 or len(current) >= 9
        ):
            yield current
            current = []
            size = 0
        current.append(p)
        size += len(p.text) + 1
    if current:
        yield current


def passage_text(group):
    return "\n".join(p.text for p in group)
