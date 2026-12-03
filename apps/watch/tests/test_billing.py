"""Credits, receipts, webhooks and the marketplace, including a concurrency stress test."""

import asyncio
import hashlib
import hmac
import json

import pytest

from naughty_or_nice.billing import Billing, BillingError, hash_key
from naughty_or_nice.config import Settings
from naughty_or_nice.db import Database
from naughty_or_nice.receipts import Signer, verify_signature

from .fakes import PRICING_PAGE, FakeCreem, FakeExtractor, FakeTM

URL = "https://acme.test/pricing"
SECRET = "whsec_test_secret"


@pytest.fixture
def env(tmp_path):
    db = Database(tmp_path / "t.db")
    creem = FakeCreem()
    tm = FakeTM({URL: [("2025-06-01T00:00:00Z", PRICING_PAGE)]})
    ext = FakeExtractor()
    s = Settings(creem_webhook_secret=SECRET, db_path=tmp_path / "t.db", signing_key_path=tmp_path / "k.pem",
                 public_base_url="https://non.test")
    b = Billing(db, creem, tm, ext, Signer(tmp_path / "k.pem"), s)
    return b, db, creem, tm, ext


async def buy_pack(b, creem, order="ord_1", customer="cust_1", checkout="ch_1"):
    products = await b.ensure_products()
    creem.checkout_store[checkout] = {
        "id": checkout, "status": "completed", "units": 1,
        "order": {"id": order, "status": "paid"}, "customer": {"id": customer}, "product": {"id": products["receipts"]},
    }
    await b.fulfil_checkout(checkout)
    return b.reveal_key_once(checkout)


async def test_purchase_grants_credits_once_and_key_is_shown_once(env):
    b, db, creem, *_ = env
    key = await buy_pack(b, creem)
    assert key and key.startswith("non_")
    assert b.reveal_key_once("ch_1") is None  # shown once
    for _ in range(3):  # return page reload + webhook + webhook retry
        await b.fulfil_checkout("ch_1")
    row = b.auth(key)
    assert await b.balance(row) == 10
    assert db.one("SELECT COUNT(*) n FROM api_keys")["n"] == 1


async def test_second_pack_tops_up_the_same_key(env):
    b, db, creem, *_ = env
    key = await buy_pack(b, creem)
    assert await buy_pack(b, creem, order="ord_2", checkout="ch_2") is None  # existing key, no new key
    assert await b.balance(b.auth(key)) == 20


async def test_unpaid_or_foreign_checkout_grants_nothing(env):
    b, db, creem, *_ = env
    await b.ensure_products()
    creem.checkout_store["ch_p"] = {"id": "ch_p", "status": "pending"}
    with pytest.raises(BillingError) as e:
        await b.fulfil_checkout("ch_p")
    assert e.value.code == "checkout_not_completed"
    creem.checkout_store["ch_f"] = {"id": "ch_f", "status": "completed", "order": {"id": "o", "status": "paid"},
                                    "customer": {"id": "c"}, "product": {"id": "prod_someone_else"}}
    with pytest.raises(BillingError) as e:
        await b.fulfil_checkout("ch_f")
    assert e.value.code == "unknown_product"
    assert creem.writes == 0


async def test_receipt_debits_one_credit_and_is_verifiable(env):
    b, db, creem, tm, ext = env
    key = b.auth(await buy_pack(b, creem))
    out = await b.request_receipt(key, url=URL, kind="pricing", as_of="2025-07-01T00:00:00Z", client_idempotency_key="r1")
    assert out["balance"] == 9 and out["charged"]
    facts = {f["name"]: f for f in out["receipt"]["facts"]}
    assert set(facts) == {"Starter", "Pro"}  # the invented 'Ghost' plan was dropped
    assert out["receipt"]["facts_dropped_unverifiable"] == 1
    assert verify_signature(out["receipt"], out["signature"], out["public_key"])
    tampered = json.loads(json.dumps(out["receipt"]))
    tampered["facts"][0]["amount"] = 1
    assert not verify_signature(tampered, out["signature"], out["public_key"])


