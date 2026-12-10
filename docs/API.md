# Dashboard HTTP API

The `/control/:controllerKey` and `/device/:deviceKey` WebSocket routes use Hummingbird's own JSON protocols on both direct and hub channels. Neither is a Buttplug endpoint. Legacy `/buttplug/:controllerKey` browser pairing links migrate to `/control/`; WebSocket upgrades on `/buttplug/` are unsupported. See [PROTOCOL.md](PROTOCOL.md).

All routes under `/api` require `Authorization: Bearer <ADMIN_TOKEN>` (except none). Invalid/missing → 401.
Success bodies are wrapped by the app as `{ "data": <value> }`; errors as `{ "error": <message|object> }`.

| method | path | body | returns |
| --- | --- | --- | --- |
| GET | `/api/auth` | – | `{ "ok": true }` |
| GET | `/api/state` | – | `State` |
| POST | `/api/channels` | `{ "name": string, "kind"?: "direct" \| "hub" \| "index" }` (name 1–64 chars; kind defaults to `"direct"`; see [INDEX.md](INDEX.md) for `"index"`) | `Channel` |
| PATCH | `/api/channels/:id` | `{ "name"?: string, "description"?: string }` (at least one field, otherwise 400; name 1–64 chars; description 0–500 code points after trimming, CRLF becomes LF, line breaks and tabs allowed, other control characters → 400; `""` clears it) | `Channel` (on a hub, a changed name or description pushes `hub.name` with both to its connected controllers and bridges; a direct channel's name and description are for the dashboard only) |
| DELETE | `/api/channels/:id` | – | `{ "ok": true }` (closes sockets with 4002; works on temporary rooms too; deleting an index also deletes its rooms) |
| POST | `/api/channels/:id/rotate` | `{ "which": "controller" \| "device" }` | `Channel` (closes affected sockets with 4002) |
| POST | `/api/channels/:id/devices/:index/output` | `{ "feature": int, "output": OutputType, "value": int, "duration"?: int }` | `{ "ok": true }` |
| POST | `/api/channels/:id/stop` | – | `{ "ok": true }` |
| DELETE | `/api/channels/:id/bridges/:bridgeId` | – | `{ "ok": true }` (hub or direct; the bridge's socket closes with 4004 `kicked`) |
| GET | `/api/channels/:id/bridges/:bridgeId/cover` | – | the cover image (`Content-Type` of the upload, `Cache-Control: no-store`), 404 when there is none |
| GET | `/api/channels/:id/slave/cover` | – | the cover of a direct channel's slave, same rules |

Unauthenticated:

| method | path | returns |
| --- | --- | --- |
| GET | `/` | dashboard (`public/index.html`), static assets from `public/` |
| GET | `/healthz` | `{ "data": { "ok": true, "version": "sharon@b01" } }` |
| WS | `/control/:controllerKey` | Hummingbird controller protocol (direct and hub channels) |
| GET | `/control/:controllerKey/info` | `{ "name": string, "kind": "direct" \| "hub" }` (not wrapped in `data`; any channel kind; `Access-Control-Allow-Origin: *`, `Cache-Control: no-store`; unknown key → 401). `name` is a hub's dashboard name; a single (direct) channel is named by its slave: her profile name, `""` while none is connected with a complete profile. The Master app uses `name` as a saved server's display name |
| WS | `/device/:deviceKey` | Hummingbird device protocol (on a hub, the join key for bridges) |
| PUT | `/bridge/:deviceKey/:bridgeHttp/cover` | upload a slave cover (hub or direct channel; image body, see [Hub additions](#hub-additions)) |
| DELETE | `/bridge/:joinKey/:bridgeId/cover` | remove a cover |
| PUT | `/bridge/:joinKey/:bridgeId/photo/:requestId` | upload the photo for a pending request (409 once its deadline has passed) |
| GET | `/control/:controllerKey/cover/:bridgeId` | cover image (hub and direct channels) |
| GET | `/control/:controllerKey/photo/:requestId` | photo image, retained for 60 s after its verdict |
| OPTIONS | `/bridge/*`, `/control/*` | CORS preflight, 204 |
| GET | `/index/:indexKey` | index listing (index channels only; see [INDEX.md](INDEX.md)) |
| POST | `/index/:indexKey/rooms` | create a temporary room |
| OPTIONS | `/index/*` | CORS preflight, 204 |

## Types

```ts
type OutputType = "vibrate" | "rotate" | "oscillate" | "constrict" | "spray" | "temperature" | "led" | "position" | "hw_position_with_duration";

interface Feature {
  index: number;
  description: string;
  output?: Partial<Record<OutputType, { value: [number, number] }>>;
  input?: Record<string, { command: string[]; value: [number, number][] }>;
}

interface Channel {
  id: string;            // uuid
  name: string;
  description: string;   // "" when none; shown to masters and slaves of a hub (edited with PATCH); a direct channel shows its slave's profile instead
  kind: "direct" | "hub" | "index";
  controllerKey: string; // 32 hex chars; unused for an index
  deviceKey: string;     // 32 hex chars; the join key for a hub, the index key for an index
  createdAt: number;     // ms epoch
  index?: string;        // temporary rooms only (memory, see INDEX.md): the id of their index
  listed?: boolean;      // temporary rooms only: false for a private room
}

// `channels` lists stored channels first, then temporary rooms. A temporary room also has
// `emptySince: number | null` (ms epoch since nobody is connected, null while someone is).
interface ChannelState extends Channel {
  // direct: the end device link and its slave profile (name "" until set); always null for a hub
  link: null | { agent: string; connectedAt: number; name: string; description: string; cover: boolean; coverVersion: number };
  controllers: { id: string; agent: string; connectedAt: number }[]; // after their hello
  devices: { index: number; id: string; name: string; protocol: string; identifier: string | null; features: Feature[] }[];
  // Hubs only: every ready bridge. Direct channels have an empty list.
  bridges: {
    id: string;                          // 8 hex chars, assigned per connection
    name: string;
    description: string;                 // the slave's profile description, "" when none
    agent: string;
    connectedAt: number;
    cover: boolean;
    coverVersion: number;
    punishing: number | null;            // until, ms epoch
    devices: { index: number; id: string; name: string; protocol: string; identifier: string | null; features: Feature[] }[];
  }[];
}

interface State {
  config: string;        // device config version, e.g. "5.57"
  version: string;       // server version, e.g. "sharon@b01"
  channels: ChannelState[];
  publicUrl: string | null;     // PUBLIC_URL origin that pairing links are built on, null when unset (use the page's host)
  apps: {
    controller: string | null;  // CONTROLLER_APP_URL (no trailing slash), null when unset
    enddev: string | null;      // ENDDEV_APP_URL (no trailing slash), null when unset
  };
}
```

## Hub additions

Hub channels (`kind: "hub"`) connect many bridges to one set of controllers. The wire protocols are in
[HUB.md](HUB.md) and summarized in [PROTOCOL.md](PROTOCOL.md#hub-additions). The HTTP routes for hub covers and photos
are in the unauthenticated table above; they accept any origin (`Access-Control-Allow-Origin: *`).

- `device.name` in `ChannelState.devices` and on the controller socket is `<bridge name> · <device name>` on a hub.
- `link` is `null` on a hub, because a hub has many links. Use `bridges`.
- Covers and photos are kept in memory only and are not in the state snapshot. `cover` in `bridges` is a flag; `coverVersion` increments on replacement so dashboard avatars refresh.
- Photo retention after the verdict defaults to 60 s. The server reads `HUB_PHOTO_RETENTION_MS` (milliseconds) to override it.
- A slave whose connection dropped keeps its place for 60 s by default (bridges and the direct `link` then carry `away`: since when, ms; null while connected). The server reads `SLAVE_RESUME_GRACE_MS` (milliseconds; `0` turns resume off) to override it. See [HUB.md](HUB.md#slave-resume).

