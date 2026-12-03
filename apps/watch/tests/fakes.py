"""In-memory stand-ins for CREEM, Time Machine and Elfred, faithful to the documented behaviour that matters:
CREEM debits are atomic and refuse to overdraw (422 insufficient_balance); writes with the same idempotency
key return the original transaction; a reversal undoes one transaction once."""

from __future__ import annotations

import asyncio
import itertools
import random

from creem import CreemAPIError

from naughty_or_nice.facts import verify, PricingExtraction, Plan
from naughty_or_nice.timemachine import PageRead

_ids = itertools.count(1)


class FakeCredits:
    def __init__(self, creem: "FakeCreem"):
        self.c = creem

    async def list_accounts(self, *, customer_id=None, limit=None, **_):
        return {"data": [a for a in self.c.accounts.values() if a["customer_id"] == customer_id]}

    async def create_account(self, params=None, **kw):
        kw = {**(params or {}), **kw}
        for a in self.c.accounts.values():
            if a["customer_id"] == kw["customer_id"] and a["name"].lower() == kw["name"].lower():
                raise CreemAPIError(409, "exists", error="conflict")
        acc = {"id": f"cca_{next(_ids)}", "customer_id": kw["customer_id"], "name": kw["name"], "status": "active"}
        self.c.accounts[acc["id"]] = acc
        self.c.balances[acc["id"]] = 0
        return acc

    async def _write(self, account_id, amount, idem, sign):
        await asyncio.sleep(random.random() * 0.002)  # interleave concurrent callers
        if self.c.fail_next_debit and sign < 0:
            self.c.fail_next_debit = False
            raise CreemAPIError(503, "down", error="server_error")
        async with self.c.lock:
            if idem in self.c.by_idem:
                return self.c.by_idem[idem]
            new = self.c.balances[account_id] + sign * int(amount)
            if new < 0:
                raise CreemAPIError(422, "HTTP 422")  # what the real SDK raises: no code, no message
            self.c.balances[account_id] = new
            txn = {"id": f"cct_{next(_ids)}", "account": account_id, "delta": sign * int(amount), "reversed": False}
            self.c.txns[txn["id"]] = txn
            self.c.by_idem[idem] = txn
            self.c.writes += 1
            return txn

    async def credit(self, account_id, params=None, **kw):
        return await self._write(account_id, kw["amount"], kw["idempotency_key"], +1)

    async def debit(self, account_id, params=None, **kw):
        self.c.debit_calls += 1
        return await self._write(account_id, kw["amount"], kw["idempotency_key"], -1)

    async def reverse(self, account_id, params=None, **kw):
        if self.c.fail_reverses:
            raise CreemAPIError(503, "down", error="server_error")
        async with self.c.lock:
            txn = self.c.txns[kw["transaction_id"]]
            if txn["reversed"]:
                raise CreemAPIError(422, "already reversed", error="already_reversed")
            txn["reversed"] = True
            self.c.balances[account_id] -= txn["delta"]
            self.c.reversals += 1
            return {"id": f"cct_{next(_ids)}", "reversal_of": txn["id"]}

    async def balance(self, account_id, **_):
        return {"balance": str(self.c.balances[account_id])}


class FakeCheckouts:
    def __init__(self, creem):
        self.c = creem

    async def get(self, checkout_id):
        return self.c.checkout_store[checkout_id]

    async def create(self, params=None, **kw):
        self.c.created_checkouts.append({**(params or {}), **kw})
        return {"id": "ch_x", "checkout_url": "https://checkout.test/ch_x"}


class FakeProducts:
    def __init__(self, creem):
        self.c = creem

    async def create(self, params=None, *, idempotency_key=None, **kw):
        if idempotency_key in self.c.product_store:
            return self.c.product_store[idempotency_key]
        p = {"id": f"prod_{next(_ids)}", **(params or {})}
        self.c.product_store[idempotency_key] = p
        return p


class FakeTransactions:
    def __init__(self, creem):
        self.c = creem

    async def get(self, transaction_id):
        return {"id": transaction_id, "customer": self.c.txn_customers[transaction_id]}


