"""Pages and API, mounted into changedetection.io at /non (public) and /non/admin (behind its login)."""

from __future__ import annotations

import json
import re

from flask import Blueprint, abort, jsonify, redirect, render_template, request, url_for
from loguru import logger

from .billing import BillingError
from .config import NotConfigured
from .runtime import rt

public_bp = Blueprint("naughty_or_nice", __name__, template_folder="templates", static_folder="static",
                      static_url_path="/static")
admin_bp = Blueprint("naughty_or_nice_admin", __name__, template_folder="templates")

try:  # our POST routes authenticate by API key or signature, or are harmless (buy link, check now)
    from changedetectionio.flask_app import csrf

    csrf.exempt(public_bp)
except Exception:  # pragma: no cover
    pass

def _not_configured(exc):
    logger.warning(f"not configured: {exc}")
    msg = "This server is missing an API key (Keenable, CREEM or Anthropic). Run `non doctor`."
    if request.path.startswith("/non/api") or request.path.startswith("/non/webhooks"):
        return jsonify({"error": "not_configured", "message": msg}), 503
    return render_template("non/message.html", title="Not configured yet", message=msg), 503


def _register_config_errors(bp: Blueprint) -> None:
    from creem import CreemConfigurationError

    bp.register_error_handler(CreemConfigurationError, _not_configured)
    try:
        from anthropic import AuthenticationError

        bp.register_error_handler(AuthenticationError, _not_configured)
    except ImportError:  # pragma: no cover
        pass


_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$")


def _view_kwargs() -> dict:
    s = rt().s
    return {"history_start": s.backfill_from, "window_days": s.naughty_window_days, "min_coverage": s.min_coverage}


def _bearer() -> str | None:
    h = request.headers.get("Authorization", "")
    return h[7:].strip() if h.lower().startswith("bearer ") else request.headers.get("X-API-Key")


def _err(e: BillingError):
    return jsonify({"error": e.code, "message": e.message, "charged": e.charged}), e.status


def _as_of(value: str | None) -> str | None:
    if not value:
        return None
    if not _ISO.match(value):
        raise BillingError(400, "invalid_as_of", "as_of must be an ISO 8601 date or timestamp, e.g. 2026-06-01 or 2026-06-01T00:00:00Z.")
    return value if "T" in value else f"{value}T23:59:59Z"


# ---- the list -------------------------------------------------------------------------------------

@public_bp.get("/")
def the_list():
    from .pipeline import the_list as build

    rows = build(rt().db, **_view_kwargs())
    order = {"naughty": 0, "check_twice": 2, "nice": 1}
    rows.sort(key=lambda v: (order[v["verdict"]["status"]], -v["verdict"]["nice_streak_months"], v["company"]["name"].lower()))
    return render_template("non/list.html", rows=rows)


@public_bp.get("/c/<company_id>")
def company(company_id):
    from .pipeline import company_view

    try:
        view = company_view(rt().db, company_id, **_view_kwargs())
    except KeyError:
        abort(404)
    return render_template("non/company.html", v=view)


@public_bp.post("/c/<company_id>/check")
def check_now(company_id):
    from .companies import check_now as run

    from .companies import TooSoon

    if rt().db.one("SELECT 1 FROM companies WHERE id = ?", (company_id,)) is None:
        abort(404)
    try:
        rt().run(run(company_id), timeout=30)
    except TooSoon as e:
        return render_template("non/message.html", title="Just checked", message=f"This company was checked moments ago. Try again in {e.wait} seconds."), 429
    return redirect(url_for("naughty_or_nice.company", company_id=company_id, checking=1))


@public_bp.get("/c/<company_id>/status.json")
def company_status(company_id):
    from .pipeline import company_view

    try:
        v = company_view(rt().db, company_id, **_view_kwargs())
    except KeyError:
        abort(404)
    newest = v["events"][0] if v["events"] else None
    return jsonify({"verdict": v["verdict"], "newest_event": newest and {k: newest[k] for k in ("id", "reason", "label", "occurred_at")},
                    "snapshots": sum(p["snapshots"] for p in v["pages"])})


@public_bp.get("/snapshots/<int:snapshot_id>")
def snapshot(snapshot_id):
    row = rt().db.one("SELECT id, url, acquired_at, source, title, content, sha256, truncated FROM snapshots WHERE id = ?", (snapshot_id,))
    if row is None:
        abort(404)
    return render_template("non/snapshot.html", s=row)


# ---- shop -----------------------------------------------------------------------------------------

@public_bp.get("/shop")
def shop():
    return render_template("non/shop.html", per_pack=rt().s.receipts_per_pack, watch_limit=rt().s.watchlist_limit)


@public_bp.post("/buy/<kind>")
def buy(kind):
    if kind not in ("receipts", "watchlist"):
        abort(404)
    try:
        return redirect(rt().run(rt().billing.create_checkout(kind), timeout=30), code=303)
    except BillingError as e:
        return render_template("non/message.html", title="Shop not ready", message=e.message), e.status


