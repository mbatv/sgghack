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
    assert [(e["event_type"], e["label"], e["occurred_at"][:7]) for e in ev] == [("price_increase", "neutral", "2025-03")]
    status = c.get("/non/c/acme/status.json").get_json()
    assert status["verdict"]["status"] == "nice"
    assert status["verdict"]["last_naughty_at"] is None
    html = c.get("/non/c/acme").get_data(as_text=True)
    assert "€49" in html and "€59" in html  # before and after receipts are shown


def test_live_plan_removal_stays_neutral_on_check_now(stack):
    c, r, f = stack.client, stack.r, stack.f
    wait_for(lambda: f.keenable.reads >= 1)  # first live read after onboarding went through the Keenable fetcher
    f.keenable.live = "# Pricing\n\nStarter: Free\n"  # Pro disappears
    assert c.post("/non/c/acme/check").status_code == 302
    assert "mon_1" in f.keenable.monitors.triggered
    row = wait_for(lambda: r.db.one("SELECT * FROM events WHERE event_type = 'plan_removed'"))
    assert row["label"] == "neutral"
    assert c.get("/non/c/acme/status.json").get_json()["verdict"]["status"] == "nice"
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
    assert ev["beforeQuote"] and ev["afterQuote"] and not ev["major"] and ev["label"] == "neutral"
    assert c.get("/api/me", headers=h).get_json() == {"credits": 3, "receiptCredits": 3, "watchlist": False, "liveCredits": 1,
                                                      "pendingAdd": None}
    r1 = c.post("/api/receipts", json={"eventId": ev["id"]}, headers=h).get_json()
    assert r1["category"] == "price_up" and r1["signature"] and r1["hashAfter"]
    assert c.post("/api/receipts", json={"eventId": ev["id"]}, headers=h).get_json()["id"] == r1["id"]  # no second charge
    me = c.get("/api/me", headers=h).get_json()
    assert me["receiptCredits"] == 2 and me["credits"] == 3  # a receipt spends a receipt credit, never a deck check
    others = [e for e in co["events"] if e["id"] != ev["id"]]
    for e in others[:2]:
        c.post("/api/receipts", json={"eventId": e["id"]}, headers=h)
    if len(others) >= 2:
        assert c.post("/api/receipts", json={"eventId": "999999"}, headers=h).status_code == 404
    assert c.post("/api/watchlist", json={"url": "https://example.org"}, headers=h).status_code == 402  # no plan
    assert c.options("/api/receipts", headers={**h, "Access-Control-Request-Method": "POST"}).status_code == 204


class DeckClaude:
    def __init__(self, fail=False):
        self.fail = fail
        self.beta = SimpleNamespace(messages=self)
        self.messages = self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def parse(self, *, messages, output_format, **_):
        from naughty_or_nice.scans import DeckExtraction, SpokenClaims

        if self.fail:
            raise RuntimeError("service unavailable")
        claims = [
            {"text": "Our Pro plan cost €49 per month in January 2025.", "type": "product", "page": 1, "query": "Acme Pro pricing"},
            {"text": "We reached €10m ARR.", "type": "traction", "page": 2, "query": "Acme ARR"},
        ]
        if output_format is DeckExtraction:
            assert base64.b64decode(messages[0]["content"][0]["source"]["data"]).startswith(b"%PDF-")
            parsed = DeckExtraction(company="Acme", claims=claims)
        else:
            assert output_format is SpokenClaims
            parsed = SpokenClaims(claims=claims[:1])
        return SimpleNamespace(stop_reason="end_turn", parsed_output=parsed)

    async def create(self, *, messages, **_):
        text = messages[0]["content"]
        claim, source_text = text.split("\n\n", 1)
        sources = json.loads(source_text)
        idx = next((i for i, s in enumerate(sources) if "€49" in s["text"]), 0)
        quote = "Pro: €49 / month" if "Pro plan" in claim else "Made up quote"
        response = {"status": "supported" if "Pro plan" in claim else "contradicted",
                    "reasoning": "Compare the quote with the deck.", "evidence": [{"source": idx, "quote": quote}]}
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(response))])


