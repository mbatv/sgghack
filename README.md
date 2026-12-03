# Elfred: the Naughty or Nice List

**Due diligence on any pitch deck in minutes, then a watch on the company that never sleeps.**

Elfred reads a startup's pitch deck and checks every claim against the open web and the company's own website history. Each claim ends up **verified, contradicted or unverified**, and every finding links to its source. Press **Watch** and Elfred keeps re-checking the company's pricing, positioning and customer pages. When something quietly changes, you see the before and after, and can buy a signed, dated receipt for it.

Built in one day at the **Arctic Express Hackathon 2026** (main track: CREEM × Keenable).

> In Christmas mode it's Santa's list: claims are *Nice*, *Naughty* or *Check twice*. In plain mode it speaks VC.

**Elfred:** https://elfred-omega.vercel.app

---

## What it does

| | |
|---|---|
| **1. Check a deck (one-off)** | Upload a PDF and enter the company name or website. Claude extracts up to 15 checkable claims across traction, customers, team, funding, product and market. Keenable searches and fetches evidence for each claim, and the engine also checks dated captures of the company's own site from Keenable Time Machine. The result is a live report with a verdict, a score out of 100 and a source for every finding. |
| **2. Keep watching (subscription)** | Watch a company and Elfred keeps checking its pricing, positioning and customer pages. A change shows up dated, with quoted before/after text, and re-flags any deck claim it contradicts (*"deck says 40 customers, the site went from 40 logos to 12 in March"*). |
| **Watch settings** | Per company: **how often** to snapshot (daily, weekly, monthly), **how far back** to read the Time Machine (3, 6, 12 or 24 months), and **how much to report** (major changes only, all changes, or every snapshot). |
| **3. Receipts** | One credit buys a signed receipt for a change: page, capture times, content hashes, source and signature. |
| **4. Live mode (bonus)** | A laptop listens to the pitch meeting, and verdicts appear on **Meta Ray-Ban Display** glasses while the founder is still talking. |

**Next step (locked in the app): Regulation watch.** A framework on top of the same snapshots and receipts: map each company's exposure by sector and region (EU AI Act, GDPR, DORA, MDR, MiCA), watch the regulator and EUR-Lex pages with Time Machine and Monitors, and link each change to the companies it affects, with deadlines.

**Who it's for:** angels, scouts and small funds without an analyst, and founders who want to see what investors will see.

## How the sponsors are used

- **Keenable:** search and fetch for claim evidence, **Time Machine** for website history (the core "quiet changes" signal), and **Monitors** to watch companies over time.
- **CREEM:** checkout for one-off reports and packs, the Watchlist subscription and receipt credits, with webhooks granting credits. A failed scan refunds its credit automatically.
- **Claude** (`claude-opus-5-5`): reads the PDF, extracts claims and judges the evidence.

## Pricing

| Product | Price |
|---|---|
| Single report | €15 |
| Founder self-check | €29 |
| Investor pack (10 reports) | €99 |
| Watchlist (up to 25 companies) | €29 / month |
| Receipt pack | €9 for 10 (TBC) |
| Live meeting | €49 |

## Demo flow

1. Upload the demo deck and watch the report stream in, with claims flipping to verified or contradicted.
2. Open a contradicted claim to see its source, then the website history ("40 logos → 12").
3. Press **Watch**, pay with CREEM (test card `4111 1111 1111 1111`) and the company lands on the watchlist.
4. On stage: change a price in our **demo shop** (`/shop`), run the monitor, and the timeline shows the before and after prices. The price change is neutral unless a prior price guarantee was breached. Then get the receipt.

---

## Repo layout

```
apps/
  web/       React + Vite + TS: the site (report, watchlist, receipts, live mode)
  api/       Hono + TS backend (currently a replay server implementing the contract)
  watch/     the watch engine (Python, changedetection.io plugin): Time Machine history, Monitors,
             Elfred's quote-checked extraction, promises, CREEM credits and signed receipts → :5055
  glasses/   Ray-Ban Display lens web app (600×600, shows live verdicts)
  mobile/    phone app (placeholder)
packages/
  shared/    types and API contract shared by every app (@sgg/shared)
docs/        Keenable, CREEM and backend notes, glasses research, design notes
```

The API contract lives in `packages/shared/src/`: `index.ts` for deck scans and live mode, `watch.ts` for the watchlist and receipts. Both list every endpoint.

## Run it

```bash
npm install
cp apps/api/.env.example apps/api/.env   # keys: ANTHROPIC, KEENABLE, CREEM (never commit .env)
npm run dev                              # api :8787 + web :5173
```

- `http://localhost:5173/?mock=1` runs the whole UI on demo data, no backend needed.
- `?replay=demo` replays a saved scan, which is the offline fallback for the stage.
- Glasses lens: `npm run dev -w glasses` then open `http://localhost:5174/?mock=1`.

## Working together

- UI in `apps/web`, backend in `apps/api`. Change shapes only in `packages/shared`, in one commit.
- `git add` only your own paths, then `git pull --rebase` before pushing.

## apps/watch (Python)

```bash
cd apps/watch
uv sync
cp .env.example .env      # KEENABLE_API_KEY (keen_…), CREEM_API_KEY, ANTHROPIC_API_KEY
uv run non doctor         # checks every key, spends nothing
uv run non setup-creem    # creates the CREEM products and webhook (once)
uv run non serve          # http://localhost:5055/non/
uv run non seed seed/sponsors.json
uv run pytest
```
Set the web app build variable `VITE_WATCH_API` to the engine's public HTTPS origin. That origin serves
deck scans, watchlist, receipts, checkout and live mode. The glasses link includes the same origin.
Set `PUBLIC_BASE_URL` to the tunnel URL in the engine's environment and `WEB_BASE_URL` to the web app's
production origin if it differs from the default. After updating an existing engine checkout, restart
the engine with its existing datastore and leave the tunnel running. Real reports are shareable by URL.
Use `?mock=1` for fixtures and `?mock=0` to return to the engine.

See `apps/watch/README.md`. Hosting the engine on a server: `docs/deploy.md`.