@public_bp.get("/checkout/return")
def checkout_return():
    checkout_id = request.args.get("checkout_id", "")
    if not re.match(r"^[A-Za-z0-9_\-]{4,100}$", checkout_id):
        return render_template("non/message.html", title="Missing checkout", message="No checkout id was given."), 400
    b = rt().billing
    try:
        granted = rt().run(b.fulfil_checkout(checkout_id), timeout=60)
    except BillingError as e:
        msg = e.message + (" Reload this page in a few seconds." if e.code == "checkout_not_completed" else "")
        return render_template("non/message.html", title="Payment not confirmed yet", message=msg), e.status
    key = b.reveal_key_once(checkout_id)
    balance = None
    row = rt().db.one("SELECT k.* FROM api_keys k JOIN orders o ON o.key_hash = k.key_hash WHERE o.checkout_id = ?", (checkout_id,))
    if row is not None:
        balance = rt().run(b.balance(_keyrow(row)), timeout=30)
    return render_template("non/return.html", key=key, granted=granted, balance=balance)


def _keyrow(row):
    from .billing import KeyRow

    return KeyRow(row["key_hash"], row["creem_customer_id"], row["credits_account_id"], bool(row["is_test"]), row["source"])


@public_bp.post("/account")
def account():
    raw = request.form.get("key", "")
    try:
        key = rt().billing.auth(raw)
        bal = rt().run(rt().billing.balance(key), timeout=30)
    except BillingError as e:
        return render_template("non/message.html", title="Key not recognised", message=e.message), e.status
    return render_template("non/message.html", title="Your receipts", message=f"{bal} receipts left on the key ending …{raw.strip()[-4:]}.")


@public_bp.get("/docs")
def docs():
    return render_template("non/docs.html", base=rt().s.public_base_url, public_key=rt().signer.public_key_b64)


# ---- API ------------------------------------------------------------------------------------------

@public_bp.get("/api/me")
def api_me():
    try:
        key = rt().billing.auth(_bearer())
    except BillingError as e:
        return _err(e)
    return jsonify({"ok": True, "source": key.source, "test": key.is_test})


@public_bp.get("/api/balance")
def api_balance():
    try:
        key = rt().billing.auth(_bearer())
        return jsonify({"balance": rt().run(rt().billing.balance(key), timeout=30), "unit": "receipts"})
    except BillingError as e:
        return _err(e)


@public_bp.post("/api/receipts")
def api_receipt():
    body = request.get_json(silent=True) or {}
    try:
        key = rt().billing.auth(_bearer())
        out = rt().run(rt().billing.request_receipt(
            key, url=str(body.get("url", "")), kind=str(body.get("kind", "pricing")), as_of=_as_of(body.get("as_of")),
            client_idempotency_key=request.headers.get("Idempotency-Key") or body.get("idempotency_key"),
        ), timeout=170)
    except BillingError as e:
        return _err(e)
    return jsonify(out), 200 if out.get("replayed") else 201


@public_bp.get("/api/receipts/<receipt_id>")
def api_receipt_get(receipt_id):
    row = rt().db.one("SELECT * FROM receipts WHERE id = ?", (receipt_id,))
    if row is None:
        abort(404)
    return jsonify({"receipt": json.loads(row["body_json"]), "signature": row["signature"], "algorithm": "ed25519",
                    "public_key": rt().signer.public_key_b64})


@public_bp.post("/api/receipts/verify")
def api_receipt_verify():
    from .receipts import verify_signature

    body = request.get_json(silent=True) or {}
    ok = isinstance(body.get("receipt"), dict) and verify_signature(body["receipt"], str(body.get("signature", "")),
                                                                     rt().signer.public_key_b64)
    return jsonify({"valid": bool(ok)})


@public_bp.get("/receipt-key")
def receipt_key():
    return jsonify({"algorithm": "ed25519", "public_key": rt().signer.public_key_b64})


@public_bp.get("/api/companies")
def api_companies():
    from .pipeline import the_list as build

    return jsonify([{"id": v["company"]["id"], "name": v["company"]["name"], "verdict": v["verdict"]} for v in build(rt().db, **_view_kwargs())])


@public_bp.get("/api/companies/<company_id>")
def api_company(company_id):
    from .pipeline import company_view

    try:
        v = company_view(rt().db, company_id, **_view_kwargs())
    except KeyError:
        abort(404)
    for e in v["events"]:
        e.pop("before_json", None)
        e.pop("after_json", None)
    return jsonify(v)


@public_bp.get("/api/watchlist")
def api_watchlist():
    try:
        key = rt().billing.auth(_bearer())
    except BillingError as e:
        return _err(e)
    b = rt().billing
    return jsonify({"active": b.watchlist_entitled(key), "limit": rt().s.watchlist_limit, "companies": b.watchlist(key)})


