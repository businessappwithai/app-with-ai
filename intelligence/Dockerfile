# The assistant: the chat front door to the generated application and the
# reporting platform. Its web interface is CopilotKit's OpenBot (MIT), fetched at
# the commit pinned in deps.json, patched by openbot-app/ and built for the URL
# prefix by scripts/build-openbot.ts, which needs git.
FROM oven/bun:1.4.5 AS build
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --ignore-scripts
COPY . .
ARG CHAT_BASE_PATH=/chat
ENV CHAT_BASE_PATH=${CHAT_BASE_PATH}
RUN bun run build

FROM oven/bun:1.4.5
WORKDIR /srv
ENV NODE_ENV=production \
    PORT=4200 \
    # Open-source CopilotKit only: nothing is sent to CopilotKit.
    COPILOTKIT_TELEMETRY_DISABLED=true \
    DO_NOT_TRACK=1
COPY --from=build /srv/node_modules ./node_modules
COPY --from=build /srv/dist ./dist
COPY --from=build /srv/src ./src
COPY --from=build /srv/server.ts /srv/package.json /srv/NOTICE ./
ARG CHAT_BASE_PATH=/chat
ENV CHAT_BASE_PATH=${CHAT_BASE_PATH}
EXPOSE 4200
HEALTHCHECK --interval=15s --timeout=5s --retries=10 \
  CMD bun -e "const r = await fetch('http://127.0.0.1:4200' + (process.env.CHAT_BASE_PATH ?? '/chat') + '/healthz'); process.exit(r.ok ? 0 : 1)"
CMD ["bun", "server.ts"]
