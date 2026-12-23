#!/usr/bin/env bash
# Use a ready-to-run zip the way its README says, on a machine with neither Bun nor Node.
#
#   scripts/release/check-zip.sh out/crm-linux-x64.zip
#
# Needs the README's database: PostgreSQL with pgvector on localhost:5432, database `app`,
# user `postgres`, password `change-me`. Starts the zip, asks each application for a page, signs
# in, checks its secrets are its own, and stops it.
set -euo pipefail

archive="$(realpath "$1")"
work="$(mktemp -d)"
bin="$work/bin"
mkdir "$bin"
# What a plain machine has. Bun and Node are left out by not being named.
for tool in bash sh env cat cp mv rm mkdir mktemp ls sed grep awk head tail tr od seq sleep date dirname \
  basename curl uname ps kill find sort wc cut chmod id setsid pkill pgrep tee touch printenv; do
  path="$(command -v "$tool" || true)"
  case "$path" in /*) ln -s "$path" "$bin/$tool" ;; esac
done
unzip -q "$archive" -d "$work/zip"
cd "$work"/zip/*
export PATH="$bin"
fail() {
  echo "$*" >&2
  tail -n 30 .*.log >&2 || true
  ./stop.sh >/dev/null 2>&1 || true
  exit 1
}
for absent in bun node npm; do ! command -v "$absent" >/dev/null || fail "$absent is on the path"; done

! grep -hE '^[A-Z_]*(SECRET|ENCRYPTION_KEY)=.+' .env backend/.env || fail "the zip carries a secret"
./start.sh || fail "it did not start"
[ ! -e bin/first-start ] || fail "the first start made no secrets"
grep -qE '^BETTER_AUTH_SECRET=[0-9a-f]{64}$' backend/.env || fail "no secret of its own"

for address in 4000/ 4001/api/me/health 3100/report 4080/ 4080/chat/ 4080/report/ 4090/; do
  code="$(curl -s -L -o /dev/null -w '%{http_code}' --max-time 30 "http://localhost:$address" || true)"
  echo "$code http://localhost:$address"
  [ "$code" = 200 ] || fail "http://localhost:$address answered $code"
done
sign_in() {
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 -H 'Content-Type: application/json' -H "Origin: $2" \
    -d "{\"email\":\"admin@admin.com\",\"password\":\"$3\"}" "$1" || true)"
  echo "$code sign-in at $1"
  [ "$code" = 200 ] || fail "sign-in at $1 answered $code"
}
sign_in http://localhost:4000/api/auth/sign-in/email http://localhost:4000 admin123
sign_in http://localhost:4080/report/api/auth/sign-in/email http://localhost:4080 admin

./stop.sh
for port in 4000 4001 3100 4080 4090; do
  ! curl -s -o /dev/null --max-time 2 "http://localhost:$port/" || fail "still answering on $port after stop.sh"
done
cd /
rm -rf "$work"
echo "${archive##*/}: started, signed in and stopped"
