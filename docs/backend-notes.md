> **Update (3 Dec):** the Keenable + CREEM engine now lives in `apps/watch` (Python): Time Machine history per page,
> Keenable page monitors and live reads, Elfred's quote-checked extraction, naughty/nice events, CREEM customer credits
> and signed receipts. Its JSON API (`/non/api/companies/:id`) already returns dated before/after facts with quotes, so the
> `history` stage of a scan should read from it instead of re-fetching. The plan below is kept for the scan and live parts.

# Backend plan (apps/api): Henry's map

The contract lives in `packages/shared/src/index.ts`: types (`Scan`, `Claim`, `HistoryDiff`, `ScanEvent`, `LiveEvent`, `PRODUCTS`) plus the endpoint list at the bottom. The web app already talks to exactly these endpoints, so implement them as written and nothing on the UI side changes. API details: `docs/keenable.md`, `docs/creem.md`.

## Dependencies
```bash
npm i -w api @anthropic-ai/sdk zod better-sqlite3 nanoid
npm i -w api -D @types/better-sqlite3
```
`.env`: `ANTHROPIC_API_KEY`, `KEENABLE_API_KEY`, `CREEM_API_KEY`, `CREEM_WEBHOOK_SECRET`, `CREEM_API_BASE`, `CREEM_PRODUCT_*`, `APP_URL`.

## Storage (SQLite, a single file, enough for the hackathon)
```sql
CREATE TABLE users   (id TEXT PRIMARY KEY, credits INTEGER NOT NULL DEFAULT 3, live_credits INTEGER NOT NULL DEFAULT 1);
CREATE TABLE orders  (id TEXT PRIMARY KEY, user_id TEXT, product TEXT, created_at TEXT);   -- webhook idempotency
CREATE TABLE scans   (id TEXT PRIMARY KEY, user_id TEXT, url TEXT, status TEXT, events TEXT NOT NULL DEFAULT '[]', created_at TEXT);
```
- The user is identified by the `x-user-id` header (a UUID from the browser). `GET /api/scans/:id/events` and the live SSE take it as `?uid=` instead, because EventSource can't send headers. Upsert the user on first sight.
- Spend credits atomically: `UPDATE users SET credits = credits - 1 WHERE id = ? AND credits > 0`. If `changes === 0`, return **402** `{ error: 'no_credits' }`.
- Webhook: `INSERT OR IGNORE INTO orders`. Only when a row was inserted, `UPDATE users SET credits = credits + n` (use `live_credits` for product `live`).
- `GET /api/me` → `{ credits, liveCredits }`.

## Scan pipeline (`POST /api/scans`, multipart `deck` + `url`)
1. Read the form: `const body = await c.req.parseBody(); const deck = body.deck as File`. Check `deck.type === 'application/pdf'` and size ≤ 25 MB. Spend one credit, create the scan row, return `{ scanId }` **immediately**, and run the pipeline in the background (no `await`).
2. Every step calls `emit(scanId, event)`, which appends to `scans.events` (JSON) and pushes to live subscribers (see SSE below).
3. Steps, matching the stages the UI shows:
   - `{type:'meta', company, url}`. Take the company name from the deck (step a) or from the domain.
   - **extract**: one Claude call with the PDF and structured output (below). Emit each claim as `status:'pending', sources:[]`.
   - **verify**: per claim, with 4 at a time (Keenable allows 10 req/s):
     - a. `search(claim.query, { objective: claim.text, max_results: 8 })`.
     - b. `fetch` the top 2–3 URLs with `content.prompt: "Quote the sentences that confirm or contradict: <claim>"`.
     - c. One Claude judgment (structured): `{ status: 'supported'|'contradicted'|'unverified', reasoning, sources:[{url,title,quote,date}] }`.
     - Then emit the claim again with the same id.
     - **Rule for the prompt:** no source means `unverified`, never `contradicted`. Contradicted needs a quote.
   - **history**: for each of `/`, `/pricing`, `/customers`, `/team` (also try `/about` and `/customers-and-partners` style variants found via `site:` search):
     - Time Machine fetch at about 12 months and about 6 months ago, plus a live fetch.
     - Use `content.schema` to pull comparable facts (`logo_count`, `team_count`, `starting_price`, `tagline`).
     - Claude (or plain code) turns the before/after facts into `HistoryDiff { page, thenDate, nowDate, thenValue, nowValue, finding, severity }`. Emit only diffs that matter, with severity `flag` when it contradicts a deck claim.
     - **Cross-link:** feed history findings into the judgment of the related claims (customers → customers claim). That produces the demo moment "deck says 40, page went 40 → 12".
   - **comparables** (optional): Keenable SELECT, or search + fetch with schema. Skip it on any error.
   - **verdict**, computed in code so it's deterministic and explainable:
     - `score = round(100 * (supported + 0.5*unverified) / total) - 10 * flags`, clamped to 0–100.
     - `label = contradicted ≥ 2 || score < 50 ? 'naughty' : score ≥ 75 && contradicted === 0 ? 'nice' : 'check_twice'`.
     - The one-line `summary` comes from Claude.
   - `{type:'done'}`.
4. **On any thrown error:** refund the credit (`UPDATE users SET credits = credits + 1`), then emit `{type:'error', message, refunded:true}`. Wrap the whole pipeline in try/catch. This is the "failed scans are refunded" pitch line, so make it real.

