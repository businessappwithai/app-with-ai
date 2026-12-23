#!/usr/bin/env bash
# Use a ready-to-run zip the way its README says, on a machine with neither Bun nor Node.
#
#   scripts/release/check-zip.sh out/crm-linux-x64.zip
#
# Runs on Linux, macOS and Windows (in Git Bash), each with a zip made for it. Needs the README's
# database, which test-database.sh sets up on a GitHub runner: PostgreSQL with pgvector on
# localhost:5432, database `app`, user `postgres`, password `change-me`. Starts the zip, asks each
# application for a page, signs in, saves and judges a record, checks its secrets are its own, and
# stops it.
set -euo pipefail

archive="$(realpath "$1")"
work="$(mktemp -d)"
# People unzip into folders with spaces in their names.
folder="$work/my downloads"
mkdir -p "$folder"

case "$(uname -s)" in
  MINGW* | MSYS*)
    windows=1
    # What File Explorer's "Extract all" runs on, and a PATH with Windows itself and nothing else.
    powershell -NoProfile -Command "Expand-Archive -LiteralPath '$(cygpath -w "$archive")' -DestinationPath '$(cygpath -w "$folder")'"
    plain="/c/Windows/System32:/c/Windows"
    ! PATH="$plain" command -v bun || { echo "bun is on the path" >&2; exit 1; }
    ! PATH="$plain" command -v node || { echo "node is on the path" >&2; exit 1; }
    begin() { PATH="$plain" cmd //c start.cmd < /dev/null; }
    finish() { PATH="$plain" cmd //c stop.cmd < /dev/null; }
    ;;
  *)
    windows=
    unzip -q "$archive" -d "$folder"
    if [ "$(uname -s)" = Darwin ]; then
      # As Safari leaves it, and then the README's own step.
      find "$folder" -type f -exec xattr -w com.apple.quarantine "0083;00000000;Safari;" {} +
      # Signed rightly, or not at all: macOS may stop a program whose signature is wrong.
      signed="$(codesign --verify --verbose "$folder"/*/bin/app 2>&1 || true)"
      echo "$signed"
      case "$(uname -m) $signed" in "arm64 "*"valid on disk"* | "x86_64 "*"not signed at all"*) ;; *) exit 1 ;; esac
      (cd "$folder"/* && grep -qx '   xattr -dr com.apple.quarantine .' README.md && xattr -dr com.apple.quarantine .)
    fi
    # What a plain machine has. Bun and Node are left out by not being named.
    bin="$work/bin"
    mkdir "$bin"
    export PATH="/bin:/usr/bin:/usr/sbin:/sbin:$PATH"
    for tool in bash sh env cat cp mv rm mkdir mktemp ls sed grep awk head tail tr od seq sleep date dirname \
      basename curl uname ps kill find sort wc cut chmod id setsid pkill pgrep tee touch printenv; do
      path="$(command -v "$tool" || true)"
      case "$path" in /*) ln -s "$path" "$bin/$tool" ;; esac
    done
    export PATH="$bin"
    for absent in bun node npm; do ! command -v "$absent" >/dev/null || { echo "$absent is on the path" >&2; exit 1; }; done
    begin() { ./start.sh; }
    finish() { ./stop.sh; }
    ;;
esac
cd "$folder"/*
fail() {
  echo "$*" >&2
  tail -n 40 .*.log >&2 || true
  finish >/dev/null 2>&1 || true
  exit 1
}

! grep -hE '^[A-Z_]*(SECRET|ENCRYPTION_KEY)=.+' .env backend/.env || fail "the zip carries a secret"
begin || fail "it did not start"
[ ! -e bin/first-start ] || fail "the first start made no secrets"
grep -qE '^BETTER_AUTH_SECRET=[0-9a-f]{64}' backend/.env || fail "no secret of its own"

for address in 4000/ 4001/api/me/health 3100/report 4080/ 4080/chat/ 4080/report/ 4090/; do
  code="$(curl -s -L -o /dev/null -w '%{http_code}' --max-time 30 "http://localhost:$address" || true)"
  echo "$code http://localhost:$address"
  [ "$code" = 200 ] || fail "http://localhost:$address answered $code"
done
# A page is only useful with its scripts and styles, which are read from disk by a path of the system's own.
for page in 4000/ 4080/chat/ 4080/report/ 4090/; do
  script="$(curl -s -L "http://localhost:$page" | grep -aoE '[A-Za-z0-9_./-]*(assets/[A-Za-z0-9_.-]+\.(js|css)|/app\.js)' | head -n 1 || true)"
  case "$script" in
    "") fail "http://localhost:$page names no script or style" ;;
    /*) url="http://localhost:${page%%/*}$script" ;;
    *) url="http://localhost:$page${script#./}" ;;
  esac
  type="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' --max-time 30 "$url" || true)"
  echo "$type $url"
  case "$type" in "200 "*javascript* | "200 "*css*) ;; *) fail "$url answered $type" ;; esac
done
jar="$work/cookies"
sign_in() {
  code="$(curl -s -o /dev/null -c "$jar" -w '%{http_code}' --max-time 30 -H 'Content-Type: application/json' -H "Origin: $2" \
    -d "{\"email\":\"admin@admin.com\",\"password\":\"$3\"}" "$1" || true)"
  echo "$code sign-in at $1"
  [ "$code" = 200 ] || fail "sign-in at $1 answered $code"
}
sign_in http://localhost:4080/report/api/auth/sign-in/email http://localhost:4080 admin
sign_in http://localhost:4000/api/auth/sign-in/email http://localhost:4000 admin123
# The rules engine is native code, a different file for each system: have it judge something.
verdict="$(curl -s -b "$jar" -H 'Content-Type: application/json' -H 'Origin: http://localhost:4000' --max-time 30 -d '{
  "jdmContent": {"nodes": [
    {"id": "in", "type": "inputNode", "name": "Record", "position": {"x": 0, "y": 0}},
    {"id": "sum", "type": "expressionNode", "name": "Sum", "position": {"x": 200, "y": 0},
     "content": {"expressions": [{"id": "e", "key": "total", "value": "amount * 6"}]}},
    {"id": "out", "type": "outputNode", "name": "Response", "position": {"x": 400, "y": 0}}],
   "edges": [{"id": "a", "sourceId": "in", "targetId": "sum", "type": "edge"},
    {"id": "b", "sourceId": "sum", "targetId": "out", "type": "edge"}]},
  "testData": {"amount": 7}}' http://localhost:4000/api/rules/simulate || true)"
echo "rule: ${verdict:0:200}"
case "$verdict" in *'"total":42'*) ;; *) fail "the rules engine did not answer 42" ;; esac

finish
for port in 4000 4001 3100 4080 4090 4091 4200; do
  ! curl -s -o /dev/null --max-time 2 "http://localhost:$port/" || fail "still answering on $port after it was stopped"
done
[ -z "$windows" ] || sleep 2
cd /
rm -rf "$work" || true
echo "${archive##*/}: started, signed in and stopped"
