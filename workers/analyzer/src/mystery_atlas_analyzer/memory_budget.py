"""Backpressure before dispatch. No extra model calls while the host is under pressure."""

import gc
import logging
import time
from pathlib import Path

logger = logging.getLogger(__name__)
MIB = 1024 * 1024


def available_bytes() -> int | None:
    limits = []
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemAvailable:"):
                limits.append(int(line.split()[1]) * 1024)
    except (OSError, ValueError, IndexError):
        pass
    for base, limit, usage in (
        ("/sys/fs/cgroup", "memory.max", "memory.current"),
        ("/sys/fs/cgroup/memory", "memory.limit_in_bytes", "memory.usage_in_bytes"),
    ):
        try:
            limits.append(
                int((Path(base) / limit).read_text()) - int((Path(base) / usage).read_text())
            )
        except (OSError, ValueError):
            continue
    return min(limits) if limits else None


def wait_for_memory(*, reserve=160 * MIB, timeout=120) -> None:
    deadline = time.monotonic() + timeout
    notified = False
    while (remaining := available_bytes()) is not None and remaining < reserve:
        if not notified:
            logger.warning("Pausing AI dispatch, available memory=%d MiB", remaining // MIB)
            gc.collect()
            notified = True
        if time.monotonic() >= deadline:
            raise MemoryError("可用内存持续不足，已暂停模型调用并保留断点。")
        time.sleep(3)


class LimitedAdapter:
    def __init__(self, adapter):
        self.adapter = adapter

    @property
    def records(self):
        return getattr(self.adapter, "records", [])

    def generate(self, **kwargs):
        wait_for_memory()
        return self.adapter.generate(**kwargs)
