# Naughty or Nice

Elfred makes a list, checks it twice, and shows you the receipts.

Naughty or Nice keeps a list of companies. For each one, Elfred reads its pricing page, homepage and customer page
month by month from **Keenable Time Machine**, turns every change into a dated event labelled naughty, nice or neutral,
and backs each event with **receipts**: the exact quoted text, the page and the capture date. **Keenable Monitors** and
live reads keep watching, so a company can flip on stage. **CREEM** sells signed receipts as credits (and lists the pack
on its agent marketplace) and the watchlist as a subscription.

It is a plugin for [changedetection.io](https://github.com/dgtlmoon/changedetection.io) (Apache-2.0), which provides
watching, snapshot history, diff pages, scheduling and the admin UI.

## Run it

```bash
uv sync
cp .env.example .env        # add KEENABLE_API_KEY, CREEM_API_KEY, ANTHROPIC_API_KEY
uv run non doctor           # checks every key; spends nothing
uv run non setup-creem      # creates the two products and a webhook endpoint
uv run non serve            # http://localhost:5055/non/
uv run non seed seed/sponsors.json   # in another terminal: puts the sponsors on the list
uv run pytest               # unit, property, stress and end-to-end tests
```

Set a password in changedetection.io's settings before exposing the server: `/non/admin/*` sits behind it.

## How it decides

| Signal | Naughty | Nice | Neutral |
| --- | --- | --- | --- |
| Pricing | price up, plan removed, free tier removed, free plan now paid, price hidden | price down, free tier added, plan now free, price published | plan added, plan renamed, billing changed |
| Customers | customer removed | customer added | sharp unconfirmed drop (needs a re-check) |
| Homepage | second change of message within 180 days | | new message |

* A company is **Naughty** if a naughty event happened in the last 90 days, **Nice** otherwise, and **Not enough
  history** if under 30% of months since January 2025 have a capture.
* Every fact must quote the page, and the quote must be on the page and contain the value. Anything else is dropped.
* Gaps are never removals. One-month blips are suppressed. Renames are not removals. The newest change is
  "unconfirmed" until the next check agrees.

## Money rules

* A receipt costs one credit. A free Time Machine check runs first: no snapshot, no charge.
* Every CREEM write has an idempotency key. Retries never charge twice. Anything failing after a debit reverses it;
  a failed reversal is retried, and a request interrupted mid-way is refunded after 10 minutes.
* Receipts are signed with Ed25519 over canonical JSON. Public key: `/non/receipt-key`.

## Layout

| File | What it does |
| --- | --- |
| `plugin.py` | changedetection.io hooks: Keenable fetcher, pages, post-check analysis, poller |
| `fetcher.py` | live reads through the Keenable SDK |
| `timemachine.py` | Keenable Time Machine client (the SDK does not cover it yet) |
| `companies.py` | onboarding, history import into watches, monitors, Check now |
| `elfred.py`, `facts.py`, `textmatch.py` | extraction with Claude and the verification every fact must pass |
| `signals.py`, `verdict.py`, `pipeline.py` | events, labels and the verdict, as pure functions |
| `billing.py`, `receipts.py` | CREEM credits, checkout, webhooks, marketplace grants; signed receipts |
| `web.py`, `templates/` | the list, company pages, shop, API |
