# sgghack

Arctic Express Hackathon 2026, main track (CREEM × Keenable).

## Layout

```
apps/
  web/       React + Vite + TS frontend   → http://localhost:5173
  api/       Hono (Node) + TS backend     → http://localhost:8787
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
