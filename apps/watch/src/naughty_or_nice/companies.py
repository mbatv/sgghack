"""Putting a company on the list, keeping it watched, and "Check now".

A company is a changedetection.io tag with up to three watches (pricing, homepage, customers), all read through
the Keenable fetcher. On creation each watch is paused, its Time Machine history is written into the watch's
own history oldest first (so changedetection.io's diff pages show the past too), then it is unpaused for live
checks. A Keenable page Monitor per page triggers a recheck when Keenable sees a meaningful change.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import threading
import time
import re
from datetime import UTC, datetime
from urllib.parse import urlsplit

from loguru import logger

from .db import now_iso
from .pipeline import analyse_page, backfill_page
from .runtime import rt

WATCH_FOR = {
    "pricing": "plan names, prices, free tiers and plans added or removed",
    "homepage": "the main headline and what the company says it does",
    "customers": "customer and partner names added or removed",
    "linkedin": "employee count, and announcements of launches or plans",
    "news": "new announcements, launches, and dated plans or promises",
}


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "company"


def queue_recheck(watch_uuid: str) -> None:
    from changedetectionio import queuedWatchMetaData, worker_pool
    from changedetectionio.flask_app import update_q

    worker_pool.queue_item_async_safe(update_q, queuedWatchMetaData.PrioritizedItem(priority=1, item={"uuid": watch_uuid}))


class CompanyNotFound(ValueError):
    """Search worked and found no website for the name. The only case a paid website check is refunded."""


class DailyLimit(RuntimeError):
    """Today's budget of new companies is used up."""


async def discover(name: str, *, strict: bool = False):
    from .discovery import Discoverer, claude_chooser

    r = rt()
    d = Discoverer(r.keenable, r.tm, chooser=claude_chooser, since=r.s.backfill_from)
    found = await d.discover(name)
    if strict and not found.domain and d.search_failed:  # an outage is not "no website"
        raise RuntimeError("Website search is unavailable right now. Try again shortly.")
    return found


def check_daily_limit() -> None:
    # shortcut: counted before discovery, so parallel adds can overshoot by a few; use a reservation row if that matters.
    r = rt()
    today = datetime.now(UTC).strftime("%Y-%m-%dT00:00:00Z")
    made = r.db.one("SELECT COUNT(*) n FROM companies WHERE is_test = 0 AND created_at >= ?", (today,))["n"]
    if made >= r.s.max_new_companies_per_day:
        raise DailyLimit("Elfred has reached today's limit for new companies. Try again tomorrow.")


_company_lock = threading.Lock()


def company_input(raw: str) -> tuple[str, str | None]:
    """Normalise a company name or extract a public website hostname."""
    raw = raw.strip()
    if not raw or len(raw) > 253:
        raise ValueError("Give a company name or website.")
    if "://" not in raw and (" " in raw or "." not in raw or raw.endswith(".")):
        return raw, None
    url = urlsplit(raw if "://" in raw else "https://" + raw)
    host = url.hostname or ""
    if (url.scheme not in ("http", "https") or url.username or url.password
            or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}", host)):
        raise ValueError("Give a company name or a valid public website.")
    return raw, host.removeprefix("www.")


def ensure_company(raw: str, name_hint: str | None = None) -> str:
    """Resolve the same company and start the same onboarding for watchlist and deck checks."""
    from .discovery import Discoverer, claude_chooser

    started = time.monotonic()
    r = rt()
    raw, domain = company_input(raw)
    name = ((name_hint or "").strip()[:120] or domain.split(".")[0].replace("-", " ").title()) if domain else raw
    if domain:
        row = r.db.one("SELECT id FROM companies WHERE domain = ? OR id IN "
                       "(SELECT company_id FROM pages WHERE url IN (?, ?, ?, ?))",
                       (domain, f"https://{domain}/", f"https://www.{domain}/", f"https://{domain}", f"https://www.{domain}"))
        if row:
            return row["id"]
        check_daily_limit()
        discoverer = Discoverer(r.keenable, r.tm, chooser=claude_chooser, since=r.s.backfill_from)
        found = r.run(discoverer.discover_domain(name, domain), timeout=240)
    else:
        row = r.db.one("SELECT id FROM companies WHERE name = ? COLLATE NOCASE", (name,))
        if row:
            return row["id"]
        check_daily_limit()
        found = r.run(discover(name, strict=True), timeout=240)
        if not found.domain:
            raise CompanyNotFound(f"Could not find a website for {name!r}.")

    with _company_lock:
        row = r.db.one("SELECT id FROM companies WHERE domain = ?", (found.domain,))
        if row:
            return row["id"]
        cid = slug(name)
        if r.db.one("SELECT id FROM companies WHERE id = ?", (cid,)):
            cid += "-" + hashlib.sha256(found.domain.encode()).hexdigest()[:12]
        return add_company(name, found.pages, domain=found.domain,
                           discovery=json.dumps(found.as_dict()), company_id=cid, started=started)


