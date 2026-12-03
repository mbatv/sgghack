"""CREEM: products, checkout, credits, receipts, webhooks and the agent marketplace.

Money rules:
  * Every CREEM write carries an idempotency key derived from our own ids (order id, request id), so a retry,
    a duplicate webhook or a double click can never credit or debit twice.
  * A receipt is charged only after a free Time Machine check shows a snapshot exists.
  * Anything that fails after the debit reverses it, once (the reversal id is recorded).
  * API keys are stored hashed; a raw key is shown once.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from creem import AsyncCreem, CreemAPIError
from loguru import logger

from .config import Settings
from .db import Database, now_iso
from .elfred import Extractor, content_hash, extract_cached
from .facts import EXTRACTOR_VERSION, KINDS
from .pipeline import store_snapshot
from .receipts import Signer, issue
from .timemachine import TimeMachine

RECEIPT_PRODUCT = "receipts"
WATCHLIST_PRODUCT = "watchlist"
WEB_PRODUCTS = {
    "single": ("Single report", 1500, 1),
    "pack10": ("Investor pack (10 reports)", 9900, 10),
    "founder": ("Founder self-check", 2900, 1),
    "live": ("Live meeting", 4900, 1),
}
ENV_NAME = "NAUGHTY_OR_NICE_API_KEY"
# A product's price can't change in place: a new version is a new CREEM product. Receipts v2 = €9 (v1 was €5); the old
# id is still recognised so a v1 checkout that completes later is fulfilled.
PRODUCT_VERSIONS = {RECEIPT_PRODUCT: 2}
PENDING_ADD_STALE = timedelta(minutes=15)  # longer than discovery's 240 s timeout
_background: set[asyncio.Task] = set()  # keeps fire-and-forget tasks alive until they finish


def product_setting(kind: str) -> str:
    v = PRODUCT_VERSIONS.get(kind, 1)
    return f"creem_product_{kind}" if v == 1 else f"creem_product_{kind}_v{v}"


class BillingError(Exception):
    def __init__(self, status: int, code: str, message: str, charged: bool = False):
        super().__init__(message)
        self.status, self.code, self.message, self.charged = status, code, message, charged


def hash_key(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def verify_creem_signature(secret: str, raw_body: bytes, signature: str | None) -> bool:
    if not secret or not signature:
        return False
    expected = hmac.new(secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


@dataclass
class KeyRow:
    key_hash: str
    customer_id: str | None
    account_id: str | None
    is_test: bool
    source: str


class Billing:
    def __init__(self, db: Database, creem: AsyncCreem, tm: TimeMachine, extractor: Extractor, signer: Signer,
                 settings: Settings):
        self.db, self.creem, self.tm, self.extractor, self.signer, self.s = db, creem, tm, extractor, signer, settings

    # ---- products ---------------------------------------------------------------------------------

    async def ensure_products(self, kinds: tuple[str, ...] | None = None) -> dict[str, str]:
        """Create the requested products once and remember their IDs."""
        specs = {
            RECEIPT_PRODUCT: dict(
                name=f"Receipt pack ({self.s.receipts_per_pack} receipts)",
                description=f"{self.s.receipts_per_pack} signed receipts: the dated, quoted record of what a company page "
                            "said, from Keenable Time Machine. One credit per receipt; no snapshot, no charge.",
                price=900, currency="EUR", billing_type="onetime", tax_category="saas",
            ),
            WATCHLIST_PRODUCT: dict(
                name="Naughty or Nice watchlist",
                description=f"Watch up to {self.s.watchlist_limit} companies: Elfred checks their pricing, positioning "
                            "and customer pages and shows which ones turn naughty, with receipts.",
                price=2900, currency="EUR", billing_type="recurring", billing_period="every-month", tax_category="saas",
            ),
        }
        specs.update({
            kind: dict(name=name, description=name, price=price, currency="EUR", billing_type="onetime", tax_category="saas")
            for kind, (name, price, _) in WEB_PRODUCTS.items()
        })
        out: dict[str, str] = {}
        for kind in kinds or tuple(specs):
            spec = specs[kind]
            existing = self.db.get_setting(product_setting(kind))
            if existing:
                out[kind] = existing
                continue
            if self.s.public_base_url.startswith("https://"):  # CREEM refuses localhost URLs
                spec = {**spec, "default_success_url": f"{self.s.public_base_url}/non/checkout/return"}
            product = await self.creem.products.create(
                spec,
                idempotency_key=f"non-product-{kind}-v{PRODUCT_VERSIONS.get(kind, 1)}",
            )
            self.db.set_setting(product_setting(kind), product["id"])
            out[kind] = product["id"]
        return out

    def product_kind(self, product_id: str) -> str | None:
        for kind in (RECEIPT_PRODUCT, WATCHLIST_PRODUCT, *WEB_PRODUCTS):
            if product_id in (self.db.get_setting(product_setting(kind)), self.db.get_setting(f"creem_product_{kind}")):
                return kind
        return None

    async def create_checkout(self, kind: str, *, metadata: dict | None = None, success_url: str | None = None) -> str:
        product_id = self.db.get_setting(product_setting(kind))
        if not product_id and kind in WEB_PRODUCTS:
            product_id = (await self.ensure_products((kind,)))[kind]
        if not product_id:
            raise BillingError(503, "not_configured", "Products are not set up yet: run `non setup-creem`.")
        params = {"product_id": product_id, "request_id": "non_" + secrets.token_hex(8)}
        target = success_url or f"{self.s.public_base_url}/non/checkout/return"
        if target.startswith("https://"):  # CREEM refuses localhost URLs
            params["success_url"] = target
        if metadata:
            params["metadata"] = metadata
        checkout = await self.creem.checkouts.create(**params)
        return checkout["checkout_url"]

    # ---- credits accounts and keys ----------------------------------------------------------------

    async def ensure_account(self, customer_id: str) -> str:
        row = self.db.one("SELECT credits_account_id FROM api_keys WHERE creem_customer_id = ? AND credits_account_id IS NOT NULL",
                          (customer_id,))
        if row:
            return row["credits_account_id"]
        listing = await self.creem.credits.list_accounts(customer_id=customer_id, limit=100)
        for acc in listing.get("data") or listing.get("items") or []:
            if (acc.get("name") or "").lower() == "receipts" and acc.get("status", "active") == "active":
                return acc["id"]
        try:
            acc = await self.creem.credits.create_account(customer_id=customer_id, name="receipts", unit_label="receipts")
            return acc["id"]
        except CreemAPIError as exc:
            if exc.status == 409:  # created concurrently: the name is unique per customer
                listing = await self.creem.credits.list_accounts(customer_id=customer_id, limit=100)
                for acc in listing.get("data") or listing.get("items") or []:
                    if (acc.get("name") or "").lower() == "receipts":
                        return acc["id"]
            raise

    def _new_key(self, *, customer_id: str | None, account_id: str | None, source: str, grant_id: str | None = None,
                 is_test: bool = False) -> str:
        raw = "non_" + ("test_" if is_test else "") + secrets.token_urlsafe(32)
        self.db.run(
            "INSERT INTO api_keys (key_hash, key_hint, creem_customer_id, credits_account_id, grant_id, source, is_test, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (hash_key(raw), raw[-4:], customer_id, account_id, grant_id, source, int(is_test), now_iso()),
        )
        return raw

    def auth(self, raw_key: str | None) -> KeyRow:
        if not raw_key:
            raise BillingError(401, "missing_key", "Send your key as `Authorization: Bearer <key>`.")
        row = self.db.one("SELECT * FROM api_keys WHERE key_hash = ?", (hash_key(raw_key.strip()),))
        if row is None or row["disabled"]:
            raise BillingError(401, "invalid_key", "Unknown or disabled key.")
        return KeyRow(row["key_hash"], row["creem_customer_id"], row["credits_account_id"], bool(row["is_test"]), row["source"])

    async def balance(self, key: KeyRow) -> int:
        if not key.account_id:
            return 0
        b = await self.creem.credits.balance(key.account_id)
        return int(b["balance"])

    # ---- fulfilment (checkout return page and checkout.completed webhook both land here) ----------

    async def fulfil_checkout(self, checkout_id: str) -> dict:
        """Grants what a paid checkout bought. Safe to call any number of times for the same checkout."""
        checkout = await self.creem.checkouts.get(checkout_id)  # never trust the browser: ask CREEM
        if checkout.get("status") != "completed":
            raise BillingError(409, "checkout_not_completed", f"Checkout is {checkout.get('status')}.")
        order = checkout.get("order") or {}
        order_id = order.get("id") if isinstance(order, dict) else order
        customer = checkout.get("customer") or {}
        customer_id = customer.get("id") if isinstance(customer, dict) else customer
        product = checkout.get("product") or {}
        product_id = product.get("id") if isinstance(product, dict) else product
        units = int(checkout.get("units") or 1)
        if not (order_id and customer_id and product_id):
            raise BillingError(502, "incomplete_checkout", "CREEM checkout is missing order, customer or product.")
        if isinstance(order, dict) and order.get("status") not in (None, "paid", "completed"):
            raise BillingError(409, "order_not_paid", f"Order is {order.get('status')}.")
        kind = self.product_kind(product_id)
        if kind is None:
            raise BillingError(400, "unknown_product", "That product is not sold here.")
        metadata = checkout.get("metadata") or {}
        web_uid = metadata.get("uid")
        pending_add = None
        if web_uid and kind == WATCHLIST_PRODUCT and isinstance(metadata.get("pendingAdd"), str):
            sub = checkout.get("subscription")
            pending_add = {"query": metadata["pendingAdd"][:253],
                           "transaction_id": order.get("transaction") if isinstance(order, dict) else None,
                           "subscription_id": sub.get("id") if isinstance(sub, dict) else sub}
        return await self._grant_order(order_id=order_id, checkout_id=checkout_id, customer_id=customer_id,
                                       product_id=product_id, kind=kind, units=units,
                                       subscription=checkout.get("subscription"), web_uid=web_uid,
                                       pending_add=pending_add)

    async def _grant_order(self, *, order_id: str, checkout_id: str | None, customer_id: str, product_id: str,
                           kind: str, units: int, subscription: Any = None, grant_id: str | None = None,
                           web_uid: str | None = None, pending_add: dict | None = None) -> dict:
        prev = None  # the customer's entitlement before this order, restored if this order is refunded
        with self.db.tx() as conn:
            conn.execute(
                "INSERT OR IGNORE INTO orders (order_id, checkout_id, customer_id, product_id, product_kind, units) VALUES (?, ?, ?, ?, ?, ?)",
                (order_id, checkout_id, customer_id, product_id, kind, units),
            )
            first = conn.execute("SELECT fulfilled_at FROM orders WHERE order_id = ?", (order_id,)).fetchone()["fulfilled_at"] is None
            if kind == WATCHLIST_PRODUCT and first:  # only once: a replayed return page must not undo a refund
                sub_id = subscription.get("id") if isinstance(subscription, dict) else subscription
                prev = conn.execute("SELECT watchlist_until, subscription_id FROM entitlements WHERE customer_id = ? "
                                    "AND subscription_id IS NOT ?", (customer_id, sub_id)).fetchone()
                period_end = subscription.get("current_period_end_date") if isinstance(subscription, dict) else None
                conn.execute(
                    "INSERT INTO entitlements (customer_id, watchlist_until, subscription_id) VALUES (?, ?, ?) "
                    "ON CONFLICT(customer_id) DO UPDATE SET watchlist_until = excluded.watchlist_until, subscription_id = excluded.subscription_id",
                    (customer_id, period_end or "9999-12-31T00:00:00Z", sub_id),
                )
        account_id = await self.ensure_account(customer_id) if kind not in WEB_PRODUCTS else None
        credits_txn = None
        if kind == RECEIPT_PRODUCT:
            txn = await self.creem.credits.credit(
                account_id, amount=str(units * self.s.receipts_per_pack), reference=f"order:{order_id}",
                idempotency_key=f"non-order-{order_id}",
            )
            credits_txn = txn.get("id")

        raw_key = None
        with self.db.tx() as conn:
            row = conn.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
            existing_key = conn.execute(
                "SELECT key_hash FROM api_keys WHERE creem_customer_id = ? AND disabled = 0 AND grant_id IS NULL", (customer_id,)
            ).fetchone()
            if row["fulfilled_at"] is None:
                if kind not in WEB_PRODUCTS and existing_key is None and grant_id is None:
                    raw_key = "non_" + secrets.token_urlsafe(32)
                    conn.execute(
                        "INSERT INTO api_keys (key_hash, key_hint, creem_customer_id, credits_account_id, source, created_at) "
                        "VALUES (?, ?, ?, ?, 'checkout', ?)",
                        (hash_key(raw_key), raw_key[-4:], customer_id, account_id, now_iso()),
                    )
                conn.execute(
                    "UPDATE orders SET fulfilled_at = ?, credits_txn_id = COALESCE(credits_txn_id, ?), pending_key = ?, "
                    "key_hash = ? WHERE order_id = ?",
                    (now_iso(), credits_txn, raw_key, hash_key(raw_key) if raw_key else (existing_key["key_hash"] if existing_key else None), order_id),
                )
                if web_uid:
                    from .contract import grant_web_purchase

                    uid_ = str(web_uid)[:80]
                    if pending_add:
                        was = conn.execute("SELECT watchlist, plan_customer_id FROM web_users WHERE uid = ?", (uid_,)).fetchone()
                        conn.execute(
                            "INSERT OR IGNORE INTO pending_adds (order_id, uid, query, customer_id, transaction_id, subscription_id, "
                            "prev_watchlist, prev_plan_customer_id, prev_until, prev_subscription_id, created_at, updated_at) "
                            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            (order_id, uid_, pending_add["query"], customer_id, pending_add["transaction_id"],
                             pending_add["subscription_id"], was["watchlist"] if was else 0, was["plan_customer_id"] if was else None,
                             prev["watchlist_until"] if prev else None, prev["subscription_id"] if prev else None,
                             now_iso(), now_iso()))
                    grant_web_purchase(conn, uid_, kind, units, self.s.receipts_per_pack, customer_id=customer_id)
        if pending_add:  # discovery can take minutes: never inside the webhook's time budget
            task = asyncio.get_running_loop().create_task(self.finish_pending_add(order_id))
            _background.add(task)
            task.add_done_callback(_background.discard)
        return {"order_id": order_id, "kind": kind, "customer_id": customer_id, "account_id": account_id}

    # ---- website check bought with the watchlist ----------------------------------------------------

    async def finish_pending_add(self, order_id: str) -> None:
        """Add the company the buyer asked for. Only "no website found" refunds and cancels this purchase."""
        from .companies import CompanyNotFound, DailyLimit, ensure_company
        from .contract import add_own

        stale = (datetime.now(UTC) - PENDING_ADD_STALE).strftime("%Y-%m-%dT%H:%M:%SZ")
        with self.db.tx() as conn:  # claim it, so the webhook task and the poller never both run it
            row = conn.execute("SELECT * FROM pending_adds WHERE order_id = ? AND (status = 'pending' OR "
                               "(status = 'working' AND updated_at < ?))", (order_id, stale)).fetchone()
            if row is None:
                return
            conn.execute("UPDATE pending_adds SET status = 'working', updated_at = ? WHERE order_id = ?", (now_iso(), order_id))
        query = row["query"]
        try:
            company_id = await asyncio.to_thread(ensure_company, query)
        except CompanyNotFound:
            await self._refund_pending_add(row)
            return
        except Exception as exc:  # timeouts, outages, the daily cap: not "no website", so no refund
            logger.warning(f"pending add {order_id}: {exc!r}")
            why = f" {exc}" if isinstance(exc, DailyLimit) else ""
            self._set_pending(order_id, "failed", f"We couldn't add {query} right now.{why} Your watchlist is active: "
                                                  "add it again from the watchlist page.")
            return
        with self.db.tx() as conn:
            add_own(conn, row["uid"], company_id)
            conn.execute("UPDATE pending_adds SET status = 'added', company_id = ?, message = ?, updated_at = ? WHERE order_id = ?",
                         (company_id, f"{query} is on your watchlist. Elfred tells you when it changes.", now_iso(), order_id))

    def _set_pending(self, order_id: str, status: str, message: str) -> None:
        self.db.run("UPDATE pending_adds SET status = ?, message = ?, updated_at = ? WHERE order_id = ?",
                    (status, message, now_iso(), order_id))

    async def _refund_pending_add(self, row) -> None:
        order_id, query = row["order_id"], row["query"]
        with self.db.tx() as conn:  # one refund attempt per order, ever: CREEM refunds the full remaining amount
            if conn.execute("UPDATE pending_adds SET status = 'refunding', updated_at = ? WHERE order_id = ? AND status = 'working'",
                            (now_iso(), order_id)).rowcount == 0:
                return
        lead = f"We couldn't find a website for {query}."
        try:
            if not row["transaction_id"]:
                raise RuntimeError("the payment has no transaction id")
            refund = await self.creem.refunds.create(transaction_id=row["transaction_id"])
            status = (refund or {}).get("status") or "pending"
            if status in ("failed", "canceled"):
                raise RuntimeError(f"CREEM answered {status}")
        except Exception:
            logger.exception(f"refund for order {order_id} failed")
            self._set_pending(order_id, "refund_failed",
                              f"{lead} The automatic refund did not go through, so your watchlist stays active. "
                              "Contact us and we'll refund you by hand.")
            return
        if status not in ("succeeded", "pending"):  # e.g. requiresAction: started, not done; keep the plan
            self._set_pending(order_id, "refund_unknown",
                              f"{lead} A refund was started but needs a manual step (status: {status}), so your watchlist "
                              "stays active. Contact us and we'll finish it.")
            return
        cancelled = True
        if row["subscription_id"]:
            try:
                await self.creem.subscriptions.cancel(row["subscription_id"], mode="immediate")
            except Exception:
                logger.exception(f"cancelling subscription {row['subscription_id']} failed")
                cancelled = False
        now = now_iso()
        with self.db.tx() as conn:
            # Put back what this order replaced, but only where nothing newer has replaced it since.
            conn.execute("UPDATE entitlements SET watchlist_until = COALESCE(?, ?), subscription_id = COALESCE(?, subscription_id) "
                         "WHERE customer_id = ? AND subscription_id IS ?",
                         (row["prev_until"], now, row["prev_subscription_id"], row["customer_id"], row["subscription_id"]))
            still_paid = conn.execute("SELECT 1 FROM entitlements WHERE customer_id = ? AND watchlist_until > ?",
                                      (row["customer_id"], now)).fetchone()
            if not still_paid:  # another paid order of this customer keeps the browser's access
                conn.execute("UPDATE web_users SET watchlist = ?, plan_customer_id = ? WHERE uid = ? AND plan_customer_id IS ?",
                             (row["prev_watchlist"], row["prev_plan_customer_id"], row["uid"], row["customer_id"]))
            done = "has been refunded" if status == "succeeded" else "refund has been requested (status: pending)"
            tail = (" and the subscription is cancelled." if cancelled else
                    ", but we couldn't cancel the subscription automatically: contact us so you aren't charged again.")
            conn.execute("UPDATE pending_adds SET status = 'refunded', message = ?, updated_at = ? WHERE order_id = ?",
                         (f"{lead} Your payment {done}{tail}", now, order_id))

    async def resume_pending_adds(self) -> None:
        """Poller: restart adds a crash interrupted. A refund that was in flight is not retried, only reported."""
        stale = (datetime.now(UTC) - PENDING_ADD_STALE).strftime("%Y-%m-%dT%H:%M:%SZ")
        for row in self.db.all("SELECT order_id, query FROM pending_adds WHERE status = 'refunding' AND updated_at < ?", (stale,)):
            self._set_pending(row["order_id"], "refund_unknown",
                              f"We couldn't find a website for {row['query']}. A refund was started but we couldn't confirm it: "
                              "contact us and we'll check.")
        for row in self.db.all("SELECT order_id FROM pending_adds WHERE status = 'pending' OR "
                               "(status = 'working' AND updated_at < ?)", (stale,)):
            task = asyncio.get_running_loop().create_task(self.finish_pending_add(row["order_id"]))
            _background.add(task)
            task.add_done_callback(_background.discard)

    def reveal_key_once(self, checkout_id: str) -> str | None:
        """The raw key for a fresh purchase, shown on the return page exactly once."""
        with self.db.tx() as conn:
            row = conn.execute("SELECT order_id, pending_key FROM orders WHERE checkout_id = ?", (checkout_id,)).fetchone()
            if row is None or not row["pending_key"]:
                return None
            conn.execute("UPDATE orders SET pending_key = NULL WHERE order_id = ?", (row["order_id"],))
            return row["pending_key"]

    # ---- receipts ---------------------------------------------------------------------------------

    async def request_receipt(self, key: KeyRow, *, url: str, kind: str, as_of: str | None, client_idempotency_key: str | None) -> dict:
        if kind not in KINDS:
            raise BillingError(400, "invalid_kind", f"kind must be one of {', '.join(KINDS)}.")
        if not url.startswith(("http://", "https://")) or len(url) > 2048:
            raise BillingError(400, "invalid_url", "url must be an absolute http(s) URL.")
        if key.is_test or not key.account_id:
            raise BillingError(402, "no_credits", "This key has no credit account. Buy a receipt pack.")

        idem = f"{key.key_hash[:16]}:{client_idempotency_key or secrets.token_hex(12)}"
        req_id = "rq_" + hashlib.sha256(idem.encode()).hexdigest()[:20]
        with self.db.tx() as conn:
            prior = conn.execute("SELECT * FROM receipt_requests WHERE idempotency_key = ?", (idem,)).fetchone()
            if prior is None:
                conn.execute(
                    "INSERT INTO receipt_requests (id, key_hash, idempotency_key, url, kind, as_of, state, created_at, updated_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, 'started', ?, ?)",
                    (req_id, key.key_hash, idem, url, kind, as_of, now_iso(), now_iso()),
                )
        if prior is not None:
            return self._replay(prior)

        def set_state(state: str, **cols) -> None:
            sets = ", ".join(f"{k} = ?" for k in cols)
            self.db.run(f"UPDATE receipt_requests SET state = ?, updated_at = ?{', ' + sets if sets else ''} WHERE id = ?",
                        (state, now_iso(), *cols.values(), req_id))

        # 1. Free check first: no snapshot, no charge.
        captured = await self.tm.newest_capture(url, as_of)
        if captured is None:
            set_state("no_snapshot", error_code="no_snapshot")
            raise BillingError(404, "no_snapshot", "Keenable has no capture of that page at or before that date. You were not charged.")

        # 2. Debit one credit. CREEM enforces the balance atomically.
        try:
            txn = await self.creem.credits.debit(key.account_id, amount="1", reference=f"receipt:{req_id}",
                                                 idempotency_key=f"non-debit-{req_id}")
        except CreemAPIError as exc:
            # CREEM answers an overdraft with 422 insufficient_balance; the SDK does not surface the code, and a
            # debit has no other 422 cause we can fix (a frozen account cannot spend either).
            if exc.status in (402, 422):
                set_state("insufficient", error_code="insufficient_balance")
                raise BillingError(402, "insufficient_balance", "No receipts left. Buy another pack.") from exc
            set_state("debit_failed", error_code=f"creem_{exc.status}")
            raise BillingError(502, "billing_unavailable", "Could not charge the credit; you were not charged.") from exc
        set_state("charged", debit_txn_id=txn["id"])

        # 3. Read, extract, verify, sign. Any failure reverses the debit.
        try:
            read = await self.tm.fetch(url, as_of)
            if read.status != "ok" or not read.content:
                raise BillingError(404, "no_snapshot", f"The capture could not be read ({read.status}).")
            snapshot_id = store_snapshot(self.db, read, "time_machine")
            res = await extract_cached(self.db, self.extractor, kind, read.content)
            out = issue(
                self.db, self.signer, url=url, kind=kind, as_of_requested=as_of, acquired_at=read.acquired_at,
                sha256=content_hash(read.content), title=read.title, facts=res.facts, dropped=len(res.dropped),
                model=res.model, extractor_version=EXTRACTOR_VERSION,
                snapshot_url=f"{self.s.public_base_url}/non/snapshots/{snapshot_id}" if snapshot_id else None,
            )
            set_state("done", receipt_id=out["receipt"]["id"])
        except BaseException as exc:
            reversed_ok = await self._reverse(req_id, key.account_id, txn["id"])
            code = exc.code if isinstance(exc, BillingError) else "receipt_failed"
            set_state("reversed" if reversed_ok else "reverse_failed", error_code=code)
            if isinstance(exc, BillingError):
                exc.charged = not reversed_ok
                raise
            logger.exception("receipt failed after debit")
            raise BillingError(502, code, "Something failed after the charge; the credit was returned." if reversed_ok
                               else "Something failed and the refund of the credit also failed; it will be retried.",
                               charged=not reversed_ok) from exc
        out["balance"] = await self.balance(key)
        out["charged"] = True
        return out

    async def _reverse(self, req_id: str, account_id: str, debit_txn_id: str) -> bool:
        row = self.db.one("SELECT reverse_txn_id FROM receipt_requests WHERE id = ?", (req_id,))
        if row and row["reverse_txn_id"]:
            return True
        try:
            rev = await self.creem.credits.reverse(account_id, transaction_id=debit_txn_id)
        except CreemAPIError:
            logger.exception(f"reverse failed for {req_id}")
            return False
        self.db.run("UPDATE receipt_requests SET reverse_txn_id = ? WHERE id = ?", (rev.get("id") or "reversed", req_id))
        return True

    async def retry_failed_reversals(self) -> int:
        n = 0
        for r in self.db.all("SELECT r.*, k.credits_account_id FROM receipt_requests r JOIN api_keys k ON k.key_hash = r.key_hash "
                             "WHERE r.state = 'reverse_failed'"):
            if await self._reverse(r["id"], r["credits_account_id"], r["debit_txn_id"]):
                self.db.run("UPDATE receipt_requests SET state = 'reversed', updated_at = ? WHERE id = ?", (now_iso(), r["id"]))
                n += 1
        return n

    async def recover_stale_charges(self, older_than_minutes: int = 10) -> int:
        """A request stuck at 'charged' (the process died mid-receipt) is refunded, once."""
        from datetime import UTC, datetime, timedelta

        cutoff = (datetime.now(UTC) - timedelta(minutes=older_than_minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")
        n = 0
        for r in self.db.all("SELECT r.*, k.credits_account_id FROM receipt_requests r JOIN api_keys k ON k.key_hash = r.key_hash "
                             "WHERE r.state = 'charged' AND r.updated_at < ?", (cutoff,)):
            ok = await self._reverse(r["id"], r["credits_account_id"], r["debit_txn_id"])
            self.db.run("UPDATE receipt_requests SET state = ?, error_code = 'interrupted', updated_at = ? WHERE id = ? AND state = 'charged'",
                        ("reversed" if ok else "reverse_failed", now_iso(), r["id"]))
            n += 1
        return n

    # ---- watchlist --------------------------------------------------------------------------------

    def watchlist_entitled(self, key: KeyRow) -> bool:
        if not key.customer_id:
            return False
        row = self.db.one("SELECT watchlist_until FROM entitlements WHERE customer_id = ?", (key.customer_id,))
        return bool(row and row["watchlist_until"] and row["watchlist_until"] > now_iso())

    def watchlist(self, key: KeyRow) -> list[str]:
        return [r["company_id"] for r in self.db.all("SELECT company_id FROM watchlist WHERE customer_id = ? ORDER BY added_at",
                                                     (key.customer_id,))]

    def watchlist_add(self, key: KeyRow, company_id: str) -> None:
        if not self.watchlist_entitled(key):
            raise BillingError(402, "no_watchlist", "This key has no active watchlist subscription.")
        with self.db.tx() as conn:
            n = conn.execute("SELECT COUNT(*) n FROM watchlist WHERE customer_id = ?", (key.customer_id,)).fetchone()["n"]
            exists = conn.execute("SELECT 1 FROM watchlist WHERE customer_id = ? AND company_id = ?", (key.customer_id, company_id)).fetchone()
            if exists:
                return
            if n >= self.s.watchlist_limit:
                raise BillingError(409, "watchlist_full", f"Your watchlist already has {self.s.watchlist_limit} companies.")
            conn.execute("INSERT INTO watchlist (customer_id, company_id, added_at) VALUES (?, ?, ?)", (key.customer_id, company_id, now_iso()))

    def _replay(self, prior) -> dict:
        state = prior["state"]
        if state == "done":
            row = self.db.one("SELECT * FROM receipts WHERE id = ?", (prior["receipt_id"],))
            return {"receipt": json.loads(row["body_json"]), "signature": row["signature"], "algorithm": "ed25519",
                    "public_key": self.signer.public_key_b64, "replayed": True, "charged": True}
        if state in ("started", "charged"):
            raise BillingError(409, "in_progress", "That request is still being processed.")
        messages = {
            "no_snapshot": (404, "No capture of that page at or before that date. You were not charged."),
            "insufficient": (402, "No receipts left. Buy another pack."),
            "reversed": (502, "That request failed and its credit was returned."),
        }
        status, msg = messages.get(state, (502, f"That request ended as {state}."))
        raise BillingError(status, prior["error_code"] or state, msg, charged=state == "reverse_failed")

    # ---- webhooks ---------------------------------------------------------------------------------

    async def handle_webhook(self, raw_body: bytes, signature: str | None) -> tuple[int, dict]:
        secret = self.s.creem_webhook_secret or self.db.get_setting("creem_webhook_secret") or ""
        if not verify_creem_signature(secret, raw_body, signature):
            return 401, {"error": "bad signature"}
        event = json.loads(raw_body)
        etype = event.get("eventType")
        obj = event.get("object") or {}
        if etype == "marketplace.grant.requested":
            return 200, await self.handle_grant(obj)  # idempotent by operationId; reply carries the answer
        event_id = str(event.get("id") or "")
        if event_id and self.db.seen_webhook("creem", event_id, etype):
            return 200, {"ok": True, "duplicate": True}
        try:
            if etype == "checkout.completed":
                await self.fulfil_checkout(obj["id"])
            elif str(etype).startswith("subscription.") and self.db.one(
                    "SELECT 1 FROM pending_adds WHERE subscription_id = ? AND status IN ('refunding', 'refunded')", (obj.get("id"),)):
                pass  # we refunded and cancelled it: its later events must not bring the access back
            elif etype in ("subscription.active", "subscription.paid", "subscription.update"):
                cust = obj.get("customer")
                cust_id = cust.get("id") if isinstance(cust, dict) else cust
                if cust_id:
                    # A new subscription's event must not revive a lapsed record of another one: checkout.completed
                    # records it, and a refund restores what was there before.
                    self.db.run("INSERT INTO entitlements (customer_id, watchlist_until, subscription_id) VALUES (?, ?, ?) "
                                "ON CONFLICT(customer_id) DO UPDATE SET watchlist_until = excluded.watchlist_until "
                                "WHERE entitlements.subscription_id IS excluded.subscription_id OR entitlements.watchlist_until > ?",
                                (cust_id, obj.get("current_period_end_date") or "9999-12-31T00:00:00Z", obj.get("id"), now_iso()))
            elif etype in ("subscription.canceled", "subscription.expired"):
                self.db.run("UPDATE entitlements SET watchlist_until = ? WHERE subscription_id = ?",
                            (obj.get("current_period_end_date") or now_iso(), obj.get("id")))
        except Exception:
            self.db.forget_webhook("creem", event_id)  # let CREEM's retry try again
            raise
        return 200, {"ok": True}

    async def handle_grant(self, obj: dict) -> dict:
        op_id, grant_id, action = obj.get("operationId"), obj.get("grantId"), obj.get("action")
        if not (op_id and grant_id and action):
            return {"status": "failed", "failure_reason": "malformed ask"}
        prior = self.db.one("SELECT answer_json FROM marketplace_ops WHERE operation_id = ?", (op_id,))
        if prior:
            return json.loads(prior["answer_json"])
        try:
            answer = await self._grant_action(obj, grant_id, action)
        except Exception as exc:
            logger.exception("marketplace grant failed")
            return {"status": "pending"}  # CREEM asks again; nothing recorded, so the retry starts clean
        self.db.run("INSERT OR IGNORE INTO marketplace_ops (operation_id, grant_id, action, answer_json, created_at) VALUES (?, ?, ?, ?, ?)",
                    (op_id, grant_id, action, json.dumps(answer), now_iso()))
        stored = self.db.one("SELECT answer_json FROM marketplace_ops WHERE operation_id = ?", (op_id,))
        return json.loads(stored["answer_json"])

    async def _grant_action(self, obj: dict, grant_id: str, action: str) -> dict:
        order = obj.get("order") or {}
        is_test = bool(obj.get("test"))
        if action == "provision":
            existing = self.db.one("SELECT key_hash FROM api_keys WHERE grant_id = ?", (grant_id,))
            if existing:
                return {"status": "failed", "failure_reason": "grant already provisioned"}
            if is_test:
                raw = self._new_key(customer_id=None, account_id=None, source="marketplace_test", grant_id=grant_id, is_test=True)
                return {"status": "ready", "env": {ENV_NAME: raw}, "key_hint": raw[-4:], "account_ref": grant_id,
                        "entitlement": {"test": True}}
            txn = await self.creem.transactions.get(order["transactionId"])
            customer_id = txn["customer"] if isinstance(txn.get("customer"), str) else txn["customer"]["id"]
            await self._grant_order(order_id=order["id"], checkout_id=None, customer_id=customer_id,
                                    product_id=obj.get("productId"), kind=RECEIPT_PRODUCT, units=1, grant_id=grant_id)
            account_id = await self.ensure_account(customer_id)
            raw = self._new_key(customer_id=customer_id, account_id=account_id, source="marketplace", grant_id=grant_id)
            return {"status": "ready", "env": {ENV_NAME: raw}, "key_hint": raw[-4:], "account_ref": grant_id,
                    "entitlement": {"receipts": self.s.receipts_per_pack}}
        key = self.db.one("SELECT * FROM api_keys WHERE grant_id = ?", (grant_id,))
        if action == "top_up":
            if key is None:
                return {"status": "failed", "failure_reason": "unknown grant"}
            if key["is_test"]:
                return {"status": "ready"}
            await self._grant_order(order_id=order["id"], checkout_id=None, customer_id=key["creem_customer_id"],
                                    product_id=obj.get("productId"), kind=RECEIPT_PRODUCT, units=1, grant_id=grant_id)
            return {"status": "ready"}
        if action == "revoke":
            if key is not None:
                self.db.run("UPDATE api_keys SET disabled = 1 WHERE grant_id = ?", (grant_id,))
            return {"status": "ready"}
        if action == "revoke_credit":
            row = self.db.one("SELECT credits_txn_id FROM orders WHERE order_id = ?", (order.get("id"),))
            if key is not None and not key["is_test"] and row and row["credits_txn_id"]:
                try:
                    await self.creem.credits.reverse(key["credits_account_id"], transaction_id=row["credits_txn_id"])
                except CreemAPIError as exc:
                    # Credits already spent: CREEM has refunded the buyer; we cannot claw back used receipts.
                    logger.warning(f"revoke_credit for grant {grant_id}: reverse refused ({exc.status}); acknowledging")
            return {"status": "ready"}
        return {"status": "failed", "failure_reason": f"unknown action {action}"}