async def test_same_idempotency_key_never_charges_twice(env):
    b, db, creem, *_ = env
    key = b.auth(await buy_pack(b, creem))
    first = await b.request_receipt(key, url=URL, kind="pricing", as_of=None, client_idempotency_key="same")
    again = await b.request_receipt(key, url=URL, kind="pricing", as_of=None, client_idempotency_key="same")
    assert again["replayed"] and again["receipt"]["id"] == first["receipt"]["id"]
    assert await b.balance(key) == 9 and creem.debit_calls == 1


async def test_no_snapshot_means_no_charge(env):
    b, db, creem, *_ = env
    key = b.auth(await buy_pack(b, creem))
    with pytest.raises(BillingError) as e:
        await b.request_receipt(key, url="https://nobody.test/", kind="pricing", as_of=None, client_idempotency_key="x")
    assert e.value.status == 404 and not e.value.charged
    with pytest.raises(BillingError):  # before the first capture
        await b.request_receipt(key, url=URL, kind="pricing", as_of="2024-01-01T00:00:00Z", client_idempotency_key="y")
    assert await b.balance(key) == 10 and creem.debit_calls == 0


@pytest.mark.parametrize("failure", ["fetch", "extract"])
async def test_failure_after_debit_is_reversed(env, failure):
    b, db, creem, tm, ext = env
    key = b.auth(await buy_pack(b, creem))
    if failure == "fetch":
        tm.fail_fetch = True
    else:
        ext.fail = True
    with pytest.raises(BillingError) as e:
        await b.request_receipt(key, url=URL, kind="pricing", as_of=None, client_idempotency_key="f")
    assert not e.value.charged
    assert await b.balance(key) == 10 and creem.reversals == 1
    assert db.one("SELECT state FROM receipt_requests")["state"] == "reversed"


async def test_failed_reversal_is_recorded_and_retried(env):
    b, db, creem, tm, ext = env
    key = b.auth(await buy_pack(b, creem))
    ext.fail, creem.fail_reverses = True, True
    with pytest.raises(BillingError) as e:
        await b.request_receipt(key, url=URL, kind="pricing", as_of=None, client_idempotency_key="g")
    assert e.value.charged and await b.balance(key) == 9
    creem.fail_reverses = False
    assert await b.retry_failed_reversals() == 1
    assert await b.retry_failed_reversals() == 0  # never twice
    assert await b.balance(key) == 10


async def test_billing_outage_does_not_charge(env):
    b, db, creem, *_ = env
    key = b.auth(await buy_pack(b, creem))
    creem.fail_next_debit = True
    with pytest.raises(BillingError) as e:
        await b.request_receipt(key, url=URL, kind="pricing", as_of=None, client_idempotency_key="h")
    assert e.value.code == "billing_unavailable" and await b.balance(key) == 10


async def test_stress_concurrent_requests_never_overdraw(env):
    """150 concurrent receipt requests against 10 credits: exactly 10 succeed, the ledger never goes negative,
    and every success matches exactly one debit."""
    b, db, creem, *_ = env
    key = b.auth(await buy_pack(b, creem))
    results = await asyncio.gather(
        *(b.request_receipt(key, url=URL, kind="pricing", as_of=None, client_idempotency_key=f"k{i}") for i in range(150)),
        return_exceptions=True,
    )
    ok = [r for r in results if isinstance(r, dict)]
    errors = [r for r in results if isinstance(r, BillingError)]
    assert len(ok) == 10 and len(errors) == 140
    assert {e.code for e in errors} == {"insufficient_balance"} and not any(e.charged for e in errors)
    assert await b.balance(key) == 0
    debits = [t for t in creem.txns.values() if t["delta"] < 0]
    assert len(debits) == 10
    assert db.one("SELECT COUNT(*) n FROM receipts")["n"] == 10
    assert len({r["receipt"]["id"] for r in ok}) == 10


