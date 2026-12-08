# Hummingbird: controller and enddev PWAs in one Caddy image. Build context: client/ (the parent of deploy/).
# Stage 1 builds both apps into apps/*/dist; stage 2 serves them by host with Caddy (see Caddyfile).

FROM oven/bun:1-alpine AS build
WORKDIR /app
# Manifests first, so the dependency layer is reused until a package.json or the lockfile changes.
COPY package.json bun.lock ./
COPY apps/controller/package.json apps/controller/package.json
COPY apps/enddev/package.json apps/enddev/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/pwa/package.json packages/pwa/package.json
COPY packages/ui/package.json packages/ui/package.json
# Rebuilt Buttplug engine with extra device profiles (vendor/buttplug-wasm-blob/README.md), installed via overrides.
COPY vendor/buttplug-wasm-blob vendor/buttplug-wasm-blob
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM caddy:2-alpine
# Non-root runtime user, same uid as Hummingbird web. Caddy writes its state under /data and /config.
RUN addgroup -S -g 10001 caddy \
 && adduser -S -D -H -u 10001 -G caddy caddy \
 && mkdir -p /data /config \
 && chown -R caddy:caddy /data /config
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/controller/dist /srv/controller
COPY --from=build /app/apps/enddev/dist /srv/enddev
USER caddy
EXPOSE 8080 8081 8082
