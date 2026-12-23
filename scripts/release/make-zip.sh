#!/usr/bin/env bash
# Make the ready-to-run zips of one published model, the ones the website offers.
#
#   scripts/release/make-zip.sh common/language/examples/crm.eml.mmd out/
#   scripts/release/make-zip.sh common/language/examples/crm.eml.mmd out/ macos-arm64,windows-x64
#
# Writes out/<model>-<machine>.zip for each kind of machine: every application in one executable, with
# none of the secrets of the project it was made from (`bun compile.ts --share`). They can all be made
# on one machine; check-zip.sh then runs each on its own kind.
set -euo pipefail

model="$(realpath "$1")"
mkdir -p "$2"
out="$(realpath "$2")"
machines="${3:-linux-x64,macos-arm64,macos-x64,windows-x64}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
slug="$(basename "$model" .eml.mmd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

bun "$root/packages/generator/src/cli/generate.ts" generate -i "$model" -o "$work/$slug" \
  --name "${slug//-/ }" --with-chat --no-setup --force
cd "$work/$slug"
bun install
bun compile.ts --share --for "$machines"
mv release/*.zip "$out/"
ls -l "$out"