async def wait_for_onboarding(company_id: str, timeout: float = 180) -> None:
    """Wait for the existing job through its analysis phase, without starting a second one."""
    with _company_lock:
        future = rt().onboarding.get(company_id)
    if future is not None:
        try:
            await asyncio.wait_for(asyncio.shield(asyncio.wrap_future(future)), timeout)
        except TimeoutError:
            logger.info(f"Still onboarding {company_id}; using available company history")


async def wait_for_backfill(company_id: str, onboarding: asyncio.Task) -> None:
    """Return once backfill is over and stored some archive history, or when the onboarding wait ends (finished or
    out of time). With no archive history at all, that means the full wait, so live reads of the pages can land."""
    r = rt()
    # Wait before looking: the first step of `onboarding` takes the company lock, so the pages are all registered.
    while not (await asyncio.wait({onboarding}, timeout=0.5))[0]:
        # A page whose backfill failed never gets backfilled_at, so the stage also says when backfill is over.
        over = r.onboarding_stage.get(company_id) != "archive" or not r.db.one(
            "SELECT 1 FROM pages WHERE company_id = ? AND backfilled_at IS NULL", (company_id,))
        if over and r.db.one("SELECT 1 FROM pages p JOIN snapshots s ON s.url = p.url "
                             "WHERE p.company_id = ? AND s.source = 'time_machine' AND s.status = 'ok'", (company_id,)):
            return


def log_step(job: str, key: str, step: str, started: float) -> None:
    logger.info("Step finished: job={} id={} step={} at_seconds={:.3f}", job, key, step, time.monotonic() - started)


def add_company_by_name(name: str) -> tuple[str, dict]:
    """Finds the company's website, pages and LinkedIn from its name, then adds it like any other."""
    import json as _json

    r = rt()
    if r.db.one("SELECT 1 FROM companies WHERE id = ?", (slug(name),)):
        raise ValueError(f"{name} is already on the list")
    found = r.run(discover(name), timeout=240)
    if not found.domain:
        raise ValueError(f"Could not find a website for {name!r}: " + "; ".join(found.notes or ["no results"]))
    cid = add_company(name, found.pages, domain=found.domain, discovery=_json.dumps(found.as_dict()))
    return cid, found.as_dict()


def add_company(name: str, urls: dict[str, str], *, is_test: bool = False, domain: str | None = None,
                discovery: str | None = None, company_id: str | None = None, started: float | None = None) -> str:
    """Creates the company and its watches (paused) and starts the backfill in the background."""
    r = rt()
    ds = r.datastore
    company_id = company_id or slug(name)
    if r.db.one("SELECT 1 FROM companies WHERE id = ?", (company_id,)):
        raise ValueError(f"{name} is already on the list")
    tag_uuid = ds.add_tag(f"🎅 {name}")
    r.db.run("INSERT INTO companies (id, name, tag_uuid, is_test, created_at, domain, discovery_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
             (company_id, name, tag_uuid, int(is_test), now_iso(), domain, discovery))
    for kind, url in urls.items():
        url = (url or "").strip()
        if not url or kind not in WATCH_FOR:
            continue
        if not url.startswith(("http://", "https://")):
            raise ValueError(f"{kind} URL must start with http(s)://")
        watch_uuid = ds.add_watch(url=url, tag_uuids=[tag_uuid], extras={
            "fetch_backend": "html_keenable",
            "paused": True,
            "title": f"{name} · {kind}",
            "time_between_check": {"weeks": None, "days": None, "hours": 6, "minutes": None, "seconds": None},
            "time_between_check_use_default": False,
        })
        r.db.run("INSERT INTO pages (company_id, kind, url, watch_uuid) VALUES (?, ?, ?, ?)", (company_id, kind, url, watch_uuid))
    r.onboarding_stage[company_id] = "archive"
    future = r.submit(onboard(company_id, started if started is not None else time.monotonic()))
    r.onboarding[company_id] = future

    def clear_progress(_):
        r.onboarding_stage.pop(company_id, None)
        r.onboarding.pop(company_id, None)

    future.add_done_callback(clear_progress)
    return company_id


