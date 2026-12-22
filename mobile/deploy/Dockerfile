# syntax=docker/dockerfile:1.7
#
# ADR-0015 — the build-and-serve recipe for the phone app in front of an AppWithAI-generated
# application. It lives here, beside the code it builds (D1); a generated project only supplies its
# agent package and its environment.
#
#   docker buildx build \
#     --build-context agent=<path to the deployment's agent package> \
#     --build-arg AGENT_CODE=<its code> \
#     --target api|web \
#     <this directory's parent>
#
# A generated project carries this source as mobile/platform and its compose overlay builds from
# there, so no repository is fetched and no token is needed (ADR-0018).
#
# Targets:
#   api — agent-api (`AUTH_MODE=appwithai`) on Bun, as `bun run dev:api` runs it.
#   web — the device web app on nginx, which also routes /api/auth/* to the application and
#         /api/v1/* to the api target, so the person signs in on the application's own session.

ARG BUN_IMAGE=oven/bun:1.5.0-slim
ARG NGINX_IMAGE=nginx:1.27-alpine

FROM ${BUN_IMAGE} AS build
ARG AGENT_CODE=
WORKDIR /src
ENV CI=1
COPY . .
# The deployment's own agent package, from the `agent` build context. I-12: the package loader
# refuses a credential-shaped field, so nothing secret can ride in here.
COPY --from=agent . /tmp/agent/
RUN if [ -n "$AGENT_CODE" ]; then \
      case "$AGENT_CODE" in *[!a-z0-9-]*|"") echo "AGENT_CODE must be lower-case letters, digits and -" >&2; exit 1;; esac; \
      rm -rf "agents/$AGENT_CODE" && mkdir -p "agents/$AGENT_CODE" && cp -R /tmp/agent/. "agents/$AGENT_CODE/"; \
    fi
# Not frozen: the deployment's agent is one more workspace than the lockfile was written with.
RUN bun install
RUN bun run gen:agents && bun run build

FROM ${BUN_IMAGE} AS api
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /src /app
USER bun
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=3s --retries=12 \
  CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["bun", "services/agent-api/src/main.ts"]

FROM ${NGINX_IMAGE} AS web
COPY --from=build /src/apps/web/dist /usr/share/nginx/html
COPY deploy/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY deploy/entrypoint/40-lap-env.sh /docker-entrypoint.d/40-lap-env.sh
RUN chmod +x /docker-entrypoint.d/40-lap-env.sh
# Upstreams and the listening port come from the environment (nginx's own template step).
ENV MOBILE_LISTEN_PORT=8080 \
    APP_BACKEND_URL=http://backend:4001 \
    MOBILE_API_URL=http://mobile-api:8787
EXPOSE 8080
