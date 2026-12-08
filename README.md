# Hummingbird

A relay server between controllers and end devices (phones, bridges, etc.) that talk to the toys over BLE/USB.

```
controller  <== controller protocol WS ==>  Hummingbird  <== device protocol WS ==>  end device  <== BLE/USB/... ==>  toy
```

Both sides speak Hummingbird's own JSON protocols. Toys are described with the [Buttplug.io](https://buttplug.io) device config, but the server is not a Buttplug server: Buttplug clients and Intiface-compatible apps cannot connect to it.

### Protocol compatibility

| Connection | Protocol / implementation |
| --- | --- |
| Master (controller) ↔ Hummingbird | Hummingbird controller protocol v1, JSON over WebSocket at `/control/<controllerKey>` |
| Slave (end device) ↔ Hummingbird | Hummingbird device protocol v1, JSON over WebSocket at `/device/<deviceKey>` |
| Slave ↔ toys | Local `buttplug-wasm` engine, using Web Bluetooth or the Android native BLE adapter |

The Master app has no Buttplug client dependency. Buttplug runs locally in the Slave app; its messages are translated into Hummingbird device messages rather than forwarded as Buttplug frames. The server separately uses Buttplug's device configuration data.

Old `/buttplug/<key>` pairing links are accepted only for migration to `/control/<key>`; they do not expose a Buttplug WebSocket endpoint. These rules apply to both direct and hub channels. See [the protocol specification](docs/PROTOCOL.md) for handshakes and message formats.

Each **channel** has two secret keys: a `controllerKey` for controllers and a `deviceKey` for the end device. Wire formats are in [docs/PROTOCOL.md](docs/PROTOCOL.md) and the dashboard API in [docs/API.md](docs/API.md).

## Architecture

```
internet ──TLS──> outer reverse proxy
                  ├─ dashboard/API host ──────────> 127.0.0.1:${PORT}        ──> web (web/, Caddy) ──> hummingbird (server/, :3000)
                  └─ controller + enddev hosts ───> 127.0.0.1:${CLIENT_PORT} ──> client (client/, Caddy)
```

- **`server/`**: Bun + Elysia backend (API, controller and device WebSockets, SQLite).
- **`web/`**: React dashboard, served by the `web` container (Caddy), which also proxies the API paths to the backend.
- **`client/`**: the controller and enddev PWAs, served by the `client` container (Caddy), one site per Host header. See [client/README.md](client/README.md).

## Quick start (Docker Compose)

The device config is a git submodule (`server/vendor/buttplug`). Clone with `git clone --recurse-submodules`, or run `git submodule update --init` in an existing checkout; the server does not start and the server image does not build without it.

```sh
cp .env.example .env        # set ADMIN_TOKEN, PORT, CLIENT_PORT and the client hostnames
docker compose up -d --build
docker compose logs -f      # shows the generated ADMIN_TOKEN if you did not set one
```

The dashboard is on `http://127.0.0.1:${PORT}/` (default `8080`); log in with `ADMIN_TOKEN`. The client apps are on `127.0.0.1:${CLIENT_PORT}` (default `8090`), selected by Host header: `CONTROLLER_HOST` and `ENDDEV_HOST` (default `controller.localhost` and `enddev.localhost`, which browsers resolve to loopback). Data lives in `./data` next to `docker-compose.yml` (bind mount, no Docker volume). Create it first and make it writable by uid 1000: `mkdir -p data && sudo chown 1000:1000 data`.

Release bundles (`scripts/release.sh`, see below) do the same with prebuilt images and no `build:` sections.

