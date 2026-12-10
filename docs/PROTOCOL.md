# Hummingbird protocols

```
controller  <== controller protocol WS ==>  Hummingbird  <== device protocol WS ==>  end device  <== BLE/USB/... ==>  toy
```

Both server connections use Hummingbird v1 JSON text frames over WebSocket, not the Buttplug wire protocol:

| Peer | Endpoint | Protocol |
| --- | --- | --- |
| Master / controller | `/control/<controllerKey>` | Hummingbird controller protocol v1 |
| Slave / end device | `/device/<deviceKey>` | Hummingbird device protocol v1 |

This applies to direct and hub channels. Buttplug clients and Intiface-compatible apps cannot connect directly to either endpoint. The Master app has no Buttplug dependency. The Slave app uses a local Buttplug client and embedded `buttplug-wasm` engine for toy communication, translating commands and device descriptions at the Slave boundary. The Hummingbird server uses Buttplug device configuration data, not its server protocol.

The backend listens over plain WebSocket (`ws://`); public deployments use `wss://` with TLS terminated by a reverse proxy.

## Channels

A **direct channel** binds one end-device link to any number of controllers; a **hub channel** supports multiple end-device links (bridges). Each channel has two secret keys:

| key | endpoint |
| --- | --- |
| `controllerKey` | `ws://<host>/control/<controllerKey>` |
| `deviceKey` | `ws://<host>/device/<deviceKey>` |