### Claim extraction (Claude, PDF input + structured output)
Model: `claude-opus-5-5` (the current default). Effort `medium` is its default; `low` is fine for extraction. Thinking can't be disabled on this model. Structured outputs use `output_config.format`. PDF goes in as a base64 `document` block. Source: the claude-api skill (Anthropic SDK docs). Note: `citations` can't be combined with `output_config.format`.

```ts
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

const anthropic = new Anthropic();

const Extracted = z.object({
  company: z.string(),
  claims: z.array(z.object({
    text: z.string(),           // the claim, short, as stated in the deck
    type: z.enum(["traction", "customers", "team", "funding", "product", "market"]),
    page: z.number().int(),
    query: z.string(),          // a web search query that would confirm or refute it
  })).max(15),
});

export async function extractClaims(pdf: ArrayBuffer) {
  const res = await anthropic.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "low", format: zodOutputFormat(Extracted) },
    messages: [{
      role: "user",
      content: [
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf).toString("base64") } },
        { type: "text", text:
          "You are a VC analyst. List the checkable factual claims in this pitch deck: numbers about traction, customers, " +
          "team size and background, funding, product results and market size. Skip opinions and vision statements. " +
          "Use the company's own wording. At most 15 claims, most important first." },
      ],
    }],
  });
  if (res.stop_reason === "refusal" || !res.parsed_output) throw new Error("extraction failed");
  return res.parsed_output;
}
```
Limits: 32 MB per request, 600 pages. No separate PDF text library is needed. If you want plain text anyway (for example to show slide text), `unpdf` works in Node (UNVERIFIED for this repo).

Judgment call per claim: the same `messages.parse` pattern with schema `{ status, reasoning, sources: [{url,title,quote,date?}] }`, the evidence snippets and fetched excerpts in the user message, and an instruction to cite only the URLs given. Use effort `low`/`medium`. Run claims in parallel.

## SSE in Hono (scan events + replay for late subscribers)
```ts
import { streamSSE } from "hono/streaming";
import { EventEmitter } from "node:events";

const bus = new EventEmitter(); bus.setMaxListeners(0);

export function emit(scanId: string, e: ScanEvent) {
  appendEvent(scanId, e);            // UPDATE scans SET events = json_insert(events, '$[#]', json(?)) ...
  bus.emit(scanId, e);
}

app.get("/api/scans/:id/events", (c) => {
  const id = c.req.param("id");
  return streamSSE(c, async (stream) => {
    for (const e of loadEvents(id)) await stream.writeSSE({ data: JSON.stringify(e) }); // replay first
    if (isFinished(id)) return;                                                          // done/error already sent
    const send = (e: ScanEvent) => stream.writeSSE({ data: JSON.stringify(e) });
    bus.on(id, send);
    stream.onAbort(() => bus.off(id, send));
    await new Promise<void>((resolve) => {
      const end = (e: ScanEvent) => { if (e.type === "done" || e.type === "error") resolve(); };
      bus.on(id, end); stream.onAbort(() => { bus.off(id, end); resolve(); });
    });
  });
});
```
- Send only `data:` lines (no `event:` names). The client uses `onmessage` and closes itself on `done`/`error`.
- Replay covers React StrictMode double-subscribes, page reloads, and shared report links.
- `GET /api/scans/:id` folds the stored events into a `Scan` object (same reducer logic as `apps/web/src/api/useScan.ts`).
- Vite proxies `/api` in dev. SSE through the proxy works; there's no buffering issue in dev.

## Live mode (glasses)
- `POST /api/live` → `{ room }` (`nanoid(4)` in uppercase). Spend one `live_credit`, or return 402. The room `demo` always exists and is free, for the stage.
- `POST /api/live/:room/transcript { text }` → 202 immediately, then async:
  1. A cheap check of whether the sentence holds a checkable claim: Claude `claude-haiku-5-5` (only if the team agrees on a second model; otherwise `claude-opus-5-5` at effort `low`) with a structured `{ claims: [{text,type,query}] }`.
  2. For each claim, emit `{type:'claim', said:text, claim:{...pending}}`, run the **same verify function as scans**, then emit again with the status.
  3. **Speed matters:** cap search at 5 results and fetch at 2 pages, and reuse the history diffs already computed for the demo company. If the pitched company was scanned before, check spoken claims against that scan's evidence first (instant).
- `GET /api/live/:room/events` is SSE with the same pattern as above. Replay the last 10 events and stay open (no end event). No auth: the glasses only know the room.
- The phone sends `x-user-id` on POSTs. The glasses page is on a different origin (Vercel), so keep `cors()` open.

## Order of work (suggested)
1. `/api/me` + SQLite + credits. Then `/api/checkout` + webhook (test mode, through a tunnel). This is the fastest "money works" proof.
2. `POST /api/scans` + SSE with **fake** steps emitting fixture events. The UI then works end to end against the real API.
3. Replace the fake steps one at a time: extract → verify → history → verdict → comparables.
4. Live endpoints, reusing verify.
5. Run the demo deck and save its events JSON. Hand it to the UI team for the offline replay fixture (`apps/web/src/api/fixtures/demo-scan.ts`).

## Open risks
- **Time Machine is Early Access.** Request it now (see `docs/keenable.md`). The fallback is search with `query_time`.
- **SELECT is MCP-only with an account.** Comparables are optional, so don't block on it.
- CREEM webhooks need a public URL: use a tunnel locally, or deploy the API.
