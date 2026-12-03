"""The web app's watch contract (packages/shared/src/watch.ts), served by the engine.

Misha's React app calls these endpoints (from Vercel, cross-origin, when VITE_WATCH_API points here). This module only
translates: companies, events, coverage, receipts and the demo shop come from the engine's own tables and logic.
Users are the anonymous browser ids the web app sends as `x-user-id` (or `?uid=` for SSE).
"""

from __future__ import annotations

import json
import secrets
import time
from datetime import UTC, datetime

from flask import Blueprint, Response, abort, jsonify, make_response, request, stream_with_context

from .billing import BillingError, WEB_PRODUCTS
from .db import now_iso
from .runtime import rt

contract_bp = Blueprint("watch_contract", __name__)

try:
    from changedetectionio.flask_app import csrf

    csrf.exempt(contract_bp)
except Exception:  # pragma: no cover
    pass

FREE_DEMO_CREDITS = 3  # every new browser gets 3 receipt credits to try the flow
FREE_REPORT_CREDITS = 3  # and 3 deck checks, kept apart so receipt packs never buy deck checks

SIGNAL = {"pricing": "pricing", "homepage": "positioning", "customers": "customers", "linkedin": "team", "news": "promises",
          "promises": "promises"}
CATEGORY = {
    "price_increase": "price_up", "free_plan_now_paid": "price_up", "price_decrease": "price_down", "plan_now_free": "price_down",
    "plan_removed": "plan_removed", "price_hidden": "price_not_shown", "free_tier_removed": "free_tier_removed",
    "plan_added": "plan_added", "free_tier_added": "plan_added", "price_published": "plan_added",
    "customer_removed": "customer_removed", "customer_added": "customer_added",
    "repositioned": "repositioned", "positioning_churn": "repositioned",
    "headcount_down": "headcount_down", "headcount_up": "headcount_up",
    "promise_kept": "promise_kept", "promise_missed": "promise_missed", "promise_dropped": "promise_dropped",
    "promise_overdue": "promise_overdue", "promise_unrealistic": "promise_unrealistic",
    "price_pledge_breached": "price_pledge_breached", "employee_misrepresented": "employee_misrepresented",
    "partner_disappeared": "partner_disappeared",
}  # everything else (renames, billing changes, list shrank, prices not shown) is 'unclear'
MAJOR = {"price_pledge_breached", "promise_missed", "promise_unrealistic", "employee_misrepresented", "partner_disappeared"}
DEMO_ID = "northpole"
DEMO_PLANS = [{"name": "Reindeer day pass", "price": "€49"}, {"name": "Sleigh weekend", "price": "€199"}]


# ---- helpers ------------------------------------------------------------------------------------------

@contract_bp.after_request
def cors(resp):
    origins = [o.strip() for o in (rt().s.web_origins or "*").split(",")]
    origin = request.headers.get("Origin", "")
    resp.headers["Access-Control-Allow-Origin"] = origin if origin and (origin in origins or "*" in origins) else origins[0]
    resp.headers["Vary"] = "Origin"
    resp.headers["Access-Control-Allow-Headers"] = "content-type, x-user-id"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, OPTIONS"
    return resp


@contract_bp.before_request
def preflight():
    if request.method == "OPTIONS":
        return Response(status=204)
    return None


def uid() -> str:
    u = (request.headers.get("x-user-id") or request.args.get("uid") or "").strip()[:80]
    if not u:  # no shared fallback account: it would pool everyone's credits and plan
        abort(make_response(jsonify({"error": "no_user", "message": "Send the browser id as x-user-id."}), 400))
    with rt().db.tx() as conn:
        new = conn.execute("INSERT OR IGNORE INTO web_users (uid, credits, report_credits, created_at) VALUES (?, ?, ?, ?)",
                           (u, FREE_DEMO_CREDITS, FREE_REPORT_CREDITS, now_iso())).rowcount
        if new:  # like the mock's DEFAULT_WATCHED: a new browser starts with the companies already on the list
            for r in conn.execute("SELECT id FROM companies WHERE id != ? AND id NOT IN (SELECT company_id FROM scans WHERE company_id IS NOT NULL) ORDER BY name", (DEMO_ID,)).fetchall():
                conn.execute("INSERT OR IGNORE INTO web_watch (uid, company_id, added_at) VALUES (?, ?, ?)", (u, r["id"], now_iso()))
    return u


