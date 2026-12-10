# Index channels

An **index** is a lobby. It has a single shared key; anyone who holds it, master or slave, opens the index link in their app, sees the rooms the index lists, and can create new **temporary rooms**. A room is an ordinary channel with its own keys:

- a **group room**: a hub (many slaves and masters, see [HUB.md](HUB.md));
- a **single channel**: a direct channel (one slave, any number of masters, see [PROTOCOL.md](PROTOCOL.md)).

```
index link ──GET /index/<key>────────► listed rooms (with their keys)
           └─POST /index/<key>/rooms─► new room ──/control/<controllerKey>──► masters
                                                └─/device/<deviceKey>─────► slave(s)
```

## Channel

- `kind: "index"`, created on the dashboard (`POST /api/channels` with `"kind": "index"`), stored in SQLite like other channels.
- Its `deviceKey` is the **index key**, opened at `http(s)://<host>/index/<key>`. Its `controllerKey` is unused. Neither key opens a `/control` or `/device` socket.
- Rotating the device key (`POST /api/channels/:id/rotate` with `"which": "device"`) replaces the index key. Existing rooms keep their own keys.
- Name and description are edited like any channel (`PATCH /api/channels/:id`); the index listing includes both.

## Rooms

- **Memory only.** Rooms are never written to SQLite and are gone after a server restart. Chastity locks of a room are stored as usual while it lives, and are removed with it (also at startup, for rooms lost to a restart).
- **Listed or private.** A listed room appears in the index; a private one (`"private": true`) does not, and is reached through its links only. Both are on the dashboard.
- **Lifetime.** A room is deleted once nobody (no master socket, no slave socket, ready or not) has been connected for `INDEX_ROOM_GRACE_MS` (a slave that is away but may still resume, see HUB.md "Slave resume", counts as connected) (default 600000, 10 minutes). The clock starts at creation, so an unused room goes too. The server checks every `min(30 s, grace / 4)`. Deleting a room closes its sockets with 4002, like deleting any channel.
- Deleting the index deletes all of its rooms. The dashboard can also delete a single room (`DELETE /api/channels/:id`).
- No limits: anyone with the index key may create any number of rooms.

## HTTP

The index key is the only credential. Replies are JSON (not wrapped in `data`), with `Access-Control-Allow-Origin: *` and `Cache-Control: no-store`. Unknown key → 401. The paths contain the key, so they are registered before the access logger and forwarded by the edge proxy (`web/Caddyfile`).

| method | path | body | returns |
| --- | --- | --- | --- |
| GET | `/index/:key` | – | `{ "kind": "index", "name": string, "description": string, "rooms": [Room, ...] }` (listed rooms, oldest first). A browser (`Accept: text/html`) gets a plain-text hint to open the link in an app instead. |
| POST | `/index/:key/rooms` | `{ "name"?: string, "kind": "hub" \| "direct", "private"?: boolean, "description"?: string }` | `201` with the new `Room`. 400 for a bad body: for `"hub"`, name 1–64 code points after trimming, one line (a single channel is named by its slave: a name sent for `"direct"` is ignored); `kind` exactly `"hub"` or `"direct"`; `private` boolean; `description` as for channels (0–500 code points, see API.md `PATCH /api/channels/:id`), and only for `"hub"` (a non-empty one on `"direct"` is refused). 413 above 4 KiB. |
| OPTIONS | `/index/*` | – | CORS preflight, 204 |

```ts
Room = {
  id: string;
  name: string;            // a single channel: its slave's profile name ("" while it has none)
  description: string;     // "" when none; the room's channel description (group rooms), editable on the dashboard too
  kind: "hub" | "direct";
  listed: boolean;
  controllerKey: string;   // Master address: /control/<controllerKey>
  deviceKey?: string;      // Slave address: /device/<deviceKey> (the join key of a group room). Left out of the
                           // listing for a single channel: only its creator gets it, in the POST reply
  masters: number;         // ready controller sockets
  slaves: number;          // ready bridges (hub) or the ready end-device link (direct)
  profiles: Profile[];     // the slaves masters can see (name and cover set): announced bridges, or the direct slave
  createdAt: number;       // ms epoch
  emptySince: number | null; // ms epoch since nobody is connected, null while someone is
}
```

Listed rooms carry their Master key. A group room also carries its join key, so any slave can join it from the index. A **single channel's slave key goes only to whoever created it** (the `POST` reply): the listing leaves `deviceKey` out, because whoever holds it can connect as that room's one slave and replace the one who is there (close 4000 `replaced`). Other visitors, masters or slaves, cannot join a listed single channel as its slave; its creator shares the Slave link directly. The dashboard still shows every key.

A **single channel is named by its slave**: its `name` is the profile name of its connected slave, or `""` while there is none (the masters see the same name in the welcome and at `/control/<key>/info`). It has no name of its own, so the dashboard cannot rename it, and the apps show the slave's profile in its place. Each `Profile` is `{ name: string, description: string /* "" when none */, cover: string }`, where `cover` is the masters' image path for that slave (`/control/<controllerKey>/cover/<bridgeId>?v=<n>`; a single channel is a hub limited to one slave), fetched on the index's server. A slave appears once it has set a name and a cover, and disappears when it leaves.

## Apps

- Both apps accept an index link wherever they accept a pairing link (`/index/<key>` is a pairing kind in `@hummingbird/core`), and show the shared `IndexBrowser`: the index name and description, its listed rooms with master/slave counts (refreshed every 5 s while visible) under a foldable **Rooms** heading (open by default; the count reads "n of m" while searching) with a search box (room names and descriptions and their slaves' names and descriptions; case- and accent-insensitive, every word must match; Escape clears it). A group room shows its name, description and its slaves (avatar, name, and description on cards; up to six, then "+n"); a single channel shows its slave's cover, name and description, or "Waiting for a slave". **Create room** (group room or single channel; a name and a description for group rooms only; private switch), and **Share** (Master and Slave links of a room, with QR codes; a listed single channel has only its Master link). After creating a room, its links (both, including a single channel's Slave link) are shown with a **Join** button. The Slave app has no **Join** on listed single channels, since it has no slave key for them.
- **Master app:** saved indexes appear on the home page and open at `/i/<id>`. Joining a room saves it as an ordinary server (named after the room; a single channel after its slave, as an automatic name that follows her profile) and opens its session.
- **Slave app:** the index is remembered next to the link. Joining a room pairs with the room's device address. Rooms the app creates are kept on the device with their keys (IndexedDB `index-own-rooms`, also after **Forget index**), so their creator can join them again at any time, a single channel included: a listed one gets its Slave key and a **Yours** chip, a private one is listed first (looked up through `/control/<controllerKey>/info`) while it exists, and rooms the server no longer has (401) are dropped. While linked, the **Rooms** button shows the index again; **Forget index** removes it.
- **Dashboard:** an index card shows a **Master URL** and a **Slave URL** row. Both carry the same index link, but their QR code, copy and open go through that side's app deep link (`<app>/#/pair?url=<index link>`), because the server cannot redirect an index link to an app the way it does `/control` and `/device` links. Without `CONTROLLER_APP_URL` / `ENDDEV_APP_URL` there is a single **Index URL** row with the plain link. The card nests its rooms (marked temporary, private, and empty) as outlined channel cards in a **Rooms** disclosure (folded by default) with a search over room names and descriptions (a single room by its slave's name and description). A single room is labelled by its slave's name, or "Single channel" while it has none. Each room folds to its header, chips, description and copy/open buttons for its master and slave links, and starts folded. The disclosure, the query and the folds survive the state refresh.
