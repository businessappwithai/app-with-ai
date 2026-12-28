#!/usr/bin/env bash
# Make the Docker Compose zip of one published model, the one the website offers.
#
#   scripts/release/make-zip.sh common/language/examples/crm.eml.mmd out/
#
# Writes out/<model>-docker-compose.zip: the generated application with its reporting platform, chat
# assistant and phone app, as source, with every secret left blank. check-compose-zip.sh then runs it.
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
bun "$root/scripts/release/compose-zip.ts" "$work/$slug" "$out" "$slug"