async def onboard(company_id: str, started: float) -> None:
    r = rt()
    pages = r.db.all("SELECT * FROM pages WHERE company_id = ?", (company_id,))

    async def one(p):
        try:
            await backfill_page(r.db, r.tm, p["id"], r.s.backfill_from)
            seed_watch_history(p["watch_uuid"], p["url"])
        except Exception:
            logger.exception(f"backfill failed for {p['url']}")
        watch = r.datastore.data["watching"].get(p["watch_uuid"])
        if watch is not None:
            watch.unpause()
            watch.commit()
            queue_recheck(p["watch_uuid"])

    await asyncio.gather(*(one(p) for p in pages))
    log_step("company", company_id, "backfill", started)
    r.onboarding_stage[company_id] = "analyse"

    async def analyse():
        await asyncio.gather(*(analyse_page(r.db, r.extractor, p["id"]) for p in pages), return_exceptions=True)
        r.onboarding_stage[company_id] = "promises"
        log_step("company", company_id, "analysis", started)

    # Pages read their snapshots as soon as this task runs, before the past-article search's network calls can add any.
    analysis = asyncio.create_task(analyse())
    # Beside analysis and promises: nothing in the report waits for a monitor to be created.
    monitors = asyncio.gather(*(ensure_monitor(p["id"]) for p in pages), return_exceptions=True)
    await refresh_promises(company_id, analysis=analysis, started=started)
    await analysis
    await monitors
    refresh_status(company_id)
    logger.info("Company check finished: company_id={} duration_seconds={:.3f}", company_id, time.monotonic() - started)


async def refresh_promises(company_id: str, *, find_history: bool = True, analysis: asyncio.Task | None = None,
                           started: float | None = None) -> None:
    """Find and extract promises, then judge them. Judging waits for `analysis`: price pledges read its events."""
    from . import promises
    from .elfred import make_client

    r = rt()
    started = time.monotonic() if started is None else started
    try:
        if find_history:
            await promises.find_past_statements(r.db, r.tm, company_id, since=r.s.backfill_from[:10])
            log_step("company", company_id, "past_articles", started)
        await promises.collect(r.db, r.extractor, company_id)
        log_step("company", company_id, "promise_extraction", started)
        if analysis is not None:
            await analysis
        await promises.check(r.db, make_client(max_retries=3), r.s.anthropic_model, r.keenable, company_id)
        log_step("company", company_id, "promise_judging", started)
        refresh_status(company_id)
    except Exception:
        logger.exception(f"promises for {company_id}")


def seed_watch_history(watch_uuid: str, url: str) -> int:
    """Writes Time Machine snapshots into the watch's history, oldest first, only into an empty history."""
    r = rt()
    watch = r.datastore.data["watching"].get(watch_uuid)
    if watch is None or watch.history_n:
        return 0
    n = 0
    for s in r.db.all("SELECT acquired_at, content FROM snapshots WHERE url = ? AND source = 'time_machine' AND status = 'ok' "
                      "ORDER BY acquired_at", (url,)):
        ts = int(datetime.fromisoformat(s["acquired_at"].replace("Z", "+00:00")).timestamp())
        watch.save_history_blob(s["content"], str(ts), hashlib.md5(s["content"].encode()).hexdigest())
        n += 1
    watch.commit()
    return n