async def test_stress_duplicate_retries_charge_once(env):
    """The same request retried 50 times at once charges exactly once."""
    b, db, creem, *_ = env
    key = b.auth(await buy_pack(b, creem))
    results = await asyncio.gather(
        *(b.request_receipt(key, url=URL, kind="pricing", as_of=None, client_idempotency_key="dup") for _ in range(50)),
        return_exceptions=True,
    )
    assert any(isinstance(r, dict) for r in results)
    assert all(isinstance(r, dict) or (isinstance(r, BillingError) and r.code == "in_progress") for r in results)
    assert await b.balance(key) == 9 and creem.debit_calls == 1


def sign(body: bytes) -> str:
    return hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()


async def test_webhook_signature_and_duplicates(env):
    b, db, creem, *_ = env
    products = await b.ensure_products()
    creem.checkout_store["ch_w"] = {"id": "ch_w", "status": "completed", "units": 2, "order": {"id": "ord_w", "status": "paid"},
                                    "customer": {"id": "cust_w"}, "product": {"id": products["receipts"]}}
    body = json.dumps({"id": "evt_1", "eventType": "checkout.completed", "object": {"id": "ch_w"}}).encode()
    assert (await b.handle_webhook(body, "deadbeef"))[0] == 401
    assert (await b.handle_webhook(body, None))[0] == 401
    assert (await b.handle_webhook(body, sign(body)))[0] == 200
    assert (await b.handle_webhook(body, sign(body)))[1].get("duplicate")
    acc = next(iter(creem.accounts))
    assert creem.balances[acc] == 20  # 2 units x 10, once


async def test_marketplace_grant_lifecycle(env):
    b, db, creem, *_ = env
    await b.ensure_products()
    creem.txn_customers["tran_1"] = "cust_agent"
    ask = lambda op, action, order="ord_m1", **extra: {
        "operationId": op, "grantId": "grant_1", "action": action, "productId": "p",
        "order": {"id": order, "transactionId": "tran_1", "status": "paid"}, **extra}
    first = await b.handle_grant(ask("op1", "provision"))
    assert first["status"] == "ready" and set(first["env"]) == {"NAUGHTY_OR_NICE_API_KEY"}
    assert await b.handle_grant(ask("op1", "provision")) == first  # same ask, same answer, no new key
    key = b.auth(first["env"]["NAUGHTY_OR_NICE_API_KEY"])
    assert await b.balance(key) == 10
    assert (await b.handle_grant(ask("op2", "top_up", order="ord_m2")))["status"] == "ready"
    assert await b.balance(key) == 20
    await b.handle_grant(ask("op3", "revoke_credit", order="ord_m2"))
    assert await b.balance(key) == 10
    await b.handle_grant(ask("op4", "revoke"))
    with pytest.raises(BillingError):
        b.auth(first["env"]["NAUGHTY_OR_NICE_API_KEY"])


async def test_marketplace_review_test_asks_touch_no_money(env):
    b, db, creem, *_ = env
    ans = await b.handle_grant({"operationId": "t1", "grantId": "g_t", "action": "provision", "test": True, "order": {}})
    assert ans["status"] == "ready" and creem.writes == 0
    assert (await b.handle_grant({"operationId": "t2", "grantId": "g_t", "action": "top_up", "test": True, "order": {}}))["status"] == "ready"
    assert (await b.handle_grant({"operationId": "t3", "grantId": "g_t", "action": "revoke", "test": True, "reason": "test"}))["status"] == "ready"


async def test_bad_inputs(env):
    b, db, creem, *_ = env
    key = b.auth(await buy_pack(b, creem))
    with pytest.raises(BillingError) as e:
        await b.request_receipt(key, url="ftp://x", kind="pricing", as_of=None, client_idempotency_key="1")
    assert e.value.code == "invalid_url"
    with pytest.raises(BillingError) as e:
        await b.request_receipt(key, url=URL, kind="poems", as_of=None, client_idempotency_key="2")
    assert e.value.code == "invalid_kind"
    with pytest.raises(BillingError):
        b.auth("non_wrong")
    assert creem.debit_calls == 0
