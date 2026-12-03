# Keenable API: what Elfred needs

Checked against docs.keenable.ai on 3 Dec 2026. Every section links its source.

## Account and credits
- Sign up at https://app.keenable.ai/signup. On the Billing page, redeem promo code **ARCTIC27** for $300 (75,000 requests), valid until 6 Dec 23:59 Helsinki time. Source: https://artifacts.keenable.ai/arctic/
- Every search or fetch counts as one request. Organisations get 100,000 free requests a month, then **$4 per 1,000** (1 credit = $0.004). Source: https://artifacts.keenable.ai/arctic/ , https://docs.keenable.ai/api-reference/search
- Put the key in `apps/api/.env` as `KEENABLE_API_KEY=keen_...`.

## Base URL and auth
- Base URL: `https://api.keenable.ai`
- Header: `X-API-Key: keen_...`. `Authorization: Bearer keen_...` also works, but `X-API-Key` wins if both are sent. Source: https://docs.keenable.ai/api-reference
- Keyless fallback: `/v1/search/public` and `/v1/fetch/public` work without a key if you send an `X-Keenable-Title: Elfred` header. They're limited to 1,000 requests per hour and 10 per second per IP, and the fetch accepts one URL per call. Source: https://docs.keenable.ai/guides/keyless-access
- Rate limit with a key: **10 requests per second per organisation**. When exceeded you get `429` with a `Retry-After` header plus `retry_after_seconds` and `code: "rate_limit_per_second"`. Keep concurrency at 5 or fewer. Source: https://docs.keenable.ai/rate-limits

## SDK
`npm install keenable` (it reads `KEENABLE_API_KEY` from the environment). The documented TS example for fetch is:

```ts
import { Keenable } from "keenable";
const client = new Keenable();
const { results } = await client.fetch(["https://sledway.example/customers"], {
  prompt: "How many customer logos are shown? Answer with a number and the list of names.",
  maxAgeHours: 0, // 0 = read live
});
if (results[0].error) console.log(results[0].error.code);
```
Source: https://docs.keenable.ai/api-reference/fetch-post

Checked against `keenable` 0.5.0 (Python): the SDK has `search`, `fetch`, `monitors.*` (create, trigger, runs, …) and `verify_webhook`, but **no Time Machine methods**. `apps/watch` uses the SDK for live reads and monitors and a small REST client for Time Machine (`apps/watch/src/naughty_or_nice/timemachine.py`).

API keys start with `keen_`. A bare UUID is rejected as `401 invalid_api_key: Malformed API key`.

## Search: `POST /v1/search`
Request body (only `query` is required):

| field | type | notes |
|---|---|---|
| `query` | string | Quoted phrases, `site:` and `-` work as operators |
| `mode` | `"pro"` (default) \| `"realtime"` | billed as `search.pro` / `search.realtime` |
| `site` | string | a single site |
| `exclude_domains` | string[] | |
| `published_after` / `published_before` | string | ISO date or relative (`7d`) |
| `acquired_after` / `acquired_before` | string | when Keenable indexed the page |
| `query_time` | string | **point-in-time search**: the index as it stood then |
| `max_results` | 1–50, default 10 | |
| `snippet_max_length` | 180–10000 | |
| `objective` | string ≤1000 chars | explains intent, improves ranking |
| `session_id` | string ≤128 | groups the calls of one scan |

Response: `{ query, mode, results: [{ title, url, snippet, published_at?, acquired_at? }], warnings?, usage: { sku, units, cost_credits, prepaid, balance_credits } }`
Source: https://docs.keenable.ai/api-reference/search

```ts
const KEENABLE = "https://api.keenable.ai";
const kh = { "X-API-Key": process.env.KEENABLE_API_KEY!, "Content-Type": "application/json" };

export async function search(query: string, opts: Record<string, unknown> = {}) {
  const res = await fetch(`${KEENABLE}/v1/search`, {
    method: "POST", headers: kh,
    body: JSON.stringify({ query, max_results: 8, snippet_max_length: 600, ...opts }),
  });
  if (!res.ok) throw new Error(`keenable search ${res.status}: ${await res.text()}`);
  return (await res.json()) as { results: { title: string; url: string; snippet?: string; published_at?: string }[] };
}
```

## Fetch: `POST /v1/fetch` (up to 20 URLs per call)
| field | notes |
|---|---|
| `urls` | 1–20 absolute http(s) URLs |
| `content.max_chars` | default 50000 |
| `content.prompt` | ≤2000 chars; Keenable's LLM answers this per page instead of returning the full text. **Very useful**: "count the customer logos" |
| `content.schema` | a JSON Schema (root `type: object`); the typed result comes back in `structured` |
| `content.links` / `content.images` | per-page caps |
| `retrieval.max_age_hours` | `0` = live, `-1` = indexed copy only, `0–720` = max age |

Response: `results[]`, each either a page `{ url, title?, content, published_at?, structured?, links?, usage? }` or an error `{ url, error: { code, message, retryable, ... } }`. Error codes include `target_blocked`, `page_not_found`, `not_stored`, `target_paywalled`, `target_timeout` and `insufficient_credits`.
Source: https://docs.keenable.ai/api-reference/fetch-post

**Tip for the customers page:** send `content.schema = { type:"object", properties:{ logo_count:{type:"integer"}, names:{type:"array",items:{type:"string"}} }, required:["logo_count"] }` and read `structured.logo_count`, so no extra Claude call is needed.