def has_plan(u: str) -> bool:
    """The watchlist is on while the subscription that bought it runs. Rows without a customer were granted by hand."""
    return rt().db.one(
        "SELECT 1 FROM web_users w LEFT JOIN entitlements e ON e.customer_id = w.plan_customer_id "
        "WHERE w.uid = ? AND w.watchlist = 1 AND (w.plan_customer_id IS NULL OR e.watchlist_until > ?)",
        (u, now_iso())) is not None


def watchlist_full(u: str) -> bool:
    n = rt().db.one("SELECT COUNT(*) n FROM web_watch WHERE uid = ? AND own = 1", (u,))["n"]
    return n >= rt().s.watchlist_limit


def _full_reply():
    return jsonify({"error": "watchlist_full", "message": f"Your watchlist already has {rt().s.watchlist_limit} companies."}), 409


def _view(company_id: str) -> dict:
    from .pipeline import company_view

    s = rt().s
    return company_view(rt().db, company_id, history_start=s.backfill_from, window_days=s.naughty_window_days,
                        min_coverage=s.min_coverage)


def _money(f: dict | None) -> str:
    from .signals import _money as m

    return m(f) if f else "—"


def _short(kind: str, f: dict | None) -> str:
    if not f:
        return "—"
    if kind == "pricing":
        return f"{f.get('name')} {_money(f)}".strip()
    if kind == "linkedin":
        return f"{f.get('value'):,} employees" if f.get("value") is not None else (f.get("text") or "—")
    if kind == "promises":
        return f.get("name") or f.get("quote") or "—"
    return f.get("text") or f.get("name") or f.get("quote") or "—"


def _snap(sid):
    return rt().db.one("SELECT acquired_at, source, sha256, url FROM snapshots WHERE id = ?", (sid,)) if sid else None


def to_event(e: dict, company: dict, page_url: str) -> dict:
    category = CATEGORY.get(e["event_type"], "unclear")
    b, a = _snap(e.get("before_snapshot_id")), _snap(e.get("after_snapshot_id"))
    before, after = e.get("before"), e.get("after")
    kind = e["kind"]
    signal = {"price_pledge_breached": "pricing", "employee_misrepresented": "team",
              "partner_disappeared": "customers"}.get(category, SIGNAL.get(kind, "pricing"))
    if kind == "promises":
        before_txt = (before or {}).get("name", "—")
        after_txt = {"promise_kept": "Kept", "promise_missed": "Material underdelivery", "promise_dropped": "No verified outcome",
                     "promise_overdue": "Outcome unverified", "promise_unrealistic": "Feasibility contradicted",
                     "price_pledge_breached": "Price guarantee breached", "employee_misrepresented": "Disclosure contradicted",
                     "partner_disappeared": "Material partnership change verified"}.get(e["event_type"], "—")
    elif e["event_type"] == "customer_list_shrank":
        before_txt, after_txt = "Customer list", e["reason"]
    else:
        before_txt, after_txt = _short(kind, before), _short(kind, after)
    if before_txt == "—" and after_txt == "—":
        after_txt = e["reason"]  # changes without a single before/after fact (e.g. every price gone at once)
    return {
        "id": str(e["id"]), "companyId": company["id"], "companyName": company["name"],
        "signal": signal, "category": category, "major": category in MAJOR and e["label"] == "naughty",
        "before": before_txt, "after": after_txt,
        "beforeQuote": (before or {}).get("quote", ""), "afterQuote": (after or {}).get("quote", ""),
        "beforeCapturedAt": (b["acquired_at"] if b else (before or {}).get("first_seen") or e["occurred_at"]),
        "afterCapturedAt": (a["acquired_at"] if a else (after or {}).get("date") or e["occurred_at"]),
        "source": "time_machine" if (a or b) and (a or b)["source"] == "time_machine" else "watch",
        "url": (after or {}).get("url") or page_url,
        "reason": e["reason"], "label": e["label"], "provisional": bool(e.get("provisional")),
    }


