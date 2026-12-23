"""Install pinned model data for offline CPU inference. No model code is loaded."""

import hashlib
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx

ROOT = Path(os.getenv("MYSTERY_ATLAS_RETRIEVAL_DIR", ".data/retrieval"))
MODELS = {
    "bge-m3": ("Xenova/bge-m3", "4de13258303883538bd53b696b452bf8099f0858"),
    "reranker": (
        "onnx-community/bge-reranker-v2-m3-ONNX",
        "6f5ff65298512715a1e669753bc754d2bc8f367b",
    ),
    "deepseek": (
        "deepseek-ai/DeepSeek-V4-Flash",
        "60d8d70770c6776ff598c94bb586a859a38244f1",
    ),
}


def fetch(job):
    name, file = job
    repo, rev = MODELS[name]
    output = ROOT / name / Path(file).name
    output.parent.mkdir(exist_ok=True, parents=True)
    tmp = output.with_suffix(".part")
    for attempt in range(5):
        try:
            with httpx.Client(timeout=75, follow_redirects=True) as client:
                meta = (
                    client.get(
                        f"https://huggingface.co/api/models/{repo}/revision/{rev}?blobs=true"
                    )
                    .raise_for_status()
                    .json()
                )
                entry = next(f for f in meta["siblings"] if f["rfilename"] == file)
                size = entry["size"]
                sha = entry.get("lfs", {}).get("sha256")
                if (
                    output.exists()
                    and output.stat().st_size == size
                    and (
                        not sha
                        or hashlib.file_digest(output.open("rb"), "sha256").hexdigest()
                        == sha
                    )
                ):
                    return
                print(name, file, size, sha or "", flush=True)
                offset = tmp.stat().st_size if tmp.exists() else 0
                with client.stream(
                    "GET",
                    f"https://huggingface.co/{repo}/resolve/{rev}/{file}",
                    headers={"Range": f"bytes={offset}-"} if offset else {},
                ) as response:
                    response.raise_for_status()
                    with tmp.open(
                        "ab" if response.status_code == 206 else "wb"
                    ) as handle:
                        for chunk in response.iter_bytes(1024 * 512):
                            handle.write(chunk)
                if tmp.stat().st_size != size:
                    raise ValueError("incomplete file")
                if (
                    sha
                    and hashlib.file_digest(tmp.open("rb"), "sha256").hexdigest() != sha
                ):
                    raise ValueError("wrong checksum")
                tmp.replace(output)
                print("verified", name, file, flush=True)
                return
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            print(
                name,
                file,
                type(exc).__name__,
                getattr(getattr(exc, "response", None), "status_code", None),
                flush=True,
            )
            time.sleep(2**attempt)
    raise RuntimeError(f"Could not install {name}/{file}")


if __name__ == "__main__":
    jobs = [(name, "tokenizer.json") for name in MODELS] + [
        (name, "onnx/model_int8.onnx") for name in ("bge-m3", "reranker")
    ]
    with ThreadPoolExecutor(5) as pool:
        list(pool.map(fetch, jobs))
