"""`non` command: doctor, setup-creem, seed, serve."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import urllib.parse
import urllib.error
import urllib.request

from .config import ROOT, get_settings


def _ok(msg: str) -> None:
    print(f"  ok    {msg}")


def _bad(msg: str) -> None:
    print(f"  FAIL  {msg}")


async def doctor() -> int:
    """Checks every key and service the app needs, without spending money."""
    s = get_settings()
    failures = 0
    print("Keenable")
    if not s.keenable_api_key:
        _bad("KEENABLE_API_KEY is not set"); failures += 1
    else:
        from .timemachine import FeatureNotEnabled, TimeMachine

        tm = TimeMachine(s.keenable_api_key, s.keenable_base_url)
        try:
            v = await tm.versions("https://keenable.ai/", collapse="month", limit=3)
            _ok(f"Time Machine is on ({len(v)} monthly captures of keenable.ai listed; listing is free)")
        except FeatureNotEnabled as e:
            _bad(f"Time Machine is not enabled for this organisation. Send request_id {e.request_id} to Keenable"); failures += 1
        except Exception as e:
            _bad(f"Time Machine: {e}"); failures += 1
        finally:
            await tm.aclose()
    print("CREEM")
    if not s.creem_api_key:
        _bad("CREEM_API_KEY is not set"); failures += 1
    else:
        from creem import AsyncCreem

        c = AsyncCreem(api_key=s.creem_api_key, base_url=s.creem_base_url)
        try:
            await c.products.search(page_size=1)
            _ok(f"API key works ({'test mode' if 'test' in s.creem_base_url else 'LIVE mode'})")
            await c.credits.list_accounts(limit=1)
            _ok("customer credits API reachable")
        except Exception as e:
            _bad(f"CREEM: {e}"); failures += 1
        finally:
            await c.aclose()
    print("Claude (Elfred)")
    try:
        from .elfred import make_client

        m = await make_client(max_retries=1).models.retrieve(s.anthropic_model)
        _ok(f"model {m.id} available")
    except Exception as e:
        hint = ""
        if "anthropic-workspace-id" in str(e):
            hint = " -> set ANTHROPIC_WORKSPACE_ID in .env (Console: Settings > Workspaces), or use a workspace key"
        _bad(f"Anthropic: {str(e)[:200]}{hint}"); failures += 1
    print("Public URL")
    if s.public_base_url.startswith("https://"):
        _ok(f"{s.public_base_url}: webhooks can be delivered")
    else:
        print(f"  note  {s.public_base_url} is not public https: Keenable monitors are polled and CREEM events drained "
              "from a CLI-mode webhook instead (run setup-creem)")
    print("\nAll checks passed." if not failures else f"\n{failures} check(s) failed.")
    return 1 if failures else 0


async def setup_creem() -> int:
    from creem import AsyncCreem

    from .billing import Billing
    from .db import Database
    from .receipts import Signer

    s = get_settings()
    db = Database(s.db_path)
    c = AsyncCreem(api_key=s.creem_api_key, base_url=s.creem_base_url)
    b = Billing(db, c, None, None, Signer(s.signing_key_path), s)  # products only: no TM or extractor needed
    products = await b.ensure_products()
    for k, v in products.items():
        print(f"product {k}: {v}")
    if not (s.creem_cli_webhook_id or db.get_setting("creem_cli_webhook_id")):
        events = ["checkout.completed", "subscription.active", "subscription.paid", "subscription.canceled",
                  "subscription.expired", "marketplace.grant.requested"]
        if s.public_base_url.startswith("https://"):
            hook = await c.request("POST", "/v1/webhooks", json_body={"url": f"{s.public_base_url}/api/engine/webhooks/creem",
                                                                      "name": "naughty-or-nice", "events": events})
            print(f"webhook (http) {hook['id']} -> {hook.get('url')}")
        else:
            hook = await c.request("POST", "/v1/webhooks", json_body={"delivery_mode": "cli", "name": "naughty-or-nice (cli)",
                                                                      "events": events})
            db.set_setting("creem_cli_webhook_id", hook["id"])
            print(f"webhook (cli, drained by the poller) {hook['id']}")
        if hook.get("secret"):
            db.set_setting("creem_webhook_secret", hook["secret"])
            print("webhook secret stored")
    await c.aclose()
    return 0


def seed(path: str, base: str, datastore: str) -> int:
    """Adds the companies in a JSON file through the running server, authenticated with its API token."""
    settings = json.loads(open(os.path.join(datastore, "changedetection.json"), encoding="utf-8").read())
    token = (settings.get("settings") or {}).get("application", {}).get("api_access_token")
    if not token:
        print("No API token in the datastore: start the server once first (`non serve`).")
        return 1
    failures = 0
    for r in json.loads(open(path, encoding="utf-8").read()):
        req = urllib.request.Request(f"{base}/non/admin-api/companies", data=json.dumps(r).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "x-api-key": token})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                print(f"{r['name']}: added ({json.loads(resp.read())['company_id']})")
        except urllib.error.HTTPError as e:
            print(f"{r['name']}: {e.code} {e.read().decode()[:200]}")
            failures += e.code != 409  # already on the list is fine
    return 1 if failures else 0


def add(name: str, base: str, datastore: str) -> int:
    """Adds one company by name: the server finds its website, pages and LinkedIn."""
    settings = json.loads(open(os.path.join(datastore, "changedetection.json"), encoding="utf-8").read())
    token = (settings.get("settings") or {}).get("application", {}).get("api_access_token")
    req = urllib.request.Request(f"{base}/non/admin-api/companies", data=json.dumps({"name": name}).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "x-api-key": token or ""})
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            out = json.loads(resp.read())
    except urllib.error.HTTPError as e:
        print(f"{name}: {e.code} {e.read().decode()[:300]}")
        return 1
    d = out.get("discovered") or {}
    print(f"{name}: added as {out['company_id']} ({d.get('domain')})")
    for k, v in (d.get("pages") or {}).items():
        print(f"  {k:9s} {v}")
    if d.get("linkedin_evidence"):
        print(f"  LinkedIn accepted: {d['linkedin_evidence']}")
    for n in d.get("notes") or []:
        print(f"  note: {n}")
    print(f"  {base}/non/c/{out['company_id']}  (history backfill and promise checks run in the background)")
    return 0


def serve(port: int, datastore: str) -> int:
    os.makedirs(datastore, exist_ok=True)
    if not os.path.exists(os.path.join(datastore, "changedetection.json")):
        # First run: create the datastore ourselves, without changedetection.io's example watches.
        from changedetectionio import store

        ds = store.ChangeDetectionStore(datastore_path=datastore, include_default_watches=False)
        ds.stop_thread = True
    exe = os.path.join(os.path.dirname(sys.executable), "changedetection.io")
    os.execv(exe, [exe, "-d", datastore, "-p", str(port)])


def main() -> None:
    p = argparse.ArgumentParser(prog="non")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("doctor", help="check keys and services (spends nothing)")
    sub.add_parser("setup-creem", help="create the CREEM products and webhook endpoint")
    sp = sub.add_parser("seed", help="put the companies in a JSON file on the list (server must be running)")
    sp.add_argument("file")
    sp.add_argument("--base", default="http://localhost:5055")
    sp.add_argument("--datastore", default=str(ROOT / "data" / "datastore"))
    ad = sub.add_parser("add", help="put one company on the list by name (server must be running)")
    ad.add_argument("name")
    ad.add_argument("--base", default="http://localhost:5055")
    ad.add_argument("--datastore", default=str(ROOT / "data" / "datastore"))
    sv = sub.add_parser("serve", help="start changedetection.io with the plugin")
    sv.add_argument("--port", type=int, default=5055)
    sv.add_argument("--datastore", default=str(ROOT / "data" / "datastore"))
    a = p.parse_args()
    if a.cmd == "doctor":
        sys.exit(asyncio.run(doctor()))
    if a.cmd == "setup-creem":
        sys.exit(asyncio.run(setup_creem()))
    if a.cmd == "seed":
        sys.exit(seed(a.file, a.base, a.datastore))
    if a.cmd == "add":
        sys.exit(add(a.name, a.base, a.datastore))
    if a.cmd == "serve":
        serve(a.port, a.datastore)