def test_upload_checks_archive_and_web_and_reuses_company(stack, monkeypatch):
    from io import BytesIO

    from naughty_or_nice import elfred

    c, r = stack.client, stack.r
    search_queries = []

    async def search(query, **_):
        search_queries.append(query)
        hit = SimpleNamespace(url="https://source.test/acme", title="Acme", published_at=None,
                              snippet="Acme offers an enterprise plan.")
        return SimpleNamespace(results=[hit])

    monkeypatch.setattr(elfred, "make_client", lambda **_: DeckClaude())
    monkeypatch.setattr(stack.f.keenable, "search", search, raising=False)
    h = {"x-user-id": "scan-browser", "Origin": "https://elfred.example"}
    r.db.run("UPDATE companies SET domain = ? WHERE id = ?", ("acme.test", "acme"))
    assert c.post("/api/scans", data={"url": "Acme", "deck": (BytesIO(b"text"), "bad.pdf")}, headers=h).status_code == 400
    assert c.get("/api/me", headers=h).get_json()["credits"] == 3

    res = c.post("/api/scans", data={"url": "Acme", "deck": (BytesIO(b"%PDF-1.7\n"), "test.pdf")}, headers=h)
    assert res.status_code == 200
    path = "/api/scans/" + res.get_json()["scanId"]
    report = wait_for(lambda: (j := c.get(path).get_json())["status"] != "running" and j, timeout=10)
    assert report["status"] == "done"
    assert report["companyId"] == "acme"
    assert len(search_queries) == 2
    verified, unverified = report["claims"]
    assert verified["status"] == "supported" and verified["page"] == 1
    capture = verified["sources"][0]["url"].removeprefix("https://non.test")
    assert verified["sources"][0]["quote"] in c.get(capture).get_json()["content"]
    assert unverified["status"] == "unverified" and unverified["sources"] == []
    assert report["history"] and report["verdict"]["score"] > 0

    sse = c.get(path + "/events", headers=h)
    assert sse.headers["Access-Control-Allow-Origin"] == h["Origin"]
    events = [json.loads(line[6:]) for line in sse.get_data(as_text=True).splitlines() if line.startswith("data: ")]
    assert events[0] == {"type": "stage", "stage": "extract"}
    assert events[-1] == {"type": "done"} and events[-2]["type"] == "verdict"
    resumed = c.get(path + "/events", headers={**h, "Last-Event-ID": str(len(events) - 1)})
    assert resumed.get_data(as_text=True).count("data: ") == 1
    assert c.get("/api/me", headers=h).get_json()["credits"] == 2

    body = {"scanId": report["id"]}
    assert c.post("/api/watch", json=body, headers=h).status_code == 402
    r.db.run("UPDATE web_users SET watchlist = 1 WHERE uid = ?", (h["x-user-id"],))
    by_url = c.post("/api/watchlist", json={"url": "https://www.acme.test"}, headers=h).get_json()
    by_scan = c.post("/api/watch", json=body, headers=h).get_json()
    assert by_url["company"]["id"] == by_scan["company"]["id"] == report["companyId"]


def test_failed_paid_scan_refunds_once(stack, monkeypatch):
    from io import BytesIO

    from naughty_or_nice import elfred, scans

    monkeypatch.setattr(elfred, "make_client", lambda **_: DeckClaude(fail=True))
    c, r = stack.client, stack.r
    h = {"x-user-id": "scan-refund"}
    c.get("/api/me", headers=h)
    r.db.run("UPDATE web_users SET report_credits = 1 WHERE uid = ?", (h["x-user-id"],))
    data = {"url": "Acme", "deck": (BytesIO(b"%PDF-1.7\n"), "failed.pdf")}
    scan_id = c.post("/api/scans", data=data, headers=h).get_json()["scanId"]
    path = f"/api/scans/{scan_id}"
    wait_for(lambda: c.get(path).get_json()["status"] == "failed", timeout=10)
    assert json.loads(c.get(path + "/events").get_data(as_text=True).split("data: ")[-1])["refunded"] is True
    scans.finish_scan(scan_id, {}, error="Duplicate failure")
    assert c.get("/api/me", headers=h).get_json()["credits"] == 1


