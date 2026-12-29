#!/usr/bin/env bash
# ADR-122: does the deal scraper still install, start and drive its browser? Run once a month by
# .github/workflows/version-check.yml, never by the site.
#   version-check-scraper.sh pinned   the versions in scraper-svc/requirements.txt
#   version-check-scraper.sh newest   the newest version of each of those packages
# It opens a page of its own on this machine, so no store is contacted.
set -euo pipefail
cd "$(dirname "$0")/../scraper-svc"
work=$(mktemp -d)

if [ "${1:-}" = newest ]; then
  sed -E 's/==[^ ]+//' requirements.txt > "$work/requirements.txt"
  python -m pip install --quiet --upgrade -r "$work/requirements.txt"
else
  python -m pip install --quiet -r requirements.txt
fi

playwright=$(python -c 'from importlib.metadata import version; print(version("playwright"))')
versions="Playwright $playwright, $(. /etc/os-release && echo "$NAME $VERSION_ID")"
echo "$versions"
if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "versions=$versions" >> "$GITHUB_OUTPUT"; fi

python -m playwright install --with-deps chromium
python -m pytest -q

# The text only exists if a real browser ran the script on the page. The script is a file of its own,
# like a store menu's: on 2026-12-29 a newer browser opened the page itself but none of its files, and
# a script written into the page did not show that (ADR-150).
mkdir "$work/www"
echo '<p id="p"></p><script src="page.js"></script>' > "$work/www/index.html"
echo 'document.getElementById("p").textContent = "browser " + (40 + 2)' > "$work/www/page.js"
python -m http.server 8099 --bind 127.0.0.1 --directory "$work/www" > "$work/www.log" 2>&1 &
www=$!
python -m uvicorn api.server:app --host 127.0.0.1 --port 8000 > "$work/uvicorn.log" 2>&1 &
svc=$!
trap 'kill $www $svc 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  if curl -sf http://127.0.0.1:8000/health > /dev/null; then break; fi
  sleep 1
done
curl -s -X POST http://127.0.0.1:8000/scrape -H 'Content-Type: application/json' \
  -d '{"url": "http://127.0.0.1:8099/"}' -o "$work/answer.json" || true
if ! grep -q 'browser 42' "$work/answer.json" 2>/dev/null; then
  echo 'The scraper did not read the test page.' >&2
  cat "$work/answer.json" "$work/uvicorn.log" >&2 || true
  exit 1
fi
echo 'The scraper read the test page.'
