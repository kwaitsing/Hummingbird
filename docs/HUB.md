# Hub channels

A **hub** connects many controllers to many bridges. A **direct** channel (the existing kind) links one bridge to many controllers.

```
controllers ──controller WS──┐                     ┌──device WS── bridge A (name, cover, toys)
controllers ──controller WS──┼──► hub channel ◄────┼──device WS── bridge B
                             │                     └──device WS── bridge C
```

Both sockets use the Hummingbird protocols in [PROTOCOL.md](PROTOCOL.md).

## Channel kinds

`channels` gains a `kind` column, either `"direct"` or `"hub"`. Existing rows migrate to `"direct"`. Both kinds keep `controllerKey` and `deviceKey`. For a hub, `deviceKey` is the **join key** shared by every bridge.

| | direct | hub |
| --- | --- | --- |
| Bridges | 1 (a new bridge replaces the old one, close 4000) | any number, up to 32 |
| Device names seen by controllers | `Lovense Edge` | `<bridge name> · Lovense Edge` |
| Slave profile (name, cover, description), required before toys are announced | yes | yes (per bridge) |
| Channel name and description shown to masters and slaves | no (named by its slave) | yes |
| Bridge list, photo, tasks, vote, punish, chastity lock | yes (a hub limited to one slave, see [PROTOCOL.md](PROTOCOL.md#direct-channel)) | yes |
| Device names | no bridge prefix | `<bridge> · <device>` |

Device indexes are unique across the whole hub. Each (bridge, local device id) pair keeps its index while the server runs.

## Bridge identity, profile and cover (memory only)

- Each hub link gets a public `bridgeId` (8 hex characters) and an independent private HTTP ID (32 random bytes, 64 hex characters). Its Slave `welcome` contains `"bridge": "<publicId>"`, `"bridgeHttp": "<privateId>"`, and the hub's dashboard name as `"name"`. A direct channel's link gets `bridgeHttp` too (for its cover), but no `bridge`, `name` or `description`. Only public IDs appear in Master/dashboard views and commands.
- All `/bridge/<joinKey>/<bridgeId>/...` route examples below use the **private `welcome.bridgeHttp` value** in the `<bridgeId>` position, not the public `welcome.bridge` value. The shared join key alone, or paired with a public ID, cannot access a Slave's HTTP resources. Private IDs are per link: they stay valid while the slave is away within the resume grace period (and are kept when it resumes, see [Slave resume](#slave-resume)), expire when the link is removed (grace period over, kick, key rotation), and are rechecked after uploads finish. Clients must use the updated welcome format; there is no fallback accepting public IDs.
- A Slave can request the controller key (`controller.request`) and invite Masters by QR/link on a hub as well as a direct channel. This grants full channel-wide Master access, but does not reveal another Slave's private HTTP ID or persistent slave token.
- Hub name: the channel name set on the dashboard. Both bridges and controllers get it in `welcome` (`name`), and every ready bridge and controller gets `{ "type": "hub.name", "name": "<name>", "description": "<description>" }` when it is renamed (`PATCH /api/channels/:id`). The Slave app shows it below its profile; the Master app shows it in the hero of the slave gallery and uses it as the saved server's display name (unless the user named the server; see `GET /control/<controllerKey>/info` in [API.md](API.md)).
- Hub description: free text set on the dashboard (`PATCH /api/channels/:id` with `description`, 0–500 code points; see [API.md](API.md)), stored with the channel in SQLite. Bridges and controllers get it in `welcome` (`description`, `""` when none). A change to the name or the description pushes `{ "type": "hub.name", "name": "<name>", "description": "<description>" }` to every ready bridge and controller; the description rides on `hub.name` rather than a new frame type because older Slave apps close their link on unknown frames. The Slave app shows it under the hub name; the Master app shows it in the gallery hero.
- Bridge → server: `{ "type": "profile", "name": "Alice", "description": "Likes tasks" }`. The name is 1–32 characters, trimmed; the default is `Bridge <id>`. `description` is optional: 0–200 code points after trimming, CRLF becomes LF, line breaks and tabs are allowed, other control characters are not (`error`, `bad_message`); omitting it keeps the current one and `""` clears it. Every profile change is pushed to all controllers. The Slave app keeps the description with the profile in IndexedDB and re-sends it on every welcome; the Master app shows it on the slave's gallery card and page, and the dashboard lists it with the bridge.
- A name and cover are required before joining the controller gallery. Until both are supplied, `device.add` returns `profile_required`. Direct channels require the same profile of their one slave, who is listed as their only bridge. The Bridge app holds device announcements until the cover upload succeeds and restores the profile on reconnect.
- Controller galleries preserve the bridge's chosen cover aspect ratio at responsive widths; selecting a card opens only that bridge's controls. Dashboard bridge lists start collapsed and use small circular avatars when expanded. The Bridge crop editor offers Original, 1:1, 4:3, 16:9, 3:4, and custom width/height (up to 2048 pixels each), with drag, zoom and keyboard-accessible position sliders. The chosen crop is exported and compressed before upload without silently shrinking its dimensions; if it exceeds the upload budget, a smaller size must be chosen.
- Cover upload over HTTP:
  - `PUT /bridge/<joinKey>/<bridgeId>/cover` (also on a direct channel, with its device key and its link's `bridgeHttp`)
  - Body: the image bytes. `Content-Type` must be `image/jpeg`, `image/png` or `image/webp`; anything else gets 415. Larger than 1 MiB gets 413.
   - The private HTTP ID must belong to a currently open, handshaken link of that hub, otherwise 404.
  - `DELETE` on the same path removes the cover.
- Covers, photos and task proof photos live in memory only. A cover is dropped when its bridge's link is removed (see [Slave resume](#slave-resume)). Nothing goes to SQLite.

## Hub frames on the controller socket

Controllers use the ordinary controller socket, `ws(s)://<host>/control/<controllerKey>` (Hummingbird controller protocol, [PROTOCOL.md](PROTOCOL.md)). On a hub its `welcome` has `"kind": "hub"`, the hub `name` and `description`, a `bridges` list, the `controller` id that photo frames refer to, and the frames below. Each device in `devices` names its bridge in `bridge`.

Server → controller:
```jsonc
{ "type": "hub.name", "name": "<hub name>", "description": "<hub description>" } // the hub's name or description changed on the dashboard
{ "type": "bridge", "bridge": Bridge }                                          // added or changed (name, cover, devices, punishing)
{ "type": "bridge.removed", "id": "<bridgeId>" }
{ "type": "photo.requested", "request": "<requestId>", "bridge": "<bridgeId>", "by": "<controllerId>", "seconds": 30, "deadline": 1796640000000 }
{ "type": "photo.rejected", "request": "<requestId>", "reason": "rejected" | "timeout" }   // refused by the bridge, or no answer by the deadline (punishment starts)
{ "type": "photo", "request": "<requestId>", "bridge": "<bridgeId>", "url": "/control/<controllerKey>/photo/<requestId>", "deadline": 1796640000000 }
{ "type": "vote", "request": "<requestId>", "approve": 2, "reject": 1 }       // live tally
{ "type": "verdict", "request": "<requestId>", "result": "approved" | "rejected", "approve": 2, "reject": 1 }
{ "type": "punish", "bridge": "<bridgeId>", "until": 1796640030000 }          // started
{ "type": "punish.end", "bridge": "<bridgeId>" }
{ "type": "punish.vote", "vote": PunishVote }                                  // punishment vote started or changed; also right after a hub welcome while one runs
{ "type": "punish.verdict", "vote": "<voteId>", "bridge": "<bridgeId>" | null, "seconds": 30, "counts": { "<bridgeId>": 2 }, "tie": false }
{ "type": "tasks", "tasks": [Task, ...] }                                       // sent right after a hub welcome
{ "type": "task", "task": Task }                                                // proposed, tally changed, verdict, acknowledged, proof sent (review), reviewed
{ "type": "task.removed", "id": "<taskId>" }                                    // dropped (bridge left, or an old finished task made room)
{ "type": "ballots", "photos": { "<requestId>": true }, "tasks": { "<taskId>": true }, "reviews": { "<taskId>": false },
  "locks": { "<voteId>": true /* or seconds for an extension */ }, "punish": { "<voteId>": "<bridgeId>" /* or true/false on a single channel */ } }
                                                                                 // to one master only: its own ballots in open votes (see Reconnecting)
{ "type": "lock.verdict", "vote": "<voteId>", "bridge": "<bridgeId>", "kind": "open", "reason": "cleaning" | "temporary", "result": "approved" | "rejected", "approve": 2, "reject": 1 }
{ "type": "lock.verdict", "vote": "<voteId>", "bridge": "<bridgeId>", "kind": "extend", "result": "approved" | "rejected", "seconds": 3600, "votes": 3 }
{ "type": "error", "code": "bad_message", "message": "...", "ref": "photo.request" }

Bridge = { "id": string, "name": string, "description": string /* "" when none */, "cover": string | null /* URL path with ?v=<n> */, "devices": [{ "index": number, "name": string }], "punishing": number | null /* until, ms */,
           "away": number | null /* since (ms) while the connection is gone and the slave may resume, see Slave resume */, "punishPaused": number | null /* s left of a punishment paused while away */,
           "lock": Lock | null /* chastity lock, see below */, "openRequests": number /* temporary-open requests in this lock session */ }
Task = { "id": string, "bridge": "<bridgeId>", "by": "<controllerId>", "text": string,
         "status": "voting" | "rejected" | "assigned" | "acknowledged" | "review" | "done" | "failed",
         "duration": number | null /* s */, "punish": number /* s, if the proof is rejected */,
         "createdAt": ms, "voteDeadline": ms, "approve": number, "reject": number /* proposal tally */,
         "assignedAt": ms | null, "due": ms | null, "updatedAt": ms,
         "photo": "/control/<controllerKey>/task/<taskId>" | null /* proof photo, from the upload on */,
         "review": { "deadline": ms, "approve": number, "reject": number } | null /* proof review, kept after the verdict */ }
```

Controller → server:
```jsonc
{ "type": "photo.request", "bridge": "<bridgeId>", "seconds": 30, "timeout": 60 }   // seconds: integer ≥ 1, no upper limit; timeout: integer ≥ 1, optional, default 60, no upper limit
{ "type": "vote", "request": "<requestId>", "approve": true }         // one vote per controller per request; re-voting replaces it
                                                                     // `request` may also be a task id (see Tasks)
{ "type": "task.propose", "bridge": "<bridgeId>", "text": "…", "duration": 600, "punish": 30 }   // duration: optional, integer seconds 1–604800
                                                                     // punish: optional, integer seconds ≥ 1, default 30, no upper limit
{ "type": "lock.unlock", "bridge": "<bridgeId>" }               // propose a full unlock
{ "type": "lock.vote", "vote": "<voteId>", "approve": true }     // opening/unlock votes (see Chastity lock)
{ "type": "lock.vote", "vote": "<voteId>", "seconds": 3600 }     // extension votes
{ "type": "lock.config", "bridge": "<bridgeId>", "visible": true, "earlyOpen": false }   // any single master, no vote; at least one field
{ "type": "punish.vote.start", "seconds": 30, "candidates": ["<bridgeId>", ...] }   // seconds: integer 1–3600; candidates: optional, default every announced bridge
{ "type": "punish.vote", "vote": "<voteId>", "bridge": "<bridgeId>" }               // pick one candidate; re-voting replaces the pick
{ "type": "punish.vote", "vote": "<voteId>", "approve": true }                      // single channels: yes/no instead (see Punishment vote)
```

### Reconnecting

Masters on unstable networks reconnect often, so a new controller connection gets the full vote state right after its `welcome`:

1. `tasks` (every task with its tallies), then `punish.vote` if one is running;
2. every open photo request: `photo.requested` (with the answer `deadline`), and once the photo is uploaded, `photo` (vote `deadline`) and `vote` (live tally). Requests already decided are not replayed;
3. `ballots`: this master's own ballots in every open vote, as the server counted them. Only the master itself gets them (other masters see tallies and, for punishment votes, who voted, never what).

`ballots` is also sent to a master after each of its accepted `vote`, `task.propose`, `lock.vote` and `punish.vote` frames, so the app shows the server's view of its ballot: a ballot lost with a dead socket shows as not cast. With a `hello.session` ([PROTOCOL.md](PROTOCOL.md#handshake)) the master keeps its id across reconnects, so ballots cast before the reconnect appear in `ballots`, still count once, and re-voting replaces them. Ballot frames may carry a `ballot` number that the reply echoes, so the app can tell a stale snapshot from the answer to its latest ballot ([PROTOCOL.md](PROTOCOL.md#misc), "Ballot numbers").

Image GETs: `GET /control/<controllerKey>/cover/<bridgeId>`, `GET /control/<controllerKey>/photo/<requestId>` and `GET /control/<controllerKey>/task/<taskId>` (task proof photo). All send `Cache-Control: no-store` and the stored content type, and 404 when the image is gone.

## Photo flow

1. A controller sends `photo.request`. The server creates a request id, keeps `seconds`, and sets the answer deadline to request time + `timeout` seconds (default 60). It sends `{ "type": "photo.request", "request": "<id>", "deadline": <ms> }` to the bridge (device protocol). All controllers get `photo.requested` with the same `deadline`.
2. The bridge must answer by the deadline, either:
   - **rejects:** sends `{ "type": "photo.reject", "request": "<id>" }`. Controllers get `photo.rejected` with `"reason": "rejected"`, and the punishment starts with `seconds`.
   - **uploads:** `PUT /bridge/<joinKey>/<bridgeId>/photo/<requestId>`, with the same type and size rules as covers. The request must still be pending. An upload in time cancels the timeout and moves to the vote (step 3). In the Slave app the photo is taken with the viewfinder or, with **Pick**, chosen from the gallery or files.
   - **times out:** if neither happens by the deadline, the request counts as a rejection. Controllers get `photo.rejected` with `"reason": "timeout"`, the bridge gets `{ "type": "photo.timeout", "request": "<id>" }`, and the punishment starts with `seconds`.
   - After the deadline, a `photo.reject` is ignored, and an upload gets **409**. A request that timed out keeps a short record for the retention window (step 5), which is what lets a late upload get 409 instead of 404.
   - While the bridge is away (its connection dropped, within the resume grace period) the answer wait is paused: on resume it continues with the time that was left, the bridge gets `photo.request` again and controllers get `photo.requested` with the new `deadline`. New requests for an away bridge get `error` ("Slave is offline"). If the bridge's link is removed (grace period over), the request is dropped and its timeout is cleared.
3. **Vote:** on upload, all controllers get `photo` with a deadline of now + 5 s. Each controller may vote while the vote is open.
4. **Verdict** (veto rule): `rejected` if **any** controller voted reject or **nobody approved** (no votes is a rejection, so silence punishes), otherwise `approved`. It is reached at the deadline or earlier (see [Early resolution](#early-resolution)): at once on the first reject, or once every connected controller has approved. Everyone gets `verdict`, and the bridge gets `{ "type": "verdict", "request": "<id>", "result": ... }`. If the result is `rejected`, the punishment starts with `seconds`.
5. The photo stays retrievable for 60 s after the verdict, then it is deleted.

A bridge has at most one pending request at a time. A new `photo.request` while one is pending gets an `error`.

## Punishment

The server drives it, so it keeps running even if the requesting controller leaves.

- It targets every output feature of every device of that bridge, not just one. The device list is re-read on every burst, so toys added during the punishment are included, and a failed send to one device does not spare the others.
- It repeats random bursts until `until`: **on** at 100% for 150–600 ms, then **off** (0, or the range minimum) for 100–700 ms. "100%" is the top of the feature's configured range (`value[1]`). Rotate goes clockwise. Position goes to the maximum. `hw_position_with_duration` uses the maximum with a 100 ms duration.
- The bridge gets `{ "type": "punish", "until": <ms>, "devices": ["<local id>", ...] }` at the start (`devices`: every toy the bursts drive) and `{ "type": "punish.end" }` at the end, so it can show the state.
- While it runs, controller output commands to that bridge's devices are refused (`error` with `code: "punished"`), so a controller can't cancel it. A `stop` for one of its devices is refused the same way, and a `stop` without `index` leaves it out. The Master app greys out that slave's controls (sliders, patterns, speed, stop) and ends patterns playing on her toys without sending anything. A new punishment on the same bridge extends `until` to the later of the two.
- At the end the server sends `stop` for that bridge's devices.
- **Chastity lock:** when a punishment *starts* (not when a running one is extended) and the bridge's slave wears a lock that is `locked` or `open` with a set end time, the masters get an extension vote (see Chastity lock).
- **No limits:** there is no cap on `seconds`, no opt-in, and the bridge's local Stop button doesn't end it. Nothing ends it early. When the bridge's connection drops, the bridge stops its toys locally (safety fallback) and the server **pauses** the punishment, keeping the time that was left; if the slave resumes within the grace period it continues for that time (`punish` frames again; no new lock extension vote). A punishment started while the slave is away (e.g. a failed review) waits for it the same way. Controllers see `punishing: null` and `punishPaused: <seconds left>` meanwhile. Only the link being removed (grace period over, kick, key rotation) forgets it.

## Punishment vote

Any controller (master) can ask the masters to choose which slave is punished. Memory only (`server/src/model/hub-punish-vote.m.ts`).

1. **Start:** `punish.vote.start` with `seconds` (integer 1–3600, the punishment length for the winner) and optional `candidates` (bridge ids; duplicates are merged). Without `candidates`, every announced bridge (name and cover set) is a candidate; listed ids must all be announced bridges, otherwise `error` ("Slave not found"). A hub has at most one punishment vote at a time; another start gets `error` ("A punishment vote is already running"). With no announced bridge, `error` ("No slaves to vote on").
2. **Ballots:** every controller gets `punish.vote`. The window is 30 s (`deadline`). Each controller, the starter included (no implicit vote), sends `punish.vote` with the vote id and **one** candidate; re-voting replaces the pick. Every change is rebroadcast. Errors: unknown or finished vote ("No open punishment vote"), after the deadline ("Voting has closed"), a bridge that is not on the ballot ("Not a candidate").
3. **Closes** at the deadline, or earlier once every connected controller has voted (also checked when a controller disconnects).
4. **Candidates who disconnect** leave the ballot: `candidates` shrinks, picks for them are discarded (those masters may pick again) and `punish.vote` is rebroadcast. If no candidate is left, the vote ends at once with `bridge: null`.
5. **Result:** the candidate with the most votes. **A tie is broken uniformly at random among the tied candidates** (`tie: true` in the verdict). **No votes: nobody is punished** (`bridge: null`). Everyone gets `punish.verdict`, then the winner's punishment starts through the normal punishment start (see Punishment): controllers get `punish`, the bridge gets its usual `punish` frame, a running punishment is extended, and entering punishment starts the chastity-lock extension vote.
6. Slaves never see the vote, its candidates or the tally; they only get `punish`.

`PunishVote = { "id": string, "by": "<controllerId>", "seconds": number, "candidates": ["<bridgeId>", ...], "counts": { "<bridgeId>": number } /* every candidate, 0 included */, "voted": ["<controllerId>", ...] /* who voted, not what */, "createdAt": ms, "deadline": ms }`

The Master app starts a vote from the gallery hero ("Vote to punish": length and candidates; no slave is selected by default and at least one must be picked, the app always sends the explicit `candidates` list) and shows a floating ballot with the candidates' avatars and live counts; the result is a toast. A master may hide the ballot; while the vote runs, the hero button ("Punishment vote running") shows it again.

**Single (direct) channels** vote yes/no on their one slave instead. `punish.vote.start` ignores `candidates` (the slave is the only one). Ballots are `{ "type": "punish.vote", "vote": "<voteId>", "approve": true | false }` (true punishes, false spares; re-voting replaces the ballot; a `bridge` ballot gets `error` "approve must be a boolean"). `punish.vote` and `punish.verdict` carry `"single": true` and `"against": <no ballots>`; the yes ballots are the slave's count in `counts`. She is punished only if **yes ballots are more than half of the connected masters**; the vote closes as soon as that is reached or can no longer be reached (no ballots are at least half), or when every master voted, or at the deadline. Otherwise `bridge: null` (spared). The Master app starts it from the slave's page ("Vote to punish": length only) and shows a Punish / Spare ballot with the live tally.

## Tasks

A controller can propose a free-text task for one bridge. The controllers vote on it with the same `vote` frame (majority rule); if it passes, the bridge receives it, and every controller follows its status. The bridge finishes it by sending a proof photo, which needs at least one approval and no rejects. Tasks live in memory only (`server/src/model/hub-task.m.ts`).

```
voting ──majority approves──► assigned ──task.ack──► acknowledged
   │                              └───────proof photo upload──┴──► review ──approved without rejects──► done
   └──rejected (forgotten)                                           └──any reject or no votes──► failed (+ punishment)
```

1. **Propose:** `task.propose` with `bridge`, `text`, an optional `duration` and an optional `punish`.
   - `text` is trimmed (CRLF becomes LF) and must be 1–500 code points. Line breaks and tabs are allowed; other control characters are rejected.
   - `duration` is a time limit in whole seconds (1–604800, 7 days), counted from delivery. Omit it or send `null` for no limit.
   - `punish` is the punishment in whole seconds (≥ 1, no upper limit, like photo `seconds`) if the proof photo is rejected. Default 30 s (`DEFAULT_TASK_PUNISH_SECONDS`). The proposal vote covers it: the other controllers see it before voting.
   - The bridge must be announced (name and cover set), like in the bridge list.
   - A bridge keeps at most 20 tasks. When it is full, its oldest finished (`done` or `failed`) task is dropped (`task.removed`) to make room; with 20 tasks still unfinished, the proposal gets an `error` ("Slave has too many open tasks").
2. **Vote:** every controller gets `task` with `status: "voting"` and `voteDeadline` = now + 30 s (longer than the 5 s photo vote, so the text can be read). The proposer's own vote counts as approve. Others send `{ "type": "vote", "request": "<taskId>", "approve": bool }`; each vote rebroadcasts `task` with the new tally. The vote resolves early once every connected controller has voted (see [Early resolution](#early-resolution)).
3. **Verdict** (majority rule, unlike photos: `rejected` only if reject votes outnumber approve votes, a tie counts as approved):
   - `rejected`: controllers get `task` with `status: "rejected"`, then the task is forgotten. The bridge never hears about it.
   - `approved`: `status: "assigned"`, `assignedAt` = now, `due` = now + `duration` (or null). Controllers get `task`; the bridge gets `{ "type": "task", "task": BridgeTask }`.
4. **Progress:** the bridge sends `{ "type": "task.ack", "task": "<taskId>" }` (→ `acknowledged`). Controllers get `task`, and the bridge gets the updated `task` back. An unknown, undelivered or foreign task id gets an `error`. The server does not act on `due`; overdue is shown by the apps.
5. **Proof photo.** The only way to finish a task is to upload a photo: `PUT /bridge/<joinKey>/<bridgeId>/task/<taskId>`, with the same type and size rules as covers (JPEG/PNG/WebP, 1 MiB; 415/413). The task must be delivered to that bridge and still open (`assigned` or `acknowledged`): an unknown, undelivered or foreign task gets **404**, a task whose proof was already sent (`review`, `done`, `failed`) gets **409** — one photo per task, no retry. A successful upload stores the photo with the task and sets `status: "review"` in the same step. Controllers get `task` with `photo` (its image path) and `review` (`deadline` = now + 30 s, tally 0/0); the bridge gets `task` with `"photo": true` and `reviewDeadline`. The WebSocket frame `task.done` is not accepted: it gets an `error` (`bad_message`, "A task is finished by uploading a proof photo").
   - Controllers fetch the photo with `GET /control/<controllerKey>/task/<taskId>`; the bridge fetches its own with `GET /bridge/<joinKey>/<bridgeId>/task/<taskId>`. Both 404 once the task is gone. The photo stays viewable after the verdict, including for `failed` tasks.
   - The photo lives in memory with its task and is freed whenever the task is dropped: the 20-task cap pushing out the oldest finished task, the bridge leaving, or the room being deleted.
   - The Slave app's Done button opens the same viewfinder as photo requests (not blurred), with the same file-input fallback when in-page camera access is unavailable. Like photo requests, it also offers **Pick** to send an existing photo from the gallery or files instead; the server cannot tell a picked photo from one just taken. Either way the photo is compressed like a requested photo before upload.
6. **Review** (veto rule): every controller, the proposer included, votes with `{ "type": "vote", "request": "<taskId>", "approve": bool }`; each vote rebroadcasts `task` with the new `review` tally. The review resolves at its deadline or earlier (see [Early resolution](#early-resolution)): at once on the first reject, or once every connected controller has approved.
   - At least one approval and no rejects: `status: "done"` (final).
   - Any reject, or no approvals by the deadline: `status: "failed"` (final), and the bridge's punishment starts with the task's `punish` seconds (the usual `punish` frames, see Punishment).
   - Controllers and the bridge get the final `task`. The Slave app shows "under review" with the countdown, then a toast for the result.
7. **Disconnect:** while the bridge is away within the resume grace period its tasks stay: votes and reviews go on, approved tasks are still assigned, and time limits stop running (on resume each open task's `due` moves later by the time it was away since delivery; controllers get the updated `task`). On resume the bridge gets every delivered task again. When the link is removed (grace period over), its tasks are dropped, including a running vote or review (no punishment then) and any proof photos; controllers get `task.removed` for each. The next link has a new bridge id and starts with no tasks.

`BridgeTask = { "id": string, "text": string, "status": "assigned" | "acknowledged" | "review" | "done" | "failed", "assignedAt": ms | null, "due": ms | null, "photo": bool /* proof photo stored */, "reviewDeadline": ms | null }` — no vote details or controller ids.

## Slave resume

A slave whose connection drops keeps its place for `SLAVE_RESUME_GRACE_MS` (server config, default 60000 ms; `0` turns resume off and removes a slave as soon as its socket closes). Code: `server/src/model/hub-resume.m.ts`.

- **Away.** The link stays in the room with its public id, private HTTP id, profile, cover, tasks, photo request, punishment and lock. Controllers get `bridge` with `"away": <ms since>`; its toys leave the device list (they are disconnected anyway). Masters' votes keep running. The time the slave has to act stops: the photo answer wait, task time limits and the punishment are paused (see Photo flow, Tasks, Punishment). The private HTTP routes keep working, so an upload that was already under way may still land.
- **Resume.** A new device connection resumes the link if its `hello` carries `"resume": "<bridgeHttp>"` (the private HTTP id from the previous welcome) or the same `slave` token ([chastity lock identity](#slave-identity-and-persistence); older Slave apps send it, so they resume too). Its `welcome` has the same `bridge` and `bridgeHttp`; then the lock state, the paused punishment (`punish`), the paused photo request (`photo.request`) and every delivered `task` follow, and the slave announces its toys again (same device indexes). Controllers get `bridge` with `away: null`. A link still open on the server (a half-open socket the slave gave up on) can be resumed the same way; its old socket is closed with `4000` `replaced`.
- **Grace period over.** The link is removed as before: tasks and photo request dropped, punishment forgotten, `bridge.removed`. A later connection is a new slave with a new id.
- **Direct channels** resume the same way. A new connection that does not resume replaces the previous slave (open or away) at its `hello`; before the `hello` it cannot be told apart, so replacement waits for it.
- The dashboard shows an away slave as reconnecting (`away` in `ChannelState` bridges and the direct `link`).

The Slave app sends `resume` (and its token) on every reconnect, keeps its task list when the welcome has the same bridge id (re-sent tasks update it without "new task" alerts) and does not buzz again for the re-sent photo request.

## Early resolution

Every yes/no vote in a hub resolves before its deadline once its outcome is settled; its timer is cancelled and the result is pushed exactly as at the deadline (`verdict`, `task`, `lock.verdict`). "Connected masters" are the hub's ready controllers at that moment. The check runs after every ballot and again whenever a controller disconnects (the remaining masters may now all have voted). With no master connected, a vote waits for its deadline. Shared helpers: `voteDecided` / `everyoneVoted` / `masterIds` in `server/src/model/hub-vote.m.ts`.

| Vote | Rule | Resolves early when |
| --- | --- | --- |
| Photo request | veto | any reject (→ rejected), or every connected master voted (all approved → approved) |
| Task proposal | majority | every connected master voted |
| Task proof review | veto, at least one approval required | any reject (→ failed), or every connected master voted (all approved → done) |
| Lock opening/unlock (`kind: "open"` / `"unlock"`) | strict majority | every connected master voted |
| Lock extension (`kind: "extend"`) | median | every connected master submitted a proposal |

Under the veto rule a reject is final at once: there is no window to change it afterwards. Ballots from masters who have since disconnected still count in the tally; a master that reconnects with the same `hello.session` keeps its id, so its old ballot is the one it replaces when voting again. A master whose socket went silent (no frame and no WebSocket pong for 30 s) is dropped from the room and stops counting as connected (see [PROTOCOL.md](PROTOCOL.md#misc), "Liveness").

## Chastity lock

A slave can wear a **chastity lock**: a virtual item on its bridge, not a BLE toy (it is not in `devices` and never gets output). The slave photographs the lock's code with a blurred viewfinder; the server keeps that photo hidden from the slave until the masters approve its opening request or the timer ends. Code: `server/src/model/hub-lock.m.ts` (logic) and `hub-lock-store.m.ts` (storage, views).

### Slave identity and persistence

- Bridge ids change on every link, so a lock is tied to a **slave token** instead: the bridge sends `"slave": "<32 lowercase hex>"` in its `hello` (device protocol). The Slave app creates it once per install and keeps it in IndexedDB (`identity` store). It is a secret: whoever holds it owns the lock state.
- Without a valid token there is no lock: `lock.*` frames get `error` with `code: "unsupported"`. Direct channels have locks like hubs.
- If another open link of the same hub already uses the token, that older link is closed with 4000 `replaced`, so a lock has one owner.
- **SQLite**, unlike covers and photos: table `chastity_locks` (one row per channel and `sha256(token)`, including the code photo as a BLOB) and `slave_marks` (open-request counts). Locks survive reconnects and server restarts; unlock timers are re-armed at startup, and an overdue lock unlocks at once. Votes are memory only: a restart drops a running vote. Deleting the channel deletes its locks and marks. Masters only see a lock while its slave is connected (it is part of the bridge view).

### Who does what

- The **slave** owns the lock: it adds and removes it, chooses the lock time (and extends it), photographs the code, and is the only one who can ask for an opening (`lock.open`), if the masters allow it.
- **Masters** can propose a full unlock with `lock.unlock`, vote on opening/unlock requests and punishment extensions, and set two lock options with `lock.config` (see [Settings (masters)](#settings-masters)): whether the slave sees the countdown and whether it may ask for an early opening. They see the lock (state, end time, settings, open-request mark, running vote), but cannot view the code photo; there is no controller code-photo endpoint. There is no unilateral master release, and masters cannot set the lock time: `lock.set`, `lock.release` and `lock.clean` are unknown types (`error`, `bad_message`).

### States

```
lock.add ──► setup ──code photo──► locked ──timer ends──► unlocked ──lock.remove──► (none)
                                    │  ▲
                 opening approved ──┘  └── new code photo (re-lock)
                                    ▼  │
                                    open ──timer ends──► unlocked
```

- `setup`: added, no code photo yet. The slave chooses the lock time (required before the photo) and may `lock.remove`.
- `locked`: the code is hidden from the slave. Ends at `until`; the only early way out is an approved opening request.
- `open`: an opening vote passed (`reason`: `cleaning` or `temporary`). The slave sees the code and must re-lock by uploading a **new** code photo (it should change the combination first). The timer keeps running.
- `unlocked`: the timer ended or masters approved a full unlock. The request counter resets to zero; `until`, `duration`, `reason`, and the running vote are cleared, and settings return to their defaults (`visible: false`, `earlyOpen: true`). The slave sees the code and may `lock.remove`; to lock again it adds a new lock.

`Lock` (controller view) = `{ "state", "until": ms | null /* null in setup */, "duration": s | null, "visible": bool, "earlyOpen": bool, "reason": "cleaning" | "temporary" | null, "vote": LockVote | null }`  
`LockVote` = `{ "id", "kind": "open" | "extend" | "unlock", "reason": … | null, "by": "slave" | "punish" | "master", "deadline": ms, "approve": n, "reject": n, "votes": n /* extension proposals */ }`

Every change (state, settings, end time, votes, tallies) is pushed at once: controllers get the slave's `bridge` frame again and the slave gets a `lock` frame, so both sides update live without reloading, and controllers that join late see running votes.

### Settings (slave)

`{ "type": "lock.settings", "duration"?: s, "extend"?: s }`: at least one field. All given fields are checked before any of them applies; an error leaves the lock unchanged (`error`, `bad_message`, `ref: "lock.settings"`). Without a lock it is an error too, and so is sending `visible` or `earlyOpen` (master settings: "Only masters can change this setting").

- `duration` (integer 1 – 315360000, 10 years): the lock time. Only in `setup`, where it may change freely. New locks start with no duration, and the code photo upload is refused (**409**) until a duration is set.
- The **timer starts when the lock locks**: the code photo in `setup` sets `until` = upload time + `duration`. Choosing the duration earlier does not start it. Re-locking from `open` keeps the running `until`.
- `extend` (integer 1 – 315360000): only in `locked` or `open`. Adds that many seconds to `until` (and to `duration`, which then reads as the slave's own total). The end time can only move later; nothing shortens it, and it may not end up more than 315360000 s from now. A lock without an end time (stored before this rule) gets now + `extend`.

### Settings (masters)

`{ "type": "lock.config", "bridge": "<bridgeId>", "visible"?: bool, "earlyOpen"?: bool }`: at least one field. Any single connected master may send it, in any lock state; there is no vote. It applies at once and is pushed live (every master gets the `bridge` frame, the slave its `lock` frame). Errors (`error`, `bad_message`, `ref: "lock.config"`): unknown bridge ("Slave not found"), no lock or no slave token ("No lock is set up"), a non-boolean field ("visible must be a boolean", "earlyOpen must be a boolean"), no field ("Nothing to change"). Both are stored in SQLite with the lock (`countdown_visible`, `early_open`).

- `visible` (default `false`): whether the slave sees the countdown. While hidden, the slave's `lock` frames carry `until: null`, which also hides extensions from punishments (and their `seconds` in the slave's `lock.verdict`); masters always see `until`.
- `earlyOpen` (default `true`, which keeps the request flow open unless the masters close it; also the value for locks stored before the column existed): whether the slave may send `lock.open`. While `false`, `lock.open` gets `error` (`bad_message`, "The masters do not allow early opening requests", `ref: "lock.open"`), no vote starts and no mark is added; the Slave app shows the request button disabled with an explanation. Turning it off does not cancel an opening vote that is already running.

The Master app's lock sheet has two switches, "Slave sees remaining time" and "Allow early unlock requests"; the Slave app shows both states read-only.

### Votes

A slave has at most one lock vote at a time. Each lasts 30 s (`LOCK_VOTE_MS`), or less: it resolves as soon as every connected master has voted (opening/unlock) or proposed (extension), see [Early resolution](#early-resolution). `lock.vote` may be sent while the vote is open and re-voting replaces the vote. Votes keep running when the slave disconnects; the result applies to the stored lock.

- **Opening** (`kind: "open"`, `by: "slave"`): started only by the slave's `lock.open`, and only while `earlyOpen` is on. Unlike photos, it needs a strict majority: approved only if approve votes outnumber reject votes (a tie or no votes keeps it locked). Approved → `open`.
- **Full unlock** (`kind: "unlock"`, `by: "master"`): any master sends `lock.unlock` with a connected `bridge` whose lock is `locked` or `open`, with no other lock vote running. This is independent of `earlyOpen` and does not count as a slave opening request. Starting the vote does not cast a ballot. Masters vote with `lock.vote` and `approve`; approval requires more approvals than rejections. A tie or no votes leaves the lock unchanged. Approved → `unlocked`, cancels the timer, and sends the slave `lock.unlocked` with `reason: "vote"`. Only the slave gains access to the code photo.
- **Extension** (`kind: "extend"`, `by: "punish"`): started when a punishment starts on a slave whose lock is `locked`/`open` with a set `until` (skipped if another lock vote is running). Each master proposes `seconds` (integer 0 – 315360000); the result is the **median** of the proposals (mean of the middle two, rounded, for an even count), and no proposals means no extension. The result is added to `until`.
- Everyone gets `lock.verdict`; the bridge gets its own `lock.verdict` (extension `seconds` only when the countdown is visible).

### Temporary-open requests (the mark)

The slave sends `{ "type": "lock.open", "reason": "temporary" | "cleaning" }` while `locked` and `earlyOpen` is on. Every accepted request, approved or not, increments the current lock session's `openRequests` count. Controllers show it on the slave's card. A full unlock by timer or master vote resets the counter; a temporary opening does not.

### Bridge side

Bridge → server: `{ "type": "lock.add" }`, `{ "type": "lock.remove" }`, `{ "type": "lock.open", "reason": … }`, `{ "type": "lock.settings", … }` (see Settings (slave)).

Server → bridge:
```jsonc
{ "type": "lock", "lock": SlaveLock | null, "openRequests": 2 }   // after every welcome (when the hello had a token) and on every change
{ "type": "lock.verdict", "kind": "open", "reason": "cleaning", "result": "approved" | "rejected" }
{ "type": "lock.verdict", "kind": "extend", "result": "approved" | "rejected", "seconds": 3600 /* only when visible */ }
{ "type": "lock.verdict", "kind": "unlock", "result": "approved" | "rejected" }
{ "type": "lock.unlocked", "reason": "timer" | "vote" }

SlaveLock = { "state", "until": ms | null /* null in setup or unless visible */, "duration": s | null, "visible": bool, "earlyOpen": bool, "reason": … | null,
              "photo": bool /* fetchable now: open or unlocked */, "photoVersion": n, "request": { "deadline": ms, "reason": … } | null /* own open request */ }
```

HTTP (same image rules as covers: JPEG/PNG/WebP, 1 MiB):
- `PUT /bridge/<joinKey>/<bridgeId>/lock` uploads the code photo. Accepted in `setup` with a duration set (locks it and starts the timer) or `open` (re-locks it); otherwise **409**; no lock or no token **404**.
- `GET /bridge/<joinKey>/<bridgeId>/lock` returns the code photo only while `open` or `unlocked`; otherwise **403**.

The Slave app's viewfinder for the code is blurred on screen (captured frames are sharp) and so is its preview. On devices without in-page camera access it falls back to the system camera via a file input, which is not blurred.

## Device protocol additions (bridge ↔ server)

Server → bridge: `welcome.bridge`, `welcome.name`, `welcome.description`, `hub.name` (name and description), `photo.request`, `photo.timeout`, `verdict`, `punish`, `punish.end`, `task`, `lock`, `lock.verdict`, `lock.unlocked`.
Bridge → server: `profile` (name, optional description), `photo.reject`, `task.ack` (tasks are finished over HTTP with a proof photo, not with `task.done`), `lock.add`, `lock.remove`, `lock.open`, `lock.settings`; `hello.slave` (optional token).

## REST and dashboard

- `POST /api/channels` takes `{ "name", "kind"?: "direct" | "hub" }`, defaulting to `"direct"`.
- `ChannelState` gains:
  - `kind`;
  - `description` (the hub description, `""` when none);
  - `bridges` for hubs: `[{ id, name, description, agent, connectedAt, cover: boolean, punishing: number | null, devices: [...] }]`;
  - for direct channels, `bridges` is empty and `link` / `devices` stay as they are.
- `DELETE /api/channels/:id/bridges/:bridgeId` kicks a bridge: its socket closes with 4004 "kicked".
- `GET /api/channels/:id/bridges/:bridgeId/cover` serves the cover to the dashboard (admin auth).
- The edge proxy (`web/Caddyfile`, compose) also forwards `/control/*`, `/bridge/*` and `/index/*` (index channels, [INDEX.md](INDEX.md)). Both get `Access-Control-Allow-Origin: *` and allow `PUT`/`DELETE` with `Content-Type`, because the apps run on other origins. The key is in the path, so no cookies are involved.

## Logging

Paths under `/control/*`, `/device/*`, `/bridge/*` and `/index/*` contain keys, so they must never reach the access logger: register those routes before `urnLogger`.
