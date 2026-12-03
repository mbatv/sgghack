"""Snapshots in, events and verdicts out. Independent of the web framework so it can be tested on its own."""

from __future__ import annotations

import asyncio
import json
from dataclasses import asdict
from datetime import UTC, datetime

from loguru import logger

from .db import Database, dumps, now_iso
from .elfred import Extractor, content_hash, extract_cached
from .facts import EXTRACTOR_VERSION
from .signals import Obs, events_for_series
from .timemachine import PageRead, TimeMachine
from .verdict import coverage, verdict


# ---- snapshots ------------------------------------------------------------------------------------

def store_snapshot(db: Database, read: PageRead, source: str) -> int | None:
    """Stores one read. Returns the snapshot id, or None if the read had no usable content."""
    if read.status != "ok" or not read.content or not read.acquired_at:
        return None
    sha = content_hash(read.content)
    with db.connect() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO snapshots (url, acquired_at, source, status, title, content, sha256, truncated, fetched_at) "
            "VALUES (?, ?, ?, 'ok', ?, ?, ?, ?, ?)",
            (read.url, read.acquired_at, source, read.title, read.content, sha, int(read.truncated), now_iso()),
        )
        row = conn.execute("SELECT id FROM snapshots WHERE url = ? AND acquired_at = ? AND source = ?",
                           (read.url, read.acquired_at, source)).fetchone()
    return row["id"]


async def backfill_page(db: Database, tm: TimeMachine, page_id: int, start: str, end: str | None = None) -> list[int]:
    """One capture per month from Time Machine (newest of each month), stored oldest first. Idempotent."""
    page = db.one("SELECT * FROM pages WHERE id = ?", (page_id,))
    if page is None:
        raise KeyError(page_id)
    versions = await tm.versions(page["url"], start=start, end=end, collapse="month")
    have = {r["acquired_at"] for r in db.all("SELECT acquired_at FROM snapshots WHERE url = ? AND source = 'time_machine'", (page["url"],))}
    todo = sorted(v for v in versions if v not in have)

    async def one(as_of: str) -> int | None:
        read = await tm.fetch(page["url"], as_of)
        if read.status != "ok":
            logger.info(f"backfill {page['url']} @ {as_of}: {read.status} {read.error_code}")
            return None
        return store_snapshot(db, read, "time_machine")

    ids = [i for i in await asyncio.gather(*(one(v) for v in todo)) if i]
    db.run("UPDATE pages SET backfilled_at = ? WHERE id = ?", (now_iso(), page_id))
    return ids


# ---- analysis -------------------------------------------------------------------------------------

_page_locks: dict[tuple[int, int], asyncio.Lock] = {}


async def analyse_page(db: Database, extractor: Extractor, page_id: int, *, source: str = "backfill") -> list[dict]:
    """One analysis per page at a time, so an older run can never overwrite a newer one."""
    lock = _page_locks.setdefault((id(asyncio.get_running_loop()), page_id), asyncio.Lock())
    async with lock:
        return await _analyse_page(db, extractor, page_id, source=source)