def to_company(view: dict) -> dict:
    c, v = view["company"], view["verdict"]
    pages = view["pages"]
    page_url = {p["id"]: p["url"] for p in pages}
    events = [to_event(e, c, page_url.get(e["page_id"], "")) for e in view["events"]]
    pending = [p for p in pages if not p["backfilled_at"]]
    if pending and pages:
        status = {"kind": "backfilling", "progress": round(1 - len(pending) / len(pages), 2)}
    elif v["status"] == "naughty":
        last = next((ev for e, ev in zip(view["events"], events, strict=True)
                     if ev["major"] and not ev["provisional"] and e["occurred_at"] == v["last_naughty_at"]), None)
        status = {"kind": "naughty", "on": (v["last_naughty_at"] or now_iso())[:10], "category": last["category"] if last else "unclear"}
    elif v["status"] == "nice":
        since = (v["last_naughty_at"] or c["created_at"] or rt().s.backfill_from)[:10]
        status = {"kind": "nice", "since": min(since, rt().s.backfill_from[:10]) if not v["last_naughty_at"] else since}
    else:
        status = {"kind": "unclear", "on": datetime.now(UTC).date().isoformat()}  # rendered "Check it Twice"
    s = rt().s
    from .verdict import _parse, month_keys

    wanted = month_keys(_parse(s.backfill_from), datetime.now(UTC))
    have, ev_months = set(), {e["afterCapturedAt"][:7] for e in events}
    for p in pages:
        if p["kind"] in ("pricing", "homepage", "customers", "linkedin"):
            for r in rt().db.all("SELECT acquired_at FROM snapshots WHERE url = ? AND status = 'ok'", (p["url"],)):
                have.add(r["acquired_at"][:7])
    months = [{"month": m, "captured": m in have, "event": m in ev_months} for m in wanted]
    return {
        "id": c["id"], "name": c["name"], "domain": c.get("domain") or (pages[0]["url"].split("/")[2] if pages else ""),
        "status": status, "verdict": {"status": v["status"], "reason": v["reason"], "coverage": round(v["coverage"], 3)},
        "watchingSince": (c["created_at"] or now_iso())[:10],
        "tracked": [{"signal": SIGNAL[p["kind"]], "url": p["url"]} for p in pages if p["kind"] in SIGNAL],
        "coverage": {"requested": len(months), "captured": sum(m["captured"] for m in months), "months": months},
        "latest": events[0] if events else None,
        # The engine reads 24 months of history, so that is the default look-back.
        "settings": json.loads(rt().db.get_setting(f"websettings:{c['id']}") or "null")
                    or {"frequency": "weekly", "range": 24, "granularity": "all"},
        "facts": _facts(view),
        "promises": [{"what": p["what"], "quote": p["quote"], "madeOn": p["first_seen"][:10], "deadline": p["deadline"],
                      "deadlineText": p["deadline_text"], "status": p["status"], "evidence": p["evidence"]} for p in view["promises"]],
    }, events


def _facts(view: dict) -> dict:
    out: dict = {}
    db = rt().db
    from .facts import EXTRACTOR_VERSION

    for p in view["pages"]:
        snap = db.one("SELECT sha256 FROM snapshots WHERE url = ? AND status = 'ok' ORDER BY acquired_at DESC LIMIT 1", (p["url"],))
        if not snap:
            continue
        row = db.one("SELECT facts_json FROM extractions WHERE sha256 = ? AND kind = ? AND version = ?",
                     (snap["sha256"], p["kind"], EXTRACTOR_VERSION))
        facts = json.loads(row["facts_json"]) if row else []
        if p["kind"] == "pricing" and facts:
            out["pricing"] = [{"name": f["name"], "price": _money(f)} for f in facts]
        elif p["kind"] == "homepage" and facts:
            out["positioning"] = facts[0].get("text")
        elif p["kind"] == "customers" and facts:
            out["customers"] = [f["name"] for f in facts]
        elif p["kind"] == "linkedin":
            emp = next((f for f in facts if f["key"] == "employees"), None)
            if emp:
                out["employees"] = emp["value"]
    return out