def test_live_purchases_and_read_only_pairing(stack, monkeypatch):
    from naughty_or_nice import elfred

    c, r, f = stack.client, stack.r, stack.f
    h = {"x-user-id": "live-browser"}
    monkeypatch.setattr(elfred, "make_client", lambda **_: DeckClaude())

    async def search(*_, **__):
        return SimpleNamespace(results=[])

    monkeypatch.setattr(f.keenable, "search", search, raising=False)
    room = c.post("/api/live", headers=h).get_json()["room"]
    route = f"/api/live/{room}"
    assert c.post("/api/live", headers=h).status_code == 402
    pitch = {"text": "Our Pro plan cost €49 per month in January 2025."}
    assert c.post(route + "/transcript", json=pitch, headers={"x-user-id": "visitor"}).status_code == 404
    assert c.post(route + "/transcript", json=pitch, headers=h).status_code == 202
    recent = wait_for(lambda: (evs := c.get(route + "/recent").get_json()) and len(evs) == 3 and evs, timeout=10)
    assert recent[-1]["claim"]["status"] == "unverified" and recent[-1]["claim"]["sources"] == []
    assert c.get("/api/live/not-a-room/recent").status_code == 404

    for product, field, increment in (("pack10", "credits", 10), ("live", "liveCredits", 1)):
        before = c.get("/api/me", headers=h).get_json()[field]
        assert c.post("/api/checkout", json={"product": product}, headers=h).status_code == 200
        checkout = "ch_new_" + product
        f.creem.checkout_store[checkout] = {
            "status": "completed", "order": {"id": "ord_new_" + product, "status": "paid"},
            "customer": {"id": "cust_scan"}, "product": {"id": r.db.get_setting("creem_product_" + product)},
            "metadata": {"uid": h["x-user-id"]},
        }
        body = json.dumps({"id": "event_" + product, "eventType": "checkout.completed", "object": {"id": checkout}}).encode()
        signature = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
        for _ in range(2):
            reply = c.post("/api/engine/webhooks/creem", data=body, headers={"creem-signature": signature})
            assert reply.status_code == 200
        r.run(r.billing.fulfil_checkout(checkout))  # replay even when delivery has a different webhook ID
        assert c.get("/api/me", headers=h).get_json()[field] == before + increment


# ---- CREEM checkout on the live site: split credits, plan lifetime, limits, refunds ------------------------------

def _webhook(c, event_id, checkout_id):
    body = json.dumps({"id": event_id, "eventType": "checkout.completed", "object": {"id": checkout_id}}).encode()
    sig = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    return c.post("/api/engine/webhooks/creem", data=body, headers={"creem-signature": sig})


def _paid(f, checkout_id, product_id, uid, *, order=None, customer="cust_x", subscription=None, **meta):
    f.creem.checkout_store[checkout_id] = {
        "id": checkout_id, "status": "completed", "units": 1, "product": {"id": product_id}, "customer": {"id": customer},
        "order": {"id": "ord_" + checkout_id, "status": "paid", "transaction": "tran_" + checkout_id, **(order or {})},
        "subscription": subscription, "metadata": {"uid": uid, **meta}}


def test_browser_id_is_required(stack):
    c = stack.client
    assert c.get("/api/me").status_code == 400
    assert c.post("/api/checkout", json={"product": "single"}).status_code == 400
    assert c.get("/api/me", headers={"x-user-id": "someone"}).status_code == 200


