#!/bin/bash
# SessionStart hook for Claude Code cloud sessions:
#   1. install the pnpm workspace (node_modules is not committed), and
#   2. install gstack globally (team mode — the repo only carries the Skill gate,
#      .claude/hooks/check-gstack.cjs; the skills live in ~/.claude/skills/gstack).
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}"

# --- 1. workspace dependencies (re-run only when a manifest changed) ---------------
hashes=node_modules/.session-start.sha256
if ! sha256sum --check --status "$hashes" 2>/dev/null; then
  rm -f "$hashes"
  pnpm install
  sha256sum .claude/hooks/session-start.sh package.json pnpm-lock.yaml pnpm-workspace.yaml \
    $(git ls-files '*package.json' | grep -v '^package.json$') 2>/dev/null > "$hashes" || rm -f "$hashes"
fi

# --- 2. gstack (fail-soft: a network failure must never block session start; the
#        Skill gate then reports gstack as missing) ---------------------------------
GSTACK_DIR="$HOME/.claude/skills/gstack"
if [ ! -d "$GSTACK_DIR/bin" ] || [ ! -f "$GSTACK_DIR/.session-start-ok" ]; then
  (
    set -e
    if [ ! -d "$GSTACK_DIR/.git" ] && [ ! -d "$GSTACK_DIR/bin" ]; then
      mkdir -p "$HOME/.claude/skills"
      rm -rf "$GSTACK_DIR"
      git clone --single-branch --depth 1 https://github.com/garrytan/gstack.git "$GSTACK_DIR"
    fi
    cd "$GSTACK_DIR"
    ./setup --team --no-browser --no-harness-auto -q
    bin/gstack-config set telemetry off >/dev/null
    touch .session-start-ok
  ) >&2 || echo "session-start: gstack install failed; gstack skills will be blocked until it is installed" >&2
fi

exit 0
