# Dashboard + edge proxy image. Build context: ./web
# Stage 1 builds the static bundle into /app/dist; stage 2 serves it with Caddy (see Caddyfile).

FROM oven/bun:1-alpine AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build

FROM caddy:2-alpine
# Non-root runtime user. Caddy writes its state under /data and /config.
RUN addgroup -S -g 10001 caddy \
 && adduser -S -D -H -u 10001 -G caddy caddy \
 && mkdir -p /data /config \
 && chown -R caddy:caddy /data /config
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
USER caddy
EXPOSE 8080
