# Demo checklist

Run in a **private window** (old visits remember older data). Site: https://elfred-omega.vercel.app

## Before
- [ ] Henry's Mac: plugged in, sleep off, engine and tunnel running. Tunnel URL unchanged since the last release.
- [ ] `./scripts/release.sh <engine-url>` passes every check; then run it with `--deploy`.
- [ ] Developer account paid on the engine (`dev-team`), if presenting without a CREEM payment.

## Click-through (5 min)
1. [ ] **Home**: agent console runs; Christmas lights and snow show; dark/light and skin toggles work.
2. [ ] **Website check**: type a real site (e.g. `linear.app`), press *Run diligence*. Progress shows what it's doing; it lands on the company page.
3. [ ] **Watchlist** (`/watch`): real companies with NAUGHTY / CHECK IT TWICE / NICE; columns line up.
4. [ ] **Company page**: changes open to dated before/after quotes with a source; snapshot timeline; watch settings save.
5. [ ] **Receipt**: *Get the receipt* opens a signed receipt; reloading the receipt page still shows it.
6. [ ] **Demo shop** (`/shop`): raise a price, *Run the monitor*. Within ~30 s the stamp flips to NAUGHTY and the change appears.
7. [ ] **Payment** (if showing CREEM): *Watch* without a plan opens CREEM test checkout; card `4111 1111 1111 1111`; returns to the success page.
8. [ ] **Deck report** (`/scan/demo`): claims stream in and the verdict lands. This one is demo data.

## If something breaks on stage
- Engine down: run `./scripts/release.sh demo --deploy` (1 min). Everything works on demo data.
- Network down: open `/scan/demo?replay=demo` for the offline replay.