def test_receipt_packs_and_reports_are_separate_credits(stack):
    c, r, f = stack.client, stack.r, stack.f
    h = {"x-user-id": "split-browser"}
    products = r.run(r.billing.ensure_products())
    assert f.creem.product_store["non-product-receipts-v2"]["price"] == 900  # €9, a new product next to the €5 one
    start = c.get("/api/me", headers=h).get_json()
    _paid(f, "ch_split_r", products["receipts"], h["x-user-id"], customer="cust_split")
    assert _webhook(c, "evt_split_r", "ch_split_r").status_code == 200
    me = c.get("/api/me", headers=h).get_json()
    assert (me["receiptCredits"], me["credits"]) == (start["receiptCredits"] + 10, start["credits"])
    _paid(f, "ch_split_s", products["single"], h["x-user-id"], customer="cust_split")
    assert _webhook(c, "evt_split_s", "ch_split_s").status_code == 200
    me = c.get("/api/me", headers=h).get_json()
    assert (me["receiptCredits"], me["credits"]) == (start["receiptCredits"] + 10, start["credits"] + 1)
    # A €5 v1 checkout that completes after the switch is still a receipt pack.
    r.db.set_setting("creem_product_receipts", "prod_receipts_v1")
    _paid(f, "ch_split_old", "prod_receipts_v1", h["x-user-id"], customer="cust_split")
    assert _webhook(c, "evt_split_old", "ch_split_old").status_code == 200
    assert c.get("/api/me", headers=h).get_json()["receiptCredits"] == start["receiptCredits"] + 20


def test_existing_users_keep_receipt_credits_and_get_free_reports(tmp_path):
    import sqlite3

    from naughty_or_nice.db import Database

    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.executescript("""CREATE TABLE web_users (uid TEXT PRIMARY KEY, credits INTEGER NOT NULL, watchlist INTEGER NOT NULL DEFAULT 0,
                                                 live_credits INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
                         CREATE TABLE web_watch (uid TEXT NOT NULL, company_id TEXT NOT NULL, added_at TEXT NOT NULL,
                                                 PRIMARY KEY (uid, company_id));
                         INSERT INTO web_users (uid, credits, watchlist, created_at) VALUES ('old', 13, 1, '2026-12-01T00:00:00Z');""")
    old.commit()
    old.close()
    db = Database(path)
    Database(path)  # a second open must not fail on the columns it already added
    row = db.one("SELECT credits, report_credits, plan_customer_id, watchlist FROM web_users WHERE uid = 'old'")
    assert (row["credits"], row["report_credits"], row["plan_customer_id"], row["watchlist"]) == (13, 3, None, 1)
    assert "own" in {r[1] for r in db.all("PRAGMA table_info(web_watch)")}


def test_web_watchlist_ends_with_the_subscription(stack):
    c, r, f = stack.client, stack.r, stack.f
    h = {"x-user-id": "plan-browser"}
    products = r.run(r.billing.ensure_products())
    _paid(f, "ch_plan", products["watchlist"], h["x-user-id"], customer="cust_plan",
          subscription={"id": "sub_plan", "current_period_end_date": "2099-01-01T00:00:00Z"})
    assert _webhook(c, "evt_plan", "ch_plan").status_code == 200
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is True
    body = json.dumps({"id": "evt_plan_end", "eventType": "subscription.expired",
                       "object": {"id": "sub_plan", "current_period_end_date": "2000-01-01T00:00:00Z"}}).encode()
    sig = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    assert c.post("/api/engine/webhooks/creem", data=body, headers={"creem-signature": sig}).status_code == 200
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is False
    assert c.post("/api/watchlist", json={"url": "Acme"}, headers=h).status_code == 402


def test_daily_company_cap_and_watchlist_limit(stack, monkeypatch):
    import dataclasses

    from naughty_or_nice import companies

    c, r = stack.client, stack.r
    h = {"x-user-id": "cap-browser"}
    c.get("/api/me", headers=h)
    r.db.run("UPDATE web_users SET watchlist = 1 WHERE uid = ?", (h["x-user-id"],))  # granted by hand: no subscription

    async def no_discovery(*_, **__):
        raise AssertionError("discovery must not run over the cap")

    monkeypatch.setattr(companies, "discover", no_discovery)
    monkeypatch.setattr(r, "s", dataclasses.replace(r.s, max_new_companies_per_day=0))
    res = c.post("/api/watchlist", json={"url": "Brand New Co"}, headers=h)
    assert res.status_code == 429 and res.get_json()["error"] == "daily_limit"
    assert c.post("/api/watchlist", json={"url": "Acme"}, headers=h).status_code == 200  # a known company costs nothing

    monkeypatch.setattr(r, "s", dataclasses.replace(r.s, watchlist_limit=1))
    res = c.post("/api/watchlist", json={"url": "Acme"}, headers=h)
    assert res.status_code == 409 and res.get_json()["error"] == "watchlist_full"