## Time Machine (EARLY ACCESS: must be enabled per organisation)
This is its own API under `/v1/time-machine/`. Source: https://docs.keenable.ai/api-reference/time-machine
- **To enable it:** call it once, copy the `request_id` from the `403 "Feature not enabled"` response, and email support@keenable.ai (or George at george@keenable.ai) to have it switched on. **Do this first thing.**
- Pricing: `search.time_machine` $4 per 1,000 calls, `fetch.time_machine` $4 per 1,000 pages, `versions` free.

| endpoint | body | returns |
|---|---|---|
| `POST /v1/time-machine/versions` | `{ url, from?, to?, collapse?: "hour"\|"day"\|"week"\|"month"\|"year"\|"none", limit?: 1–1000, cursor? }` | `{ url, versions: [{ acquired_at }], has_more, next_cursor }`, newest first. An empty list means the page was never captured, which is normal. |
| `POST /v1/time-machine/fetch` | `{ urls: [≤10], as_of: "2025-12-01T00:00:00Z", content?: { max_chars } }` | `results: [{ url, status: "ok"\|"not_captured"\|"no_content"\|"failed", acquired_at, title, content, truncated }]`. This returns the newest copy captured **at or before** `as_of`. |
| `POST /v1/time-machine/search` | `{ query, as_of, include_domains?: [one domain], published_after?, published_before?, max_results? }` | like search, plus `acquired_at` on each result |

All times are RFC 3339 with a timezone. The changelog notes that the older paths still work until 1 Mar 2027.

Flow for the history diff:
```ts
// 1. which captures exist for /customers, one per month
const v = await post("/v1/time-machine/versions", { url: "https://sledway.example/customers", collapse: "month" });
// 2. read the copy ~12 months ago and the live page
const then = await post("/v1/time-machine/fetch", { urls: [url], as_of: "2025-12-01T00:00:00Z" });
const now  = await post("/v1/fetch", { urls: [url], retrieval: { max_age_hours: 0 }, content: { prompt: "Count customer logos" } });
```

**Fallback if Time Machine isn't enabled in time:**
1. Search with `query_time` (the standard search endpoint, no early access needed, billed as a normal search). It returns what the index held at that moment, e.g. `{ query: "site:sledway.example customers", query_time: "2025-12-01T00:00:00Z" }`. Source: https://parallel.ai/articles/point-in-time-search-apis , https://docs.keenable.ai/api-reference/search
2. Use `published_before` / `acquired_before` filters on normal search.
3. Last resort: `web.archive.org/web/2025*/sledway.example/customers` through Keenable fetch. UNVERIFIED whether archive.org pages fetch cleanly.

In the pitch, say plainly which path was used.

## SELECT (structured tables over the web)
- There is **no keyed REST path**. With an account it's a separate **MCP server**: `https://select.keenable.ai/mcp` (alias `https://webql.keenable.ai/mcp`), with header `X-API-Key: keen_...`. The pay-per-request x402 path `POST /v1/x402/select` costs $0.10 USDC on Base, which we don't need. Source: https://docs.keenable.ai/select , https://docs.keenable.ai/api-reference
- Tool `select` takes one read-only DuckDB `SELECT`. The virtual tables are `WEB_SEARCH('q1','q2',…)` and `WEB_FETCH(...)`. LLM helpers: `SEM_EXTRACT_ALL(content, 'what', field := 'description', …)` and `SEM_NORM`. A call takes **seconds to minutes**.
- Sketch for the comparables table:
```sql
SELECT SEM_NORM(company, 'one name per company') AS company,
       MODE(funding) AS funding, MODE(pricing) AS pricing, ANY_VALUE(url) AS source
FROM (
  SELECT url, UNNEST(SEM_EXTRACT_ALL(content, 'a last-mile delivery routing software company',
           company := 'company name', funding := 'total funding raised, e.g. "€6M Series A"',
           pricing := 'starting price, e.g. "From €99/mo"'), recursive := true)
  FROM WEB_SEARCH('last-mile route optimisation software pricing', 'route planning startup Series A Europe')
)
GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 5
```
- Call it from Node with the MCP TypeScript SDK (`@modelcontextprotocol/sdk`, `StreamableHTTPClientTransport` with `requestInit.headers`). UNVERIFIED: the exact argument names of the `select` tool (docs say a required SQL string plus an optional sample boolean). Run `listTools()` once and read the schema.
- **Fallback:** run 2–3 searches, then one fetch with `content.schema` for `{company, funding, pricing}` per page. That's simpler, and comparables are optional in the UI anyway.

## MCP (for us, not the backend)
`https://api.keenable.ai/mcp` with header `X-API-Key`. The tools are search, fetch, monitors and Time Machine (Time Machine is experimental). Source: https://docs.keenable.ai/auth

## Monitors
These are standing queries that collect new matching pages, optionally delivered to a `webhookUrl` (event `monitor.result.found`). The Monitors API is limited to 120 requests per minute per organisation. They aren't needed for the MVP. A possible pitch extra: "watch this company after the scan".


### How apps/watch uses Monitors
Page monitors (`"type": "page"`, `page.url`, `page.watch_for`, `sensitivity: "meaningful"`), one per watched page, on an hourly interval. With a public https URL they call `POST /non/webhooks/keenable` (`monitor.page.changed`, verified with `keenable.verify_webhook`); without one, a poller reads `monitors.runs` every minute. "Check now" calls `monitors.trigger` and does a live read at once.
