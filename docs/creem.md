# CREEM: payments for Elfred

Checked against docs.creem.io on 3 Dec 2026.

## Setup
- Hackathon: the team pass at https://creem.io/arctic-express-26 (create a team store, redeem the team code). It covers $10,000 of fee-free volume.
- **Test mode** uses base URL `https://test-api.creem.io/v1`; live is `https://api.creem.io/v1`. Test API keys are in the dashboard with the **Test Mode** toggle (bottom of the left sidebar) switched on. Source: https://docs.creem.io/getting-started/test-mode , https://docs.creem.io/api-reference/introduction
- Auth header: `x-api-key: creem_...`
- Webhook secret: in the dashboard under **Developers → Webhook**. Source: https://docs.creem.io/code/webhooks
- `.env`: `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`, `CREEM_API_BASE=https://test-api.creem.io/v1`, `APP_URL=http://localhost:5173`

## Test cards (any future expiry, any CVC)
| card | result |
|---|---|
| `4111 1111 1111 1111` | success |
| `4507 9900 0000 0028` | declined |
| `4507 9900 0000 0010` | insufficient funds |
| `4507 9900 0000 0044` | incorrect CVC |

Source: https://docs.creem.io/getting-started/test-mode.md

## Products (create once, store the ids)
`POST /v1/products`. Required fields: `name`, `description`, `price` (in **cents**, minimum 100), `currency` (`"EUR"`), `billing_type` (`"onetime"`). Optional: `default_success_url`, `tax_category: "saas"`, and `external_id` (makes the call an upsert, so it's safe to re-run). Source: https://docs.creem.io/api-reference/endpoint/create-product , https://docs.creem.io/llms-full.txt

```bash
B=https://test-api.creem.io/v1
for p in "single|Single report|1500" "founder|Founder self-check|2900" "live|Live meeting|4900" "pack10|Investor pack (10 reports)|9900"; do
  IFS='|' read id name price <<<"$p"
  curl -s -X POST $B/products -H "x-api-key: $CREEM_API_KEY" -H "Content-Type: application/json" \
    -d "{\"name\":\"$name\",\"description\":\"Elfred $name\",\"price\":$price,\"currency\":\"EUR\",\"billing_type\":\"onetime\",\"tax_category\":\"saas\",\"external_id\":\"elfred-$id\"}" | jq '{id,name,price}'
done
```
Put the returned ids in `.env` as `CREEM_PRODUCT_SINGLE`, `_FOUNDER`, `_LIVE` and `_PACK10`. The `Product` keys match `packages/shared` (`single | pack10 | founder | live`).

## Checkout: `POST /v1/checkouts`
Body: `product_id` (required), `request_id` (your id, echoed back and usable as an idempotency key), `success_url`, `metadata` (free key/values), `customer: { email }`, `units`. Response: `{ id, mode, status: "pending", checkout_url, product, request_id, metadata }`. Source: https://docs.creem.io/skills/creem-api/REFERENCE , https://docs.creem.io/api-reference/endpoint/create-checkout

After payment the buyer lands on `success_url?checkout_id=…&order_id=…&customer_id=…&product_id=…&request_id=…&signature=…`. The `signature` covers those params, signed with your API key. **Don't grant credits from the redirect.** Use the webhook. Source: https://docs.creem.io/features/one-time-payment

```ts
// apps/api: POST /api/checkout  { product } -> { checkoutUrl }
import type { Product } from "@sgg/shared";

const CREEM = process.env.CREEM_API_BASE ?? "https://test-api.creem.io/v1";
const PRODUCT_IDS: Record<Product, string> = {
  single: process.env.CREEM_PRODUCT_SINGLE!,
  founder: process.env.CREEM_PRODUCT_FOUNDER!,
  live: process.env.CREEM_PRODUCT_LIVE!,
  pack10: process.env.CREEM_PRODUCT_PACK10!,
};

app.post("/api/checkout", async (c) => {
  const userId = c.req.header("x-user-id");
  const { product } = await c.req.json<{ product: Product }>();
  if (!userId || !(product in PRODUCT_IDS)) return c.json({ error: "bad_request" }, 400);
  const res = await fetch(`${CREEM}/checkouts`, {
    method: "POST",
    headers: { "x-api-key": process.env.CREEM_API_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify({
      product_id: PRODUCT_IDS[product],
      request_id: `${userId}:${product}:${Date.now()}`,
      success_url: `${process.env.APP_URL}/success?product=${product}`,
      metadata: { userId, product },
    }),
  });
  if (!res.ok) return c.json({ error: "checkout_failed", detail: await res.text() }, 502);
  const checkout = (await res.json()) as { checkout_url: string };
  return c.json({ checkoutUrl: checkout.checkout_url });
});
```
The web app's `/success` page already polls `GET /api/me` until credits go up, so the webhook just has to land.

## Webhook
- Events include `checkout.completed`, `refund.created`, `dispute.created` and the `subscription.*` family. Source: https://docs.creem.io/code/sdks/ai-agents.md
- Signature: header **`creem-signature`** = hex **HMAC-SHA256** of the **raw request body**, keyed with the webhook secret. Source: https://docs.creem.io/code/webhooks , https://docs.creem.io/learn/webhooks/verify-webhook-requests
- Retries: after 30s, 5m, 30m and 6h (5 attempts in total). **The handler must be idempotent**: key it on `event.id` or `object.order.id`.
- `checkout.completed` payload, the parts we need:
```json
{ "id": "evt_…", "eventType": "checkout.completed", "created_at": 1728734325927,
  "object": { "id": "ch_…", "object": "checkout", "request_id": "…", "status": "completed",
    "order": { "id": "ord_…", "amount": 1500, "currency": "EUR", "status": "paid", "transaction": "tran_…" },
    "product": { "id": "prod_…", "name": "Single report", "price": 1500 },
    "customer": { "id": "cust_…", "email": "…" },
    "metadata": { "userId": "…", "product": "single" } } }
```
Source: https://docs.creem.io/code/webhooks

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { PRODUCTS, type Product } from "@sgg/shared";

app.post("/api/webhooks/creem", async (c) => {
  const raw = await c.req.text(); // raw body, before any JSON parsing
  const sig = c.req.header("creem-signature") ?? "";
  const expected = createHmac("sha256", process.env.CREEM_WEBHOOK_SECRET!).update(raw).digest("hex");
  const ok = sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  if (!ok) return c.json({ error: "invalid_signature" }, 401);

  const event = JSON.parse(raw);
  if (event.eventType === "checkout.completed") {
    const { userId, product } = event.object.metadata ?? {};
    const orderId = event.object.order?.id ?? event.object.id;
    if (userId && product in PRODUCTS) {
      // idempotent: INSERT OR IGNORE on orderId, then add credits only if inserted
      grantCredits({ userId, product: product as Product, orderId, amount: PRODUCTS[product as Product].credits });
    }
  }
  return c.json({ received: true });
});
```
The official SDK (`npm i creem`) also has `constructWebhookEventEntity(body, headers, { secret })` from `creem/webhooks`. Source: https://docs.creem.io/getting-started/quickstart

**Local testing:** CREEM has to reach the webhook, so expose port 8787 with a tunnel (`cloudflared tunnel --url http://localhost:8787` or ngrok) and register `https://…/api/webhooks/creem` in the test-mode dashboard.

## Refund on failed scan
- **Our story is an internal credit refund.** When a scan fails, put the credit back in our own ledger and emit `{ type: 'error', refunded: true }`. No money moves, because the credit was prepaid.
- A real money refund exists if wanted: `POST /v1/refunds` with `{ transaction_id }` (from `object.order.transaction`) issues a **full** refund. Status is `pending | succeeded | failed | …`. Source: https://docs.creem.io/llms-full.txt , https://docs.creem.io/api-reference/endpoint/refund-payment

## Worth knowing: CREEM Customer Credits (it can hold the balance for us)
CREEM has a native credit ledger, which strengthens the "CREEM is central" judging criterion. Source: https://docs.creem.io/features/customer-credits/introduction , https://docs.creem.io/guides/safe-metered-ai-image-video-generator
- `POST /v1/customer-credits/accounts` `{ customer_id, name: "reports", unit_label: "reports" }` → account `cca_…`
- `POST /v1/customer-credits/accounts/{id}/debit` `{ amount: "1", reference: scanId, idempotency_key: scanId }`. If the balance is too low it returns **422 `insufficient_balance`**, which maps to our 402.
- `POST /v1/customer-credits/accounts/{id}/credit` `{ amount: "1", reference: scanId, idempotency_key: "refund-"+scanId }` gives a credit back when a scan fails.
- `GET /v1/customer-credits/accounts/{id}/balance`
- Credit packs can be products that grant credits automatically on purchase. In that case **don't** also add credits from `checkout.completed` (that would double-count); listen for `credits.granted` instead.
- Catch: it's keyed by CREEM `customer_id`, which only exists after the first checkout. UNVERIFIED whether an account can be created before a purchase or keyed by our own user id.
- Recommendation: **keep our own SQLite ledger for the demo** (it works before any purchase and lets us show "3 free reports"). Mention Customer Credits as the production path, or switch to it if time allows. Amounts are sent as strings.


## Findings from the live test store (apps/watch, 3 Dec)
- `default_success_url` and `success_url` must be real URLs: `http://localhost:…` is refused (`default_success_url must be a URL address`). Only set them when the app has a public https address.
- **Customer credits** (`/v1/customer-credits/accounts/{id}/credit|debit|reverse|balance`) work in test mode. A repeated write with the same `idempotency_key` returns the same transaction. Reversing a transaction twice succeeds without changing the balance.
- An overdraft is `422` with body `{"error":{"code":"insufficient_balance",…}}`. The Python SDK (`creem` 0.4.0) raises it without the code, so treat any `422` on a debit as "no credits".
- Without a public URL, create the webhook with `"delivery_mode": "cli"` and drain `GET /v1/webhooks/{id}/events/pending` (ack with `{"status_code": 200}`). `apps/watch` does this in its poller.
