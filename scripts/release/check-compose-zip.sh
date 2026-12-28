#!/usr/bin/env bash
# Use a Docker Compose zip the way its README says, on a machine with nothing but Docker, and QA it
# with the project's own suites. A zip is published only if this passes.
#
#   scripts/release/check-compose-zip.sh out/crm-docker-compose.zip
set -euo pipefail

archive="$(realpath "$1")"
work="$(mktemp -d)"
# People unzip into folders with spaces in their names.
folder="$work/my downloads"
mkdir -p "$folder"
unzip -q "$archive" -d "$folder"
cd "$folder"/*

# A check that fails is noted and the rest still run, so that one run says everything that is wrong.
failures=()
note() {
  echo "FAILED: $*" >&2
  failures+=("$*")
}
fail() {
  echo "$*" >&2
  docker compose ps -a >&2 || true
  docker compose logs --tail 60 >&2 || true
  docker compose down -v --remove-orphans >/dev/null 2>&1 || true
  exit 1
}

secrets='^[A-Z_]*(SECRET|ENCRYPTION_KEY|TOKEN|CREDENTIAL)[A-Z_]*='
! grep -hE "$secrets.+" .env backend/.env || fail "the zip carries a secret"
docker compose -f setup.yml run --rm setup || fail "the secrets were not made"
grep -qE '^BETTER_AUTH_SECRET=[0-9a-f]{64}$' .env || fail "no secret of its own"
before="$(cat .env backend/.env)"
docker compose -f setup.yml run --rm setup || fail "setup failed the second time"
[ "$before" = "$(cat .env backend/.env)" ] || fail "setup changed a secret it had already made"
docker compose -f setup.yml down --remove-orphans >/dev/null 2>&1 || true

# As the README says: the images that need the most memory are built by themselves.
docker compose build frontend || fail "the front end's image did not build"
[ ! -d reporting ] || docker compose build report || fail "the reporting platform's image did not build"
docker compose up --build -d || fail "docker compose up failed"
# The API suites and the browser specs, each waiting for what it depends on.
docker compose run --rm --build e2e || note "the API suites failed"
docker compose run --rm --build e2e-ui || note "the browser specs failed"

page() {
  code="$(curl -s -L -o /dev/null -w '%{http_code}' --retry 30 --retry-delay 5 --retry-all-errors --max-time 30 "$1" || true)"
  echo "$code $1"
  [ "$code" = 200 ] || note "$1 answered $code"
}
for address in 4080/ 4080/chat/ 4080/report/ 4090/ 4000/ 4001/api/me/health; do page "http://localhost:$address"; done
sign_in() {
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -H 'Content-Type: application/json' -H "Origin: $2" \
    -d "{\"email\":\"admin@admin.com\",\"password\":\"$3\"}" "$1" || true)"
  echo "$code sign-in at $1"
  [ "$code" = 200 ] || note "sign-in at $1 answered $code"
}
sign_in http://localhost:4080/api/auth/sign-in/email http://localhost:4080 admin123
sign_in http://localhost:4080/report/api/auth/sign-in/email http://localhost:4080 admin

[ "${#failures[@]}" = 0 ] || fail "${#failures[@]} checks failed: $(printf '%s; ' "${failures[@]}")"
docker compose down -v --remove-orphans >/dev/null
echo "${archive##*/}: started, passed its suites and stopped"
