# Hummingbird client apps

Two installable PWAs that talk to a Hummingbird server.

This directory is part of the Hummingbird repository (`client/`). The server, dashboard and release tooling live in the parent directory; this directory is AGPL-3.0 (see [LICENSE](LICENSE)).

- **controller / Master** (`apps/controller`): drives devices over Hummingbird controller protocol v1 at `/control/<controllerKey>`. It uses JSON WebSocket messages and has no Buttplug client dependency.
- **enddev / Slave** (`apps/enddev`): talks to Hummingbird over device protocol v1 at `/device/<deviceKey>`. It runs `buttplug-wasm` locally to talk to toys through Web Bluetooth or Android native BLE, translating between the local engine and Hummingbird messages.

Neither server connection uses the Buttplug wire protocol. Old `/buttplug/<key>` pairing links are rewritten to `/control/<key>`; they are not compatible Buttplug server endpoints. See [`../docs/PROTOCOL.md`](../docs/PROTOCOL.md) for both Hummingbird protocols.

Plan: [`docs/PLAN.md`](docs/PLAN.md). Package APIs: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Layout

```
apps/controller/   controller PWA (build.ts, dev.ts, app.ts, src/, public/)
apps/enddev/       enddev PWA (same layout)
packages/ui/       @hummingbird/ui: MD3 Expressive theme and components
packages/core/     @hummingbird/core: version, updater, service worker, store, pairing, QR, wake lock
packages/pwa/      @hummingbird/pwa: shared build, manifest, service worker, dev server
deploy/            Dockerfile, Caddyfile, docker-compose.yml: one Caddy image for both apps
docs/              PLAN.md, ARCHITECTURE.md
```

Bun workspaces. Packages are consumed from source, so there is no separate build step for them.

## Commands

Requires [Bun](https://bun.sh) 1.4 or newer.

```sh
bun install                 # once, at the root
bun run typecheck           # all packages and apps
bun run build               # production builds into apps/*/dist/
bun run dev:controller      # watch build + server on http://127.0.0.1:5180
bun run dev:enddev          # watch build + server on http://127.0.0.1:5181
```

The version is the project-wide `codename@bNN` (see the root README, "Versioning"; bump it with `scripts/version.sh` at the repo root). It is shown under the title as `client:`, and the paired server's version as `server:`.

`dev:*` runs the no-op service worker, so a stale production worker cannot serve old files on the dev port. Service workers and Web Bluetooth need `localhost` or HTTPS.

## Deploy

`deploy/` builds both apps into one Caddy image. Caddy picks the app by Host header:

- `CONTROLLER_HOST` serves the controller.
- `ENDDEV_HOST` serves the enddev bridge.

In the Hummingbird stack, the root `docker-compose.yml` runs this image as the `client` service on `127.0.0.1:${CLIENT_PORT}` (default `8090`), with `CONTROLLER_HOST` and `ENDDEV_HOST` taken from the root `.env`. See the [root README](../README.md).

To run it on its own, from this directory:

```sh
cp deploy/.env.example deploy/.env        # set CONTROLLER_HOST, ENDDEV_HOST and PORT
docker compose -f deploy/docker-compose.yml up -d --build
```

Either way, put an outer TLS proxy in front of the loopback port. It must forward both hostnames there and keep the `Host` header.

HTTPS is required for the PWA install and for Web Bluetooth. `localhost` also works, for development.

To show QR codes and Open links on the Hummingbird dashboard, set the app URLs in the server configuration:

```sh
CONTROLLER_APP_URL=https://<CONTROLLER_HOST>
ENDDEV_APP_URL=https://<ENDDEV_HOST>
```

## Third-party code

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). The project is AGPL-3.0; see [`LICENSE`](LICENSE).