## Environment

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `8080` | Published port of the dashboard + API edge (`web`), bound to loopback. Point the outer proxy's dashboard host here. |
| `CLIENT_PORT` | `8090` | Published port of the client apps (`client`), bound to loopback. Point the outer proxy's controller and enddev hosts here. |
| `CONTROLLER_PORT` | `8091` | Published port of the controller app by port (no DNS needed), mainly for LAN tests. |
| `ENDDEV_PORT` | `8092` | Published port of the enddev app by port (no DNS needed), mainly for LAN tests. |
| `BIND_ADDRESS` | `127.0.0.1` | Address all published ports listen on. `0.0.0.0` exposes them on the LAN (see "LAN test"). |
| `CONTROLLER_HOST` | `controller.localhost` | Public hostname of the controller app (no scheme or port). Selects the site by Host header. |
| `ENDDEV_HOST` | `enddev.localhost` | Public hostname of the enddev app (no scheme or port). Selects the site by Host header. |
| `ADMIN_TOKEN` | random, logged at startup | Bearer token for `/api` and the dashboard.
| `PUID` / `PGID` | `1000` | User and group the API container runs as. `./data` must be writable by them. |
| `DB_PATH` | `./data/hummingbird.sqlite` (image: `/data/hummingbird.sqlite`) | SQLite database file. |
| `PUBLIC_URL` | unset | Public origin of the server (`http(s)://host[:port]`, no path). All pairing links use it instead of the host the dashboard or app reached the server on. |
| `CONTROLLER_APP_URL` | unset | Absolute `http(s)` URL of the controller app. Enables the dashboard's QR and open buttons for Controller URLs. |
| `ENDDEV_APP_URL` | unset | Absolute `http(s)` URL of the end-device app. Enables the dashboard's QR and open buttons for Device URLs. |

The backend's internal port (3000) is fixed in `docker-compose.yml`.

Compose reads these variables from the shell or from `.env`, so inline overrides work too: `ADMIN_TOKEN=secret PORT=8080 docker compose up -d --build`. The `web` and `client` containers run Caddy as a non-root user (uid 10001) on port 8080 inside the container, with `client` read-only.

## Connecting

Endpoints for a channel are shown in the dashboard:

- **Controllers** (the Hummingbird Master app, or anything speaking the Hummingbird controller protocol v1): `wss://<host>/control/<controllerKey>`. Old `/buttplug/<controllerKey>` pairing links still open the Master app.
- **End devices**: `wss://<host>/device/<deviceKey>`, speaking the Hummingbird device protocol v1. See [docs/PROTOCOL.md](docs/PROTOCOL.md).

Unknown keys are rejected with HTTP 401. Only one end device can be linked per channel; a new link replaces the previous one.

## Outer reverse proxy

TLS is terminated by an outer reverse proxy, with WebSocket upgrades enabled. Use two upstreams:

- the dashboard/API hostname → `127.0.0.1:${PORT}` (`web`);
- the `CONTROLLER_HOST` and `ENDDEV_HOST` hostnames → `127.0.0.1:${CLIENT_PORT}` (`client`). Keep the `Host` header: the client edge picks the app by it.

Minimal nginx example for the dashboard host (repeat it for the client hosts with `CLIENT_PORT`):

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 1h;
}
```

Caddy as the outer proxy is one line per upstream (`reverse_proxy 127.0.0.1:8080`), since it handles upgrades and keeps the Host header itself.

## LAN test (no domain, plain HTTP)

In `.env`, with `<ip>` being the server's LAN address:

```sh
BIND_ADDRESS=0.0.0.0
CONTROLLER_APP_URL=http://<ip>:8091
ENDDEV_APP_URL=http://<ip>:8092
```

Dashboard: `http://<ip>:8080`, controller: `http://<ip>:8091`, bridge: `http://<ip>:8092`. Anyone on the network can reach these ports, so set a strong `ADMIN_TOKEN`.

Web Bluetooth, the camera, service workers and app install need HTTPS or localhost. On each test device, in Chrome open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://<ip>:8080,http://<ip>:8091,http://<ip>:8092`, enable it and relaunch. Desktop Linux also needs `chrome://flags/#enable-experimental-web-platform-features` for Bluetooth.

## Client apps

`client/` holds the controller and enddev PWAs (Bun workspace, AGPL-3.0). Its `client` service is built from `client/deploy/Dockerfile` and runs with the rest of the stack. The apps are set up in [client/README.md](client/README.md).

