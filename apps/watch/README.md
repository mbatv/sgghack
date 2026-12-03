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

- **Naughty** requires a verified, material finding in the last 90 days. The engine checks explicit commitments for underdelivery or feasibility constraints that existed when the promise was made. It also checks material employee disclosures and claimed partnerships against dated evidence.
- Price increases and moves from free to paid are neutral unless dated evidence shows a breach of an explicit prior price guarantee. The affected plan, customer group, price terms, effective date and exceptions must match the guarantee.
- Plan removals, price listings, headline edits, logo removals and changes in LinkedIn headcount can appear in the timeline. A missing page, logo or profile alone cannot establish concealment or the end of a partnership.
- **Nice** means the verified history has no recent Naughty finding. **Check it Twice** means fewer than 30% of the requested months have verified facts. Ambiguous leads leave the streak intact.
- Every finding cites source text. One-snapshot blips are suppressed and the latest observed change stays provisional until another capture agrees.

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
