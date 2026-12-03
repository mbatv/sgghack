"""End to end inside the real changedetection.io app, with Keenable, CREEM and Claude faked at their edges."""

import base64
import hashlib
import hmac
import json
import os
import re
import time
from types import SimpleNamespace

import pytest

from naughty_or_nice.config import Settings
from naughty_or_nice import runtime as runtime_mod
from naughty_or_nice.receipts import verify_signature

from .fakes import FakeCreem, FakeExtractor, FakeTM

URL = "https://acme.test/pricing"
SECRET = "whsec_creem_test"
MONITOR_SECRET = "whsec_" + base64.b64encode(b"keenable-monitor-secret").decode()


def page(text):
    return SimpleNamespace(content=text, title="Pricing", truncated=False, error=None)


class FakeMonitors:
    def __init__(self):
        self.triggered = []

    async def create(self, **kw):
        return SimpleNamespace(id="mon_1", webhook=SimpleNamespace(secret=MONITOR_SECRET) if kw.get("webhook") else None)

    async def trigger(self, monitor_id):
        self.triggered.append(monitor_id)

    async def runs(self, monitor_id, limit=5):
        return SimpleNamespace(data=[])


class FakeKeenable:
    def __init__(self):
        self.live = "# Pricing\n\nStarter: Free\n\nPro: €59 / month\n"
        self.monitors = FakeMonitors()
        self.reads = 0

    async def fetch(self, url, **kw):
        self.reads += 1
        return SimpleNamespace(results=[page(self.live)])


def history():
    caps = []
    for month in range(1, 13):
        price = 49 if month < 3 else 59  # a price rise in March 2025, long before "now"
        caps.append((f"2025-{month:02d}-15T00:00:00Z", f"# Pricing\n\nStarter: Free\n\nPro: €{price} / month\n"))
    for month in range(1, 12):
        caps.append((f"2026-{month:02d}-15T00:00:00Z", "# Pricing\n\nStarter: Free\n\nPro: €59 / month\n"))
    return caps


def wait_for(pred, timeout=40.0, step=0.25):
    end = time.time() + timeout
    while time.time() < end:
        v = pred()
        if v:
            return v
        time.sleep(step)
    raise AssertionError("timed out")