Set the app URLs in `.env` so the dashboard can show QR codes and open links: `CONTROLLER_APP_URL=https://<CONTROLLER_HOST>` and `ENDDEV_APP_URL=https://<ENDDEV_HOST>`.

## Release bundles

`./scripts/release.sh` (run from anywhere; `--help` lists the options) builds the three images in parallel (`hummingbird-server`, `hummingbird-web`, `hummingbird-client`), saves them to `images.tar`, and writes `release/hummingbird-<version>.tar.gz` (rebuilding without a version bump overwrites it) with a `.sha256` (check it from the output directory with `sha256sum -c`), a release `docker-compose.yml` that uses `image:` instead of `build:`, the notices, and `install.sh`. Options: `--platform linux/amd64` (needs buildx), `--out <dir>` (relative to the directory you run it from). It needs `docker`, `tar`, coreutils, `sed`/`awk` and `sha256sum`; `pigz` and `jq` are used when installed. The bundle's `INSTALL.md` covers installing on a host.

## Local development

Requires [Bun](https://bun.sh) 1.x. Run the backend and the dashboard in two terminals. No Caddy is needed; the dashboard dev server proxies the API itself.

```sh
# terminal 1: backend on :3000 (watches src/)
cd server && bun install && bun run dev

# terminal 2: dashboard on http://127.0.0.1:5173 (rebuilds on change, proxies /api to :3000)
cd web && bun install && bun run dev
```

Dashboard production build: `cd web && bun run build`, which writes static files to `web/dist/`. The Docker image builds it in its own stage. Other backend scripts: `bun run start`, `bun run typecheck`.

## Device simulator

`server/tools/sim-device.ts` is a reference end device that implements the Hummingbird device protocol. It registers one fake device (id `sim-1`), prints output/stop frames, answers battery reads, and reconnects with backoff.

```sh
cd server
bun run sim ws://localhost:3000/device/<deviceKey> [protocol] [identifier]
# e.g. bun run sim ws://localhost:3000/device/<deviceKey> lovense P
```

Defaults: protocol `lovense`, identifier `P`. The simulator exits on close code `4002` (channel deleted or key rotated).

## Versioning

The whole project has one version, `<codename>@b<build>` (e.g. `sharon@b04`), shared by the server, dashboard, controller and bridge. It is stored in the `codename` and `build` fields of `server/package.json`, `web/package.json` and `client/apps/{controller,enddev}/package.json`, because each Docker build only sees its own directory. Use `scripts/version.sh` to keep the four copies identical; the release script refuses to build if they differ.

```sh
scripts/version.sh                  # print it
scripts/version.sh bump             # next build:            sharon@b04 -> sharon@b05
scripts/version.sh bump lumina      # new codename, build 1: sharon@b05 -> lumina@b01
scripts/version.sh set sharon@b04   # set explicitly
```

Where it shows: the server startup log, `GET /healthz` and `GET /api/state` (`version`), and the two-line `server:` / `client:` label under the title in the dashboard and both apps. The apps' auto-updater reloads open pages when the deployed version or build changes.

## License

- Server (`server/`): BSD-3-Clause, see [server/LICENSE](server/LICENSE). Scaffold notice: [server/NOTICE.md](server/NOTICE.md).
- Dashboard (`web/`): AGPL-3.0-only, see [web/LICENSE](web/LICENSE).
- Master and Slave apps, including the Android app (`client/`): AGPL-3.0-only, see [client/LICENSE](client/LICENSE).
- Anything else in this repository (docs, scripts, deployment files): BSD-3-Clause, see [LICENSE](LICENSE).
- Device configuration (`server/vendor/buttplug`, a git submodule of [buttplugio/buttplug](https://github.com/buttplugio/buttplug)): BSD-3-Clause, © Nonpolynomial Labs, LLC. See [server/vendor/README.md](server/vendor/README.md) and `server/vendor/buttplug/LICENSE`.
