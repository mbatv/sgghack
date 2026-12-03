# sgghack

Arctic Express Hackathon 2026, main track (CREEM × Keenable).

## Layout

```
apps/
  web/       React + Vite + TS frontend   → http://localhost:5173
  api/       Hono (Node) + TS backend     → http://localhost:8787
  watch/     Naughty or Nice engine (Python, changedetection.io plugin) → http://localhost:5055/non/
             Keenable Time Machine + Monitors, Elfred (Claude), CREEM credits and signed receipts
  mobile/    phone app (not started)
  glasses/   smart-glasses app (not started)
packages/
  shared/    types and API contract shared by every app (@sgg/shared)
```

The web dev server proxies `/api/*` to the API, so the frontend always calls relative `/api/...` URLs.

## Setup

```bash
npm install
cp apps/api/.env.example apps/api/.env   # fill in keys (never commit .env)
npm run dev                              # runs api + web together
```

Or run one side only: `npm run dev:web` / `npm run dev:api`.

## Working split

- **UI**: work in `apps/web` only.
- **Backend**: work in `apps/api` only; add routes under `/api/...`.
- Agree on request/response shapes before building; mock in the UI until the endpoint exists.
- Branch per feature, small PRs into `main`.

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
See `apps/watch/README.md`.
