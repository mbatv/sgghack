"""changedetection.io plugin entry point (registered under the `changedetectionio` entry-point group)."""

from __future__ import annotations

import asyncio
import json
import threading
import time

from changedetectionio.pluggy_interface import hookimpl
from loguru import logger

from .runtime import rt

_poller_started = False


@hookimpl
def register_content_fetcher():
    from .fetcher import KeenableFetcher

    return ("html_keenable", KeenableFetcher)


@hookimpl
def register_blueprints(datastore):
    rt().datastore = datastore
    from . import scans  # register scan and live routes before mounting the blueprint
    from .contract import contract_bp
    from .web import admin_bp, public_bp

    scans.recover_stale_scans()
    _start_poller()
    for row in rt().db.all("SELECT id FROM companies"):
        from .companies import refresh_status

        refresh_status(row["id"])
    return [
        {"blueprint": public_bp, "url_prefix": "/non", "login_required": False},
        {"blueprint": admin_bp, "url_prefix": "/non/admin", "login_required": True},
        {"blueprint": contract_bp, "login_required": False},  # the web app's watch contract at /api/...
    ]


@hookimpl
def update_finalize(update_handler, watch, datastore, processing_exception):
    """After every check of one of our pages: re-run Elfred on its snapshots and refresh the company's place."""
    if watch is None:
        return
    # "Same as last time" is raised as an exception by changedetection.io but is a successful check for us:
    # it is what confirms a provisional event.
    if processing_exception is not None and type(processing_exception).__name__ != "checksumFromPreviousCheckWasTheSame":
        return
    uuid = watch.get("uuid") if hasattr(watch, "get") else None
    r = rt()
    page = r.db.one("SELECT id, company_id, kind FROM pages WHERE watch_uuid = ?", (uuid,)) if uuid else None
    if page is None:
        return
    from .companies import refresh_promises, refresh_status
    from .pipeline import analyse_page

    async def go():
        await analyse_page(r.db, r.extractor, page["id"], source="live")
        await refresh_promises(page["company_id"], find_history=False)
        refresh_status(page["company_id"])

    r.submit(go())


@hookimpl
def watch_list_extra_text(watch):
    return rt().status_cache.get(watch.get("uuid"))


def _start_poller() -> None:
    """Every minute: poll Keenable monitor runs, drain CREEM CLI-mode webhook events, retry failed reversals."""
    global _poller_started
    if _poller_started:
        return
    _poller_started = True

    def loop():
        from .companies import poll_monitors
        from .scans import recover_stale_scans

        while True:
            time.sleep(60)
            r = rt()
            try:
                recover_stale_scans()
            except Exception:
                logger.exception("could not recover stale scans")
            jobs = [poll_monitors(), _drain_creem_cli(), r.billing.retry_failed_reversals(), r.billing.recover_stale_charges(),
                    r.billing.resume_pending_adds()]
            if int(time.time()) % 86400 < 60:  # once a day: recheck company commitments and disclosures
                from .companies import refresh_promises

                jobs += [refresh_promises(row["id"]) for row in r.db.all("SELECT id FROM companies")]
            for job in jobs:
                try:
                    r.run(job, timeout=120)
                except Exception:
                    logger.exception("poller job failed")

    threading.Thread(target=loop, name="naughty-or-nice-poller", daemon=True).start()


async def _drain_creem_cli() -> int:
    r = rt()
    hook_id = r.s.creem_cli_webhook_id or r.db.get_setting("creem_cli_webhook_id")
    if not hook_id or not r.s.creem_api_key:
        return 0
    data = await r.creem.request("GET", f"/v1/webhooks/{hook_id}/events/pending", params={"limit": 50})
    n = 0
    for item in (data or {}).get("items") or []:
        body = item.get("body")
        raw = body.encode() if isinstance(body, str) else json.dumps(body).encode()
        headers = {k.lower(): v for k, v in (item.get("headers") or {}).items()}
        try:
            status, reply = await r.billing.handle_webhook(raw, headers.get("creem-signature"))
        except Exception:
            logger.exception("CREEM event failed")
            status, reply = 500, {"error": "processing failed"}
        await r.creem.request("POST", f"/v1/webhooks/{hook_id}/events/{item['id']}/ack",
                              json_body={"status_code": status, "response_body": json.dumps(reply)[:10000]})
        n += 1
    return n