@pytest.fixture(scope="module")
def stack(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("e2e")
    os.environ["MINIMUM_SECONDS_RECHECK_TIME"] = "0"
    s = Settings(db_path=tmp / "non.db", signing_key_path=tmp / "k.pem", creem_webhook_secret=SECRET,
                 public_base_url="https://non.test", backfill_from="2025-01-01T00:00:00Z",
                 keenable_api_key="k_test", creem_api_key="creem_test_x")
    r = runtime_mod.Runtime(s)
    runtime_mod._runtime = r
    fakes = SimpleNamespace(tm=FakeTM({URL: history()}), creem=FakeCreem(), extractor=FakeExtractor(), keenable=FakeKeenable())
    r.__dict__.update(tm=fakes.tm, creem=fakes.creem, extractor=fakes.extractor)
    r._keenable_override = fakes.keenable

    from changedetectionio import store
    from changedetectionio.flask_app import changedetection_app

    datastore = store.ChangeDetectionStore(datastore_path=str(tmp / "ds"), include_default_watches=False)
    app = changedetection_app({"datastore_path": str(tmp / "ds"), "disable_checkver": True}, datastore)
    app.config["WTF_CSRF_ENABLED"] = False
    from changedetectionio import worker_pool
    from changedetectionio.flask_app import notification_q, update_q

    if worker_pool.get_worker_count() == 0:
        worker_pool.adjust_async_worker_count(2, update_q=update_q, notification_q=notification_q, app=app, datastore=datastore)
    yield SimpleNamespace(app=app, client=app.test_client(), r=r, f=fakes, ds=datastore)
    datastore.stop_thread = True
    app.config.exit.set()
    worker_pool.shutdown_workers()


def test_empty_list_and_static_pages(stack):
    c = stack.client
    for path in ("/non/", "/non/shop", "/non/docs", "/non/admin/add", "/non/receipt-key", "/non/api/companies"):
        assert c.get(path).status_code == 200, path
    assert c.get("/non/c/nobody").status_code == 404
    assert c.get("/non/api/me").status_code == 401


def test_add_company_backfills_into_watch_history(stack):
    c, r = stack.client, stack.r
    resp = c.post("/non/admin/add", data={"name": "Acme", "pricing": URL})
    assert resp.status_code == 302
    page_row = wait_for(lambda: r.db.one("SELECT * FROM pages WHERE company_id = 'acme' AND backfilled_at IS NOT NULL"))
    watch = stack.ds.data["watching"][page_row["watch_uuid"]]
    assert watch.history_n >= len(history())  # the past is in changedetection.io's own history (and diff pages)
    assert watch.get("fetch_backend") == "html_keenable"
    ev = wait_for(lambda: r.db.all("SELECT * FROM events WHERE company_id = 'acme'"))
    assert [(e["event_type"], e["label"], e["occurred_at"][:7]) for e in ev] == [("price_increase", "naughty", "2025-03")]
    status = c.get("/non/c/acme/status.json").get_json()
    assert status["verdict"]["status"] == "nice"  # the rise was long ago: nice streak since
    assert status["verdict"]["nice_streak_months"] >= 20
    html = c.get("/non/c/acme").get_data(as_text=True)
    assert "€49" in html and "€59" in html  # before and after receipts are shown


def test_live_change_flips_to_naughty_on_check_now(stack):
    c, r, f = stack.client, stack.r, stack.f
    wait_for(lambda: f.keenable.reads >= 1)  # first live read after onboarding went through the Keenable fetcher
    f.keenable.live = "# Pricing\n\nStarter: Free\n"  # Pro disappears
    assert c.post("/non/c/acme/check").status_code == 302
    assert "mon_1" in f.keenable.monitors.triggered
    v = wait_for(lambda: (j := c.get("/non/c/acme/status.json").get_json())["verdict"]["status"] == "naughty" and j)
    assert "Pro" in v["verdict"]["reason"] and "unconfirmed" in v["verdict"]["reason"]
    row = r.db.one("SELECT * FROM events WHERE event_type = 'plan_removed'")
    assert row["provisional"] == 1 and json.loads(row["before_json"])["name"] == "Pro"
    # A second click within 30 seconds is refused: every check is a paid Keenable read.
    assert c.post("/non/c/acme/check").status_code == 429
    from naughty_or_nice import companies

    companies._last_check.clear()
    # The next check agrees: the event is confirmed.
    assert c.post("/non/c/acme/check").status_code == 302
    wait_for(lambda: r.db.one("SELECT provisional FROM events WHERE event_type = 'plan_removed'")["provisional"] == 0)


def test_buy_pack_then_receipt_api(stack):
    c, r, f = stack.client, stack.r, stack.f
    products = r.run(r.billing.ensure_products())
    f.creem.checkout_store["ch_e2e"] = {"id": "ch_e2e", "status": "completed", "units": 1, "order": {"id": "ord_e2e", "status": "paid"},
                                        "customer": {"id": "cust_e2e"}, "product": {"id": products["receipts"]}}
    html = c.get("/non/checkout/return?checkout_id=ch_e2e").get_data(as_text=True)
    key = re.search(r"(non_[A-Za-z0-9_\-]{20,})", html).group(1)
    assert "non_" not in c.get("/non/checkout/return?checkout_id=ch_e2e").get_data(as_text=True).replace("non/", "")  # shown once
    h = {"Authorization": f"Bearer {key}"}
    assert c.get("/non/api/me", headers=h).get_json()["ok"]
    assert c.get("/non/api/balance", headers=h).get_json()["balance"] == 10

    resp = c.post("/non/api/receipts", json={"url": URL, "kind": "pricing", "as_of": "2025-02-20"}, headers={**h, "Idempotency-Key": "e2e-1"})
    assert resp.status_code == 201, resp.get_json()
    out = resp.get_json()
    assert out["balance"] == 9
    assert {p["name"]: p["amount"] for p in out["receipt"]["facts"]} == {"Starter": 0, "Pro": 49}
    assert out["receipt"]["snapshot"]["acquired_at"] == "2025-02-15T00:00:00Z"
    assert verify_signature(out["receipt"], out["signature"], c.get("/non/receipt-key").get_json()["public_key"])
    assert c.post("/non/api/receipts/verify", json={"receipt": out["receipt"], "signature": out["signature"]}).get_json()["valid"]
    bad = dict(out["receipt"], issued_at="1999-01-01T00:00:00Z")
    assert not c.post("/non/api/receipts/verify", json={"receipt": bad, "signature": out["signature"]}).get_json()["valid"]

    again = c.post("/non/api/receipts", json={"url": URL, "kind": "pricing", "as_of": "2025-02-20"}, headers={**h, "Idempotency-Key": "e2e-1"})
    assert again.status_code == 200 and again.get_json()["replayed"]
    none = c.post("/non/api/receipts", json={"url": "https://nobody.test/", "kind": "pricing"}, headers=h)
    assert none.status_code == 404 and none.get_json()["charged"] is False
    assert c.post("/non/api/receipts", json={"url": URL, "as_of": "June"}, headers=h).status_code == 400
    assert c.get("/non/api/balance", headers=h).get_json()["balance"] == 9


def test_watchlist_requires_subscription_and_respects_limit(stack):
    c, r, f = stack.client, stack.r, stack.f
    products = r.run(r.billing.ensure_products())
    f.creem.checkout_store["ch_wl"] = {"id": "ch_wl", "status": "completed", "units": 1, "order": {"id": "ord_wl", "status": "paid"},
                                       "customer": {"id": "cust_wl"}, "product": {"id": products["watchlist"]},
                                       "subscription": {"id": "sub_wl", "current_period_end_date": "2099-01-01T00:00:00Z"}}
    html = c.get("/non/checkout/return?checkout_id=ch_wl").get_data(as_text=True)
    key = re.search(r"(non_[A-Za-z0-9_\-]{20,})", html).group(1)
    h = {"Authorization": f"Bearer {key}"}
    assert c.get("/non/api/watchlist", headers=h).get_json() == {"active": True, "limit": 25, "companies": []}
    assert c.post("/non/api/watchlist", json={"company_id": "acme"}, headers=h).status_code == 201
    assert c.post("/non/api/watchlist", json={"company_id": "acme"}, headers=h).get_json()["companies"] == ["acme"]  # no duplicates
    assert c.post("/non/api/watchlist", json={"company_id": "nope"}, headers=h).status_code == 404
    assert c.post("/non/api/watchlist", json={"name": "X"}, headers=h).status_code == 400
    # A receipts-only key has no watchlist.
    f.creem.checkout_store["ch_r2"] = {"id": "ch_r2", "status": "completed", "units": 1, "order": {"id": "ord_r2", "status": "paid"},
                                       "customer": {"id": "cust_r2"}, "product": {"id": products["receipts"]}}
    k2 = re.search(r"(non_[A-Za-z0-9_\-]{20,})", c.get("/non/checkout/return?checkout_id=ch_r2").get_data(as_text=True)).group(1)
    assert c.post("/non/api/watchlist", json={"company_id": "acme"}, headers={"Authorization": f"Bearer {k2}"}).status_code == 402
    # Cancelled: the entitlement ends.
    body = json.dumps({"id": "evt_cancel", "eventType": "subscription.canceled",
                       "object": {"id": "sub_wl", "current_period_end_date": "2000-01-01T00:00:00Z"}}).encode()
    sig = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    assert c.post("/non/webhooks/creem", data=body, headers={"creem-signature": sig}).status_code == 200
    assert c.get("/non/api/watchlist", headers=h).get_json()["active"] is False


def test_webhooks_require_signatures(stack):
    c, r = stack.client, stack.r
    body = json.dumps({"id": "evt_x", "eventType": "subscription.canceled", "object": {"id": "sub_1"}}).encode()
    assert c.post("/non/webhooks/creem", data=body, headers={"creem-signature": "nope"}).status_code == 401
    sig = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    assert c.post("/non/webhooks/creem", data=body, headers={"creem-signature": sig}).status_code == 200

    page_row = r.db.one("SELECT * FROM pages WHERE company_id = 'acme'")
    assert page_row["monitor_secret"] == MONITOR_SECRET
    event = {"id": "evt_" + "a" * 32, "type": "monitor.page.changed", "created_at": "2026-12-03T00:00:00.000Z",
             "data": {"monitor_id": "mon_1"}, "metadata": {"page_id": str(page_row["id"])}}
    raw = json.dumps(event).encode()
    ts = str(int(time.time()))
    key = base64.b64decode(MONITOR_SECRET.split("_", 1)[1])
    signature = base64.b64encode(hmac.new(key, f"{event['id']}.{ts}.".encode() + raw, hashlib.sha256).digest()).decode()
    headers = {"webhook-id": event["id"], "webhook-timestamp": ts, "webhook-signature": f"v1,{signature}", "Content-Type": "application/json"}
    assert c.post("/non/webhooks/keenable", data=raw, headers={**headers, "webhook-signature": "v1,AAAA"}).status_code == 401
    assert c.post("/non/webhooks/keenable", data=raw, headers=headers).status_code == 200
    assert c.post("/non/webhooks/keenable", data=raw, headers=headers).get_json()["duplicate"]


def test_web_contract(stack):
    """The React app's watch contract (packages/shared/src/watch.ts), served by the engine."""
    c = stack.client
    h = {"x-user-id": "browser-1", "Origin": "https://elfred.example"}
    lists = c.get("/api/lists", headers=h)
    assert lists.status_code == 200 and lists.headers["Access-Control-Allow-Origin"] == "https://elfred.example"
    mine = c.get("/api/lists/mine", headers=h).get_json()
    assert "acme" in mine["list"]["companyIds"]  # a new browser starts with the companies on the list
    co = c.get("/api/companies/acme", headers=h).get_json()
    assert co["company"]["status"]["kind"] in ("nice", "naughty", "unclear", "changed")
    assert {t["signal"] for t in co["company"]["tracked"]} == {"pricing"}
    ev = next(e for e in co["events"] if e["category"] == "price_up")
    assert ev["beforeQuote"] and ev["afterQuote"] and ev["major"]
    assert c.get("/api/me", headers=h).get_json() == {"credits": 3, "watchlist": False}
    r1 = c.post("/api/receipts", json={"eventId": ev["id"]}, headers=h).get_json()
    assert r1["category"] == "price_up" and r1["signature"] and r1["hashAfter"]
    assert c.post("/api/receipts", json={"eventId": ev["id"]}, headers=h).get_json()["id"] == r1["id"]  # no second charge
    assert c.get("/api/me", headers=h).get_json()["credits"] == 2
    others = [e for e in co["events"] if e["id"] != ev["id"]]
    for e in others[:2]:
        c.post("/api/receipts", json={"eventId": e["id"]}, headers=h)
    if len(others) >= 2:
        assert c.post("/api/receipts", json={"eventId": "999999"}, headers=h).status_code == 404
    assert c.post("/api/watchlist", json={"url": "https://example.org"}, headers=h).status_code == 402  # no plan
    assert c.options("/api/receipts", headers={**h, "Access-Control-Request-Method": "POST"}).status_code == 204