Pairing links are shared as plain `http(s)://<host>/control/<controllerKey>` and `http(s)://<host>/device/<deviceKey>` (dashboard, QR codes, the Slave's "Pair master"); `<host>` is `PUBLIC_URL` when set, otherwise the host the request came in on. Clients connect to the same path over `ws(s)`. A browser opening a link without a WebSocket upgrade gets `302` to `<CONTROLLER_APP_URL|ENDDEV_APP_URL>/#/pair?url=<encodeURIComponent(link)>`, or a short plain-text hint when that app URL is unset. The key stays out of the server logs (handled before routing). The apps accept the `http(s)`, `ws(s)` and deep-link forms. Links from older versions, `http(s)://<host>/buttplug/<controllerKey>`, still redirect to the controller app, which rewrites them to `/control/`; `/buttplug` no longer accepts WebSocket connections.

Unknown key → the upgrade is rejected with HTTP 401.
On direct channels, only one end-device link is allowed: a new device connection closes the previous one (close code `4000`, reason `replaced`). Hub links coexist; see [HUB.md](HUB.md).
Any number of controllers may connect; commands are applied last-writer-wins.

Channels are persisted in SQLite. Live state (sockets, devices) is in memory only.

Limits: a link may have at most 32 devices and each device at most 64 features. Device IDs, names, protocols, identifiers, agent strings, controller names, and custom feature descriptions are limited to 128 characters. A WebSocket message may be at most 64 KiB; a larger message is closed at the transport layer with code `1009`.

## Controller side: Hummingbird controller protocol v1

Every frame is one JSON object with a `type` field, as on the device side. Device descriptions come from the Buttplug device config (git submodule `server/vendor/buttplug`, file `crates/buttplug_server_device_config/build-config/buttplug-device-config-v5.json`; BSD-3-Clause, Nonpolynomial Labs); only that data is used, not the Buttplug protocol. Output and input values are integers in the ranges of that config, the same values the server forwards to the end device.

### Handshake

```jsonc
// controller → server (must be first frame, within 10 s, else close 4001; anything else closes 4003)
{ "type": "hello", "v": 1, "agent": "Hummingbird Master/1.2.3", "session": "<secret>" }   // session: optional, see below
// server → controller
{
  "type": "welcome",
  "v": 1,
  "kind": "direct",                 // or "hub"
  "controller": "<controllerId>",   // this master's id; hub photo, task and vote frames refer to it
  "now": 1796640000000,             // server time (ms), for correcting countdowns
  "config": "5.57",                 // device config version
  "devices": [Device, ...],
  "levels": [Level, ...],           // current output levels (see "Levels")
  "name": "Friday group",           // a hub's dashboard name; a direct channel's slave's profile name ("" while none)
  "description": "House rules…",    // hub only: the hub description set on the dashboard ("" when none)
  "bridges": [Bridge, ...]          // the slaves with a complete profile (see HUB.md); at most one on a direct channel
}

Device = {
  "index": 0,                       // stable for this device while the server runs; unique across a hub
  "name": "Lovense Edge",           // "<bridge name> · <device name>" on a hub
  "bridge": null,                   // hub bridge id, null on a direct channel
  "battery": 87,                    // optional percentage; null if the slave has no reading
  "features": [ ... ]               // device config v5 feature format, as in device.added below
}
```

`agent` is at most 128 characters; the dashboard lists it.

`session` (optional, 16–128 characters of `A–Z a–z 0–9 _ -`; anything else closes 4003) keeps a master's identity across reconnects. The server derives the master's id from it and the channel (`sha256(channelId + "\n" + session)`, first 32 hex characters), so the id other masters see cannot be turned back into the session, and the same session on another channel gives an unrelated id. Ballots are keyed by that id: after a reconnect the master's earlier ballots still count, its own `ballots` frame reports them, and voting again replaces them instead of adding a second ballot. Another open connection of the channel with the same id (usually a half-open socket the app gave up on) is closed with `4000` `replaced`. Without `session` every connection gets a random id, as before. The Master app keeps one random session per tab and saved server (sessionStorage) and picks a new one when closed with `4000` (a duplicated tab).

After the welcome (both kinds), the server sends `tasks`, a running `punish.vote`, every open photo request (`photo.requested`, then `photo` and `vote` once uploaded; see HUB.md), and `ballots`.

Slaves that synchronize battery state include `battery` in `device.add` and send
`{"type":"device.battery","id":"toy","battery":87}` when it changes. The server
forwards the change to all controllers using the device `index` in place of `id`.
`welcome` and `devices` include the latest value. Zero is a reading; `null`
clears it. An absent field means a legacy device or server: controllers can use `input.read`.

### Devices

```jsonc
// server → controller, on every add, remove or rename: the full list
{ "type": "devices", "devices": [Device, ...] }
```

### Output

```jsonc
// controller → server
{ "type": "output", "index": 0, "feature": 0, "output": "vibrate", "value": 12 }
{ "type": "output", "index": 0, "feature": 3, "output": "rotate", "value": -8 }      // negative = counter-clockwise
{ "type": "output", "index": 0, "feature": 1, "output": "hw_position_with_duration", "value": 80, "duration": 500 }
{ "type": "stop", "index": 0 }   // stop one device
{ "type": "stop" }               // stop everything on the channel
```

`value` must be an integer inside the feature's configured `value` range, and is forwarded unchanged. `duration` is required for `hw_position_with_duration`, must be inside its configured `duration` range, and is rejected for other outputs. Outputs are not acknowledged; an invalid one gets an `error`. While a hub bridge is being punished, outputs and stops for its devices are refused with `error` `code: "punished"`; a `stop` without `index` skips them (HUB.md).

When the last controller disconnects, all outputs on the channel are stopped.

### Levels

Every master sees the same output levels, whoever set them. The server keeps the last value of each output and shares it:

```jsonc
// server → every controller (the sender too), after each accepted output
{ "type": "level", "index": 0, "feature": 0, "output": "vibrate", "value": 12 }
// server → every controller after a stop: the complete set, outputs missing from it are off
{ "type": "levels", "levels": [Level, ...] }

Level = { "index": 0, "feature": 0, "output": "vibrate", "value": 12 }
```

The welcome carries the current set (`levels`). Levels are dropped with their device. Outputs ignored during a punishment do not change them. The Master app moves its sliders to these values without sending them back; an output the master is changing itself (dragging, or a pattern playing) keeps its local value for a moment.

### Input

```jsonc
// controller → server
{ "type": "input.read", "req": 7, "index": 0, "feature": 2, "input": "battery" }   // req: integer chosen by the controller
{ "type": "input.subscribe",   "index": 0, "feature": 2, "input": "pressure" }
{ "type": "input.unsubscribe", "index": 0, "feature": 2, "input": "pressure" }
// server → controller
{ "type": "input.reading", "req": 7, "index": 0, "feature": 2, "input": "battery", "value": [87] }   // read reply
{ "type": "input.error",   "req": 7, "message": "Input read timeout" }
{ "type": "input.reading", "index": 0, "feature": 2, "input": "pressure", "value": [312] }         // subscription push, no req
```

The input must list `Read` (for reads) or `Subscribe` (for subscriptions) in its `command`. Reads not answered by the end device within 5 s get `input.error`.

### Scanning

```jsonc
{ "type": "scan.start" }      // controller → server, forwarded to every end device link
{ "type": "scan.stop" }       // controller → server
{ "type": "scan.finished" }   // server → controller, when an end device reports it (or at once with no device link)
```

### Direct channel

A **direct** (single) channel is a hub limited to one slave. Everything in "Hub" below applies to it (bridge profile and cover, photo requests, tasks, votes, punishments, chastity lock), with these differences:

- one slave: a new device connection replaces the previous one (close `4000`) at its `hello`, unless it resumes it (HUB.md "Slave resume");
- toy names carry no `<bridge name> · ` prefix, and device indexes stay stable across the slave's reconnects;
- no channel name or description: the welcome has no `description` and no `hub.name` frames follow; `name` is the slave's profile name (`""` while none), which the Master app uses for the saved server and follows through `bridge` frames;
- the slave's welcome has `"single": true` instead of the hub's `name` and `description`.

### Hub

On a hub channel the same socket carries bridge profiles, photo requests, tasks, votes, punishments and chastity locks: `photo.request`, `task.propose`, `vote`, `lock.vote`, `lock.config`, `punish.vote.start` and `punish.vote` from the controller (masters vote on lock openings and extensions and set the countdown visibility and early-open permission with `lock.config`; the slave sets the lock time), and `hub.name`, `punish.vote` / `punish.verdict` (punishment vote on which slave is punished; `punish.vote` also follows the welcome while one runs), `bridge` (including its `lock` and `openRequests`), `bridge.removed`, `photo.*`, `vote`, `verdict`, `punish`, `punish.end`, `tasks` (right after the welcome), `task` (from the proof upload on it carries the photo path in `photo` and the review tally in `review`), `task.removed` and `lock.verdict` from the server. See [HUB.md](HUB.md). `vote` on a task id votes on its proposal (majority) or, while `status` is `"review"`, on its proof photo (veto: any reject fails the task and punishes the slave). Photo verdicts also use the veto rule, and every yes/no vote resolves early once settled (HUB.md "Early resolution"). Direct channels accept all of them too (see "Direct channel").

### Misc

```jsonc
{ "type": "ping" }   // controller → server
{ "type": "pong", "now": 1796640000000 }   // now: server time (ms)
{ "type": "error", "code": "bad_message", "message": "...", "ref": "<offending type>", "req": 7 }   // req only when the request had one
```

Error codes: `bad_message` (malformed or out of range), `not_found` (no such device, feature, output or input), `unavailable` (the device's link is not connected), `unsupported` (a message the channel does not support).

Close codes: `4000` replaced (a newer connection with the same `session`), `4001` handshake timeout, `4002` channel deleted or key rotated, `4003` protocol error. The server also closes any socket (controller or device) with more than 4 MiB of frames waiting unsent to it: Bun would otherwise drop frames silently, leaving the client out of sync; a client that reconnects gets the full state again.

**Ballot numbers.** `vote`, `lock.vote` and `punish.vote` may carry `"ballot": <integer>`, chosen by the app (increasing). The `ballots` reply to that frame carries the same `ballot`, and so does the `error` refusing it. Frames are processed in order, so a snapshot numbered n reflects every ballot frame up to n; the app keeps showing its optimistic ballots with higher numbers on top of it instead of flickering back. Snapshots after the welcome or a `task.propose` have no `ballot`.

**Liveness.** The server sends a WebSocket ping to every controller every 10 s and drops a controller it has heard nothing from (no frame, no pong) for 30 s: it leaves the room at once (votes stop waiting for it, see HUB.md "Early resolution") and its socket is terminated. Browsers answer WebSocket pings themselves, also in background tabs. Without that, a half-open socket after a network change would count as a connected master until the 120 s idle timeout. The Master app sends `ping` every 10 s and treats its socket as dead when a ping gets no frame back within 10 s (or no welcome arrives within 20 s); it then reconnects at once, without waiting for the browser's close event. It also reconnects immediately when the browser comes back online or the tab returns to the foreground. `welcome.now` and `pong.now` give it the server time: it corrects its countdowns by the offset measured on the fastest recent round trip, so every master's deadlines end together.

## End-device side: Hummingbird device protocol v1

Every frame is one JSON object with a `type` field. The end device is responsible for talking to the toy (it owns the protocol-specific byte encoding); the server only sends normalized, integer step values in the ranges taken from the device config.

### Handshake

```jsonc
// device → server (must be first frame, within 10 s, else close 4001)
{ "type": "hello", "v": 1, "agent": "MyBridge/1.0 Android", "slave": "<32 hex>", "resume": "<64 hex>" }
// slave: optional (chastity lock identity, HUB.md); also resumes that slave's link within the grace period
// resume: optional, the previous welcome's bridgeHttp: resume that link (HUB.md "Slave resume")
// server → device
{
  "type": "welcome", "v": 1, "config": "5.57",
  "now": 1796640000000,              // server time (ms); the Slave app corrects its countdowns with it (see pong)
  "bridgeHttp": "<64 hex>",          // private per-link HTTP ID for the cover upload (and, on a hub, photos, tasks, locks)
  "bridge": "<8 hex>",               // the slave's public id (hub and direct)
  "name": "Friday group",            // hub only: the hub name set on the dashboard
  "description": "House rules…",     // hub only: the hub description ("" when none)
  "single": true                     // direct only: the one slave of a single channel (no group name)
}
```

### Slave profile

Direct and hub links alike must set a profile before `device.add` is accepted; until then it gets `error` with `code: "profile_required"`. Older servers sent a bare welcome on direct channels and needed no profile there; a link can tell by the missing `bridgeHttp`.

```jsonc
// device → server: name 1–32 characters; description optional (0–200 code points, omitted keeps the current one, "" clears it)
{ "type": "profile", "name": "Alice", "description": "Likes tasks" }
```

The cover is uploaded over HTTP with the private ID: `PUT /bridge/<deviceKey>/<bridgeHttp>/cover` (JPEG/PNG/WebP, at most 1 MiB; 415/413 otherwise; 404 for an unknown ID), `DELETE` on the same path removes it. The profile lives in memory with the link: a new link (reconnect, replacement) starts without one, so the Slave app re-sends both on every welcome. On a hub, the hub's name and description arrive again as `{ "type": "hub.name", "name": "…", "description": "…" }` after each dashboard change; a direct channel gets no such frame.

### Devices

```jsonc
// device → server
{
  "type": "device.add",
  "id": "AA:BB:CC:DD:EE:FF",     // stable id chosen by the end device, unique within the link
  "protocol": "lovense",          // key in device config "protocols"
  "identifier": "P",              // optional, matches configurations[].identifier
  "name": "LVS-P36",              // optional, advertised name
  "features": [ ... ]             // optional, custom features (device config v5 feature format); overrides config lookup
}
// server → device (success)
{
  "type": "device.added",
  "id": "AA:BB:CC:DD:EE:FF",
  "index": 0,                     // controller-facing device index; stable for this id while the server runs
  "name": "Lovense Edge",
  "features": [
    { "index": 0, "description": "", "output": { "vibrate": { "value": [0, 20] } } },
    { "index": 1, "description": "", "output": { "vibrate": { "value": [0, 20] } } },
    { "index": 2, "description": "battery Level", "input": { "battery": { "command": ["Read"], "value": [[0, 100]] } } }
  ]
}

// device → server
{ "type": "device.remove", "id": "AA:BB:CC:DD:EE:FF" }
```

Resolution: `protocols[protocol].configurations[]` entry whose `identifier` list contains `identifier`, else `protocols[protocol].defaults`. Unknown protocol and no `features` → `error` with `code: "unknown_protocol"`. Re-adding an existing `id` replaces it.

### Output

Server → device. `output` is one of the v5 output types: `vibrate`, `rotate`, `oscillate`, `constrict`, `spray`, `temperature`, `led`, `position`, `hw_position_with_duration`.

```jsonc
{ "type": "output", "id": "AA:BB:CC:DD:EE:FF", "feature": 0, "output": "vibrate", "value": 12 }
{ "type": "output", "id": "AA:BB:CC:DD:EE:FF", "feature": 3, "output": "rotate", "value": -8 }      // negative = counter-clockwise
{ "type": "output", "id": "AA:BB:CC:DD:EE:FF", "feature": 0, "output": "hw_position_with_duration", "value": 80, "duration": 500 }
{ "type": "stop", "id": "AA:BB:CC:DD:EE:FF" }   // stop one device
{ "type": "stop" }                               // stop everything
```

`value` is always an integer within the feature's configured range. Controllers send values in the same range, so the server validates and forwards them unchanged; so are durations.

### Input

```jsonc
// server → device
{ "type": "input.read", "req": 7, "id": "AA:BB:CC:DD:EE:FF", "feature": 2, "input": "battery" }
{ "type": "input.subscribe",   "id": "AA:BB:CC:DD:EE:FF", "feature": 2, "input": "pressure" }
{ "type": "input.unsubscribe", "id": "AA:BB:CC:DD:EE:FF", "feature": 2, "input": "pressure" }
// device → server (req echoed for reads, omitted for subscription pushes)
{ "type": "input.reading", "req": 7, "id": "AA:BB:CC:DD:EE:FF", "feature": 2, "input": "battery", "value": [87] }
{ "type": "input.error",   "req": 7, "id": "AA:BB:CC:DD:EE:FF", "message": "timeout" }
```

Reads not answered within 5 s fail on the controller side.

### Scanning

```jsonc
{ "type": "scan.start" }      // server → device
{ "type": "scan.stop" }       // server → device
{ "type": "scan.finished" }   // device → server
```

### Controller pairing

After the handshake, the device may ask for the controller key of its own channel:

```jsonc
// device → server (only on a ready link; before the welcome it is an invalid handshake, close 4003)
{ "type": "controller.request" }
// server → device (reply on every request; keys can rotate between requests)
{ "type": "controller", "key": "<controllerKey>", "app": "https://controller.example.com", "origin": "https://hb.example.com" }   // app: CONTROLLER_APP_URL, origin: PUBLIC_URL; each null when unset
```

`key` is the channel's `controllerKey` (32 lowercase hex). A device-key holder can obtain the controller key of its own channel. This is intentional: whoever holds the toy's device link may hand out control of it. `app` is the controller PWA's base URL without a trailing slash, or null when unset. The Slave app shares the plain `http(s)://<server>/control/<key>` link, which the server redirects into the controller app (see Pairing links above). If the channel no longer exists, the request gets no reply.

On both **direct** and **hub** channels, device-key holders may request the controller key and invite Masters by QR/link. Invited Masters receive full channel-wide Master access. Hub Master views expose only public bridge IDs, never a Slave's private HTTP ID or persistent slave token.

### Misc

```jsonc
{ "type": "ping" }   // either direction
{ "type": "pong", "now": 1796640000000 }   // server → device: now is the server time (ms)
{ "type": "error", "code": "bad_message", "message": "...", "ref": "<offending type>" }   // either direction
```

Close codes: `4000` replaced, `4001` handshake timeout, `4002` channel deleted or key rotated, `4003` protocol error, `4004` kicked from a hub.

The Slave app estimates the server clock from `welcome.now` and `pong.now` (offset from the fastest recent round trip, `@hummingbird/core/clock`) and uses it for every deadline it shows or checks (photo requests, task due times and reviews, punishment and lock countdowns), so they end when the masters' do.

## Hub additions

A **hub** channel (`kind: "hub"`) takes many end-device links, called bridges. Its `deviceKey` is the join key shared by all of them. `welcome` then carries `"bridge": "<id>"` and the hub's `"name"` and `"description"`, a `hub.name` frame (with `name` and `description`) follows each dashboard change to either, voted tasks arrive as `task` frames, chastity lock state arrives as `lock`/`lock.verdict`/`lock.unlocked`, and `photo.reject`/`task.ack`/`lock.add`/`lock.remove`/`lock.open`/`lock.settings` are accepted (`lock.settings` carries only `duration`/`extend`; `lock.open` is refused while the masters turn `earlyOpen` off). A direct channel accepts the same (it is a hub limited to one slave; see "Direct channel"). A task is finished only by uploading a proof photo (`PUT /bridge/<joinKey>/<bridgeId>/task/<taskId>`, see HUB.md "Tasks"), which the masters then review (task `status` `review` → `done` or `failed`); a `task.done` frame gets an `error`. Controllers on a hub use the same controller socket for bridge profiles, covers, photo requests, tasks, votes and punishment. The full specification is in [HUB.md](HUB.md). Device indexes on a hub are unique across all bridges.

Limits: a hub accepts any number of bridges and controllers. A hub device link follows the same limits as a direct one (32 devices, 64 features per device).
