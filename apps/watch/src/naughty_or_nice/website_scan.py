"""A one-off website report using the watch engine's fetch, discovery and extraction."""

from __future__ import annotations

import asyncio
import re
from urllib.parse import urlsplit

from loguru import logger

from .companies import company_input
from .db import now_iso
from .discovery import SITE_PATTERNS, Discoverer, claude_chooser
from .elfred import extract_cached
from .pipeline import store_snapshot
from .runtime import rt


async def check_website(raw: str, host: str | None, publish) -> None:
    r = rt()
    discoverer = Discoverer(r.keenable, r.tm, chooser=claude_chooser, since=r.s.backfill_from)
    if host is None:
        host, _ = await discoverer.find_domain(raw, [])
        if not host:
            raise ValueError("Company website not found.")
        raw, host = company_input(f"https://{host}/")

    url = raw if "://" in raw else f"https://{raw}"
    path = urlsplit(url).path
    kind = next((kind for kind, pattern in SITE_PATTERNS.items() if re.search(pattern, path, re.I)), "homepage")
    publish({"type": "website_meta", "url": url})

    async def fetch(target):
        try:
            async with asyncio.timeout(40):
                result = await r.keenable.fetch(target, max_age_hours=0)
            page = next(iter(result.results), None)
            if page and not page.error and page.content:
                return page
        except Exception:
            logger.info("Website report: live fetch failed")
        return None

    async def live(target, kind, page):
        kinds = ("homepage", "customers", "promises") if kind == "homepage" else (
            "promises" if kind == "news" else kind,
        )
        facts = []
        failed = False
        captured = now_iso()
        if page:
            async def extract(signal):
                async with asyncio.timeout(60):
                    return await extract_cached(r.db, r.extractor, signal, page.content, captured)

            for result in await asyncio.gather(*(extract(signal) for signal in kinds), return_exceptions=True):
                if isinstance(result, BaseException):
                    failed = True
                else:
                    facts.extend(item["quote"] for item in result.facts if item.get("quote"))
        event = {"type": "website_live", "url": target, "kind": kind,
                 "status": "failed" if not page else "partial" if failed else "ok",
                 "quotes": list(dict.fromkeys(facts))}
        source_url = getattr(page, "url", None)
        if source_url and source_url.rstrip("/") != target.rstrip("/"):
            event["sourceUrl"] = source_url
        publish(event)
        return bool(page) and (bool(facts) or not failed)

    async def archive(target):
        dates = []
        failed = False
        try:
            async with asyncio.timeout(120):
                versions = await r.tm.versions(target, start=r.s.backfill_from, collapse="month")
                cached = {row["acquired_at"] for row in r.db.all(
                    "SELECT acquired_at FROM snapshots WHERE url = ? AND source = 'time_machine'", (target,))}
                dates = sorted(cached.intersection(versions))

                async def capture(version):
                    read = await r.tm.fetch(target, version)
                    if read.acquired_at != version:
                        return None
                    return read.acquired_at if store_snapshot(r.db, read, "time_machine") else None

                for result in await asyncio.gather(
                    *(capture(version) for version in versions if version not in cached), return_exceptions=True
                ):
                    if isinstance(result, BaseException) or not result:
                        failed = True
                    else:
                        dates.append(result)
        except Exception:
            failed = True
        publish({"type": "website_history", "url": target, "dates": sorted(set(dates)),
                 "status": "failed" if failed else "ok" if dates else "empty"})

    exact = await fetch(url)

    async def related():
        pages = await discoverer.find_related_pages(host)
        parsed = urlsplit(url)
        pages = {"homepage": f"{parsed.scheme}://{parsed.netloc}/", **pages}
        seen = {url.rstrip("/")}
        candidates = {}
        for signal, target in pages.items():
            if target.rstrip("/") not in seen:
                candidates[target] = signal
                seen.add(target.rstrip("/"))

        async def read(target, signal):
            return await live(target, signal, await fetch(target))

        usable = await asyncio.gather(*(read(target, signal) for target, signal in candidates.items()))
        return candidates, any(usable)

    exact_usable, (related_pages, related_usable) = await asyncio.gather(live(url, kind, exact), related())
    publish({"type": "website_stage", "stage": "archive"})
    await asyncio.gather(*(archive(target) for target in (url, *related_pages)))
    if not exact_usable and not related_usable:
        raise RuntimeError("The submitted page and related pages couldn’t be read live.")
