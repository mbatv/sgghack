"""Process-wide services, built lazily, plus one background asyncio loop for async work started from Flask
handlers and changedetection.io hooks (which run in other threads)."""

from __future__ import annotations

import asyncio
import threading
from concurrent.futures import Future
from functools import cached_property
from typing import Any, Coroutine

from loguru import logger

from .config import Settings, get_settings
from .db import Database


class Runtime:
    def __init__(self, settings: Settings | None = None):
        self.s = settings or get_settings()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._lock = threading.Lock()
        self.datastore: Any = None  # changedetection.io's store, set when the plugin mounts
        self.onboarding: dict[str, Future] = {}
        self.onboarding_stage: dict[str, str] = {}
        self.force_store: set[str] = set()  # watch uuids whose next live read must be stored ("Check now")
        self.status_cache: dict[str, str] = {}  # watch uuid -> short text for the watch list
        self._keenable_clients: dict[int, Any] = {}
        self._keenable_override: Any = None  # tests

    # ---- loop ---------------------------------------------------------------------------------

    def loop(self) -> asyncio.AbstractEventLoop:
        with self._lock:
            if self._loop is None:
                self._loop = asyncio.new_event_loop()
                threading.Thread(target=self._loop.run_forever, name="naughty-or-nice-loop", daemon=True).start()
            return self._loop

    def submit(self, coro: Coroutine) -> Future:
        fut = asyncio.run_coroutine_threadsafe(coro, self.loop())
        fut.add_done_callback(lambda f: not f.cancelled() and f.exception() and logger.opt(exception=f.exception()).error("background task failed"))
        return fut

    def run(self, coro: Coroutine, timeout: float = 180) -> Any:
        future = asyncio.run_coroutine_threadsafe(coro, self.loop())
        try:
            return future.result(timeout)
        except TimeoutError:
            future.cancel()
            raise

    # ---- services -----------------------------------------------------------------------------

    @cached_property
    def db(self) -> Database:
        return Database(self.s.db_path)

    @cached_property
    def tm(self):
        from .timemachine import TimeMachine

        return TimeMachine(self.s.keenable_api_key, self.s.keenable_base_url)

    @property
    def keenable(self):
        """The Keenable SDK client for the running event loop. changedetection.io runs each worker on its own loop,
        and an async HTTP client is bound to the loop it was created on, so each loop gets its own client."""
        if self._keenable_override is not None:
            return self._keenable_override
        from keenable import AsyncKeenable

        from .config import NotConfigured

        if not self.s.keenable_api_key:
            raise NotConfigured("KEENABLE_API_KEY is not set")
        try:
            loop_id = id(asyncio.get_running_loop())
        except RuntimeError:
            loop_id = 0
        with self._lock:
            client = self._keenable_clients.get(loop_id)
            if client is None:
                client = self._keenable_clients[loop_id] = AsyncKeenable(api_key=self.s.keenable_api_key)
            return client

    @cached_property
    def creem(self):
        from creem import AsyncCreem

        return AsyncCreem(api_key=self.s.creem_api_key, base_url=self.s.creem_base_url)

    @cached_property
    def extractor(self):
        from .elfred import ClaudeExtractor

        return ClaudeExtractor()

    @cached_property
    def signer(self):
        from .receipts import Signer

        return Signer(self.s.signing_key_path)

    @cached_property
    def billing(self):
        from .billing import Billing

        return Billing(self.db, self.creem, self.tm, self.extractor, self.signer, self.s)


_runtime: Runtime | None = None


def rt() -> Runtime:
    global _runtime
    if _runtime is None:
        _runtime = Runtime()
    return _runtime
