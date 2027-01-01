#!/usr/bin/env bash
# QA of one model: generate it, start the application and its reporting platform, check all shipped
# languages in a browser, then run the application's own complete tests, the browser's included,
# twice on one database with `./start.sh --test`. Every step runs; any failure fails the script.
#
# <model> is a published model's name, or the path of any .mmd file in this repository.
#
#   DATABASE_URL=postgresql://user:pass@host:5432/db scripts/qa/published-apps/run.sh <model> <work-dir>
#
# The role must be allowed to create the reporting platform's databases.
set -u
model=${1:?model name, e.g. crm}
work=$(mkdir -p "${2:?work directory}" && cd "$2" && pwd)
: "${DATABASE_URL:?DATABASE_URL is required}"
root=$(cd "$(dirname "$0")/../../.." && pwd)
app=$work/app logs=$work/logs shots=$work/screenshots
source=$root/website/html/models/$model.eml.mmd
case $model in */*) source=$root/$model model=$(basename "${model%.mmd}" .eml) ;; esac
mkdir -p "$logs" "$shots"
failed=0
step() { # step <name> <log> <command...>
  local name=$1 log=$logs/$2
  shift 2
  if "$@" >"$log" 2>&1; then echo "PASS $model $name"; else
    echo "FAIL $model $name"
    grep -aE '^\(fail\)|^(\w*[Ee]rror): |^  ✗|neither proved|did not start|behind the screen:|timed out after|dangling process' "$log" | cut -c1-600 | sort -u | head -n 200
    tail -n 60 "$log"
    failed=1
    return 1
  fi
}

step generate generate.log bun "$root/packages/generator/src/cli/generate.ts" generate \
  -i "$source" -o "$app" --force --no-mobile \
  --records-per-entity 25 --database-url "$DATABASE_URL" || exit 1
for half in Backend Frontend; do
  step "type-check $half" "type-check.log" grep "$half type-check passed" "$logs/generate.log"
done

trap '(cd "$app" && ./stop.sh >/dev/null 2>&1)' EXIT
step start start.log env -C "$app" THROTTLE_LIMIT=1000000 CHAT=off MOBILE=off ./start.sh || exit 1
step "reporting platform" reporting.log grep "reporting platform ready" "$logs/start.log"

# Only a model that carries translations has them to check.
if grep -q '^ *%%meta languages:' "$source"; then
  step languages languages.log bun "$root/scripts/qa/published-apps/verify-languages.ts" "$app" "$model" "$shots"
  cat "$logs/languages.log"
fi
step stop stop.log env -C "$app" ./stop.sh
# The generated tests drive a Chromium that is already here: this repository's own.
if [ -z "${BUN_CHROME_PATH:-}" ]; then
  BUN_CHROME_PATH="$(cd "$root" && bun -e 'console.log(require("playwright").chromium.executablePath())')"
  export BUN_CHROME_PATH
fi
step "end-to-end tests, first run" e2e1.log env -C "$app" ./start.sh --test
step "end-to-end tests, second run" e2e2.log env -C "$app" ./start.sh --test
cp "$app/test-results/coverage.json" "$logs"/ 2>/dev/null
cp -r "$app/test-results/ui" "$shots"/ 2>/dev/null
cp "$app"/.*.log "$logs"/ 2>/dev/null
exit $failed
