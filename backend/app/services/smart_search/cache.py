"""In-memory TTL cache with async in-flight request deduplication."""

from __future__ import annotations

import asyncio
import time
from collections import OrderedDict
from typing import Any, Awaitable, Callable, TypeVar

T = TypeVar("T")


class AsyncTTLCache:
    """Bounded TTL cache that coalesces concurrent identical requests."""

    def __init__(self, max_entries: int = 128) -> None:
        self._max_entries = max_entries
        self._store: OrderedDict[str, tuple[float, Any]] = OrderedDict()
        self._inflight: dict[str, asyncio.Task[Any]] = {}

    def get(self, key: str) -> Any | None:
        now = time.monotonic()
        entry = self._store.get(key)
        if entry is None:
            return None
        expires_at, value = entry
        if now >= expires_at:
            self._store.pop(key, None)
            return None
        self._store.move_to_end(key)
        return value

    def set(self, key: str, value: Any, ttl_seconds: float) -> None:
        if ttl_seconds <= 0:
            return
        expires_at = time.monotonic() + ttl_seconds
        self._store[key] = (expires_at, value)
        self._store.move_to_end(key)
        while len(self._store) > self._max_entries:
            self._store.popitem(last=False)

    async def get_or_fetch(
        self,
        key: str,
        ttl_seconds: float,
        fetcher: Callable[[], Awaitable[T]],
    ) -> T:
        cached = self.get(key)
        if cached is not None:
            return cached

        task = self._inflight.get(key)
        created = False
        if task is None or task.done():
            task = asyncio.create_task(fetcher())
            self._inflight[key] = task
            created = True

        try:
            # shield so one cancelled caller doesn't abort a shared inflight fetch for another
            result = await asyncio.shield(task)
            if created and result is not None:
                # Only cache successful non-error payloads
                if not (isinstance(result, dict) and result.get("error")):
                    self.set(key, result, ttl_seconds)
            return result
        finally:
            if created and self._inflight.get(key) is task and task.done():
                self._inflight.pop(key, None)


smart_cache = AsyncTTLCache(max_entries=160)