def test_scan_without_any_evidence_is_refunded(stack, monkeypatch):
    from io import BytesIO

    from naughty_or_nice import elfred, scans

    c, r, f = stack.client, stack.r, stack.f

    async def nothing(*_, **__):
        return SimpleNamespace(results=[])

    monkeypatch.setattr(elfred, "make_client", lambda **_: DeckClaude())
    monkeypatch.setattr(f.keenable, "search", nothing, raising=False)
    monkeypatch.setattr(scans, "site_sources", lambda *_: [])
    monkeypatch.setattr(scans, "history_diffs", lambda *_: ([], 0))
    h = {"x-user-id": "thin-data"}
    before = c.get("/api/me", headers=h).get_json()["credits"]
    scan_id = c.post("/api/scans", data={"url": "Acme", "deck": (BytesIO(b"%PDF-1.7\n"), "d.pdf")}, headers=h).get_json()["scanId"]
    report = wait_for(lambda: (j := c.get(f"/api/scans/{scan_id}").get_json())["status"] != "running" and j, timeout=10)
    assert report["status"] == "failed"
    last = json.loads(c.get(f"/api/scans/{scan_id}/events").get_data(as_text=True).split("data: ")[-1])
    assert last["refunded"] is True and "no public source" in last["message"]
    assert c.get("/api/me", headers=h).get_json()["credits"] == before


def _pending_purchase(stack, uid, tag, query="Nowhere Corp"):
    c, r, f = stack.client, stack.r, stack.f
    h = {"x-user-id": uid}
    assert c.post("/api/checkout", json={"product": "watchlist", "pendingAdd": query}, headers=h).status_code == 200
    assert f.creem.created_checkouts[-1]["metadata"] == {"uid": uid, "pendingAdd": query}
    _paid(f, "ch_" + tag, r.db.get_setting("creem_product_watchlist"), uid, customer="cust_" + tag,
          subscription={"id": "sub_" + tag, "current_period_end_date": "2099-01-01T00:00:00Z"}, pendingAdd=query)
    for _ in range(2):  # a repeated delivery starts nothing twice
        assert _webhook(stack.client, "evt_" + tag, "ch_" + tag).status_code == 200
    return h, wait_for(lambda: (p := c.get("/api/me", headers=h).get_json()["pendingAdd"])
                       and p["status"] not in ("pending", "working", "refunding") and p, timeout=10)


def _no_website(monkeypatch):
    from naughty_or_nice import companies

    async def none(*_, **__):
        return SimpleNamespace(domain=None, notes=[])

    monkeypatch.setattr(companies, "discover", none)


def test_paid_website_check_not_found_refunds_and_cancels_once(stack, monkeypatch):
    c, r, f = stack.client, stack.r, stack.f
    _no_website(monkeypatch)
    h, pending = _pending_purchase(stack, "pa-missing", "pa1")
    assert pending["status"] == "refunded" and "has been refunded" in pending["message"]
    assert "subscription is cancelled" in pending["message"]
    assert f.creem.refund_calls.count("tran_ch_pa1") == 1 and ("sub_pa1", "immediate") in f.creem.cancels
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is False
    # Replays of fulfilment or of the add itself never refund again, and never bring the access back.
    assert c.get("/non/checkout/return?checkout_id=ch_pa1").status_code < 500
    r.run(r.billing.fulfil_checkout("ch_pa1"))
    r.run(r.billing.finish_pending_add("ord_ch_pa1"))
    r.run(r.billing.resume_pending_adds())
    assert f.creem.refund_calls.count("tran_ch_pa1") == 1
    assert r.db.one("SELECT watchlist_until FROM entitlements WHERE customer_id = 'cust_pa1'")["watchlist_until"] < "2099"
    # Nor do the refunded subscription's own later events.
    for n, kind in enumerate(("subscription.paid", "subscription.active", "subscription.canceled")):
        body = json.dumps({"id": f"evt_pa1_{n}", "eventType": kind, "object": {
            "id": "sub_pa1", "customer": {"id": "cust_pa1"}, "current_period_end_date": "2099-01-01T00:00:00Z"}}).encode()
        sig = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
        assert c.post("/api/engine/webhooks/creem", data=body, headers={"creem-signature": sig}).status_code == 200
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is False