def _company_ids() -> list[str]:
    return [r["id"] for r in rt().db.all("SELECT id FROM companies ORDER BY name COLLATE NOCASE")]


def _list(list_id: str, u: str) -> dict | None:
    ids = _company_ids()
    lists = {
        "room": {"id": "room", "name": "In the room", "kind": "room", "companyIds": [i for i in ids if i != DEMO_ID]},
        "mine": {"id": "mine", "name": "Watchlist", "kind": "mine", "paid": True,
                 "companyIds": [r["company_id"] for r in rt().db.all("SELECT company_id FROM web_watch WHERE uid = ? ORDER BY added_at", (u,))]},
        "northpole": {"id": "northpole", "name": "North Pole", "kind": "northpole", "companyIds": [DEMO_ID] if DEMO_ID in ids else []},
        "regulation": {"id": "regulation", "name": "Regulation watch", "kind": "regulation", "locked": True, "companyIds": []},
    }
    return lists.get(list_id) if list_id else lists


# ---- endpoints ----------------------------------------------------------------------------------------

@contract_bp.get("/api/lists")
def lists():
    return jsonify(list(_list("", uid()).values()))


@contract_bp.get("/api/lists/<list_id>")
def one_list(list_id):
    lst = _list(list_id, uid())
    if lst is None:
        return jsonify({"error": "not_found"}), 404
    companies = []
    for cid in lst["companyIds"]:
        try:
            companies.append(to_company(_view(cid))[0])
        except KeyError:
            continue
    return jsonify({"list": lst, "companies": companies})


@contract_bp.get("/api/companies/<company_id>")
def company(company_id):
    try:
        c, events = to_company(_view(company_id))
    except KeyError:
        return jsonify({"error": "not_found"}), 404
    return jsonify({"company": c, "events": events})


@contract_bp.put("/api/companies/<company_id>/settings")
def settings(company_id):
    body = request.get_json(silent=True) or {}
    clean = {k: body[k] for k in ("frequency", "range", "granularity") if k in body}
    rt().db.set_setting(f"websettings:{company_id}", json.dumps(clean))
    try:
        return jsonify({"company": to_company(_view(company_id))[0]})
    except KeyError:
        return jsonify({"error": "not_found"}), 404


@contract_bp.get("/api/changes")
def changes():
    u = uid()
    ids = _list(request.args.get("list"), u)["companyIds"] if request.args.get("list") else _company_ids()
    out = []
    for cid in ids or []:
        try:
            out += to_company(_view(cid))[1]
        except KeyError:
            continue
    if request.args.get("major"):
        out = [e for e in out if e["major"]]
    if request.args.get("signal"):
        out = [e for e in out if e["signal"] == request.args["signal"]]
    out.sort(key=lambda e: e["afterCapturedAt"], reverse=True)
    return jsonify(out[:300])