async def ensure_monitor(page_id: int) -> None:
    """One Keenable page Monitor per page. With a public https URL it calls our webhook; the poller covers the rest."""
    r = rt()
    p = r.db.one("SELECT * FROM pages WHERE id = ?", (page_id,))
    if p["monitor_id"]:
        return
    webhook = None
    if r.s.public_base_url.startswith("https://"):
        webhook = {"url": f"{r.s.public_base_url}/api/engine/webhooks/keenable",
                   "events": ["monitor.page.changed", "monitor.run.failed", "monitor.disabled"]}
    try:
        monitor = await r.keenable.monitors.create(
            type="page", name=f"non {p['company_id']} {p['kind']}",
            page={"url": p["url"], "watch_for": WATCH_FOR[p["kind"]], "sensitivity": "meaningful"},
            schedule={"type": "interval", "value": "1h"},
            webhook=webhook, metadata={"page_id": str(page_id), "app": "naughty-or-nice"},
            idempotency_key=f"non-page-{page_id}",
        )
    except Exception:
        logger.exception(f"could not create a Keenable monitor for {p['url']}")
        return
    secret = (monitor.webhook or {}).get("secret") if isinstance(monitor.webhook, dict) else getattr(monitor.webhook, "secret", None)
    r.db.run("UPDATE pages SET monitor_id = ?, monitor_secret = ? WHERE id = ?", (monitor.id, secret, page_id))


CHECK_COOLDOWN_SECONDS = 30
_last_check: dict[str, float] = {}


class TooSoon(Exception):
    def __init__(self, wait: int):
        super().__init__(f"checked moments ago; try again in {wait}s")
        self.wait = wait


async def check_now(company_id: str) -> int:
    """Reads every page of the company live, now, and re-runs Elfred once the checks land.
    At most once per company every 30 seconds: each check is a paid Keenable read."""
    import time

    r = rt()
    now = time.monotonic()
    last = _last_check.get(company_id)
    if last is not None and now - last < CHECK_COOLDOWN_SECONDS:
        raise TooSoon(int(CHECK_COOLDOWN_SECONDS - (now - last)) + 1)
    _last_check[company_id] = now
    pages = r.db.all("SELECT * FROM pages WHERE company_id = ?", (company_id,))
    for p in pages:
        r.force_store.add(p["watch_uuid"])
        queue_recheck(p["watch_uuid"])
        if p["monitor_id"]:
            try:
                await r.keenable.monitors.trigger(p["monitor_id"])
            except Exception as exc:  # a run already in progress is fine
                logger.info(f"monitor trigger {p['monitor_id']}: {exc}")
    return len(pages)


async def on_monitor_change(page_id: int) -> None:
    p = rt().db.one("SELECT watch_uuid FROM pages WHERE id = ?", (page_id,))
    if p:
        rt().force_store.add(p["watch_uuid"])
        queue_recheck(p["watch_uuid"])


async def poll_monitors() -> int:
    """Without a public webhook URL: read each monitor's newest runs and recheck pages whose run notified a change."""
    r = rt()
    n = 0
    for p in r.db.all("SELECT * FROM pages WHERE monitor_id IS NOT NULL"):
        try:
            runs = await r.keenable.monitors.runs(p["monitor_id"], limit=5)
        except Exception as exc:
            logger.info(f"poll {p['monitor_id']}: {exc}")
            continue
        items = list(getattr(runs, "data", None) or [])
        newest_seen = p["last_run_seen"] or ""
        fresh = [run for run in items if run.status == "completed" and (run.ended_at or "") > newest_seen]
        if any(run.changes and run.changes.notified for run in fresh):
            await on_monitor_change(p["id"])
            n += 1
        if fresh:
            r.db.run("UPDATE pages SET last_run_seen = ? WHERE id = ?", (max(run.ended_at or "" for run in fresh), p["id"]))
    return n


def refresh_status(company_id: str) -> None:
    from .pipeline import company_view

    r = rt()
    try:
        v = company_view(r.db, company_id, history_start=r.s.backfill_from, window_days=r.s.naughty_window_days,
                         min_coverage=r.s.min_coverage)
    except KeyError:
        return
    label = {"naughty": "🎅 Naughty", "nice": "🎅 Nice", "check_twice": "🎅 Check it Twice"}[v["verdict"]["status"]]
    for p in v["pages"]:
        if p["watch_uuid"]:
            r.status_cache[p["watch_uuid"]] = f"{label} · {v['verdict']['reason'][:80]}"
