# Meta Ray-Ban Display web apps: research notes for Elfred Live

Researched 3 Dec 2026. These notes are about what the lens app (`apps/glasses`) can rely on during the live demo.

## What a web app can and can't do
- **No mic, no camera.** "Only the Device Access Toolkit can use the glasses' camera or capture microphone audio." Web apps get the display, Neural Band/touchpad input, IMU, phone GPS, storage, offline caching and **text to speech**. That's why a laptop/phone listens and the lens only displays. ([hinty.eu summary of Meta docs](https://hinty.eu/blog/meta-ray-ban-display-apps), [rbkavin.studio](https://rbkavin.studio/insights/meta-wearables-device-access-toolkit.html), [solbeg](https://solbeg.com/blog/meta-ray-ban-display-web-apps-development))
- **Networking:** standard `fetch` and WebSocket, according to Meta's docs as quoted by hinty.eu. EventSource isn't mentioned either way. The page runs in a Chromium WebView, so SSE should work, but **test it on the glasses first** (see the checklist).
- **When the glasses are off, nothing runs.** "When the glasses are off, no part of the Web App is running", so compute or catch up on load ([fixedseed lens-framework](https://fixedseed.com/blog/meta-rayban-display/lens-framework)). For native apps the display dims after 20 s without input and sleeps at 25 s ([hinty.eu](https://hinty.eu/blog/meta-ray-ban-display-apps)). No documented wake-lock for web apps.

## Display
- **Fixed 600 × 600 px viewport, no scrolling.** Meta's build guide gives:
  - viewport meta `width=600, height=600, initial-scale=1.0, user-scalable=no`
  - `body { width: 600px; height: 600px; overflow: hidden; touch-action: none; }`

  `touch-action: none` **must be in the initial stylesheet**; it can't be added later. ([Meta build guide](https://wearables.developer.meta.com/docs/develop/webapps/build/))
- **Required meta:**
  - `<meta name="mrbd-web-app-capable" content="yes">`
  - `<meta name="description">`
  - icons via `<link>` or `manifest.webmanifest`
  - `<meta name="application-name">` is used as the app name ([Meta build guide](https://wearables.developer.meta.com/docs/develop/webapps/build/), [webapps overview](https://wearables.developer.meta.com/docs/develop/webapps))
- **Additive waveguide:** pure black is fully transparent.
  - Bright, vivid colours read best; white, cyan and amber "pop".
  - Saturated dark colours barely render.
  - No coloured card backgrounds, shadows or gradients.

  ([Meta build guide](https://wearables.developer.meta.com/docs/develop/webapps/build/), [fixedseed](https://fixedseed.com/blog/meta-rayban-display/developing-for-rayban-display-in-2026))
- **Type:** minimum 16 px body, 20–24 px for primary content ([Meta build guide](https://wearables.developer.meta.com/docs/develop/webapps/build/)). The display is monocular (right eye) and sits in peripheral vision, so glanceable beats verbose.
- **Budgets** (community spec): < 500 KB JS gzipped, < 3 s load on 4G, < 10 network requests ([@glasskit-ui/react](https://npmjs.com/package/@glasskit-ui/react)). Our lens is about 3 KB of JS gzipped.

## Input
- The Neural Band and the temple touchpad arrive as **standard `keydown` events**: `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Enter`. The build guide also lists `Escape` and `Backspace`. ([Meta input & navigation](https://wearables.developer.meta.com/docs/develop/webapps/build/input-and-navigation/), [build guide](https://wearables.developer.meta.com/docs/develop/webapps/build/))
- **Gestures:**
  - Thumb swipe along the index finger gives the four arrows.
  - Index pinch gives `Enter`. Pinch-and-hold delays the `keyup`; a double pinch sends two `Enter` pairs.
  - A middle-finger pinch is system back, and is reserved.
  - No haptics.

  ([fixedseed](https://fixedseed.com/blog/meta-rayban-display/developing-for-rayban-display-in-2026), [MIXED on L+R](https://mixed-news.com/en/lr-ray-ban-display-demo-catalogue-status-markers-input-limits))
- **Touchpad:**
  - One-finger swipe scrolls; one-finger tap selects.
  - Two-finger tap is back.
  - Two-finger double tap wakes or sleeps the display.

  ([Meta help](https://meta.com/help/ai-glasses/1405261544503794))
- **Focus:** every interactive element must be focusable (`button`, `a`, or `tabindex="0"`) with a visible focus indicator. Meta recommends letting the WebView own focus movement. `pushState` history is capped at 5 entries. ([Meta input & navigation](https://wearables.developer.meta.com/docs/develop/webapps/build/input-and-navigation/))

## Getting it on the glasses
1. **Developer Mode:** Meta AI app → Settings → App Info → tap the app version 5 times → Enable.
2. **Hosting:** the app must be at a **public HTTPS URL**; HTTP isn't supported. ([webapps overview](https://wearables.developer.meta.com/docs/develop/webapps))
3. **Add the URL**, either way:
   - Meta AI app → App settings → App connections → Web Apps → Add a Web App, and paste the URL.
   - Scan an install QR encoding `fb-viewapp://web_app_deep_link?appName=<name>&appUrl=<https-url>`. The Simulator extension's "View on Glasses QR" generates one. ([webapps overview](https://wearables.developer.meta.com/docs/develop/webapps), [test guide](https://wearables.developer.meta.com/docs/develop/webapps/test/))
4. **Expect the "unverified" label.** It appears on every app Meta hasn't reviewed. ([hinty.eu](https://hinty.eu/blog/meta-ray-ban-display-apps))
- **Simulators:**
  - Meta's official **Meta Ray-Ban Display Simulator** Chrome extension ([Chrome Web Store](https://chromewebstore.google.com/detail/meta-ray-ban-display-simu/jpjlmmodokemlepklkdbimceggpbjcll)). It gives additive rendering, D-pad input, a QA checklist and a perf scorecard. It needs a manual Chrome install and isn't scriptable from here.
  - [displayglasses.dev](https://displayglasses.dev) is a browser simulator from L+R.
  - Neither replaces a pass on real glasses.

## Text to speech
- `window.speechSynthesis` works in web apps. `volume` is ignored (the wearer sets volume with a two-finger swipe) and `boundary` events never fire. ([Meta build guide](https://wearables.developer.meta.com/docs/develop/webapps/build/)) The lens supports `?speak=1`.

## Risks for the live demo
- **The display sleeps after ~25 s of no input.** A verdict arriving while it's asleep won't light it up. Our mitigations:
  - **Reconnect on wake:** the lens reconnects as soon as it's visible again.
  - **Replay:** the server replays recent events.
  - **Pinch before the founder speaks:** the wearer pinches to keep it awake.
  - **Speak the verdict:** `?speak=1` reads it into the ear.
- **SSE on the glasses' WebView isn't documented.** Test it at the gate check. If it fails, the lens polls `GET /api/live/:room/recent`, which the backend must add (see below).
- **Glasses battery:** a few hours of active use. Charge before the pitch.
- **The venue wifi** must reach the API over HTTPS from the phone the glasses tether through.

## Demo checklist
- [ ] Glasses charged; Meta AI app updated; Developer Mode on.
- [ ] Lens deployed to HTTPS with `VITE_API_BASE=https://<api-host>` set at build time. The API must allow CORS from the lens origin; `Access-Control-Allow-Origin: *` is fine for SSE.
- [ ] Add `https://<lens-host>/?room=demo` (add `&speak=1` if wanted) via App connections → Web Apps or the QR.
- [ ] Gate check: open `https://<lens-host>/?mock=1` on the glasses. Cards should cycle Naughty, Nice, Check twice, and swipe/pinch should page through them.
- [ ] Check the live connection: open `?room=demo` and confirm the header says **Listening** (not Reconnecting). Send one scripted line from `/live` and confirm the card appears in under 2 s.
- [ ] Before the founder speaks, the wearer pinches once to wake the display.
- [ ] Backup: record the lens with the glasses' own display recording.
