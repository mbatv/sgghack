# Elfred on glasses (Live mode)

Web app for **Meta Ray-Ban Display**. It only displays verdicts; a phone or laptop on the table does the listening
(`apps/web` → `/live`), because Ray-Ban Display web apps can't access the glasses' microphone.

- 600×600, black background (black is see-through on the lens), no framework, ~5 KB of JS
- Subscribes to `GET /api/live/:room/events` (SSE) and shows one claim at a time: Naughty / Nice / Check twice
- Neural Band swipe or touchpad = previous / next card, tap = jump to newest/oldest

## Run

```bash
npm run dev -w glasses            # http://localhost:5174/?mock=1  (scripted claims, no backend)
VITE_API_BASE=https://<api-host> npm run build -w glasses
```

URL params: `room` (default `demo`), `skin=plain|xmas`, `mock`.

## Put it on the glasses

1. Meta AI app → tap the app version 5 times → Developer Mode on.
2. Deploy `dist/` somewhere with HTTPS (e.g. `vercel deploy dist --prod`).
3. Meta AI app → App Connections → Web Apps → add the URL (`…/?room=demo`), then open it from the glasses.
