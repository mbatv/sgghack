"""A changedetection.io content fetcher that reads pages through Keenable (official SDK), as clean markdown.

Every live check of a watched page goes through Keenable. Reads of our own pages are also stored as
snapshots for Elfred: always on "Check now", otherwise when the text changed or once a day as a heartbeat
(the heartbeat is what confirms a provisional event).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from changedetectionio.content_fetchers.base import Fetcher
from changedetectionio.content_fetchers.exceptions import EmptyReply, Non200ErrorCodeReceived
from loguru import logger

from .elfred import content_hash
from .pipeline import store_snapshot
from .runtime import rt
from .timemachine import PageRead

HEARTBEAT = timedelta(hours=20)


def should_store(db, url: str, content: str, forced: bool) -> bool:
    if forced:
        return True
    last = db.one("SELECT sha256, acquired_at FROM snapshots WHERE url = ? AND status = 'ok' ORDER BY acquired_at DESC LIMIT 1", (url,))
    if last is None or last["sha256"] != content_hash(content):
        return True
    age = datetime.now(UTC) - datetime.fromisoformat(last["acquired_at"].replace("Z", "+00:00"))
    return age >= HEARTBEAT


class KeenableFetcher(Fetcher):
    fetcher_description = "Keenable (clean markdown via the Keenable API)"
    supports_browser_steps = False
    supports_screenshots = False
    supports_xpath_element_data = False

    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        self.headers = {}

    async def run(self, fetch_favicon=True, current_include_filters=None, empty_pages_are_a_change=False,
                  ignore_status_codes=False, is_binary=False, request_body=None, request_headers=None,
                  request_method=None, timeout=None, url=None, watch_uuid=None, **_ignored):
        r = rt()
        resp = await r.keenable.fetch(url, max_age_hours=0, max_chars=400_000)
        page = resp.results[0] if resp.results else None
        error = getattr(page, "error", None) if page is not None else "empty_response"
        if page is None or error:
            code = getattr(error, "status", None) or 502
            logger.warning(f"Keenable fetch {url}: {error}")
            raise Non200ErrorCodeReceived(url=url, status_code=int(code) if str(code).isdigit() else 502)
        content = page.content or ""
        if not content.strip():
            raise EmptyReply(url=url, status_code=200)

        self.status_code = 200
        self.headers = {"content-type": "text/plain; charset=utf-8"}
        self.content = content
        self.raw_content = content.encode("utf-8")

        # Keep a copy for Elfred if this watch is one of ours.
        try:
            row = r.db.one("SELECT id, url FROM pages WHERE watch_uuid = ?", (watch_uuid,)) if watch_uuid else None
            if row is not None:
                forced = watch_uuid in r.force_store
                if should_store(r.db, row["url"], content, forced):
                    acquired = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")  # two reads in one second must not collide
                    read = PageRead(url=row["url"], status="ok", acquired_at=acquired, title=page.title,
                                    content=content, truncated=bool(page.truncated), error_code=None)
                    store_snapshot(r.db, read, "live")
                r.force_store.discard(watch_uuid)
        except Exception:
            logger.exception("could not store live snapshot")

    async def quit(self, watch=None):
        return

    def get_last_status_code(self):
        return self.status_code

    def screenshot_step(self, step_n):
        return None

    def is_ready(self):
        return bool(rt().s.keenable_api_key)
