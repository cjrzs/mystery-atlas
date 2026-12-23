"""Retrieval encoders supporting remote OpenAI-compatible APIs and optional local ONNX."""

import time
from collections import defaultdict
from functools import lru_cache
from pathlib import Path
from threading import Lock, local

import httpx
import numpy as np

from .config import Settings, get_settings

DIMENSION = 1024
_MODEL_LOCK = Lock()
_RETRY_STATUSES = {429, 500, 502, 503, 504}


def model_dir(name: str) -> Path:
    return Path(get_settings().retrieval_dir) / name


def _api_key(settings: Settings) -> str:
    return settings.retrieval_api_key.strip() or settings.ai_api_key.strip()


def _embedding_endpoint(settings: Settings) -> str:
    if settings.retrieval_embedding_url.strip():
        return settings.retrieval_embedding_url.strip()
    base = settings.retrieval_base_url.strip().rstrip("/")
    return f"{base}/embeddings" if base else ""


def _rerank_endpoint(settings: Settings) -> str:
    if settings.retrieval_rerank_url.strip():
        return settings.retrieval_rerank_url.strip()
    base = settings.retrieval_base_url.strip().rstrip("/")
    return f"{base}/rerank" if base else ""


def estimate_tokens(texts: list[str]) -> int:
    return sum((len(text.encode("utf-8")) + 1) // 2 for text in texts)


def index_model_id() -> str:
    settings = get_settings()
    if settings.retrieval_provider == "local":
        return "bge-m3-int8-4de1325/v1"
    model = settings.retrieval_embedding_model.strip() or "BAAI/bge-m3"
    return f"api:{model}:d{DIMENSION}/v1"


def installed() -> bool:
    settings = get_settings()
    if settings.retrieval_provider == "api":
        return bool(
            _embedding_endpoint(settings)
            and settings.retrieval_embedding_model.strip()
            and _api_key(settings)
        )
    return all(
        (model_dir(name) / "model_int8.onnx").is_file()
        and (model_dir(name) / "tokenizer.json").is_file()
        for name in ("bge-m3", "reranker")
    )


def rerank_enabled() -> bool:
    settings = get_settings()
    if settings.retrieval_provider == "api":
        return bool(
            _rerank_endpoint(settings)
            and settings.retrieval_rerank_model.strip()
            and _api_key(settings)
        )
    return installed()


class ApiEncoder:
    def __init__(
        self,
        name: str,
        endpoint: str,
        model: str,
        api_key: str,
        timeout: int,
        batch_size: int,
    ):
        self.name = name
        self.endpoint = endpoint
        self.model = model
        self.api_key = api_key
        self.timeout = max(5, timeout)
        self.batch_size = max(1, batch_size)
        self.tokenizer = None
        self._state = local()

    @property
    def last_tokens(self) -> int:
        return getattr(self._state, "last_tokens", 0)

    def _headers(self) -> dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        return headers

    def _post(self, payload: dict, *, patient: bool = False) -> dict:
        last_error: Exception | None = None
        retries = 5 if patient else 2
        for attempt in range(retries + 1):
            try:
                with httpx.Client(timeout=self.timeout, headers=self._headers()) as client:
                    response = client.post(self.endpoint, json=payload)
                if response.status_code in _RETRY_STATUSES and attempt < retries:
                    retry_after = response.headers.get("Retry-After")
                    if retry_after and retry_after.isdigit():
                        delay = min(30.0, float(retry_after))
                    elif response.status_code == 429 and patient:
                        delay = min(20.0, 2.0 * (2**attempt))
                    else:
                        delay = 0.5 * (attempt + 1)
                    time.sleep(delay)
                    continue
                response.raise_for_status()
                data = response.json()
                if not isinstance(data, dict):
                    raise TypeError("invalid retrieval API response")
                return data
            except (httpx.TimeoutException, httpx.NetworkError) as exc:
                last_error = exc
                if attempt < retries:
                    time.sleep(0.5 * (attempt + 1))
                    continue
                raise
        if last_error:
            raise last_error
        raise ValueError("retrieval API request failed")

    def _encode_embeddings(self, texts: list[str], batch: int | None) -> np.ndarray:
        step = max(1, min(batch or self.batch_size, self.batch_size))
        patient = len(texts) > 1
        result = np.empty((len(texts), DIMENSION), dtype=np.float32)
        total_tokens = 0
        for start in range(0, len(texts), step):
            chunk = [str(item)[:6000] for item in texts[start : start + step]]
            body = self._post({"model": self.model, "input": chunk}, patient=patient)
            rows = body.get("data")
            if not isinstance(rows, list) or len(rows) != len(chunk):
                raise ValueError("invalid embedding response length")
            ordered = sorted(rows, key=lambda item: item.get("index", 0))
            vectors = np.asarray([item["embedding"] for item in ordered], dtype=np.float32)
            if vectors.shape != (len(chunk), DIMENSION) or not np.isfinite(vectors).all():
                raise ValueError("invalid embedding dimensions or values")
            vectors = vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)
            result[start : start + len(chunk)] = vectors
            usage = body.get("usage")
            used = (
                usage.get("prompt_tokens") or usage.get("total_tokens")
                if isinstance(usage, dict)
                else None
            )
            total_tokens += used if isinstance(used, int) and used > 0 else estimate_tokens(chunk)
        self._state.last_tokens = total_tokens
        return result

    def _encode_rerank(self, pairs: list[tuple[str, str]]) -> np.ndarray:
        scores = np.empty((len(pairs), 1), dtype=np.float32)
        grouped: dict[str, list[tuple[int, str]]] = defaultdict(list)
        for idx, pair in enumerate(pairs):
            query, doc = pair
            grouped[str(query)].append((idx, str(doc)))
        for query, items in grouped.items():
            docs = [doc for _, doc in items]
            body = self._post(
                {
                    "model": self.model,
                    "query": query,
                    "documents": docs,
                    "top_n": len(docs),
                    "return_documents": False,
                }
            )
            rows = body.get("results")
            if not isinstance(rows, list):
                rows = body.get("data")
            if not isinstance(rows, list):
                raise TypeError("invalid rerank response")
            found: dict[int, float] = {}
            for row in rows:
                if not isinstance(row, dict):
                    continue
                pos = row.get("index")
                score = row.get("relevance_score")
                if score is None:
                    score = row.get("score")
                if isinstance(pos, int) and 0 <= pos < len(items) and isinstance(score, (int, float)):
                    found[pos] = float(score)
            if len(found) != len(items):
                raise ValueError("incomplete rerank response")
            for pos, (orig_idx, _) in enumerate(items):
                val = found[pos]
                if not np.isfinite(val):
                    raise ValueError("invalid rerank score")
                scores[orig_idx, 0] = val
        self._state.last_tokens = 0
        return scores

    def encode(self, texts, batch: int | None = None) -> np.ndarray:
        if not texts:
            self._state.last_tokens = 0
            return np.empty((0, DIMENSION if self.name == "bge-m3" else 1), dtype=np.float32)
        if self.name == "bge-m3":
            return self._encode_embeddings(list(texts), batch)
        if self.name == "reranker":
            return self._encode_rerank(list(texts))
        raise ValueError(f"unsupported retrieval encoder: {self.name}")


class Encoder:
    def __init__(self, name: str):
        import onnxruntime as ort
        from tokenizers import Tokenizer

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


@lru_cache(maxsize=8)
def _load(
    provider: str,
    name: str,
    endpoint: str,
    model: str,
    api_key: str,
    timeout: int,
    batch_size: int,
    retrieval_dir: str,
):
    if provider == "api":
        return ApiEncoder(name, endpoint, model, api_key, timeout, batch_size)
    return Encoder(name)


def encoder(name: str):
    settings = get_settings()
    if settings.retrieval_provider == "api":
        endpoint = _embedding_endpoint(settings) if name == "bge-m3" else _rerank_endpoint(settings)
        model = (
            settings.retrieval_embedding_model.strip()
            if name == "bge-m3"
            else settings.retrieval_rerank_model.strip()
        )
        key = _api_key(settings)
        with _MODEL_LOCK:
            return _load(
                "api",
                name,
                endpoint,
                model,
                key,
                settings.retrieval_timeout_seconds,
                settings.retrieval_batch_size,
                "",
            )
    with _MODEL_LOCK:
        return _load("local", name, "", "", "", 0, 0, settings.retrieval_dir)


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
