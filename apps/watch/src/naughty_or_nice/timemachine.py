"""Keenable Time Machine (early access). The official SDK covers search, fetch and monitors but not Time Machine
yet, so this is a small httpx client for its three endpoints. Retries use tenacity: 429 and 5xx are retried
after Keenable's Retry-After; 402 (no credits) and 403 (feature not enabled) stop at once, since only a human
can fix them.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any

import httpx
from tenacity import AsyncRetrying, retry_if_exception, stop_after_attempt, wait_exponential_jitter


class KeenableError(Exception):
    def __init__(self, status: int, code: str | None, message: str, request_id: str | None = None,
                 retry_after: float | None = None):
        super().__init__(f"Keenable {status} {code or ''}: {message} (request_id={request_id})")
        self.status, self.code, self.message, self.request_id, self.retry_after = status, code, message, request_id, retry_after


class FeatureNotEnabled(KeenableError):
    pass


class InsufficientCredits(KeenableError):
    pass


def _retryable(exc: BaseException) -> bool:
    if isinstance(exc, (httpx.TransportError, httpx.TimeoutException)):
        return True
    return isinstance(exc, KeenableError) and (exc.status == 429 or exc.status >= 500)


class _RetryAfterWait:
    """Wait what the server asked for; fall back to exponential backoff with jitter."""

    def __init__(self):
        self.fallback = wait_exponential_jitter(initial=1, max=30)

    def __call__(self, retry_state) -> float:
        exc = retry_state.outcome.exception() if retry_state.outcome else None
        if isinstance(exc, KeenableError) and exc.retry_after:
            return min(60.0, exc.retry_after)
        return self.fallback(retry_state)


@dataclass
class PageRead:
    url: str
    status: str  # ok | not_captured | no_content | failed
    acquired_at: str | None
    title: str | None
    content: str | None
    truncated: bool
    error_code: str | None


class TimeMachine:
    def __init__(self, api_key: str, base_url: str = "https://api.keenable.ai", *,
                 transport: httpx.AsyncBaseTransport | None = None, concurrency: int = 6, attempts: int = 6):
        if not api_key:
            from .config import NotConfigured

            raise NotConfigured("KEENABLE_API_KEY is not set")
        self._client = httpx.AsyncClient(
            base_url=base_url,
            headers={"X-API-Key": api_key, "Content-Type": "application/json"},
            timeout=httpx.Timeout(120.0, connect=15.0),
            transport=transport,
        )
        self._sem = asyncio.Semaphore(concurrency)  # stays well under the 20 requests/second limit
        self._attempts = attempts

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _post(self, path: str, body: dict) -> dict:
        async for attempt in AsyncRetrying(stop=stop_after_attempt(self._attempts), wait=_RetryAfterWait(),
                                           retry=retry_if_exception(_retryable), reraise=True):
            with attempt:
                async with self._sem:
                    resp = await self._client.post(path, json=body)
                if resp.status_code < 300:
                    return resp.json()
                try:
                    data: dict[str, Any] = resp.json()
                except ValueError:
                    data = {}
                code = data.get("code")
                message = str(data.get("message") or data.get("error") or resp.text[:300])
                rid = resp.headers.get("X-Request-Id") or data.get("request_id")
                ra = resp.headers.get("Retry-After") or data.get("retry_after_seconds")
                retry_after = float(ra) if ra not in (None, "") else None
                if resp.status_code == 402:
                    raise InsufficientCredits(402, code, message, rid)
                if resp.status_code == 403 and "not enabled" in (str(data.get("error", "")) + message).lower():
                    raise FeatureNotEnabled(403, code, message, rid)
                raise KeenableError(resp.status_code, code, message, rid, retry_after)
        raise AssertionError("unreachable")

    async def versions(self, url: str, *, start: str | None = None, end: str | None = None,
                       collapse: str = "none", limit: int = 1000) -> list[str]:
        """Capture times of `url` in [start, end], newest first. Free."""
        body: dict[str, Any] = {"url": url, "collapse": collapse, "limit": limit}
        if start:
            body["from"] = start
        if end:
            body["to"] = end
        out: list[str] = []
        while True:
            data = await self._post("/v1/time-machine/versions", body)
            out.extend(v["acquired_at"] for v in data.get("versions") or [])
            if not data.get("has_more") or not data.get("next_cursor"):
                return out
            body = {**body, "cursor": data["next_cursor"]}

    async def newest_capture(self, url: str, as_of: str | None) -> str | None:
        """The newest capture at or before `as_of`, or None. Free: checked before a credit is debited."""
        body: dict[str, Any] = {"url": url, "limit": 1}
        if as_of:
            body["to"] = as_of
        data = await self._post("/v1/time-machine/versions", body)
        versions = data.get("versions") or []
        return versions[0]["acquired_at"] if versions else None

    async def fetch(self, url: str, as_of: str | None, *, max_chars: int = 400_000) -> PageRead:
        body: dict[str, Any] = {"urls": [url], "content": {"max_chars": max_chars}}
        if as_of:
            body["as_of"] = as_of
        data = await self._post("/v1/time-machine/fetch", body)
        results = data.get("results") or []
        if not results:
            return PageRead(url, "failed", None, None, None, False, "empty_response")
        r = results[0]
        status = r.get("status", "failed")
        return PageRead(
            url=url,
            status=status,
            acquired_at=r.get("acquired_at"),
            title=r.get("title"),
            content=r.get("content") if status == "ok" else None,
            truncated=bool(r.get("truncated")),
            error_code=(r.get("error") or {}).get("code"),
        )
