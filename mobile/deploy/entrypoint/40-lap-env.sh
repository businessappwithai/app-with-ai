#!/bin/sh
# ADR-0015 — writes the device's runtime configuration (window.__LAP_ENV__) from the environment,
# so one built bundle serves any deployment. Only these names are written, and none is a secret
# (I-12): everything here is readable by anyone who can open the page.
set -eu
out=/usr/share/nginx/html/env.js

# JSON string escaping for a shell value: backslash, double quote, and control characters dropped.
esc() { printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/</\\u003c/g'; }

{
  printf '// Written at start by 40-lap-env.sh (ADR-0015). Not a secret: anyone can read it.\n'
  printf 'window.__LAP_ENV__ = {\n'
  # The agent API is this origin unless told otherwise.
  if [ -n "${AGENT_API_URL:-}" ]; then
    printf '  AGENT_API_URL: "%s",\n' "$(esc "$AGENT_API_URL")"
  else
    printf '  AGENT_API_URL: location.origin,\n'
  fi
  for name in AUTH_MODE APPWITHAI_TENANT_ID APP_NAME ENABLED_AGENTS DEFAULT_AGENT \
              LLM_RUNTIME EMBEDDING_MODEL EMBEDDING_DIM CONTEXT_TOKEN_BUDGET LOG_LEVEL; do
    eval "value=\${$name:-}"
    [ -n "$value" ] && printf '  %s: "%s",\n' "$name" "$(esc "$value")"
  done
  # Defaults the bundle's index.html would otherwise supply for a browser.
  [ -z "${LLM_RUNTIME:-}" ] && printf '  LLM_RUNTIME: "heuristic",\n'
  [ -z "${EMBEDDING_MODEL:-}" ] && printf '  EMBEDDING_MODEL: "hashing-384-v1",\n'
  [ -z "${EMBEDDING_DIM:-}" ] && printf '  EMBEDDING_DIM: "384",\n'
  printf '};\n'
} > "$out"
echo "40-lap-env.sh: wrote $out"