async def _analyse_page(db: Database, extractor: Extractor, page_id: int, *, source: str) -> list[dict]:
    """Re-derives the page's events from every stored snapshot and replaces them atomically.

    Deterministic: the same snapshots always give the same events. A provisional event becomes confirmed
    when a later snapshot agrees, and disappears if the next snapshot shows it was a blip.
    """
    page = db.one("SELECT * FROM pages WHERE id = ?", (page_id,))
    if page is None:
        raise KeyError(page_id)
    if page["kind"] == "news":
        return []  # blog/changelog pages only feed promises
    snaps = db.all("SELECT id, acquired_at, content FROM snapshots WHERE url = ? AND status = 'ok' ORDER BY acquired_at",
                   (page["url"],))
    sem = asyncio.Semaphore(4)

    async def facts_for(s) -> Obs:
        async with sem:
            try:
                res = await extract_cached(db, extractor, page["kind"], s["content"])
                return Obs(ref=s["id"], at=s["acquired_at"], facts=res.facts)
            except Exception as exc:  # one bad snapshot is a gap, not a failure of the page
                logger.warning(f"extract failed for snapshot {s['id']}: {exc}")
                return Obs(ref=s["id"], at=s["acquired_at"], facts=None)

    series = await asyncio.gather(*(facts_for(s) for s in snaps))
    events = events_for_series(page["kind"], list(series))

    rows = []
    with db.tx() as conn:
        keep = [e.fingerprint for e in events]
        placeholders = ",".join("?" * len(keep)) or "''"
        conn.execute(f"DELETE FROM events WHERE page_id = ? AND kind != 'promises' AND fingerprint NOT IN ({placeholders})", (page_id, *keep))
        for e in events:
            conn.execute(
                "INSERT INTO events (company_id, page_id, kind, event_type, label, reason, occurred_at, before_snapshot_id, "
                "after_snapshot_id, before_json, after_json, provisional, source, fingerprint, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(fingerprint) DO UPDATE SET provisional = excluded.provisional, reason = excluded.reason, "
                "label = excluded.label",
                (page["company_id"], page_id, e.kind, e.event_type, e.label, e.reason, e.occurred_at,
                 e.before_ref, e.after_ref, dumps(e.before) if e.before else None, dumps(e.after) if e.after else None,
                 int(e.provisional), source, e.fingerprint, now_iso()),
            )
            rows.append({**asdict(e), "fingerprint": e.fingerprint})
    return rows


# ---- views ----------------------------------------------------------------------------------------

def company_view(db: Database, company_id: str, *, history_start: str, window_days: int = 90,
                 min_coverage: float = 0.3, now: datetime | None = None) -> dict:
    company = db.one("SELECT * FROM companies WHERE id = ?", (company_id,))
    if company is None:
        raise KeyError(company_id)
    pages = db.all("SELECT * FROM pages WHERE company_id = ? ORDER BY kind", (company_id,))
    page_cov = []
    promises = [dict(r) for r in db.all("SELECT * FROM promises WHERE company_id = ? ORDER BY first_seen", (company_id,))]
    for pr in promises:
        pr["evidence"] = json.loads(pr["evidence_json"]) if pr["evidence_json"] else []
    page_rows = []
    for p in pages:
        times = [r["acquired_at"] for r in db.all("SELECT acquired_at FROM snapshots WHERE url = ? AND status = 'ok'", (p["url"],))]
        # Coverage counts only months Elfred actually read with verified facts: a page nobody could read is not "nice".
        read = [r["acquired_at"] for r in db.all(
            "SELECT s.acquired_at FROM snapshots s JOIN extractions e ON e.sha256 = s.sha256 AND e.kind = ? AND e.version = ? "
            "WHERE s.url = ? AND s.status = 'ok' AND e.facts_json != '[]'", (p["kind"], EXTRACTOR_VERSION, p["url"]))]
        c = coverage(read, history_start, now)
        if p["kind"] != "news":  # blog pages carry promises, not facts: they don't count toward coverage
            page_cov.append(c)
        page_rows.append({**dict(p), "covered": c[0], "wanted": c[1], "snapshots": len(times), "read": len(read)})
    events = [dict(r) for r in db.all("SELECT * FROM events WHERE company_id = ? ORDER BY occurred_at DESC, id DESC", (company_id,))]
    for e in events:
        e["before"] = json.loads(e["before_json"]) if e["before_json"] else None
        e["after"] = json.loads(e["after_json"]) if e["after_json"] else None
    v = verdict(events, page_cov, history_start=history_start, window_days=window_days,
                min_coverage=min_coverage, now=now or datetime.now(UTC))
    company_d = dict(company)
    company_d["discovery"] = json.loads(company_d["discovery_json"]) if company_d.get("discovery_json") else None
    return {"company": company_d, "pages": page_rows, "events": events, "verdict": asdict(v), "promises": promises}


def the_list(db: Database, **kw) -> list[dict]:
    out = []
    for c in db.all("SELECT id FROM companies ORDER BY name COLLATE NOCASE"):
        view = company_view(db, c["id"], **kw)
        view["events"] = view["events"][:3]
        out.append(view)
    return out