def test_paid_website_check_refund_failure_is_reported_and_plan_kept(stack, monkeypatch):
    c, f = stack.client, stack.f
    _no_website(monkeypatch)
    monkeypatch.setattr(f.creem, "fail_refunds", True)
    cancels = len(f.creem.cancels)
    h, pending = _pending_purchase(stack, "pa-refund-fails", "pa2")
    assert pending["status"] == "refund_failed" and "did not go through" in pending["message"]
    assert len(f.creem.cancels) == cancels
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is True


def test_paid_website_check_search_outage_is_not_refunded(stack, monkeypatch):
    from naughty_or_nice import companies

    c, f = stack.client, stack.f

    async def down(*_, **__):
        raise RuntimeError("Website search is unavailable right now.")

    monkeypatch.setattr(companies, "discover", down)
    refunds = len(f.creem.refund_calls)
    h, pending = _pending_purchase(stack, "pa-outage", "pa3")
    assert pending["status"] == "failed" and "watchlist is active" in pending["message"]
    assert len(f.creem.refund_calls) == refunds
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is True


def test_paid_website_check_adds_the_company(stack):
    c = stack.client
    h, pending = _pending_purchase(stack, "pa-found", "pa4", query="Acme")
    assert pending["status"] == "added" and pending["companyId"] == "acme"
    mine = c.get("/api/lists/mine", headers=h).get_json()
    assert "acme" in mine["list"]["companyIds"]


def test_pending_add_is_only_for_a_new_watchlist(stack):
    c, r = stack.client, stack.r
    h = {"x-user-id": "pa-rules"}
    assert c.post("/api/checkout", json={"product": "receipts", "pendingAdd": "Acme"}, headers=h).status_code == 400
    assert c.post("/api/checkout", json={"product": "watchlist", "pendingAdd": "http://"}, headers=h).status_code == 400
    r.db.run("UPDATE web_users SET watchlist = 1 WHERE uid = ?", (h["x-user-id"],))
    assert c.post("/api/checkout", json={"product": "watchlist", "pendingAdd": "Acme"}, headers=h).status_code == 409


def test_search_outage_is_not_reported_as_no_website(stack, monkeypatch):
    from naughty_or_nice import companies

    r, f = stack.r, stack.f

    async def broken(*_, **__):
        raise ConnectionError("keenable down")

    async def empty(*_, **__):
        return SimpleNamespace(results=[])

    monkeypatch.setattr(f.keenable, "search", broken, raising=False)
    with pytest.raises(RuntimeError, match="unavailable"):
        r.run(companies.discover("Ghost Co", strict=True))
    assert r.run(companies.discover("Ghost Co")).domain is None  # the admin page keeps its old behaviour
    monkeypatch.setattr(f.keenable, "search", empty, raising=False)
    assert r.run(companies.discover("Ghost Co", strict=True)).domain is None  # a real "nothing found"


