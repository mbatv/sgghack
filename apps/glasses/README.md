# Elfred on glasses (Live mode)

Web app for **Meta Ray-Ban Display**. It only displays verdicts; a phone or laptop on the table does the listening
(`apps/web` → `/live`), because Ray-Ban Display web apps can't access the glasses' microphone.
Research and the demo checklist: [`docs/glasses-research.md`](../../docs/glasses-research.md).

- 600×600, black background (black is see-through on the lens), no framework, ~3 KB of JS gzipped
- Subscribes to `GET /api/live/:room/events` (SSE), reconnects with backoff (1 s → 30 s) and on wake;
  claims are deduped by id, so the server's replay on reconnect is safe
- One claim at a time: Naughty / Nice / Check twice (plain: Contradicted / Verified / Unverified),
  what was said, the evidence and the source host; footer shows "N flags · M checked"
- Input (Neural Band / touchpad arrive as keys): Left/Up = older, Right/Down = newer, Enter (pinch) = jump to newest.
  Escape/Backspace are left to the system so the wearer can always leave

## Run

```bash
npm run dev -w glasses            # http://localhost:5174/?mock=1  (scripted claims, no backend)
VITE_API_BASE=https://<api-host> npm run build -w glasses
```

URL params: `room` (default `demo`), `skin=plain|xmas`, `speak=1` (read verdicts aloud), `mock`.

## Put it on the glasses

1. Meta AI app → Settings → App Info → tap the version 5 times → Developer Mode on.
2. Deploy `dist/` to HTTPS (e.g. `vercel deploy dist --prod`).
3. Meta AI app → App connections → Web Apps → add `https://<host>/?room=demo`
   (or a QR of `fb-viewapp://web_app_deep_link?appName=Elfred&appUrl=<url-encoded https url>`).
