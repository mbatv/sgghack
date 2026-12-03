# Elfred on glasses

Smart-glasses version of Elfred. Not started yet; the device and SDK are still to be chosen.

## Same features, glanceable

- Start a scan for a company by voice ("Check Sledway") or from a deck shared by the phone app
- Live status in the field of view: claims checked so far, red flags as they land
- Verdict and score in one line, with the top contradicted claim
- Read a claim's source aloud on request
- Uses the credits on the same account

## Talks to

The same backend as web (`apps/api`), using the types in `packages/shared` (`@sgg/shared`).
The scan event stream (`GET /api/scans/:id/events`) is what drives the live view.