def test_refund_keeps_an_older_paid_plan_of_the_same_customer(stack, monkeypatch):
    c, r, f = stack.client, stack.r, stack.f
    _no_website(monkeypatch)
    wl = r.db.get_setting("creem_product_watchlist")
    old = {"x-user-id": "pa-old-plan"}
    _paid(f, "ch_old", wl, old["x-user-id"], customer="cust_shared",
          subscription={"id": "sub_old", "current_period_end_date": "2099-01-01T00:00:00Z"})
    assert _webhook(c, "evt_old", "ch_old").status_code == 200
    # The same customer pays again, from another browser and from the same one, each time with a website check.
    for uid, tag in (("pa-other-browser", "pa5"), ("pa-old-plan", "pa6")):
        _paid(f, "ch_" + tag, wl, uid, customer="cust_shared",
              subscription={"id": "sub_" + tag, "current_period_end_date": "2098-01-01T00:00:00Z"}, pendingAdd="Nowhere Corp")
        assert _webhook(c, "evt_" + tag, "ch_" + tag).status_code == 200
        wait_for(lambda: c.get("/api/me", headers={"x-user-id": uid}).get_json()["pendingAdd"]["status"] == "refunded", timeout=10)
        ent = r.db.one("SELECT watchlist_until, subscription_id FROM entitlements WHERE customer_id = 'cust_shared'")
        assert (ent["subscription_id"], ent["watchlist_until"]) == ("sub_old", "2099-01-01T00:00:00Z")
    assert c.get("/api/me", headers=old).get_json()["watchlist"] is True  # still paid by sub_old
    assert c.get("/api/me", headers={"x-user-id": "pa-other-browser"}).get_json()["watchlist"] is True  # same paying customer


def test_refund_needing_action_is_not_reported_as_done(stack, monkeypatch):
    c, f = stack.client, stack.f
    _no_website(monkeypatch)
    monkeypatch.setattr(f.creem, "refund_status", "requiresAction")
    cancels = len(f.creem.cancels)
    h, pending = _pending_purchase(stack, "pa-action", "pa7")
    assert pending["status"] == "refund_unknown" and "manual step" in pending["message"]
    assert len(f.creem.cancels) == cancels
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is True


def test_watchlist_add_reports_a_search_outage_as_json(stack, monkeypatch):
    from naughty_or_nice import companies

    c, r = stack.client, stack.r

    async def down(*_, **__):
        raise RuntimeError("Website search is unavailable right now.")

    monkeypatch.setattr(companies, "discover", down)
    h = {"x-user-id": "outage-browser"}
    c.get("/api/me", headers=h)
    r.db.run("UPDATE web_users SET watchlist = 1 WHERE uid = ?", (h["x-user-id"],))
    res = c.post("/api/watchlist", json={"url": "Ghost Two"}, headers=h)
    assert res.status_code == 503 and res.get_json()["error"] == "unavailable"


def test_lapsed_customer_new_subscription_event_before_checkout_then_refund(stack, monkeypatch):
    c, r, f = stack.client, stack.r, stack.f
    _no_website(monkeypatch)
    r.db.run("INSERT INTO entitlements (customer_id, watchlist_until, subscription_id) VALUES ('cust_lapsed', '2000-01-01T00:00:00Z', 'sub_gone')")
    body = json.dumps({"id": "evt_lapsed_active", "eventType": "subscription.active", "object": {
        "id": "sub_pa8", "customer": {"id": "cust_lapsed"}, "current_period_end_date": "2099-01-01T00:00:00Z"}}).encode()
    sig = hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    assert c.post("/api/engine/webhooks/creem", data=body, headers={"creem-signature": sig}).status_code == 200
    h = {"x-user-id": "pa-lapsed"}
    _paid(f, "ch_pa8", r.run(r.billing.ensure_products())["watchlist"], h["x-user-id"], customer="cust_lapsed",
          subscription={"id": "sub_pa8", "current_period_end_date": "2099-01-01T00:00:00Z"}, pendingAdd="Nowhere Corp")
    assert _webhook(c, "evt_pa8", "ch_pa8").status_code == 200
    wait_for(lambda: c.get("/api/me", headers=h).get_json()["pendingAdd"]["status"] == "refunded", timeout=10)
    assert c.get("/api/me", headers=h).get_json()["watchlist"] is False
