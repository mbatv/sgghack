#!/usr/bin/env bash
# Release the web app: check the watch engine, build the latest main, deploy to elfred-omega.vercel.app.
#
#   ./scripts/release.sh demo                       # no engine: watchlist runs on demo data
#   ./scripts/release.sh https://xyz.trycloudflare.com            # check the engine + build only
#   ./scripts/release.sh https://xyz.trycloudflare.com --deploy   # check, build, deploy, verify
#
# Stops at the first failed check, so a broken engine never reaches the live site.
set -uo pipefail
cd "$(dirname "$0")/.."

ENGINE="${1:-}"; DEPLOY="${2:-}"
SITE="https://elfred-omega.vercel.app"
LENS="https://elfred-lens.vercel.app"
UID_="release-check-$RANDOM"
fail=0
ok()   { printf '  \033[32mPASS\033[0m %s\n' "$1"; }
bad()  { printf '  \033[31mFAIL\033[0m %s\n' "$1"; fail=1; }

[ -z "$ENGINE" ] && { sed -n '2,8p' "$0"; exit 1; }
ENGINE="${ENGINE%/}"

echo "== 1. Code"
git fetch -q origin && echo "  main is at: $(git log -1 --format='%h %an: %s' origin/main)"
[ -z "$(git status --porcelain)" ] && ok "working tree clean" || bad "uncommitted changes in this checkout (commit or stash first)"
git merge-base --is-ancestor origin/main HEAD && ok "includes everything on main" || bad "behind main: run  git pull --rebase origin main  first"

if [ "$ENGINE" != "demo" ]; then
  echo "== 2. Watch engine ($ENGINE)"
  get() { curl -s -m 20 -H "x-user-id: $UID_" "$ENGINE$1"; }
  code() { curl -s -m 20 -o /dev/null -w '%{http_code}' -H "x-user-id: $UID_" "$ENGINE$1"; }
  [ "$(code /api/me)" = 200 ] && ok "/api/me answers" || bad "/api/me (engine down, asleep, or wrong URL?)"
  N=$(get /api/lists/mine | python3 -c "import json,sys; print(len(json.load(sys.stdin)['companies']))" 2>/dev/null || echo 0)
  [ "${N:-0}" -gt 0 ] && ok "watchlist has $N companies" || bad "watchlist is empty or unreadable"
  FIRST=$(get /api/lists/mine | python3 -c "import json,sys; print(json.load(sys.stdin)['companies'][0]['id'])" 2>/dev/null)
  [ -n "$FIRST" ] && [ "$(code /api/companies/$FIRST)" = 200 ] && ok "company page data ($FIRST)" || bad "company page data"
  [ "$(code '/api/changes?major=1')" = 200 ] && ok "changes feed" || bad "changes feed"
  [ "$(code /api/demo-shop)" = 200 ] && ok "demo shop" || bad "demo shop"
  CORS=$(curl -s -m 20 -I -H "Origin: $SITE" -H "x-user-id: $UID_" "$ENGINE/api/me" | grep -i '^access-control-allow-origin' | tr -d '\r')
  echo "$CORS" | grep -qiE "$SITE|\*" && ok "engine accepts requests from $SITE" || bad "CORS: engine does not allow $SITE"
  SSE=$(curl -s -m 6 -o /dev/null -w '%{content_type}' "$ENGINE/api/changes/events?uid=$UID_")
  echo "$SSE" | grep -q event-stream && ok "live updates stream" || bad "live updates stream ($SSE)"
  [ $fail = 1 ] && { echo; echo "Engine checks failed: not building. Fix the engine or run with 'demo'."; exit 1; }
fi

echo "== 3. Build"
npm ci --no-audit --no-fund --prefer-offline >/dev/null 2>&1 && ok "dependencies" || bad "npm ci"
npx -w web tsc -b --noEmit >/tmp/elfred-tsc.log 2>&1 && ok "type check" || { bad "type check"; tail -20 /tmp/elfred-tsc.log; }
ENV=(VITE_MOCK=1 VITE_GLASSES_URL=$LENS)
[ "$ENGINE" != "demo" ] && ENV+=(VITE_WATCH_API=$ENGINE)
env "${ENV[@]}" npm run build -w web >/tmp/elfred-build.log 2>&1 && ok "production build" || { bad "build"; tail -20 /tmp/elfred-build.log; }
if [ "$ENGINE" != "demo" ]; then
  grep -lq "${ENGINE#https://}" apps/web/dist/assets/*.js && ok "build points at the engine" || bad "engine URL missing from the build"
fi
[ $fail = 1 ] && { echo; echo "Build failed: not deploying."; exit 1; }

if [ "$DEPLOY" != "--deploy" ]; then echo; echo "All checks passed. Re-run with --deploy to publish."; exit 0; fi

echo "== 4. Deploy"
rm -rf apps/web/dist/.vercel
(cd apps/web && vercel deploy dist --prod --yes --name elfred 2>&1 | grep -E "Aliased|Error") || bad "vercel deploy"
sleep 4
for p in / /watch /shop /scan/demo /live; do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "$SITE$p")" = 200 ] && ok "$SITE$p" || bad "$SITE$p"
done
[ $fail = 0 ] && echo && echo "Live. Now click through docs/demo-checklist.md in a private window." || echo "Deploy finished with failures above."
exit $fail
