# Hummingbird server image. Build context: ./server
ARG BUN_TAG=1-alpine

# ---- deps: production dependencies only ----
FROM oven/bun:${BUN_TAG} AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile

# ---- runtime ----
FROM oven/bun:${BUN_TAG} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/data/hummingbird.sqlite
WORKDIR /app

COPY --from=deps --chown=bun:bun /app/node_modules ./node_modules
COPY --chown=bun:bun package.json tsconfig.json ./
COPY --chown=bun:bun src ./src
# Only the device config and its licence from the buttplug submodule, not the whole monorepo.
COPY --chown=bun:bun vendor/buttplug/LICENSE ./vendor/buttplug/LICENSE
COPY --chown=bun:bun vendor/buttplug/crates/buttplug_server_device_config/build-config ./vendor/buttplug/crates/buttplug_server_device_config/build-config

RUN mkdir -p /data && chown bun:bun /data

USER bun
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["bun", "run", "src/index.ts"]
