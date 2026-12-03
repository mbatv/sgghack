# Hosting the engine (test mode)

Only `apps/watch` (the engine) needs a server. It serves deck checks, live mode, the watchlist, receipts, every
CREEM checkout and the CREEM webhook. The site on Vercel talks to it through `VITE_WATCH_API`. `apps/api` (Node) is a
local replay fallback and is not deployed.

Simplest setup: one small Linux VPS, the engine under systemd, Caddy in front for HTTPS. The engine keeps its state
in `apps/watch/data/` (SQLite `nice.db`, the changedetection.io datastore, `receipt_signing_key.pem`), so that
folder must live on a persistent disk and be backed up.

## Steps, in this order

1. **Firewall first.** Allow only SSH (22). Do not open 80/443 yet: the engine's admin UI has no password until step 5.
2. Install `uv` and Python 3.13, clone the repo, `cd apps/watch && uv sync`.
3. **Data.** Either start empty, or copy a teammate's `apps/watch/data/` folder to the server (keeps the companies
   already researched, so no repeat Keenable/Anthropic spend, and keeps old receipts verifiable with the same key).
   If you copy it: delete the setting `creem_cli_webhook_id` from `nice.db`
   (`sqlite3 data/nice.db "DELETE FROM settings WHERE key='creem_cli_webhook_id'"`) and stop any laptop engine that
   uses the same CREEM key, otherwise step 7 skips the real webhook and two engines compete for the same events.
4. Write `apps/watch/.env` (see the list below). Set `PUBLIC_BASE_URL` now: step 7 needs it.
5. **Admin password.** Start the engine (`uv run non serve`), open it through an SSH tunnel
   (`ssh -L 5055:localhost:5055 <server>`, then http://localhost:5055/), set a password under Settings, and check
   that `/non/admin/` now asks for it. The web app's `/api/...` routes and the webhooks stay reachable without it.
6. Put Caddy in front (`engine.<your-domain> { reverse_proxy localhost:5055 }`), open 80/443, and make the engine a
   systemd service with `WorkingDirectory=.../apps/watch` and `ExecStart=uv run non serve`.
7. `uv run non doctor` (checks keys, spends nothing), then `uv run non setup-creem`. It creates the CREEM products
   (Change Report pack S €5 for 10, pack L €20 for 50, Watch €9/month) and the webhook
   `https://<engine-host>/api/engine/webhooks/creem`. Run it again after every price change: it only creates the
   products whose current setting is missing and leaves older ones in place, so late checkouts still get fulfilled.
   A re-run also registers a second webhook and stores its secret: delete the older endpoint in the dashboard.
8. On Vercel: set `VITE_WATCH_API=https://<engine-host>`, remove `VITE_MOCK` (ignored once the engine is set), and
   redeploy (Vite reads these at build time).
9. Test on the live site with card `4111 1111 1111 1111`: a single report, Change Report pack S and L, the Watch plan, and a
   website-only check (it uses one report credit; a failed check gives the credit back).

## Engine environment (`apps/watch/.env`)

| name | value |
|---|---|
| `KEENABLE_API_KEY` | Keenable key |
| `CREEM_API_KEY` | the CREEM **test** key (`creem_test_…` selects the sandbox) |
| `ANTHROPIC_API_KEY` | Anthropic key |
| `PUBLIC_BASE_URL` | `https://<engine-host>` |
| `WEB_ORIGINS` | `https://elfred-omega.vercel.app` (comma-separated if more) |
| `WEB_BASE_URL` | `https://elfred-omega.vercel.app` (where CREEM sends buyers back) |
| `MAX_NEW_COMPANIES_PER_DAY` | optional, default `20` (new companies cost API calls) |
| `WATCHLIST_LIMIT` | optional, default `25` per browser |

Never commit `.env`, and send keys to the person setting up the server privately, not in chat or the repo.

## What the user does in the CREEM dashboard (Test Mode on)

- Nothing is required: `non setup-creem` creates the products and the webhook through the API.
- Check afterwards under Products that pack S is €5, pack L is €20 and Watch is €9/month, and under
  Developers → Webhooks that exactly one endpoint points at the engine host.