@contract_bp.get("/api/changes/events")
def changes_stream():
    uid()

    @stream_with_context
    def gen():
        db = rt().db
        last_id = (db.one("SELECT MAX(id) m FROM events")["m"] or 0)
        statuses: dict[str, str] = {}
        last_ping = 0.0
        for _ in range(60 * 60 // 3):  # an hour per connection; the client reconnects
            for row in db.all("SELECT * FROM events WHERE id > ? ORDER BY id", (last_id,)):
                last_id = row["id"]
                try:
                    c, events = to_company(_view(row["company_id"]))
                except KeyError:
                    continue
                ev = next((e for e in events if e["id"] == str(row["id"])), None)
                if ev:
                    yield f"data: {json.dumps({'type': 'event', 'event': ev})}\n\n"
            for cid in _company_ids():
                try:
                    c = to_company(_view(cid))[0]
                except KeyError:
                    continue
                sig = json.dumps(c["status"], sort_keys=True)
                if statuses.get(cid) not in (None, sig):
                    yield f"data: {json.dumps({'type': 'company', 'company': c})}\n\n"
                statuses[cid] = sig
            if time.monotonic() - last_ping > 15:
                yield f"data: {json.dumps({'type': 'ping'})}\n\n"
                last_ping = time.monotonic()
            time.sleep(3)

    return Response(gen(), mimetype="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@contract_bp.get("/api/me")
def me():
    u = uid()
    row = rt().db.one("SELECT credits, report_credits, live_credits FROM web_users WHERE uid = ?", (u,))
    add = rt().db.one("SELECT order_id, query, status, company_id, message FROM pending_adds WHERE uid = ? "
                      "ORDER BY created_at DESC, rowid DESC LIMIT 1", (u,))
    return jsonify({"credits": row["report_credits"], "receiptCredits": row["credits"], "watchlist": has_plan(u),
                    "liveCredits": row["live_credits"],
                    "pendingAdd": {"orderId": add["order_id"], "query": add["query"], "status": add["status"], "companyId": add["company_id"],
                                   "message": add["message"]} if add else None})


@contract_bp.post("/api/receipts")
def receipt_for_event():
    from .receipts import canonical

    u = uid()
    event_id = str((request.get_json(silent=True) or {}).get("eventId") or "")
    db = rt().db
    prior = db.one("SELECT body_json FROM web_receipts WHERE uid = ? AND event_id = ?", (u, event_id))
    if prior:
        return jsonify(json.loads(prior["body_json"]))  # bought before: never charged twice
    row = db.one("SELECT * FROM events WHERE id = ?", (event_id,)) if event_id.isdigit() else None
    if row is None:
        return jsonify({"error": "not_found"}), 404
    b, a = _snap(row["before_snapshot_id"]), _snap(row["after_snapshot_id"])
    if not (a or b):
        return jsonify({"error": "no_snapshot", "refunded": True}), 404  # checked before any charge
    with db.tx() as conn:
        prior = conn.execute("SELECT body_json FROM web_receipts WHERE uid = ? AND event_id = ?", (u, event_id)).fetchone()
        if prior:
            return jsonify(json.loads(prior["body_json"]))
        cur = conn.execute("UPDATE web_users SET credits = credits - 1 WHERE uid = ? AND credits > 0", (u,))
        if cur.rowcount == 0:
            return jsonify({"error": "no_credits"}), 402
        company = dict(conn.execute("SELECT * FROM companies WHERE id = ?", (row["company_id"],)).fetchone())
        page = conn.execute("SELECT url FROM pages WHERE id = ?", (row["page_id"],)).fetchone()
        ev = to_event({**dict(row), "before": json.loads(row["before_json"]) if row["before_json"] else None,
                       "after": json.loads(row["after_json"]) if row["after_json"] else None}, company, page["url"] if page else "")
        body = {"id": "rcpt_" + secrets.token_hex(12), "eventId": event_id, "url": ev["url"],
                "capturedBefore": b["acquired_at"] if b else "", "capturedAfter": a["acquired_at"] if a else "",
                "hashBefore": b["sha256"] if b else "", "hashAfter": a["sha256"] if a else "",
                "category": ev["category"], "oldValue": ev["before"], "newValue": ev["after"], "source": ev["source"],
                "beforeQuote": ev["beforeQuote"], "afterQuote": ev["afterQuote"], "issuedAt": now_iso()}
        sig = rt().signer.sign(body)
        body = {**body, "signature": sig, "algorithm": "ed25519", "publicKey": rt().signer.public_key_b64,
                "verifyUrl": f"{rt().s.public_base_url}/api/engine/receipts/verify"}
        conn.execute("INSERT INTO web_receipts (id, uid, event_id, body_json, created_at) VALUES (?, ?, ?, ?, ?)",
                     (body["id"], u, event_id, json.dumps(body), now_iso()))
        conn.execute("INSERT INTO receipts (id, body_json, signature, created_at) VALUES (?, ?, ?, ?)",
                     (body["id"], canonical({k: v for k, v in body.items() if k not in ("signature", "algorithm", "publicKey", "verifyUrl")}).decode(),
                      sig, now_iso()))
    return jsonify(body)


@contract_bp.get("/api/receipts/<receipt_id>")
def get_receipt(receipt_id):
    row = rt().db.one("SELECT body_json FROM web_receipts WHERE id = ?", (receipt_id,))
    return (jsonify(json.loads(row["body_json"])), 200) if row else (jsonify({"error": "not_found"}), 404)


@contract_bp.post("/api/watchlist")
def add_to_watchlist():
    """Watch a company by URL or name: the engine finds its pages, backfills its history and checks its promises."""
    u = uid()
    if not has_plan(u):
        return jsonify({"error": "no_plan"}), 402
    body = request.get_json(silent=True) or {}
    raw = str(body.get("url") or body.get("name") or "").strip()
    if not raw:
        return jsonify({"error": "invalid", "message": "give a company URL or name"}), 400
    if watchlist_full(u):
        return _full_reply()
    from .companies import DailyLimit, ensure_company

    try:
        cid = ensure_company(raw)  # the same path as the deck check on the home page
    except ValueError as e:
        return jsonify({"error": "not_found", "message": str(e)}), 404
    except DailyLimit as e:
        return jsonify({"error": "daily_limit", "message": str(e)}), 429
    except (RuntimeError, TimeoutError):  # search outage or slow discovery: say so, as JSON
        return jsonify({"error": "unavailable", "message": "Finding that company failed for now. Try again in a minute."}), 503
    return track_company(u, cid, body.get("settings"))


def add_own(conn, user: str, company_id: str) -> None:
    conn.execute("INSERT INTO web_watch (uid, company_id, added_at, own) VALUES (?, ?, ?, 1) "
                 "ON CONFLICT(uid, company_id) DO UPDATE SET own = 1", (user, company_id, now_iso()))


def track_company(user: str, company_id: str, settings=None):
    with rt().db.tx() as conn:
        add_own(conn, user, company_id)
    if isinstance(settings, dict) and settings:
        rt().db.set_setting(f"websettings:{company_id}", json.dumps(settings))
    return jsonify({"company": to_company(_view(company_id))[0]})


@contract_bp.post("/api/checkout")
def checkout():
    u = uid()
    body = request.get_json(silent=True) or {}
    product = body.get("product")
    if not isinstance(product, str) or product not in ("receipts", "watchlist", *WEB_PRODUCTS):
        return jsonify({"error": "bad_request"}), 400
    metadata = {"uid": u}
    pending = body.get("pendingAdd")
    if pending is not None:  # a website check that needs the plan: the engine adds it after payment
        from .companies import company_input

        if product != "watchlist" or not isinstance(pending, str):
            return jsonify({"error": "bad_request"}), 400
        try:
            company_input(pending)
        except ValueError as e:
            return jsonify({"error": "bad_request", "message": str(e)}), 400
        if has_plan(u):
            return jsonify({"error": "has_plan", "message": "Your watchlist is already active: add the company there."}), 409
        metadata["pendingAdd"] = pending.strip()
    origin = request.headers.get("Origin", "")
    allowed = {o.strip() for o in rt().s.web_origins.split(",")}
    web_origin = origin if origin in allowed else rt().s.web_base_url
    success = f"{web_origin}/success?product={product}" if web_origin.startswith("https://") else None
    if success and "pendingAdd" in metadata:
        success += "&add=1"  # only this return page waits for the company to be added
    try:
        url = rt().run(rt().billing.create_checkout(product, metadata=metadata, success_url=success), timeout=30)
    except BillingError as e:
        return jsonify({"error": e.code, "message": e.message}), e.status
    return jsonify({"checkoutUrl": url})


def grant_web_purchase(conn, uid_: str, kind: str, units: int, receipts_per_pack: int,
                       customer_id: str | None = None) -> None:
    """Credit the browser in the same transaction that marks its order fulfilled."""
    conn.execute("INSERT OR IGNORE INTO web_users (uid, credits, report_credits, created_at) VALUES (?, ?, ?, ?)",
                 (uid_, FREE_DEMO_CREDITS, FREE_REPORT_CREDITS, now_iso()))
    if kind == "watchlist":
        conn.execute("UPDATE web_users SET watchlist = 1, plan_customer_id = ? WHERE uid = ?", (customer_id, uid_))
    elif kind == "live":
        conn.execute("UPDATE web_users SET live_credits = live_credits + ? WHERE uid = ?", (units, uid_))
    elif kind == "receipts":
        conn.execute("UPDATE web_users SET credits = credits + ? WHERE uid = ?", (units * receipts_per_pack, uid_))
    else:
        conn.execute("UPDATE web_users SET report_credits = report_credits + ? WHERE uid = ?",
                     (units * WEB_PRODUCTS[kind][2], uid_))


# ---- demo shop: a pricing page the engine serves itself, editable on stage -----------------------------

def _demo_plans() -> list[dict]:
    return json.loads(rt().db.get_setting("demo_shop_plans") or json.dumps(DEMO_PLANS))


def _demo_url() -> str:
    return f"{rt().s.public_base_url}/api/demo-shop/page"


@contract_bp.get("/api/demo-shop/page")
def demo_shop_page():
    rows = "".join(f"<li><h3>{p['name']}</h3><p>{p['price']}</p></li>" for p in _demo_plans())
    html = (f"<!doctype html><html><head><title>North Pole Sleigh Rentals: pricing</title></head><body>"
            f"<h1>North Pole Sleigh Rentals</h1><h2>Pricing</h2><ul>{rows}</ul>"
            f"<p>Our own demo shop for Naughty or Nice: we change these prices on stage.</p></body></html>")
    return Response(html, mimetype="text/html")


@contract_bp.get("/api/demo-shop")
def demo_shop():
    return jsonify({"url": _demo_url(), "plans": _demo_plans()})


@contract_bp.post("/api/demo-shop/price")
def demo_price():
    body = request.get_json(silent=True) or {}
    plans = _demo_plans()
    for p in plans:
        if p["name"] == body.get("plan"):
            p["price"] = str(body.get("price") or p["price"])[:40]
    rt().db.set_setting("demo_shop_plans", json.dumps(plans))
    return Response(status=204)


@contract_bp.post("/api/demo-shop/check")
def demo_check():
    from .companies import TooSoon, add_company, check_now

    if not rt().db.one("SELECT 1 FROM companies WHERE id = ?", (DEMO_ID,)):
        add_company("North Pole Sleigh Rentals", {"pricing": _demo_url()}, is_test=True, domain="northpole.demo", company_id=DEMO_ID)
        return Response(status=202)
    try:
        rt().run(check_now(DEMO_ID), timeout=30)
    except TooSoon:
        pass
    return Response(status=202)


# ---- public engine endpoints ----------------------------------------------------------------------------
# changedetection.io's login check exempts only paths under /api/, so everything that must stay reachable without
# the admin password (webhooks from CREEM and Keenable, the agents' receipt API) is also served under /api/engine/.

def _register_public_aliases() -> None:
    from . import web

    for rule, view, methods in (
        ("/api/engine/webhooks/creem", web.creem_webhook, ["POST"]),
        ("/api/engine/webhooks/keenable", web.keenable_webhook, ["POST"]),
        ("/api/engine/me", web.api_me, ["GET"]),
        ("/api/engine/balance", web.api_balance, ["GET"]),
        ("/api/engine/receipts", web.api_receipt, ["POST"]),
        ("/api/engine/receipts/<receipt_id>", web.api_receipt_get, ["GET"]),
        ("/api/engine/receipts/verify", web.api_receipt_verify, ["POST"]),
        ("/api/engine/receipt-key", web.receipt_key, ["GET"]),
        ("/api/engine/companies", web.api_companies, ["GET"]),
        ("/api/engine/companies/<company_id>", web.api_company, ["GET"]),
    ):
        contract_bp.add_url_rule(rule, endpoint="engine_" + view.__name__, view_func=view, methods=methods)


_register_public_aliases()