@public_bp.post("/api/watchlist")
def api_watchlist_add():
    """Add a company to your watchlist: an existing one by `company_id`, or a new one by `name` and page URLs."""
    from .companies import add_company, slug

    body = request.get_json(silent=True) or {}
    b = rt().billing
    try:
        key = b.auth(_bearer())
        if not b.watchlist_entitled(key):
            raise BillingError(402, "no_watchlist", "This key has no active watchlist subscription.")
        company_id = str(body.get("company_id") or "")
        if company_id:
            if rt().db.one("SELECT 1 FROM companies WHERE id = ?", (company_id,)) is None:
                raise BillingError(404, "unknown_company", "No company with that id.")
        else:
            name = str(body.get("name") or "").strip()
            urls = {k: str(body.get(k) or "").strip() for k in ("pricing", "homepage", "customers")}
            if not name or not any(urls.values()):
                raise BillingError(400, "invalid_company", "Give company_id, or name and at least one page URL.")
            existing = slug(name)
            if rt().db.one("SELECT 1 FROM companies WHERE id = ?", (existing,)):
                company_id = existing
            else:
                if len(b.watchlist(key)) >= rt().s.watchlist_limit:
                    raise BillingError(409, "watchlist_full", f"Your watchlist already has {rt().s.watchlist_limit} companies.")
                try:
                    company_id = add_company(name, urls)
                except ValueError as e:
                    raise BillingError(400, "invalid_company", str(e))
        b.watchlist_add(key, company_id)
    except BillingError as e:
        return _err(e)
    return jsonify({"company_id": company_id, "companies": b.watchlist(key)}), 201


# ---- webhooks -------------------------------------------------------------------------------------

@public_bp.post("/webhooks/creem")
def creem_webhook():
    raw = request.get_data()
    try:
        status, body = rt().run(rt().billing.handle_webhook(raw, request.headers.get("creem-signature")), timeout=14)
    except Exception:
        logger.exception("CREEM webhook failed")
        return jsonify({"error": "processing failed"}), 500
    return jsonify(body), status


@public_bp.post("/webhooks/keenable")
def keenable_webhook():
    from keenable import verify_webhook

    from .companies import on_monitor_change

    raw = request.get_data()
    try:
        meta = json.loads(raw).get("metadata") or {}
        page_id = int(meta.get("page_id", "0"))
    except (ValueError, AttributeError):
        return jsonify({"error": "bad body"}), 400
    page = rt().db.one("SELECT * FROM pages WHERE id = ?", (page_id,))
    if page is None or not page["monitor_secret"]:
        return jsonify({"error": "unknown monitor"}), 404
    try:
        event = verify_webhook(raw, dict(request.headers), page["monitor_secret"])
    except Exception:
        return jsonify({"error": "bad signature"}), 401
    if rt().db.seen_webhook("keenable", event.id, event.type):
        return jsonify({"ok": True, "duplicate": True})
    if event.type == "monitor.page.changed":
        rt().submit(on_monitor_change(page_id))
    return jsonify({"ok": True})


@public_bp.post("/admin-api/companies")
def admin_api_add_company():
    """Add a company from scripts (`non seed`). Authenticated with changedetection.io's own API token."""
    import hmac

    from .companies import add_company as create

    settings = (rt().datastore.data.get("settings") or {}).get("application") or {}
    token = settings.get("api_access_token") or ""
    given = request.headers.get("x-api-key", "")
    if not token or not hmac.compare_digest(token, given):
        return jsonify({"error": "unauthorized"}), 401
    from .companies import add_company_by_name

    body = request.get_json(silent=True) or {}
    name = str(body.get("name") or "").strip()
    urls = {k: str(body.get(k) or "").strip() for k in ("pricing", "homepage", "customers", "linkedin", "news")}
    if not name:
        return jsonify({"error": "invalid_company", "message": "give a name (page URLs are optional)"}), 400
    try:
        if any(urls.values()):
            cid, found = create(name, urls, is_test=bool(body.get("is_test"))), None
        else:
            cid, found = add_company_by_name(name)  # find the website, pages and LinkedIn from the name
    except ValueError as e:
        return jsonify({"error": "invalid_company", "message": str(e)}), 409
    return jsonify({"company_id": cid, "discovered": found}), 201


# ---- admin (behind changedetection.io's own login, when a password is set) ------------------------

@admin_bp.route("/add", methods=["GET", "POST"])
def add_company():
    from .companies import add_company as create

    from .companies import add_company_by_name

    error = None
    if request.method == "POST":
        name = request.form.get("name", "").strip()
        urls = {k: request.form.get(k, "").strip() for k in ("pricing", "homepage", "customers", "linkedin")}
        if not name:
            error = "Give the company's name."
        else:
            try:
                if any(urls.values()):
                    cid = create(name, urls, is_test=bool(request.form.get("is_test")))
                else:
                    cid, _ = add_company_by_name(name)
                return redirect(url_for("naughty_or_nice.company", company_id=cid))
            except ValueError as e:
                error = str(e)
    return render_template("non/add.html", error=error)


_register_config_errors(public_bp)
_register_config_errors(admin_bp)
public_bp.register_error_handler(NotConfigured, _not_configured)
admin_bp.register_error_handler(NotConfigured, _not_configured)
