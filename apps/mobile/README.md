# Elfred mobile

Phone app for Elfred. Not started yet; the stack is still to be chosen.

## Same features as web (`apps/web`)

- Upload a pitch deck (PDF from Files, or share-sheet from email/Drive) plus the company URL
- Live scan: claims stream in and flip to verified / contradicted / unverified
- Claim detail with the quote and source link
- Verdict with score, website history (Time Machine) and comparables
- Credits balance, buy reports through CREEM checkout
- Christmas and plain skins, light and dark

## Talks to

The same backend as web (`apps/api`), using the types in `packages/shared` (`@sgg/shared`).
Endpoints and the scan event stream are documented at the bottom of `packages/shared/src/index.ts`.
