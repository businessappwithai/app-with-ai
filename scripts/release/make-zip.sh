#!/usr/bin/env bash
# Make the ready-to-run zip of one published model, the one the website offers.
#
#   scripts/release/make-zip.sh common/language/examples/crm.eml.mmd out/
#
# Writes out/<model>-<os>-<arch>.zip: every application in one executable, with none of the
# secrets of the project it was made from (`bun compile.ts --share`).
set -euo pipefail

model="$(realpath "$1")"
mkdir -p "$2"
out="$(realpath "$2")"
root="$(cd "$(dirname "$0")/../.." && pwd)"
slug="$(basename "$model" .eml.mmd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

bun "$root/packages/generator/src/cli/generate.ts" generate -i "$model" -o "$work/$slug" \
  --name "${slug//-/ }" --with-chat --no-setup --force
cd "$work/$slug"
bun install
bun compile.ts --share
mv release/*.zip "$out/"
ls -l "$out"