class FakeRefunds:
    """POST /v1/refunds: a full refund of what is left on the transaction, so a second one has nothing to refund."""

    def __init__(self, creem):
        self.c = creem

    async def create(self, params=None, **kw):
        tid = {**(params or {}), **kw}["transaction_id"]
        self.c.refund_calls.append(tid)
        if self.c.fail_refunds or tid in self.c.refunded:
            raise CreemAPIError(400, "not refundable", error="bad_request")
        self.c.refunded.add(tid)
        return {"id": f"ref_{next(_ids)}", "status": self.c.refund_status, "transaction": {"id": tid}}


class FakeSubscriptions:
    def __init__(self, creem):
        self.c = creem

    async def cancel(self, subscription_id, params=None, **kw):
        self.c.cancels.append((subscription_id, {**(params or {}), **kw}.get("mode")))
        return {"id": subscription_id, "status": "canceled"}


class FakeCreem:
    """Same namespaces as creem.AsyncCreem: .credits, .checkouts, .products, .transactions, .refunds, .subscriptions."""

    def __init__(self):
        self.lock = asyncio.Lock()
        self.accounts, self.balances, self.txns, self.by_idem = {}, {}, {}, {}
        self.checkout_store, self.product_store, self.txn_customers = {}, {}, {}
        self.writes = self.debit_calls = self.reversals = 0
        self.fail_next_debit = False
        self.fail_reverses = False
        self.refund_calls, self.refunded, self.cancels, self.created_checkouts = [], set(), [], []
        self.fail_refunds = False
        self.refund_status = "succeeded"
        self.credits = FakeCredits(self)
        self.checkouts = FakeCheckouts(self)
        self.products = FakeProducts(self)
        self.transactions = FakeTransactions(self)
        self.refunds = FakeRefunds(self)
        self.subscriptions = FakeSubscriptions(self)


PRICING_PAGE = "# Pricing\n\nStarter: Free\n\nPro: €49 / month\n"


class FakeTM:
    def __init__(self, captures: dict[str, list[tuple[str, str]]] | None = None, fail_fetch: bool = False):
        self.captures = captures or {}
        self.fail_fetch = fail_fetch
        self.fetches = 0

    async def newest_capture(self, url, as_of):
        caps = [t for t, _ in self.captures.get(url, []) if as_of is None or t <= as_of]
        return max(caps) if caps else None

    async def versions(self, url, *, start=None, end=None, collapse="none", limit=1000):
        return sorted((t for t, _ in self.captures.get(url, [])), reverse=True)

    async def fetch(self, url, as_of, **_):
        self.fetches += 1
        await asyncio.sleep(random.random() * 0.002)
        if self.fail_fetch:
            return PageRead(url, "failed", None, None, None, False, "upstream")
        caps = [(t, c) for t, c in self.captures.get(url, []) if as_of is None or t <= as_of]
        if not caps:
            return PageRead(url, "not_captured", None, None, None, False, "version_not_found")
        t, c = max(caps)
        return PageRead(url, "ok", t, "Pricing", c, False, None)


class FakeExtractor:
    """Deterministic 'Claude': reads 'Name: €N' lines. Includes one invented plan to prove verification drops it."""

    def __init__(self, fail: bool = False):
        self.fail = fail
        self.calls = 0

    async def extract(self, kind, content, captured_at=None):
        self.calls += 1
        if self.fail:
            raise RuntimeError("model unavailable")
        if kind != "pricing":
            return [], [], "fake-model"
        plans = []
        for line in content.splitlines():
            if ":" in line:
                name, price = (x.strip() for x in line.split(":", 1))
                free = price.lower() == "free"
                amount = 0 if free else float("".join(ch for ch in price if ch.isdigit()) or 0)
                plans.append(Plan(name=name, amount=amount, currency="EUR", period="month", is_free=free, quote=line))
        plans.append(Plan(name="Ghost", amount=999, currency="EUR", period="month", is_free=False, quote="Ghost: €999"))
        kept, dropped = verify("pricing", PricingExtraction(plans=plans), content)
        return kept, dropped, "fake-model"
