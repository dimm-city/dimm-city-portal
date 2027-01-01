# Dimm City Portal: behaviour reference

This file describes what the hub, the client and the editor do.

## 1. What the product is for

Dimm City Portal is a small virtual tabletop: a host ("Dream Master", the DM) and players share a
js-draw canvas over Socket.IO, move tokens, and roll 3D dice.

Three goals constrain every change:

1. **Real-time play that holds together, and easy setup for the DM.** A refresh, a network blip,
   or a closed tab must not end anyone's game.
2. **It ships two ways.** As a standalone SvelteKit app (`src/routes`), and as an npm package
   (`src/lib` is built to `dist` by `svelte-package`) that another Svelte or SvelteKit site
   imports: the `Portal` component on the client, `createPortalServer` on the server. The
   embedding site (dimm.city) will later supply user identity, auth and character data.
   Consequences that apply now:
   - Nothing under `src/lib` may import `$app/*` or `$env/*`.
   - Anything deployment-specific (hub URL, the session id from the URL, the player's profile)
     reaches the library through props and config, never through globals.
   - On the server, "who is this socket" is decided in exactly one place.
3. **Dice.** The Dimm City system rolls 1d20 or 2d20 with its own rules (4.7). Those rules live
   in one ruleset module that the standalone servers pass to the hub; the hub itself knows no game.
   Which dice are offered is configuration (`diceOptions`), and which rules apply is the hub's
   `ruleSets` option, so another game system is configuration, not a code change.

## 2. Not built yet

Nothing is listed.

## 3. Rules for anyone editing

A change in behaviour changes this file in the same commit. Where this file and the code disagree, one of them is
wrong, and it is fixed.

## 4. Hub protocol

`src/lib/server/PortalServer.js` exports `createPortalServer(io, options = {})` and returns
`{ version, io, flush }` (`flush()` resolves when what is pending for `storage` has been written or has failed).
All session state lives inside that call (no module-level state), so two hubs
in one process are independent.

`PortalServer.js` is the composition root: it checks the options, makes each part and wires them, and returns the hub's object. Every
command goes through one gate, `api` → `dispatch` (`dispatch.js`) → `authorize` (`callers.js`), and every write of one through
`writeOp` (`writeOp.js`). The rest is in small modules beside it, each a factory that takes what it needs by name:
- the state owners: `tables.js` (the tables held and what they cost), `admin.js` (what belongs to no table, and the sites),
  `writers.js` (a table's ordered, stored writes), `roomStorage.js` (the storage under each table's key), `loader.js` (loading a
  stored table), `roomSockets.js` (a table's sockets);
- the commands: `rooms.js`, `sittings.js`, `decisions.js`, `tableFiles.js`, `tablePeople.js`, `identity.js` (who a caller is);
- a socket: `connection.js` (one connection), `middlewares.js` and `connections.js` (before it connects), `socketRejoin.js`,
  `socketJoin.js` (taking a seat, and getting up from it), `socketScenes.js` (the table's scenes), `socketCommands.js` (the API commands over a socket),
  `socketBoard.js`, `socketSnapshots.js` and `socketFeed.js` (the board, its snapshots, chat and dice), `seatPayload.js`;
- pure helpers: `views.js`, `seats.js`, `boardCommands.js`, `restore.js`, `limits.js`, `limitsOption.js`, `values.js`, `codes.js`
  and `types.js`.

`options`:
- `ruleSets` (default none): the installed rule sets (dice, actions, views), see 4.7 and [rulesets.md](rulesets.md). People are
  shown a rule set by its `title` (its `name` when it has none): the hub sends `title` with each in `GET /portal`'s `ruleSets` and
  in a seat's `ruleset`, and the front page's and the table manager's lists show it.
- `emptySessionTtlMs` (default 2 hours): how long a session with no connected sockets survives.
- `storage` (default none): where sessions are kept so they survive a restart, see 4.5. An object with the
  functions `load`, `loadMeta`, `saveMeta`, `appendCommand`, `saveSnapshot` and `remove`; anything else makes
  `createPortalServer` throw. Without `storage` the hub is in memory only. `createFileStorage(directory)`
  is exported next to `createPortalServer`.
- `maxCommands` (default 10000): number of retained commands (those after the snapshot, see 4.3)
  at which new commands are refused.
- `compactAfterCommands` (default 2000): the number of retained commands above which the hub asks
  the host for a snapshot (`snapshotWanted`, 4.3). A snapshot is also wanted after a command is refused
  because something is full (4.3, "When a snapshot is wanted").
- `allowedOrigins` (default none): an array of exact origins. Set: a connection whose handshake
  request carries an `Origin` header is accepted only if it equals an entry; a request with no
  `Origin` header is accepted (browsers send none on a same-origin GET, which is how polling starts;
  a client that is not a browser can send anything and was never what this stops). An empty array is
  valid and refuses every request that has an `Origin` header. Refused: `connect_error` with the
  message `Origin not allowed`. An entry must be exactly what the browser sends (scheme, host, port;
  no trailing slash; an entry with a default port never matches, because a browser sends
  `https://dimm.city`, never `https://dimm.city:443`). A JSONP polling request (a `j` query parameter) is refused too: it carries no
  `Origin` (a `<script src>` on any site sends it) and would let that site in.
- `guestsCanCreate` (default `true`): only `false` turns it off. With `false` a connection that has no user (the hook
  answered `{ guest: true }`, or there is no hook) is refused `createSession` with the message a user without
  `canCreate` gets ("You are not allowed to create a table."), and no session is made; it joins sessions as before.
  Users are not affected (`canCreate` decides for them).
- `authenticate(handshake)` (default none): called once per connection with
  `{ headers, auth, query, address }`, may be async, returns `{ id, name, canCreate }`, `{ guest: true }`
  or a falsy value to refuse. `id` is the site's user id (string, 1 to 128 chars), `name` follows the name rule,
  `canCreate` is optional (default `true`) and applies to users: a guest may create a session unless `guestsCanCreate` is `false`. `{ guest: true }` (exactly `true`) says the connection has no user:
  the hub handles it as on a hub without the hook (the name is the one in the payload, the seat is found by its
  id and secret, Leave removes the seat, it may create a session). A falsy or invalid result (`{ guest: false }`
  included), a throw or a rejection refuses
  the connection with `connect_error` `Authentication failed`. Both options run in one `io.use`
  middleware, origin first, registered only when one of them is set. Neither handshake headers nor
  auth values are logged. See 4.1 for seats under a hook.
- `maxLogBytes` (default 16 MiB, 16 777 216): total cost of a session's log (the snapshot, the retained
  commands and the ownership entries, see 4.3) beyond which new commands are refused.
  A command's cost is its JSON's UTF-8 bytes plus 64 for every node (every array,
  object, string, number, boolean and null) in its `data`, because many tiny nodes take far more
  memory than their JSON length. The JSON-safety walk already visits every node; count them
  there. The 64 is measured: JSON.parse output kept alive costs 15 to 37 bytes more than its JSON for
  a node of a small array, small object or short string, and up to 61 for an empty object (V8 gives
  it room for four properties); 64 covers every shape measured.
- `limits` (default: the table below; `false`: none): caps and rate limits. Every field has a default; a
  field set to `Infinity` switches that one limit off, and `limits: false` switches all of them off
  (for an embedder with its own limiter, and for tests that fill a log on purpose). `limits` that is
  neither an object nor `false`, a number field that is not a number above 0 (`Infinity` allowed), a rate that is
  neither `Infinity` nor an object whose `burst` and `perSecond` are numbers with `burst` at least 1 and
  `perSecond` above 0 (`null` included), or an `address` that is not a function makes `createPortalServer` throw. A rate is a token bucket
  `{ burst, perSecond }` (a bucket starts full, holds at most `burst` tokens, each use takes one, and
  `perSecond` come back each second); a rate you set may name one number and keep the default of the other.

  | Field | Default | Counted |
  |---|---|---|
  | `connections` | 2000 | open Engine.IO connections to this `io` (one per client manager, whatever its transport and whether or not it has joined a namespace; a polling connection that upgrades is one). One address may hold `connections * addressShare` of them (500), as for `sessions`; the share is not applied when `connections` is `Infinity` |
  | `sessions` | 200 | live sessions in the process |
  | `createSession` | burst 10, 10 an hour | per client address |
  | `joinSession` | burst 30, 30 a minute | per client address |
  | `addressShare` | 0.25 | the part of each process-wide cap (`sessions`, `totalLogBytes`) one address may hold |
  | `unreadBytes` | 64 MB (64 * 1024^2) | what the hub holds for one Engine.IO connection (see below); checked whenever something is queued for it |
  | `totalUnreadBytes` | 1 GB (1024^3) | what the process holds for all connections together, each thing once (see below); checked once a second; over it, connections are dropped by their share |
  | `totalLogBytes` | 1 GB (1024^3) | every session's `logBytes` plus, for each snapshot upload under way, how far it would take its session above that session's `logBytes` now |
  | `hostCommands` | burst 600, 100 a second | `postCommand`, per host seat |
  | `playerCommands` | burst 60, 20 a second | `postCommand`, per player seat |
  | `reads` | burst 100, 20 a second | `commandsSince` and `snapshotPage` together, per seat |
  | `diceRolls` | burst 10, 1 a second | `requestDiceRoll`, per seat |
  | `chat` | burst 10, 1 every 2 seconds | `sendChat`, per seat |
  | `fog` | burst 2,002, 100 a second | `fogAdd`, `fogUndo`, `fogClear`, `fogLoad`, per host seat |
  | `playerShare` | 0.25 | a player seat's part of `maxCommands` and of `maxLogBytes` |
  | `address` | `handshake => handshake.address` | how the client address of a connection is found |

  The defaults are exported from `PortalServer.js` as `DEFAULT_LIMITS`.

  Events inside a session are counted per **seat** (the bucket is on the player record), not per
  socket: a new socket, a second tab or a reconnect does not refill it, and the buckets go with the
  seat. `createSession` and `joinSession` are counted per client address, `String(limits.address(handshake))`
  with the Socket.IO handshake (a throw falls back to `handshake.address`), when the event arrives: a
  `createSession` is checked after the `canCreate` check of `authenticate` and `guestsCanCreate` (which decide who may create,
  and which this does not repeat) and after the session cap and the address's share of it (a create refused
  by either takes nothing from the address's allowance), a `joinSession` before its session is looked up
  (so guessing session ids is limited too). A rejoin at connection is not a `joinSession` and is not counted. The standalone
  `server.js` sets `address` from the `ADDRESS_HEADER` environment variable: the last comma separated value
  of that request header, or `handshake.address` when the header is absent or empty. A bucket of an
  address is forgotten when a later `createSession` or `joinSession` finds it full again (the sweep goes from
  the oldest use and stops at the first bucket that is not full yet, so a full one can stay up to one refill
  period); a seat's buckets live as long as the seat; state is per hub. Not counted: the snapshot upload (`snapshotBegin`, `snapshotPart`, `snapshotEnd`), `leaveSession`
  and `endSession`. Chat and fog are bounded per session (4.8, 4.9) and by the session cap; they are not part of
  `totalLogBytes`.

  **Connections.** The hub adds an Engine.IO middleware to `io.engine` (none when `connections` is `Infinity` or
  `limits` is `false`, and none when `io.engine` does not exist yet or has no `use`: the limit is then not applied).
  A handshake request (one without `sid`, polling or WebSocket) is refused when the engine already holds `connections`
  connections or the address already holds its share; the refusal is the middleware failure of Engine.IO (HTTP 400, or the
  WebSocket upgrade is closed), nothing is created for it, and Socket.IO sees nothing. A client gets in by its own retry
  once there is room (the page shows "Can’t reach the Portal. Trying again…"); there is no new message. Existing
  connections are never touched. The total is the engine's own count of open connections, so it goes down when a
  connection closes however it closes; the per-address count is decremented on the same `close`. `limits.address` is
  called with `{ headers, address, query }` of the handshake request, as the handshake has no `auth` yet; a throw falls back
  to the connection's own address. Connections that never become Engine.IO connections (TCP connections that send no
  request) are the HTTP server's or the proxy's to bound.

  **What the whole process shares.** Live sessions (`sessions`) and the total log cost (`totalLogBytes`) are
  capped, and one address may hold at most `addressShare` of each, so one
  address alone cannot use a cap up. A session counts for the address that created it (`session.address`; a session
  made some other way has none and counts for no address). `createSession` is refused when the process holds
  `sessions` sessions or the address holds its share of them: `error({ message, action: 'createSession' })`, no
  `retryAfterMs`. A snapshot replaces what it covers, so an upload under way counts for a session only by how
  far it would take that session above its `logBytes` now (`max(0, upload cost - logBytes)`): a session at the
  total can still compact. A command is refused when it would take the total, or the address's part of it, past
  the cap; an upload part is refused (upload discarded) when the total or the address's part is past it; and
  `snapshotEnd` refuses when the installed cost (the snapshot, the commands after it and the ownership entries)
  exceeds the session's `logBytes` and the difference does not fit. No `retryAfterMs`.
  **What a connection that does not read holds.** Socket.IO queues without a cap for a client that does not read: read
  answers it asked for and every broadcast of a session it sits in. The hub bounds that at the transport, per Engine.IO
  connection (not per Socket.IO socket: a namespace can be left and joined again on one connection).
  *What is held for a connection:* the packets in its `writeBuffer`; what its WebSocket has not written (the `ws`
  socket's `bufferedAmount`); and for long-polling every answer from the moment the transport takes it until its HTTP
  response has finished, and the `writableLength` of each TCP socket an answer went to while an answer on it is not
  written out (the larger of the two per socket, so a client that opens each GET on a new TCP connection and never
  reads is counted too). Once its answers are written, a TCP socket is no longer the connection's: what a browser or a
  proxy sends on it next is neither counted nor destroyed with the connection. An answer Node has queued
  behind another one on the same TCP connection counts until it is written or that connection is gone, and answers stay
  counted when the connection upgrades to WebSocket. A packet counts as the bytes of its data, plus 64 for the packet
  itself. A packet of a broadcast
  also keeps alive the WebSocket frame Socket.IO encoded for it (`wsPreEncodedFrame`, a second copy of the data), whatever
  the transport, so a command that waits counts twice its size: as its text and as its frame. Sizes are bytes as sent; in
  memory, text outside Latin-1 can take up to twice that.
  *`unreadBytes`:* everything a connection holds, each thing in full. A connection that holds more is dropped when
  something is queued for it.
  *`totalUnreadBytes`:* what the process holds for all connections, each thing once. Socket.IO encodes a broadcast once:
  every recipient's packet points at the same text and the same frame, and a WebSocket transport writes that same frame
  to every socket. So both count once, however many connections hold them: while they wait in the queues, and the frame
  also while it is being written (a WebSocket connection's batch counts in full until all of it is written). What is made
  for one connection counts for that connection: read answers, acknowledgements, every long-polling answer (a copy), and
  what a WebSocket transport encodes itself (`perMessageDeflate`). Once a second, if that total is above
  `totalUnreadBytes`, connections are dropped until it is not (not at the moment of a send, so a table sent one large
  image is not dropped for holding it for an instant; no per-address share). The order is by share: a thing held for n
  connections counts an n-th of its bytes for each of them, a thing held for one counts in full, and the connection with
  the largest share goes first. The shares are worked out again after each drop, and a thing is freed when its last
  holder goes. So a connection that holds read answers of its own, or a broadcast that few others hold, goes before the
  players of a table who are behind on the same commands. Players who are behind can still be dropped, when their shares
  are the largest left. The hub keeps count of the shared things as they are queued and written, so the sweep knows the
  total without looking at a packet; it looks at the packets only when a connection has to go, to work out the shares.
  Dropped means gone at once: the TCP connection or connections that hold its data are destroyed (no WebSocket close
  handshake), what was queued is released and the Engine.IO connection is closed. A connection that closes for any
  other reason while it holds unwritten data has its TCP connections destroyed too, so nothing is kept for the 30 s close
  handshake. A dropped page reconnects by itself: it takes its seat again by the handshake and catches up by paged reads, as
  after any lost connection. A page that reads holds next to nothing a moment later; keep `unreadBytes` well above one page of a read
  (8 MB and one command) and twice the largest message the hub accepts (`maxHttpBufferSize`). `Infinity` switches either off, `limits: false` both. Only the default Engine.IO server (Node `http`
  and `ws`) is covered; a hub whose `io` has no `engine` bounds nothing.

  Nothing is dropped silently. A request over a rate limit is refused with the wait in
  milliseconds, `retryAfterMs` (a positive integer: the time until the bucket holds a token), and the text
  `That was too fast. Try again in N seconds.`: through the ack as `{ ok: false, error, retryAfterMs }` when the
  event has one, otherwise as `error({ message, action, retryAfterMs })` with `action` the event's name.
  A refusal for a cap (`sessions`, `totalLogBytes`, `playerShare`) is not a rate: waiting does not
  free it, so it carries no `retryAfterMs`.

### 4.1 Identity

- `sessionId`: generated by the server, 16 chars, `crypto.randomBytes(12).toString('base64url')`.
  A client-supplied id is ignored.
- `playerId`: `crypto.randomUUID()`. `secret`: `crypto.randomBytes(24).toString('base64url')`.
  The host is a player record with `host: true`.
- On create, join and rejoin the server sets `socket.data.sessionId` and `socket.data.playerId`.
  **Every other handler takes the session and the player from `socket.data`, never from the
  payload.** A socket with no `socket.data.sessionId` is not in a session.
- One player may have several sockets (two tabs). Track a connection count per player.
- The server stores only `{ id, name, host, secretHash, userId, person, personSecret, tokenComponentId, tokenScene, diceState, connections, sequences }`
  per player (`person` and `personSecret` are the person the seat's invite secret stands for and the secret hash it was remembered under, see "Who a seat's holder is" below; `diceState` is the ruleset's state for that seat, see 4.7; `sequences` is the seat's
  command numbering, see 4.3; `userId` is the site's user id, only with `authenticate`, see below).
  It never stores or echoes other client-supplied player fields.
- **The secret is kept only as its SHA-256 hash** (`secretHash`, hex) and compared as hashes in constant
  time. The hub sends the secret once, in the join payload of the call that makes the seat
  (`sessionCreated`, or `sessionJoined` with `rejoined: false`); a payload with `rejoined: true` carries none.
- There are no passwords. The unguessable session id in the invite link is the credential.
- **With `authenticate` set** a seat records the site's user id (`userId`, never sent to any client;
  the public `player.id` stays a random UUID) and a user has one seat per session from any browser.
  The name is the hook's; a name in a payload is ignored. Whenever a socket is bound to an existing
  seat the seat takes the hook's current name. A seat stays when its user leaves, so it keeps counting
  towards the 64-player limit until the session ends. **A seat that belongs to a user is given only to that
  user.** A connection with no user (a guest) that presents such a seat's id and secret is answered as for
  a wrong secret: `rejoinFailed` at the handshake, and a Leave kept for later (applied at once or when the session is
  next loaded) does nothing to it. So a browser left signed out is not the person who was signed in. This is a rule of
  a hub with the hook: a hub without it finds a seat by its id and secret whether or not the stored seat carries a
  user id. Seats of guests work as on a hub without the hook, and a user's seat and a guest's can sit in one
  session. What Socket.IO stores for a lost connection never contains a session (the hub takes the connection out of the
  session's room on `disconnecting`, before the rooms are stored), so a recovered connection is sent none of a session's
  traffic, nor what was said while it was away, until its handshake binds it to a seat; rooms a site joined itself are
  recovered as Socket.IO does it. With Socket.IO's connection state recovery
  `skipMiddlewares: false` is required (a recovered connection would skip the hook), and
  `createPortalServer` throws otherwise. The hook's user is kept inside the hub, never on
  `socket.data`, which a site's own middleware may write. The per-seat secret is still generated and sent when the seat is made but
  the hub ignores it in this mode. Without it, none of this applies and nothing differs.

### 4.2 Shapes

```
PublicPlayer = { id, name, connected, tokenComponentId, colour?, guest? }
                                                  // connected = at least one socket bound;
                                                  // tokenComponentId = the player's token element, null when none (always null for the host);
                                                  // colour = which of the seats' colours a player has, by number: the first no other seat had when it was made, and theirs
                                                  // for as long as they have it (none for the host);
                                                  // guest = the seat has no user (not signed in, no site's user), in the host's roster only
                                                  // (join payload and playersUpdated): the host's Remove question needs it; nobody else is told
SessionState = { sessionId, name, host: PublicPlayer, players: PublicPlayer[], locked, removed?, diceRolls: DiceRoll[], chat: ChatMessage[], items: Item[], turns: Turns|null, sceneId, scenes?, fog: FogOp[] }
                                                  // players excludes the host; diceRolls = the most recent 50 this seat may see;
                                                  // chat = the most recent 100 this seat may see, oldest first (4.9, 4.10); items = as itemFor sends them (4.10);
                                                  // sceneId = the scene on the table; scenes = [{ id, name, notes }], all of them (host only, 4.8.1);
                                                  // fog = the whole fog list in order (4.8); locked = the host has locked the table;
                                                  // removed = [{ seat, name }], the people the host removed (host only, 4.4)
JoinPayload  = SessionState & {
                 player: { id, name, host, tokenComponentId },   // the recipient
                 secret?,                                         // the recipient's rejoin secret: only when the seat was just made
                 tokenWanted?,                                    // true: a player seat with no token on the scene on the table (4.7a)
                 epoch,                                           // random; new each time the session is created or loaded into memory
                 now,                                             // the hub's clock (ms) when the payload was built; a roll's age is now - roll.at
                 rejoined: boolean,
                 limits: { maxCommandBytes },
                 zSlot, zSlots,                                   // this page's z-index class: the smallest number no other page
                                                                  // bound to the table has now, of zSlots (2048), freed when it goes
                 snapshotWanted?: true                            // host only, present while a snapshot is wanted
               }
Command      = { id, playerId, clientId, seq, data, seat? }   // id: per-session integer, starts at 1, +1 each, never
                                                       // reused: after a compaction ids go on counting;
                                                       // seq: the sender's own number, see 4.3;
                                                       // clientId '' and seat: the hub's own, see 4.6
DiceRoll     = { sessionId, playerId, playerName, expression, result, diceTheme, at }
ChatMessage  = { id, playerId, playerName, text, at, to?, note? }   // see 4.9
Turns        = { round, now, order: { id, name, roll: number|null, seat? }[] }                  // see 4.9.1
FogOp        = { op: 'cover' } | { op: 'paint' | 'erase', width, points: [x, y][] }   // see 4.8
```

Secrets are only ever sent to their owner, once. The command log and the snapshot are never part of `JoinPayload`.

`limits.maxCommandBytes` = `(io.engine?.opts?.maxHttpBufferSize ?? 1e6) - 16384`, floor 0, for
the host. For a non-host it is the smaller of that and 1,000,000, the non-host command cap, so a
player's client is told the limit that actually applies to it.

### 4.3 Client to server

Every handler must survive any payload: `undefined`, `null`, a number, a string, an array, an
object with wrong field types, a missing or non-function ack. Nothing a client sends may throw out
of a handler. Names are strings, trimmed, 1 to 60 chars after trimming.

| Event | Payload | Result |
|---|---|---|
| `createSession` | `{ name, player: { name } }` | caller gets `sessionCreated(JoinPayload)`. Session name falls back to `'Unnamed table'`. With `authenticate`: `error` when the user's `canCreate` is `false`; the host's name is the hook's. Over the session cap: `error({ message, action: 'createSession' })` and no session is made. Over the address's rate: `error({ message, action, retryAfterMs })` (4). |
| `tableName` | `{ sessionId }`, ack | What the form of an invite link says of its table before joining, and nothing else: `{ ok: true, name, paused, locked, seated }` (`seated`: the user who asks, signed in or a site's, has a seat there, so the page takes them straight to it); a browser's table that was deleted: `{ ok: false, error: 'That table was deleted.' }`; an id no table has, or an API table's: `{ ok: false, error: 'No table has that ID.' }`. Counted against the address's `joinSession` rate (over it: `{ ok: false, error, retryAfterMs }`). The form asks it once connected and is titled "Join <name>"; a refusal is shown on the form at once. |
| `joinSession` | `{ sessionId, player: { name } }` | caller gets `sessionJoined(JoinPayload)`; other sockets in the room get `playersUpdated`. An id no table has (or an API table's: its seats are the site's): `error({ message: 'No table has that ID.' })`; a browser's table that was deleted (the hub keeps the ids of the newest 10,000, in the admin state, across restarts): `error({ message: 'That table was deleted.' })`; the table already has 64 players: `error({ message: 'This table is full.' })`; a typed name (a guest's: a signed-in person's and a site's user's name are not typed) that a seat at the table already has, case and surrounding spaces aside: `error({ message: 'Someone at this table already has that name. Choose another.', field: 'name' })`, which the form shows at the name field. A user the host removed from a browser's table, asking for a new seat: `error({ message: 'The host removed you from this table.' })`; anyone asking for a new seat at a browser's table its host has locked: `error({ message: 'This table is locked. Ask the host to let you in.' })`. A seat taken back (the handshake, or the user's own seat) is never refused for its name. A managed table's seats are the site's, with the site's names. The two answers tell apart only ids that someone already holds: a browser table's id is 96 random bits, and a join is counted against the address's rate before the id is looked up. Over the address's rate: `error({ message, action: 'joinSession', retryAfterMs })` (4), before the session is looked up. With `authenticate`: a user who already has a seat in that session is bound to it (`sessionJoined` with `rejoined: true`, even when the session is full), otherwise a seat is created; the name is the hook's. |
| `leaveSession` | none, ack | This page gets up. The seat stays, with its token, characters and dice state, as not connected (`playersUpdated` to the others), and so does the table when it was the host: the browser that holds the seat's secret, or its user from anywhere, comes back to it by the invite link. A user's other pages at the table get `rejoinFailed` and are unbound too. The ack says it was handled. |
| `endSession` | none, ack | Host only, `sittings.change` to `ended`. On a table a site or the operator opened (`apiTable: true`) the sitting ends and the table and its record are kept by whoever runs it. On a table opened in the browser it deletes the table: every socket in the room, the host's included, gets `sessionEnded({ sessionId })` and leaves it. No page of a browser's table calls that ending a session: its host has Delete table, which asks first and says what goes, and Pause session and Leave table for the end of an evening. Ignored from non-hosts. |
| `pauseSitting`, `resumeSitting` | none, ack | Host only. Pause freezes the generation: `postCommand`, `sendChat`, `requestDiceRoll` and the fog events are refused (`The session is paused.`) until Resume. Resume keeps the sitting id and makes a new generation. Both are stored, then every socket in the room gets `sittingChanged({ sitting, generation, paused })` and the ack is `{ ok: true, sitting, generation, paused }`. Pausing a paused sitting, resuming one that is not paused, and any non-host get `{ ok: false, error }`. |
| `postCommand` | `{ data, clientId, seq, sitting, generation, sceneId }`, ack | `sceneId` is the scene the change was made on: one that is no longer on the table is refused, so a stroke under way while the host goes to another scene is not drawn on that one; the host's may name a scene set aside, which only the host's pages that look at it are told of (4.8.1). ack `{ ok: true, id }` or `{ ok: false, error }` (`resync: true` too when out of sequence, see below; `retryAfterMs` too when over the seat's rate). For a non-host sender in a session the ack also carries `tokenComponentId`: that player's token id after this command was accepted or refused (`null` when they have none), so the client always learns its token from the server. On success append `Command` and emit `newCommand(Command)` to the room **except the sender**. When the accepted command changed some player's `tokenComponentId` (a player places, removes or undoes the removal of their token; the host erases a player's token or undoes that), the whole room, sender included, then gets `playersUpdated`. Moving a token sends nothing. |
| `commandsSince` | `sinceId`, ack | ack `{ commands: Command[], hasMore }`: commands with `id > sinceId`, in order, as one page. A page stops once its commands total more than 8 MB of JSON (always at least one command); `hasMore` says whether later commands remain. Not in a session or bad input: `{ commands: [], hasMore: false }`. Over the seat's read rate: `{ ok: false, error, retryAfterMs }` and no `commands`: it is not the end of the log, the client asks again after the wait (5.3). When `sinceId` is below the snapshot's `uptoId` the commands it covers are gone: the answer is `{ commands: [], hasMore: false, snapshot: { uptoId } }` and the client reads the snapshot (below), then asks again from `uptoId`. |
| `snapshotPage` | `{ offset }`, ack | Members only. ack `{ uptoId, elements, nextOffset }`: the snapshot's elements from index `offset`, as one page of at most 8 MB of JSON (always at least one element); `nextOffset` is the next index or `null` at the end. `uptoId` is the same on every page of one snapshot (0 and no elements when there is none or the input is bad). Over the seat's read rate, the same `{ ok: false, error, retryAfterMs }`, with no `elements`: not a compaction (5.3). The two reads share one bucket per seat. |
| `snapshotBegin` | `{ uptoId, clientId, seq, count }`, ack | Host only, and only while a snapshot is wanted. Starts an upload, see below. ack `{ ok: true }` or `{ ok: false, error, wanted }`. |
| `snapshotPart` | `{ elements }`, ack | Host only, after `snapshotBegin`. One batch of the elements (`SerializedElement[]`). ack `{ ok }`. |
| `snapshotEnd` | none, ack | Host only. Ends the upload: the hub installs the snapshot. ack `{ ok: true, wanted }` or `{ ok: false, error, wanted }`, where `wanted` says whether a snapshot is still wanted after this one (the retained commands may still be above the threshold). Answers even when sent without a payload. |
| `requestDiceRoll` | `{ expression, diceTheme }` | whole room including sender gets `diceRollResult(DiceRoll)`. Invalid: `error({ message })` to the caller only. Over the seat's rate: `error({ message, action: 'requestDiceRoll', retryAfterMs })`, nothing rolled; it counts before the expression is checked. |
| `sendChat` | `{ op, text, to? }` | whole room including sender (with `to`: those seats and the sender, 4.10) gets `chatMessage(ChatMessage)`. Invalid, or not in a session: `error({ message, action: 'sendChat' })` to the caller only. Over the seat's rate: the same with `retryAfterMs`, nothing stored. With an ack it is also answered: `{ ok: true }` once stored, `{ ok: false, error }` (and `retryAfterMs` over the rate) when refused, so the sender's page keeps a refused text. See 4.9. |
| `chatDelete` | `{ id }`, ack | A message goes, for everyone who was sent it (`chatDeleted({ id })`): its writer's own, or for the host any they were sent. What the hub noted itself stays. An id this seat was not sent, or that has gone, is answered `{ ok: true }`. Shares the seat's chat rate. See 4.9. |
| `itemPut`, `itemAudience`, `itemUpdate`, `itemDelete` | `{ op, sitting, generation, ... }`, ack | Host only, see 4.10. |
| `seatDelete` | `{ op, sitting, generation, seat }`, ack | Host only: Remove, see 4.4. |
| `seatReadmit` | `{ op, seat }`, ack | Host only, a browser's table only: Let back in, the person who held `seat` when the host removed them. ack `{ ok: true, seat }`; nobody removed by that seat: `{ ok: false, error }`; an API table: `{ ok: false, error: 'This table’s seats are given by the site that runs it.' }`. Counted as the host's other commands (`hostCommands`). |
| `tableLock` | `{ op, locked }`, ack | Host only, a browser's table only: lock (`true`) or unlock (`false`) the table. ack `{ ok: true, locked }`; an API table as `seatReadmit`. Counted as the host's other commands. |
| `turnsSet` | `{ turns }`, ack | Host only: the turn order as it is from now on, or `null` when it is over (4.9.1). ack `{ ok: true }` or `{ ok: false, error }`. Counted as the host's other commands. |
| `seatInvite` | `{ op, seat }`, ack | Host only, `seats.invite` (4.11): a new link that takes its holder to that seat, for a player who lost theirs; the old one stops working. |
| `targetPut`, `targetDelete` | `{ op, sitting, generation, target, ... }`, ack | A table opened in the browser only: `targets.put` and `targets.delete` (4.11) for the seat a participation is played from, and for the host any. At an API table: 403, `The characters at this table come from the site that runs it.` |
| `sceneAdd`, `sceneOpen`, `sceneShow`, `sceneRename`, `sceneNotes`, `sceneDelete` | `{ name }`; `{ id }`; `{ id }`; `{ id, name }`; `{ id, notes }`; `{ id }`; each with an ack | Host only, see 4.8.1. ack `{ ok: true }` (`sceneId` too for the first three) or `{ ok: false, error }`. All but `sceneOpen`, which changes nothing, are refused while the sitting is paused or has ended. Counted as the host's other commands. `sceneNotes`: notes of 0 to 20 000 characters that only the host's pages are sent. |
| `point` | `{ from: [x, y], to: [x, y] }` | A place the seat points at (`from` and `to` the same), or the way from one to another, in canvas coordinates: `pointed({ playerId, playerName, from, to })` to every other page that shows the scene this one does. Nothing is stored. Refused with `error({ message })` when either is no pair of finite numbers and while the sitting is paused; over the seat's rate (a bucket of its own, as large as chat's) `error({ message, action: 'point', retryAfterMs })`. |
| `sceneLoaded` | none, ack | Host only (refused to a player). The host's page sends it after a scene file has put something on the board: the number of the board's showing (`scene`, 0 before the first) goes up by one and is stored with the table's metadata, and each connected player seat that `wantsToken` gets `tokenWanted({ scene })`. ack `{ ok: true, scene }`. See 4.7a. |
| `fogAdd`, `fogUndo`, `fogClear`, `fogLoad` | `FogOp`; none; none; `{ ops: FogOp[] }`; each with an ack | Host only, see 4.8. ack `{ ok: true }` or `{ ok: false, error }`; over the host seat's rate (checked after the host check, so a refused player uses nothing), or with as many of the seat's changes waiting to be stored as a seat may have, `{ ok: false, error, retryAfterMs }`. |

A socket already in a session that sends `createSession` or `joinSession` gets `error` and nothing
else changes.

**Saving and confirming.** Every change a client is told about is written to `storage` first; only then is the sender answered and the table shown it (`newCommand`, `chatMessage`, `diceRollResult`, `fogChanged`, `sessionCreated`, `sessionJoined` for a new seat, `sessionEnded`, `sittingChanged`). A write that fails answers the sender with an error (an ack `{ ok: false }`, or `error({ message })`), shows nothing and changes nothing in memory. That answer is final for the operation id (a repeat gets it again): the editor undoes the change and says so, and the user does it again as a new operation. A session's writes, and the handlers that make them, run one at a time in the order they arrived (one promise queue per session), so ids follow each other and a slow store delays but never reorders. A seat may have `MAX_WAITING_PER_SEAT` (16) commands, pauses and resumes waiting in that queue; one more is refused at once (`Too many changes are waiting to be saved. Try again in a moment.`, with `retryAfterMs` for a command) and does not use its number. A user with `authenticate` whose two tabs join at once gets one seat. Without `storage` everything happens at once, as before. Not covered, because they cannot be refused: a leave removes the seat in memory at once, tells the table, and is written in the background (tried again until stored; the empty session is not unloaded before that), and the leaver is answered once that write has been tried; the host's leave is answered when the end is stored. A seat's display name following the site's user name is written in the background too. `storage.appendCommand` must reject only when the command was not stored: the hub gives its id to the next command. If a rejected command was stored after all, the later line of that id is the one a load keeps.

**Operation ids.** An operation id is a command's `(clientId, seq)`: the outbox's, nothing new. Per seat and client id the hub keeps the last operation: its `seq`, its answer and a digest of what it asked. The same `seq` again with the same `data` is answered as before and changes nothing; with other `data` it is refused (`That operation id was already used for a different change.`). The memory is stored with the change: an accepted command's log line carries `clientId` and `seq`, and a snapshot carries every seat's last operation, so a repeat after a restart or a compaction is still answered (`{ ok: true, id }`; a refused answer is remembered only through a snapshot). One operation per client id is enough because the outbox sends one at a time and repeats only the one it has no answer for. Its bound is the one that was already there: at most `MAX_CLIENT_IDS_PER_SEAT` client ids per seat, one operation each, and it goes with the seat and the session. Data stored before this change loads: its log lines already carry `clientId` and `seq`, and a snapshot without operations leaves the memory of the commands it covers empty.

**Sittings and generations.** A session is one sitting from `createSession` to `endSession` (or the host leaving), with an opaque `sitting` id made with it. The room's `generation` is an opaque id the hub makes at Start and at every Resume; the sitting id stays. Both, and `paused`, are in the join payloads and stored in the session's metadata (a session stored before this gets them when it is loaded). A command names `sitting` and `generation` (the client's outbox keeps the ones it was made in, and sends them again with each retry); one without both strings is refused (`A command names its sitting and generation.`) and does not use its number. One that names another sitting, an ended sitting (`That session has ended.`), a generation that is not the current one (`That generation is over: the table was resumed.`) or arrives while paused is refused, uses its number and changes nothing; the editor undoes it and says why, and does not send it again. Chat, dice and fog do not name them: they are refused while paused. A command queued before the end of the sitting and answered after it is refused. End still deletes the session; the table is told (`sessionEnded`) once the removal is stored.

`postCommand` rules:
- Sender must be in a session. `data` must be a plain object with a string `commandType`.
  `clientId` is an opaque string (1 to 64 chars) the client uses to recognise its own commands;
  store and relay it, never interpret it. `seq` is a positive safe integer. A payload without a
  valid `clientId` and `seq` is answered `{ ok: false, error }` and nothing else happens.
- **Sequence numbers (exactly once, in order).** Each seat (player record, host included) remembers,
  per `clientId`, the last `seq` it processed and the answer it gave: `clientId -> { lastSeq,
  lastAnswer, lastCommandId }` (the id of the last command it accepted, for snapshots), at most 16 entries, the least recently used dropped. The table is per seat
  because client ids are public (every `newCommand` carries its sender's): one table per session
  would let any member post under the host's `clientId`, use up the host's next number, and have the
  host's next real command answered as a repeat and discarded. Two tabs of one player are two client
  ids on one seat. For a valid payload: an unknown `clientId` needs `seq` 1; `seq === lastSeq + 1`
  is processed as below and its answer recorded **whatever it is** (a command refused for its
  content, permissions or a limit has still used its number); `seq === lastSeq` is a repeat: nothing
  changes, nothing is broadcast, the recorded answer is given again; anything else is answered
  `{ ok: false, error: 'Out of sequence.', resync: true }` and nothing is recorded. A non-host's
  answer carries `tokenComponentId`, and on a repeat it is read from the seat now, not from the
  recorded answer. After an out-of-sequence answer no later number of that client id is accepted
  either: the editor instance has to start again with a new client id.
- For every sender, host included: `data` must be JSON-safe all the way down (only `null`,
  booleans, finite numbers, strings, arrays, plain objects) and at most 64 levels deep. Check this
  with an iterative walk, not recursion. Refuse otherwise. (A deeply nested value overflows
  Socket.IO's encoder; if it were stored first, the log could never be read again.)
- Non-hosts are limited by the permission policy in 4.6.
- **Rate.** Right after the sequence check (so a refusal uses its number, as any other refusal does, and the
  sender's next command is the next number), the seat's bucket (`hostCommands` or `playerCommands`) is charged one token, before the
  command is looked at. Over it: `{ ok: false, error, retryAfterMs }`, nothing stored or broadcast, and the
  sender's editor takes the change back and says why, as for any refusal. A repeat of a number
  and an out-of-sequence number are answered without a token.
- If the log already holds `maxCommands` commands, or this command would take the log past
  `maxLogBytes`, refuse with a clear `error` string. **Never drop old commands.**
- If this command would take the total of every session's log and every snapshot upload under way past
  `totalLogBytes`, refuse the same way (`error`, no `retryAfterMs`).
- **A player seat's share.** A non-host's accepted commands that are still in the retained log, and their
  cost, may not reach `playerShare` (a quarter) of `maxCommands` and of `maxLogBytes`: a command that
  would is refused with an `error` that says so (no `retryAfterMs`), after the permission check and the
  other limits above. The host is not held to it. The count is the seat's commands in `session.commands`, so a
  compaction that drops commands gives the room back: the counts are made again at the next use.
- Store first (append to storage), then keep it in the log, broadcast it, then ack. A command whose write fails is refused and kept nowhere.

**Compaction (snapshots).** Once the log holds more than `compactAfterCommands` retained commands, or
a command was refused because something is full (below),
the hub emits `snapshotWanted` to the host's sockets (once, when it starts to be wanted;
the join payload carries `snapshotWanted: true` for as long as it is wanted, and the hub asks again
after a compaction that left the log above `compactAfterCommands`). The host's client then uploads a snapshot:
`comp.serialize()` of every component of its canvas, with their ids and z-indexes unchanged. It
includes player tokens and excludes the backdrop and the backgrounds (local chrome); the grid is not
a component. The hub never reads the elements as drawing, only as data.
**When a snapshot is wanted.** One seat's share does not stop several seats filling a session together, nor an
address's sessions filling its share of the total, nor all sessions filling the total. So a snapshot is wanted
past `compactAfterCommands` retained commands, and also when a command is refused because something is full:
the session (`maxLogBytes`, `maxCommands`), a seat's share, the address's share of the total or the total.
Every session that counts toward what is full wants one, if its retained commands cost at least as much as the
refused command: for the session or a seat's share, that session; for an address's share, the sessions that
address created; for the total, every session. The host is told as for any other reason (`snapshotWanted`, once
for each session that starts to want one). The next snapshot ends the want, and a refusal after it asks again.
A command refused with less retained than its own cost cannot be helped by a compaction, so it wants none.
There is no other trigger.

- `snapshotBegin` claims `uptoId` (the snapshot covers commands 1..`uptoId`), the sending editor
  instance's `clientId`, the `seq` of its last command and the element `count`. The hub checks the
  claim against its own records: a snapshot is wanted; the sender is the host and no other socket
  of the host has an upload under way (a second upload is refused; the same socket starting again
  discards its first); `uptoId` is an integer from the current snapshot's `uptoId` to the last
  command's id; the host seat's table says that `clientId`'s `lastSeq` is exactly `seq` (nothing
  of that editor instance is still in flight) and that the last command the hub accepted from it
  has an id of at most `uptoId` (so the snapshot contains it); `count` is a non-negative integer.
- `snapshotPart` elements must each be a plain object with a string `id` of 1 to 128 characters, a
  string `name`, a finite `zIndex`, JSON-safe to 64 levels, with no duplicate id in the upload.
  Their cost is charged as they arrive. Any failure (a bad element, more elements than announced,
  a budget overrun, the total of every session's log and upload under way past `totalLogBytes` after a
  part) discards the upload and nothing changes. So does a disconnect of the
  uploading socket.
- `snapshotEnd` needs exactly `count` elements. The new cost is the snapshot, the commands
  after `uptoId`, and 64 plus the id's length for every entry of the ownership table (see 4.6); if
  it is above `maxLogBytes` the upload is refused. Otherwise the commands with id <= `uptoId` are
  dropped, the snapshot replaces any earlier one, and ids the hub did not know are recorded as
  the host's. Commands of other editor instances above `uptoId` are kept: a snapshot may be older
  than the newest command.
- A started upload is held by the hub until it ends or fails and may hold up to `maxLogBytes` in
  addition to the log.
- This is the one exception to "never drop old commands": commands are dropped only when a
  validated snapshot replaces them.

`requestDiceRoll` rules:
- `expression` must match `^(\d{1,3})d(\d{1,4})([+-]\d{1,4})?((?:\{[a-z]{1,16}\}){0,4})$` (case-insensitive)
  with 1 <= count <= 50, 2 <= sides <= 1000 and a modifier from -1000 to +1000 (`2d6+3`, `1d20-1`; `+0` is written as none).
  A modifier is added to the total: the roll carries it as `modifier` (only when it is not 0), its `expression` says it, its
  record line's `data` has it too, and the roll's sentence says it ("Morgan rolled 2d6+3: (4 + 5) + 3 = 12."). The `result`
  stays the dice alone, which is what the 3D roller draws. A rule set's roll and an action's rolls take none: one asked with
  a modifier at a rule-set table is refused ("A roll at this table takes no modifier.") before the rule set is asked, and a rule set's
  `resolve` that returns one is a failure of the rule set, as any bad expression is, since its `read` gives the total.
- `result` is a string, which the 3D roller consumes:
  `${count}d${sides}${modifiers}@${v1},${v2},...` using `crypto.randomInt`.
- `playerName` comes from the server's player record, never from the payload.
- `diceTheme` is relayed only if it is a plain object whose JSON is at most 2048 chars, else `null`.
- Keep the most recent 50 rolls on the session.

### 4.4 Server to client

`sessionCreated`, `sessionJoined`, `rejoinFailed({ sessionId, gone? })` (`gone: true` when there is no such session, and only then),
`playersUpdated({ sessionId, host, players, locked })` (`locked`: the host has locked the table, see 4.4's Remove), `removedUpdated({ sessionId, removed })` (host only), `sessionEnded({ sessionId })`,
`newCommand(Command)`, `diceRollResult(DiceRoll)`, `chatMessage(ChatMessage)`, `chatDeleted({ id })` (4.9), `pointed({ playerId, playerName, from, to })` (4.3), `tableChanged({ sessionId, name, ruleset })` (its host or operator changed the table's name or rule set), `itemChanged(item)`, `itemRemoved({ id })` (4.10), `turnsChanged({ sessionId, turns })` (4.9.1), `fogChanged(change)` (4.8), `snapshotWanted({ sessionId })` (host only, see 4.3), `error({ message, action?, retryAfterMs? })` (the last two only when a rate limit refused an event, see 4).

A player's Show (`targetShow { target }`) marks the sheet shown to the table until its owner hides it (`targetHide { target }`):
the hub keeps when that was in memory with the table, never stored, and sends it to the owner alone as `shownToTable` (a time in
ms) on the participation (in the join payload and in `targetChanged`), so the owner's page says since when the sheet is shown, after a
reload too; the menu beside the character's name has Show the sheet to the table, then Show the sheet again and Hide the sheet. The answer to a Show carries the same time (`{ ok: true, at }`). Hide sends `targetHidden({ id })` to every other seat connected now, which drops its copy at
once; a new sitting starts with nothing shown.

`targetNotice({ target, text })` goes to the seat that plays a participation, and to it alone, when someone else changed it: the
rule set's `notice` for an action, "Received <gift>." for a Give. The page shows it once as a toast, under the character's name.
The one who did it is sent nothing. What an action or a correction did is also a line of the chat, for those who may see the sheet (4.9, "notes").

The characters panel draws each participation from the rule set's view (`CharacterSheet.svelte`). A value the seat may change is
pressed for it (`ValueStrip.svelte`): how much, and Lose or Gain right under it, sent as the value's `less` or `more` where the seat may take that action, else as a
correction (4.3). Each list stands under its name (`SheetPart.svelte`): on the seat's own characters open, on the others' closed, and what somebody opens or closes stays so on that
device. An entry's name has its cost under it, Use and Remove (behind the question "Remove <entry>?", where the list declares `remove` and the seat may take that action)
at the end; Add at the list's name opens the form that adds to it, and closes it once it is done. The other forms are under More actions, chosen from one list
("What to do"), one at a time, each with its sentence where it has one. What an action did stands at the sheet's foot, in the numbers that
changed ("Lost 3 HP."), with Undo for whoever may correct them, until the next one: nothing on the sheet moves for it. A form's inputs are the library's fields, selects and choice; what the
Portal can check (a whole number, its range, a choice) is said at the field before anything is sent, and the action's refusal is
said at the input it names (its `field`, by the path the action is sent it at), else in the form. A choice from the prepared gifts
with a `match` offers only the gifts whose data has the field the other input's chosen value names, with the rule set's words when
there is none; changing that other input clears the card chosen. The keyboard goes to the first field that says what is wrong. The command is `actionUse { target, action, ref?, input }` exactly as declared ([rulesets.md](rulesets.md),
"Forms"); the owner's Correct the values (`valuesCorrect`) is a form of the Portal's own, the last in the list. After a Remove the keyboard goes to the entry that took its
place, else the one before, else the character's name.

There are no separate joined and left events: `playersUpdated` carries the whole roster, token ids included.

**When a seat ends, the hub says why.** Just before it lets a connection go because its seat has ended, the hub sends it the
event with a `reason` in words, which the page shows once on the form it goes back to (instead of its own guess):
`seatRemoved({ sessionId, reason })` when the seat is taken away ("The host removed you from the table." when the host did it,
"Your seat at this table was taken away." when a site or the operator did), `ticketEnded({ sessionId, reason? })` at an End ("The
session has ended."), when the table is closed and when its site is revoked (none at a Resume, after which the page comes back with
a fresh ticket), and `signedOut({ reason })` when the person signs out of the Portal. A host takes a player's seat away in the
Players panel: Remove in that seat's menu asks, saying what goes with it, and a yes sends the socket command `seatDelete { op, sitting, generation, seat }`,
which is `seats.delete` (the host's seat cannot be taken away). The player's token goes with
the seat from every scene (the hub takes it off, 4.6).

**Who comes back after a Remove.** On a table a site runs, the site decides, and the question says so. On a table opened in the browser:
- A seat that belongs to a user (a signed-in person, or a site's user through `authenticate`): the hub keeps the user, with the
  name and the id of the seat they held, in the table's metadata (`removed`, stored with the change, so it holds through a restart,
  a Pause and a Resume), and refuses them a new seat (`joinSession`) and the claim of a guest seat (`account.claim`) at that
  table until the host lets them back in. The question says their account cannot come back until the host lets it back in. The Players
  panel lists them under the seated people, each with Let back in (`seatReadmit`), which only lifts the refusal: they join again
  themselves, with a new seat. The host is sent the list in the join payload (`removed: [{ seat, name }]`) and in
  `removedUpdated`, and nobody else is; the person learns it only when they try to join.
- A guest has no user the Portal could know again (a private window or another device is a new guest), so a guest is not kept.
  The table's lock keeps them out: the host's switch in the Players panel sends `tableLock`. While a
  table is locked nobody new joins by its link, guest or signed in; a seat that exists (a rejoin, a link that names a seat, a
  user's own seat) still comes back. `locked` is stored with the table and is in every `playersUpdated`, so everyone sees that the
  table is locked; `GET /rooms/{room}` answers `locked: true` while it is. The question to remove someone says who can come back: a signed-in person's account not until the host lets
  them back in, and anyone by the link (a guest, or that person signed out or with another account) unless the table is locked.

A browser's table keeps no record (section 8's record is a managed table's), so neither change is a record line; a browser's
table is not exported. On a managed table it is the record's `seat.delete` line,
`data: { seat, incarnation }`, as a site's would be, so the site reads it in the frozen record and the export. The host's Remove is
also a departure: each participation played from that seat incarnation goes to `left` with its final values, as a
`DELETE …/targets/{target}` would leave it (its copy stops being served at once, every seat is sent `targetRemoved`), with no
line of its own; the frozen header, the export and a Resume carry it. A site's own `seats.delete` leaves its participations as they
are, for the site to end. A seat the host removed is in `?view=access`'s `retiredSeats` and `hostRemovedSeats`, one the site deleted in `retiredSeats` only.

The words the hub sends to people (`error`'s `message`, an ack's `error`) use the screen's words: "table" for the place,
"session" for one stretch of play at it (the protocol's sitting). They say neither "portal", "room" nor "sitting".

### 4.5 Rejoin, presence, cleanup

- **Rejoin happens in the handshake.** The client connects with
  `auth: { sessionId, playerId, secret }`. In the `connection` handler, before any event handler
  can run: if `auth.sessionId` is a non-empty string, validate all three. Valid: bind the socket,
  join the room, emit `sessionJoined(JoinPayload)` with `rejoined: true` to it, and
  `playersUpdated` to the others. Invalid: emit `rejoinFailed({ sessionId })`, with `gone: true` added when there is no such session (never when the session exists and only the seat or the secret is wrong). No `sessionId` in
  auth: do nothing. With `authenticate`: the seat is looked up by the user's id in that session
  (found: bound as a rejoin; not found: `rejoinFailed`; a rejoin never creates a seat), and
  `playerId` and `secret` are ignored. A connection the hook answered `{ guest: true }` for is a guest: it is
  validated by `playerId` and `secret` as above, and a seat that belongs to a user fails that check whatever the secret. This ordering matters because socket.io-client flushes buffered emits before
  its `connect` listeners run.
- **With `storage`** a session the hub does not hold in memory is loaded from storage when a `joinSession` or
  a handshake rejoin names it; two requests for one id share one load. The id must match
  `^[A-Za-z0-9_-]{16}$` first, else it is "no such session" (`No table has that ID.`, or `rejoinFailed`) and
  storage is not called. Loading is asynchronous: until it ends the socket is in no session, and a socket
  that has gone by then is not bound; so is one that pressed Leave meanwhile. A load that fails (storage rejects, the data is unreadable, a stored command is missing from the
  log, or it has not settled after `LOAD_TIMEOUT_MS`, 10 s) is answered, for a join, with an `error` event
  ("could not be loaded right now") and, for a handshake rejoin, with `rejoinUnavailable({ sessionId, message })`;
  never with `rejoinFailed`, so a client keeps its seat. Nothing a socket in no session sends is kept: Leave keeps the seat (4.3),
  so there is nothing to make up for later. A page that pressed Leave with no
  connection sends it as soon as the connection is back, and creates or joins straight after. `leaveSession` takes an optional ack, called once the leave is handled (bound, loading or not bound); until the page has it, it does not take a `sessionJoined` with `rejoined` for the portal it left. The next request loads again. A load writes nothing to
  storage (a refused rejoin does not count as activity). A load builds the session again: seats and secret hashes, dice states, recent rolls, chat, fog,
  the snapshot and the commands after it; the derived numbers (`logBytes`, command sizes and costs,
  `fogBytes`, whether a snapshot is wanted) are worked out again. Ownership starts from the map stored with
  the snapshot (and each seat's token then, `ownersUptoId` = the last command id when the snapshot was
  installed; both empty or 0 before the first compaction) and the stored commands with an id above
  `ownersUptoId` go through the same functions as a command accepted in play (`interpret`, `applyAccepted`).
  The snapshot also holds the commands `uptoId+1..ownersUptoId` (so storage is consistent whatever was
  appended after it was saved); stored commands the snapshot covers are ignored, of two lines with one id the later is kept (4.3, "Saving and confirming"), a missing id in
  the log fails the load. A seat whose player had left stays a stand-in during the replay, so its tokens keep
  their owner. Command ids go on above every stored id. The loaded session has a new `epoch`. A session loaded after a restart counts for no address (its address is not stored). Its refused-command flag starts off, and it wants a snapshot the way any session does (4.3): a session that held more retained commands than `compactAfterCommands` before the restart wants one as soon as it is loaded.
- **Writing.** See "Saving and confirming" in 4.3: what a client is told is stored first, in the session's order, one call at a time. What nobody is told about (a snapshot, a seat's new name) is only marked, and one loop writes the latest in its turn: a new snapshot (with the ownership map, `ownersUptoId`, the tokens and every seat's last operation, as they are when it is installed), or the metadata (written whole). A call of that loop that fails is logged once, nothing pending is dropped, and the next change tries again. `endSession` (and the host leaving) removes the session from storage; its id is "no such session" at once, also while the removal is being written or has failed, a failed removal is tried again (every `REMOVE_RETRY_MS`, 30 s), and the table gets `sessionEnded` when it is done. With `storage`, the empty-session timer only takes the session out of memory, and only when everything is stored; otherwise it writes again and re-arms. The writer of an unloaded session is released.
- On socket `disconnect`: decrement that player's connection count. At zero the player is
  `connected: false` and the room gets `playersUpdated`. The record stays, so they can rejoin.
- When a session has no bound sockets at all, start a timer for `emptySessionTtlMs`
  (`timer.unref()`); any rejoin cancels it; on expiry delete the session (with `storage`: unload it, see above).
- A host who reconnects is still the host.

### 4.6 Permission policy for non-hosts

The host may post any well-formed command. A non-host may only place, move and remove **one**
token: an image component. The server reads js-draw's serialized commands. Real captured examples
are in `reference/jsdraw-command-fixtures.json` (captured from js-draw 1.33.0; long strings are
shortened there). The shapes:

```
add-element              { commandType, data: { elemData: { name, id, zIndex, loadSaveData, data } } }
erase                    { commandType, data: [ elemData, ... ] }
transform-element        { commandType, data: { id, transfm, targetZIndex, origZIndex } }
selection-tool-transform { commandType, data: { elems: [id, ...], transform, deltaZIndex, selectionCenter? } }
inverse                  { commandType, data: <command> }
union                    { commandType, data: { data: [<command>, ...], applyChunkSize?, description? } }
duplicate                { commandType, data: { originalIds: [id, ...], cloneIds: [id, ...] } }  (never sent by this app)
```

Placing a token is a `union` of `add-element` (name `image-component`) then `transform-element`
on the same id. Dragging it is `selection-tool-transform`. Deleting it is `erase`. Ctrl+Z sends
`inverse` wrapping the original.

Reduce a command to an ordered list of effects:
- `add-element`: `add [elemData.id]`, kind `elemData.name`
- `erase`: `erase [ids]`, kinds from each `elemData.name`
- `transform-element`: `transform [data.id]`
- `selection-tool-transform`: `transform data.elems`
- `union`: the concatenation of its inner commands' effects, in order
- `inverse`: the inner command's effects **in reverse order** with `add` and `erase` swapped
  (an inverse of an erase re-adds; its kinds come from the erase's `elemData`)
- anything else, including `duplicate`, or any malformed shape: not reducible, refuse. js-draw 1.33's
  `duplicate` names the copies' ids (`{ originalIds, cloneIds }`) but carries no content, and no client
  of this project sends it: the host's copies reach the hub as `add-element` (5.6). A host's `duplicate`,
  in either form, is accepted and not tracked; a player's is refused.

**Element ownership.** js-draw applies `add-element` and `erase` by looking the id up first and
only falling back to the supplied element data when the id is unknown. So an "add" of an id that
already exists does not create anything: it lets the sender address that existing element. The
hub therefore tracks, per session, every element id it has seen: `id -> { owner: playerId, live }`.
It is updated from the effects of **every accepted command, the host's included** (host commands
that cannot be reduced, such as `duplicate`, are still accepted; they are simply not tracked).
An effect can carry several ids (the host deleting a box selection, or undoing that): every id
is processed, never just the first. js-draw also accepts an `erase` whose entries are plain id
strings; track those too. The one shape rule that applies to the host as well: a `union` whose
`applyChunkSize` is present and not a positive integer is refused, because it makes every client
loop forever.
- `add`: an unknown id is recorded with the sender as owner and `live: true`; a known id becomes
  `live: true` and keeps its original owner.
- `erase`: the id becomes `live: false`.
- When the host's command erases an id that is some player's `tokenComponentId`, that player's
  `tokenComponentId` becomes `null` (otherwise they could never place a token again). When the
  host's command re-adds an id owned by a player who currently has no token, it becomes that
  player's `tokenComponentId` again.
- When a seat is removed (`seats.delete`, whoever asks), the hub takes its token off every scene in the same decision: an `erase` of its own
  goes on each of those boards, in the host's name (`playerId`), with `clientId` `''`, which no page has, and `seat`, whose elements belong to nobody (`''`) from
  then on (`departure`, boardCommands.js). A load replays it the same way. The pages that look at the board get it as any `newCommand`. When a command of the host's
  puts such a token on a board again (the undo of its deletion), the hub's `erase` of it follows at once, and
  everyone gets both. So no undo or redo brings it back, and a player who joins again starts with no token on any scene.
- **A token on every scene (4.7a, M16).** A player seat is asked for its token (`wantsToken`, seats.js) when it has no token on the board
  and has not placed one on this showing of the scene: the hub counts the showings (`scene`, one more at every `sceneShow`, `sceneAdd` and
  `sceneLoaded`) and keeps on each seat the one it last placed its token on (`tokenScene`, stored with the seats), set when a token the
  seat adds is accepted. The join payload says `tokenWanted: true`, at every join and reconnect until a token is placed, and
  `sceneChanged` and `sceneLoaded` tell the seats seated then. The page then places the token itself once its canvas has caught up and there
  is something on the board, with the same placement as Player token (`TokenController.placeOnScene`): from the top left of the map's
  squares, or of the board's contents where it has no map, at the first spot, in rows from its upper left, that no other token stands on. Its picture is the person's chosen or configured token,
  else the core's neutral token. The host moves or removes it as any token; a removed one is not asked for again on that showing. An empty
  board has no tokens: they come with the first thing the host puts on it. A scene shown again has the tokens that stood on it.
- A compaction never forgets or changes an entry (not for an erased element, not for a player who
  left): the ids stay taken, so nobody can address a snapshot element they do not own. Ids in a
  snapshot the hub had no entry for are recorded as the host's and live. The snapshot has no
  owner of its own and holds the host's view of the canvas; a player's token is in it like any
  other element.

**Shape rules for non-hosts.** The reducer must reject anything js-draw would choke on, because
every client replays the log:
- The whole command's JSON is at most 1,000,000 characters and reduces to at least one effect.
- `add-element`: `elemData.name` is `image-component`; `elemData.id` a string of at most 128
  chars; `elemData.zIndex` a finite number with absolute value at most 1e9; `elemData.data` a
  plain object whose `src` is `file:<id>`, a file of the table's files (see Pictures below; a data URL is refused with a clear error), whose `width` and `height`
  are finite and greater than 0, and whose `transform` is an array of 9 finite numbers.
- `transform-element`: `transfm` an array of 9 finite numbers; z-index fields finite, absolute
  value at most 1e9.
- `selection-tool-transform`: `elems` has exactly one id; `transform` an array of 9 finite
  numbers; `deltaZIndex` finite, absolute value at most 1e9; `selectionCenter` absent or null (js-draw reads
  both as absent; older js-draw did not write it) or an array of at most 3 finite numbers (js-draw 1.33 writes `[x, y, 0]` and throws
  on anything that is not an array of numbers).
- `elemData.loadSaveData` (on add and erase): absent, or a plain object whose JSON is at most 256
  characters. js-draw ignores it, so it must not become a way to carry bulk data.
- `union`: 1 to 8 inner commands; `applyChunkSize` absent or a positive integer (js-draw loops
  forever on 0); `description` absent or a string of at most 200 chars.
- Confirm each of these against js-draw's own deserializers in `node_modules/js-draw/dist/mjs`
  and tighten if js-draw needs more than is listed here.

Walk the effects with a working copy of the player's `tokenComponentId`:
- `add`: allowed only if it adds exactly one id, its kind is `image-component`, the working
  token id is `null`, and the id is either unknown to the session or owned by this player and not
  live (the undo of their own delete). The working token id becomes that id.
- `erase`: allowed only if it removes exactly the working token id. The working token id becomes
  `null`.
- `transform`: allowed only if every id equals the working token id.

All effects allowed: accept the command and store the working token id on the player record.
Otherwise refuse with `{ ok: false, error }` and change nothing. Guard against deep nesting (cap
recursion depth at 8, refuse beyond).

### 4.7 Dice rules

Dice rules belong to a rule set (see [rulesets.md](rulesets.md)): `createPortalServer(io, { ruleSets })`
installs rule sets, a table chooses one (`settings.ruleset`) and a Start pins its name and version. A table with
no rule set, or a rule set with no `dice`, rolls exactly what it is asked and the fields below marked "ruleset
only" are absent. The pinned rule set's optional `dice` is a plain object of pure functions the hub calls:

```
dice = {
  resolve(asked, state, { host }),      // -> { expression, note? }: what to actually roll
  read(result),                         // -> { name, dice, kept, picked, outcome?, description? }
  after(summary, state, { host }),      // -> the player's state after this roll
  label(state)                          // -> text for a pending state, '' when there is none
}
```

- The hub keeps `diceState` on each player record (JSON-safe, opaque to the hub, starts as
  whatever `after` and `label` treat as empty: use `''`). It lives with the seat, so it survives
  a reload or reconnect, is not limited to recent rolls, and cannot race between two sockets of
  one player: each `requestDiceRoll` is handled to completion before the next.
- `requestDiceRoll({ expression: asked, diceTheme })` with dice rules:
  1. validate `asked` with the pattern and caps in 4.3;
  2. `{ expression, note } = resolve(asked, player.diceState, { host })`; validate `expression`
     with the same pattern and caps (a ruleset that returns something invalid is a refusal with
     `error`, never a throw);
  3. roll it;
  4. `summary = read(result)`;
  5. `player.diceState = after(summary, player.diceState, { host })`;
  6. broadcast.
  Every ruleset call is wrapped: a ruleset that throws must not take the hub down; the roll is
  refused with `error`.
- A rule set's `dice` must have the four functions. Anything else is a configuration mistake:
  `createPortalServer` throws at startup rather than silently running with no rules. A ruleset is trusted code that runs inside the hub:
  it is guarded against throwing and bad return values, not against never returning.
- `DiceRoll` gains, ruleset only: `asked` (what was requested), `name`, `dice` (numbers), `kept`
  (number), `picked` (boolean, from `read`), `outcome` and `description` (strings, absent or ''
  when the roll has none), `note`
  (string, '' when none), and `next` (the `label` of the roller's state after this roll, '' when
  none). Stored rolls in `diceRolls` carry the same fields.
- `JoinPayload.player` gains `diceNext`: the `label` of that player's current state.
- A client cannot influence the state except by rolling: whatever expression it sends is passed
  through `resolve`, so a modified client that asks for a plain check while Surreal is pending
  still gets a Surreal roll. What the hub is **not** an authority on: the Dimm City rules let
  abilities make a roll Lucid or Surreal, and the hub cannot know about abilities, so a player
  may ask for Lucid or Surreal themselves, and asking for the opposite of a pending state cancels
  it. The table must therefore be able to see why a roll was what it was: `note` says so
  whenever the roll differs from what was asked.

**The Dimm City dice** (`packages/ruleset-dimm-city/dice.js`, no imports, unit-tested):
- A check is exactly `1d20{success}`, or `2d20{success}` with `{l}` or `{s}`. The kept die is
  read on the ladder: 20 Triumph, 11 to 19 Success, 6 to 10 Hard Choice, 2 to 5 Failure,
  1 Catastrophe, each with the field guide's one-line description (already in the repository;
  keep the wording exactly).
- Lucid (`{l}`) keeps the higher of 2d20; Surreal (`{s}`) the lower.
- After a player's check keeps a natural 20 their state is Lucid; after a natural 1, Surreal;
  after any other check it is empty. Rolls that are not checks neither use nor change the state.
- `resolve` for a player: a standard check is combined with the pending state. Nothing pending:
  roll what was asked. Lucid from either side gives `2d20{success}{l}`; Surreal gives
  `2d20{success}{s}`; one of each cancels to `1d20{success}` with the note
  "Lucid and Surreal cancel". When a pending state turns a plain check into a Lucid or Surreal
  roll, the note is "Lucid carried over" or "Surreal carried over". A Lucid or Surreal roll with
  no note is one the player asked for. Anything that is not one of the three standard checks is
  rolled as asked.
- The host is exempt: `resolve` returns what was asked and `after` leaves the state empty. The
  Dream Master rolls for many characters and uses the Lucid and Surreal options by hand.
- `name` is "1d20", "Lucid" or "Surreal" for a check and the dice part of the expression
  otherwise (never raw `{...}` braces).

The standalone servers (`server.js` and the dev plugin in `vite.config.js`) pass
`ruleSets: [dimmCity]`, and the standalone page asks for it (`ruleSet: 'dimm-city'`).

### 4.8 Fog of war

Fog is session state of its own. It is not canvas content: it is not in the command log, does not
use `postCommand`, sequence numbers or snapshots, and no command from any client can touch it. It
is an ordered list of operations in canvas coordinates; drawing them in order gives the fog:

- `{ op: 'cover' }`: everything is fogged;
- `{ op: 'paint', width, points }`: a brush stroke that adds fog;
- `{ op: 'erase', width, points }`: a brush stroke that removes it.

`width` is a finite number above 0 (canvas units, the brush diameter); `points` is an array of at
most 2,000 `[x, y]` pairs of finite numbers (it may be empty; one point is a tap and a dot, two or
more are a line, so a straight stroke counts). The hub keeps only these fields: an operation with
others is accepted without them. Anything else is refused: not a plain object, another `op`, a
`width` that is not a number or is not above 0, `points` not an array, longer than 2,000, or with an
entry that is not a pair of finite numbers.

- **Who.** `fogAdd(op)`, `fogUndo()` (removes the last operation), `fogClear()` and `fogLoad({ ops })` (the list in place of the
  session's, in one write: opening a scene file) are host-only.
  From a non-host, or a socket that is not in a session, the answer is `{ ok: false, error }` and
  nothing changes or is sent. The host is the seat's host: a host who rejoins (4.5) still controls
  the fog. `fogUndo` on an empty list is refused with an error. `fogClear` on an empty list succeeds.
  Each handler answers through its ack (a missing or non-function ack is tolerated) and never throws.
- **Caps.** At most 1,000 operations, and the sum of the operations' JSON lengths plus one for each
  operation at most 1,000,000 (so the JSON of a full list, with its brackets, is at most 1,000,001 bytes). A `fogAdd` that would pass either is refused with an `error` that
  tells the host to clear the fog; nothing is dropped. A `fogLoad` with an operation that is not one, or a list past either cap,
  is refused whole and the fog stays as it was. Undo and clear give the room back.
- **Broadcast.** An accepted change is sent to the whole room, the sender and the host's other tabs
  included, as `fogChanged({ type: 'add', op })`, `fogChanged({ type: 'undo' })`,
  `fogChanged({ type: 'clear' })` or `fogChanged({ type: 'load', ops })`, before the ack. The sender's own client learns of its change from the
  event. A refused change sends nothing.
- **Join.** `JoinPayload.fog` (`SessionState.fog`) is the whole list, so a late joiner and a reload get
  it, and so does a rejoin, which replaces the list a client held.
- **Limit.** Fog hides things on screen. Every client still receives the whole canvas, so a player who
  opens developer tools can see under the fog. This is stated in the host's fog control and in the README.
- **Rate.** The four events share one bucket per host seat (`limits.fog`, 4): a burst of 2,002, then 100 a
  second. Opening a scene file is one `fogLoad`. `fogAdd` is one event per brush stroke, not per pointer move. Over it:
  `{ ok: false, error, retryAfterMs }`, nothing changes or is sent. A non-host is refused for that reason first
  and uses nothing.

### 4.8.1 Scenes

A table keeps up to 30 boards, its scenes, each `{ id, name, notes }` with what is drawn on it, its fog and the tokens on it. One is on the table, for
everyone (`sceneId`); a new table has the one, "Scene 1". The other names are the host's alone: they tell of what is to come.

- **Who.** The host's `sceneAdd({ name })` makes an empty scene, set aside (a name that is taken gets a number); `sceneOpen({ id })` has the page that
  asks show a scene, and nobody else's; `sceneShow({ id })` puts one on the table; `sceneRename({ id, name })` and `sceneDelete({ id })` do what they
  say. Each scene has notes, which only the host sees: `sceneNotes({ id, notes })` changes them (a string of 0 to 20 000 characters), and a room export carries them. The scene on the table is not deleted. A name is a string of 1 to 60 characters, and no two scenes have the same.
- **Preparing one.** While a page of the host's looks at a scene set aside, its commands, fog and points name that scene: they are checked as the
  table's are, stored in the scene's document and sent to the host's pages that look at it, and to no player. The page has the scene from
  `sceneChanged`, with `onTable` naming the one on the table. Two of the host's pages may look at different scenes; a page that comes back after a lost connection, a reload or a visit to another page opens the one it had (`keepScene`, kept with the seat in the browser). A
  scene deleted meanwhile takes the pages that looked at it back to the table.
- **Showing one.** The board on the table is set aside as a document in its scene (the snapshot's elements, the retained commands, who owns
  each element, the seats' tokens, the fog: `boardOf`, scenes.js), and the other's document is laid out as the session's board under new command
  ids, past every id the table has given, so every page reads it afresh. Each socket in the room gets `sceneChanged({ sessionId, sceneId, fog,
  tokenComponentId, tokenWanted, onTable?, snapshotWanted?, playerTokens? })` (the last three to the host; `playerTokens`, the ids of the players' tokens there, with a scene that is not on the table): the page builds a new editor and catches up with the log as after a join. The token of a
  seat that was removed is on no scene (4.6); on a scene saved before that was so, one stays as a picture nobody owns, until the host deletes it.
- **The list.** `scenesUpdated({ sessionId, scenes, onTable })` goes to the host's sockets after every change of it.
- **Bounds.** The scenes set aside may cost together what one board may (4.4); a change that would pass that is refused, and says to delete a scene.
- **Storage.** The scenes are a part of the table's metadata. A scene is shown in two writes, the list with the scene's own document still in
  it and then its board; a stop between them is put right when the table is read. They are in a table's export and come back with an import. A
  table stored or exported before tables kept scenes has its board as "Scene 1".
- **The record.** At a table that keeps a record (8), each show is a record line `scene.show` `{ scene }`, the scene's id; showing the scene already on the table writes none, and a full record refuses the show.
- **Pictures.** A picture only a deleted scene names goes with it (6).

### 4.9 Chat

- `sendChat({ text })`: the sender must be in a session. `text` must be a string; it is trimmed and
  must then be 1 to 500 characters (UTF-16 code units, as `String.length` counts them). Anything
  else is refused with `error({ message })` to the caller and nothing is stored.
- A message is `{ id, playerId, playerName, text, at }`, with `to` when it is private (4.10). `playerId` and `playerName` come from the
  sender's seat (`socket.data`), never from the payload; every other field of the payload is
  ignored. `id` is a per-session integer, starts at 1 and counts up by 1; `at` is `Date.now()`, or a millisecond after the table's
  last message or roll when that is later, so that no two have the same `at` (a roll's `at` is made the same way): it numbers the
  events feed (4.11).
- The hub does **not** escape `text`. It is stored and relayed exactly as trimmed; the client
  renders it as text.
- The session keeps the most recent 100 messages. The whole room, sender included, gets
  `chatMessage(ChatMessage)`. `JoinPayload.chat` carries the kept messages, oldest first, on every
  join and rejoin, so a late joiner or a reloaded page sees them.
- **Deleting.** `chatDelete({ id })` takes a message out of the feed for everyone who was sent it (`chatDeleted({ id })`): its writer may
  delete their own, the host any the host was sent.
- **Notes.** The hub puts lines in the chat itself, of what a seat did, stored in the same write as the change they tell of. Such a line has
  `note`. `note: 'table'` reads on from the seat's name: who joined ("Ari joined the table."), a handout shown to everyone, a character
  added, renamed or taken away, a player removed. `note: 'sheet'` begins with the character's name: what an action, a correction or a gift
  did to it ("Vex: Took 4 HP of damage. HP 6 (was 10)."), sent with `to` to those who may see the sheet and to who did it, and to
  everyone when all may. Nobody deletes a note. The feed for sites has them as `note` events, with `data.sheet: true` for the second kind (4.11).
- Chat lives on the session record only: it is not a canvas command, is not in the command log
  and takes no part in sequence numbers. It goes when the session does. Rate: one bucket per seat (`limits.chat`, 4):
  a burst of 10, then one every 2 seconds. Counted before the text is checked; over it `error({ message, action: 'sendChat', retryAfterMs })` and nothing is stored.

### 4.9.1 Turn order

The host keeps one at any table: who takes turns, what each rolled for it, and whose turn it is. Their page sends it whole
(`turnsSet({ turns })`), and `turnsChanged({ sessionId, turns })` goes to everybody at the table once it is stored; a seat that joins or comes
back reads it in `JoinPayload.turns`. `order` holds at most 100 names, each with an id of its own, a `roll` (a whole number from -9999 to 9999,
or `null` for none yet) and, for a player or their character, their `seat`. `round` is 0, with `now` the empty string, until the first turn; from
then on `now` is the id of whose turn it is. Anything else is refused, as is a change while the session is paused or over. The hub keeps the order
it is sent: sorting, going round and counting the rounds are the page's (`turns.js`); but a seat that is taken away leaves the order with it, and a
turn of theirs is the next one's (`turnsWithout`). It is stored with the table, is in no record and no export,
and is gone when another session starts.

### 4.10 Items and who sees what

An item is `{ id, type, audience, audiences?, version, data }`: something the host puts on the table (a handout, in the built-in view). `audience` is
`'everyone'`, `'host'` or a list of seat ids. `audiences` (set when the item is put, never changed) limits the
audiences the host may give it: a seat list is allowed when every seat is in it; `'host'` (Hide) is always allowed.
The hub never reads `data`: it must be plain JSON of at most 10 000 characters. A table holds 100 items, and 1000 ids
in all (deleted ones count).

- `itemPut { op, sitting, generation, item: { id, type, audience, audiences?, data } }`, `itemAudience { ..., id, audience, version }`,
  `itemUpdate { ..., id, version, data }`, `itemDelete { ..., id }`. Host only, each with an ack `{ ok: true, id, version }`
  (`{ ok: true, id }` for a delete) or `{ ok: false, error }`. They are stored with the operation id, sitting and generation
  before anyone, the host included, is told, in the session's write order, and refused when the sitting has ended or is
  paused or the generation is not the room's. `itemAudience` and `itemUpdate` must name the item's current `version`; every
  accepted change adds 1. **Hiding wins**: a change of audience to `'host'` applies whatever version it names, so a Show made
  against an older version, arriving late, is stale. A deleted id is remembered for good: nothing later (a Show, an update, a
  put) brings it back.
- **Gifts** are not items (docs/contract-design.md, "Gifts"). The site or the operator puts a sitting's prepared gifts once,
  `PUT /rooms/{room}/sittings/{sitting}/gifts { op, generation, gifts: [{ id, name, data }] }`, private to the host (its session
  state's `gifts`, the event `giftsChanged`, sent to the host's seats when the list is put and after each Give). There each gift
  also has `givenTo`, the participations it was given to, in order, read from the sitting's `gift.give` lines, so the host's
  Gifts panel says "Given to …" after a reload or a restart as before, each by the character's name, else its seat's (one with
  neither, or no longer at the table, is left out); the HTTP view and the export carry the list as it was put. **Give** is `POST /rooms/{room}/sittings/{sitting}/gifts/{gift}/give { op, generation,
  target }` or the host's socket command `giftGive { op, sitting, generation, gift, target }`, for the operator, a site and the host:
  the table's rule set's `give` puts the gift on the participation's sheet, recorded as `gift.give`, `target` the receiving
  participation and `data: { gift }`, its actor whoever gave it. An unknown gift or participation is 404, a participation that has
  left or has no sheet 409, and a gift on a paused or ended sitting 409. There is no item gift. Put (`{ item, type, audience }`),
  audience (`{ item, audience, version }`), update (`{ item, version }`) and removal (`item.removed { item }`) of an item are in the
  record, never its `data`.
- **Show**: `targetShow { target }`, from the seat that holds the participation, sends `targetShown { id, basics, values, rev, sheet, by, at }` (the name of the seat that showed it, and when)
  once to every other seat connected then; nothing is stored or recorded.
- An accepted operation is remembered: the same `op` with the same content gets the same answer and changes nothing twice, with
  other content it is refused. A refused operation is not remembered. The table's metadata keeps the digest of every operation of
  the current sitting, and of earlier sittings' until 500 are kept, and the answer only of those the sitting's record does not hold. An operation the record holds is answered from its
  line (`answerOf`, `records.js`: the same function makes its first answer, so it is the same before and after a restart or an
  import; a move's `rev` is the last one the lines before it set): checked by its digest while that is kept, else, for as
  long as its sitting is the room's and its lines are held (until the acknowledgement), by what the line holds of the command
  (`asks`: its type, sitting, generation and the fields the line keeps). What a line never holds (an item's `data`, `audiences` or
  `files`, a participation's copy, basics and audience, the version a Hide named) cannot be compared there. A remembered
  operation of a sitting whose lines are gone is refused (409).
- **One check decides every send**: `itemFor(seat, item)` (`src/lib/server/items.js`, built on `maySee`). The host sees every
  item. A player is sent `{ id, type, data }` of an item only when its audience is `'everyone'` or lists their seat,
  never its audience or its version (a version would count the changes made while the player could not see it); a seat
  outside it gets nothing about the item (not its id, type or a count). The join payload's `items`, a rejoin after a drop or a
  restart, and every change go through it. A change sends `itemChanged(item)` to each seat whose view of the item changed (the
  host's always does), and `itemRemoved({ id })` to a seat that saw it and may not now (narrowed, hidden or deleted); a seat
  whose view is as it was is told nothing. A seat that joins later sees the items as they stand now, not their history.
- Private messages and rolls: `sendChat` and `requestDiceRoll` take an optional `to`, a list of seat ids at this table. The
  message or roll is stored with `to` (the sender added) and sent, and put in the join payload, only to those seats. A private
  message's `id` is an opaque string, so the numeric ids of public messages run without a gap for every seat. Private talk
  takes no room from anyone else: a seat is sent the last 100 messages and 50 rolls it may see, as many as if there were no
  private ones, and the hub keeps exactly what some seat's window holds (`trimFeed`). Unknown seats get
  `error`. The hub option `privateForGuests: false` refuses a private message or roll when the sender or a recipient is a guest
  (a seat with no site user); the default is on.
- The board, fog and the command log stay public: nothing secret may be put there.
- The built-in view calls them handouts (`ItemsPanel`). It draws an item's `data.title` and `data.text` as text, never as HTML, and its picture
  (a file of the table, `picture`) under the title. The host's panel lists the handouts by title and who sees them, each a row that opens to its content with Show to everyone
  (or Hide from everyone), Choose who (one player or several), Edit (one written here) and Delete, and writes one with New handout: a title, a text and a picture. A new one is seen by
  the host alone. A player's list holds the handouts shown to them; one that has just come is marked New, counted on the panel's button
  and told in a toast that opens it, and with none shown yet the button is not there.

### 4.11 The API for sites: rooms, sittings, seats, tickets, participations

A site (a website that runs tables, such as Dimm City's Console) drives the hub with commands, not sockets. Every command is a
function on the object `createPortalServer` returns (`api.rooms`, `api.sittings`, `api.seats`, `api.items`, `api.gifts`, `api.targets`,
`api.values`, `api.sites`) and a route of `hub.handler(request, { base })`, a plain `(Request) => Promise<Response>` for a SvelteKit
`+server` or Node's http (`server.js` mounts it at `/portal-api`). The socket events for Pause, Resume, End, items and
`valuesCorrect` call the same functions: one code path, `api(command, caller, params)`, and one decision, `authorize` (`callers.js`).

**Callers.** `Authorization: Bearer <key>`: the operator key (`dco_...`), a site key (`dcs_...`, issued by the operator with
`POST /sites`, shown once, revocable with `DELETE /sites/{site}`), or a seat ticket; `Seat room:seat:secret` is an invite secret.
A site reaches only the rooms it opened; another site's room answers 404, the same as a room that is not there. On a room a site
opened, `sittings.start` is the site's alone: the host (by socket, by host link or ticket) and the operator are refused 403 (`This
table's sittings are started by the site that runs it.`), because the site stores the ended sitting's export and commits its digest
before the next Start. Resume (`sittings.change` to `active`, the `resumeSitting` event too), like Pause and End, stays with the host and the operator. A
room no site owns (the operator's, or opened in a browser) is started by its host or the operator as before.
`GET /rooms/{room}?view=access` is the same read without `items` and without each participation's `sheet` and `basics`, and with `retiredSeats: [{ id, incarnation }]` (for the site, the operator and a host credential): for each seat id the table has had, the last incarnation that has been taken away, every one before it too, from the seat epochs and the live seats (an empty list when none). A seat removed before anything was registered for it is there, so a site tells a removed seat from one it has not seen yet. Beside it, `hostRemovedSeats: [{ id, incarnation }]` (an empty list when none): for each seat id, the last incarnation the host removed with Remove (`seatDelete`) in this sitting, from the record's `seat.delete` lines whose actor is the host, so it holds through a restart, a Pause and a Resume. A site's or the operator's seat delete is never in it; it may be older than the id's `retiredSeats` entry. Any other `view` is 400.

`GET /rooms/{room}` answers `managed: true` for a room a site opened, which is how the built-in screens know not to offer Start. 401 no credential,
403 not allowed, 404 unknown or not visible, 409 stale version, generation, ended sitting or an operation id reused with other
content, 410 a room id that was deleted, 400 malformed, 413 a body over about 1 MB (a picture 5 MB, a room import what an export can be), read no further, 415 a body that is not
`application/json`, 405 (with `Allow`) a method the address does not take, 429 over a rate limit (with `Retry-After`; requests from one client address
whose credential does not hold, or that name a table with none, share that address's `joinSession` rule, a site's or the operator's
key excepted). No CORS header is sent: the API
answers its own origin only. The operator key is made on first start and kept in `DATA_DIR/admin.json` (mode 0600, set again on
every write); it is never logged. Only a SHA-256 hash of each site key is kept for checking it, plus the secret tickets are signed with
(an HMAC of the key, which does not give the key back: whoever reads it can sign tickets for that site's tables, but cannot call the
API as the site; whoever reads the folder has the operator key anyway, so the folder is the secret).

**Routes.** `GET /portal` (open: `{ portal, version, contract, tableCreation, canCreateTables, tableCreationReason, accounts }`, `accounts` the names of the providers that are on), `POST|GET /sites`, `DELETE /sites/{site}`, `GET /rooms`, `PUT|GET|DELETE /rooms/{room}` (body
`{ name, settings: { invites, privateForGuests, autoEndDays, autoDeleteDays, contract } }`; a room id is 1 to 64 of `A-Za-z0-9_-`; PUT of a free id opens the table), `POST
/rooms/{room}/sittings` (Start), `PATCH /rooms/{room}/sittings/{sitting}` (`state`: `paused`, `active` or `ended`),
`PUT|DELETE /rooms/{room}/seats/{seat}`, `POST .../seats/{seat}/invite`, `PUT|PATCH|DELETE .../items/{item}` (PATCH with `audience`
or with `data`), `PUT .../sittings/{sitting}/gifts`, `POST .../sittings/{sitting}/gifts/{gift}/give`, `PUT|PATCH|DELETE .../targets/{target}` (PATCH takes `audience` and `expect`) and `POST .../targets/{target}/values`
(`values.correct`; the design names no route for it, this one is the Portal's). The close, export, import, records, acknowledgement and
files routes are in the paragraphs below. `GET /rooms` answers each table's `state` (`none`, `active`, `paused`, `ended`, `closed`,
as `GET /rooms/{room}` does; none for a table that cannot be loaded at that moment), so a list needs no read of each table. The operator's list also has every table a browser opened, live or kept in storage, with `owner: null`; a site's has its own tables only. The operator's says of each as well who has a seat (`seats: [{ name, host, connected }]`) and when it was last used (`active`, an ISO time; now while somebody is there).

**Refusal codes.** A refusal a site must tell apart carries `code` beside `error` (the text and the HTTP status are as they were); the
names are the constants of `src/lib/server/codes.js`. The same refusal carries the same code over HTTP, from the function API, in a
socket's ack (the commands the built-in screens send, a board command) and in a socket's `error` event (a public roll, a chat line while
paused). No other refusal has one: a site goes by the status and the text.

| `code` | Status | Meaning |
| --- | --- | --- |
| `record_full` | 409 | The sitting's record does not take this operation: an ordinary one past the ordinary budget, or a reduction past the caps (below). End the sitting. |
| `reserve_missing` | 409 | A paused room's record has no room left, under its caps, for the reductions the table still needs: its import (before any room is made), or the Resume of a table stored before the reserve existed. End and a close are not refused (below). |
| `copy_budget_full` | 413 | The table's sheets and basics would pass 20 MB (a registration or a return). |
| `files_full` | 413 | The table already holds the most files, or the most bytes of them, it may (a file put). |
| `stale_audience_version` | 409 | A change of a participation's audience named a version that is not the current one; the answer carries `audienceVersion`. |
| `stale_generation` | 409 | The command names a sitting that is not the table's current one (an earlier one, or one it never had; the text says "That session has ended."), or a generation of it that is over. |
| `sitting_paused` | 409 | The sitting is paused; a command that needs play is refused. |
| `sitting_ended` | 409 | The command names the table's current sitting, and it has ended. |
| `room_closed` | 409 | The table was closed from outside; nothing but the close again and an acknowledgement is accepted. |

Without a code, for example: an operation id used for different content, a retry of an operation of a sitting that is over, a table id
in use, Pause of a paused sitting and Resume of one that is not paused, a Resume that this Portal's rule sets cannot play, an item's
version that is not the one named, a participation that has left, a table with its most participations, seats or items, a record not
frozen, an export of a sitting that is not frozen, a file still named by something, a file put twice, a second host seat, the host seat
taken away and a full table of seats (all 409), and a request body over its limit (413).

**The record's reserve.** The sitting's record holds at most 5,000 operations and 8,000,000 bytes (the ceiling the export's limits are
computed from), but an ordinary operation is recorded only while the record stays at or under the *ordinary budget*, the cap less a reserve
that the table's present state needs to close what is open: for each present participation one final narrowing and one departure, for
each seat but the host's one removal, for each item one Hide and one removal, in operations and in bytes (each line at the worst it can be:
`REDUCTION_LINE_MAX` in `records.js`, from the field limits `FIELD_MAX`, which the validators and an import hold to). It is worked out from
the table as the operation leaves it, so registering a participation, putting a seat or an item is itself refused (`record_full`) when the
reserve it would need is no longer free. A **reduction** is recorded whenever the caps take it: a `DELETE` of a participation or of a seat;
an item's removal; an audience change of an item to the host alone from another audience (a Hide); and a participation's **final
narrowing**, an audience change from an audience that is not final to one that is: the host alone, or the owner alone (its seat at its own
incarnation; the host always sees too) when the owner was in the audience before. So a reduction never lets anyone in: an audience of
`["bo"]` is narrowed to the host, not to the owner `["ana"]`, which is ordinary, and so is the owner's seat after it came back as a new
incarnation. Every other change, a narrowing to some other list, a change to the audience a participation has, a second narrowing (from
the owner to the host) included, is ordinary. A widening is ordinary, so past the budget each participation and each item is reduced once,
which is what the reserve holds. Each reduction frees at least its own line of what the table still needs, so whatever order the
reductions come in, they all fit. Pause, Resume, End and a close record nothing and work at any size.

**Reductions only, once the record has refused.** When a sitting's record refuses any operation as `record_full`, it is *reductions-only* for
the rest of that sitting: every ordinary operation is refused `record_full` whatever room is freed afterwards (a deleted participation or
item, a seat taken away), so an enable held back by a site (a Share at `expect: 1`, a Show at an item's version 1) can never undo a
restriction the record could not hold. The mark is part of the sitting's record: it is stored with the record before the refusal is
answered, survives a restart, is carried in a paused export (`record.reductionsOnly`) and restored by an import, and only a new sitting
(Start) clears it. No single operation sets it on a record far from its budget: a command's body is at most 20,000 characters and what
a line keeps of a participation's command is small, so an ordinary line is under 70 KB, and an ordinary operation is refused only when less
than that, its own reserve included, or fewer than three operations are left above the reserve. A restriction that changes nothing, a participation's audience set to the final audience it already has (the host
alone, or the owner alone) or an item hidden that is host-only already, cannot be recorded past the ordinary budget either: it is answered as done,
`{ ok, target, audienceVersion }` or `{ ok, id, version }` with the version as it is, with no record line and no change, and with the record
marked reductions-only by that same answer, stored before it is given; its retry gets the same answer. A restriction that does narrow is
recorded as above, advances the version, and its retry is answered from its line. While the record has room for it, a restriction that
changes nothing is an ordinary operation and is recorded as one.

**What is still outstanding.** `outstandingOf` (`records.js`) is what the table still has to reduce: for each present participation its
departure and, unless its audience is final already (the host alone, or the owner alone, the seat at its own incarnation), one
narrowing; for each seat but the host's one removal; for each item its removal and, unless it is host-only already, one Hide, each line at its worst. It is never more than
the reserve an ordinary operation leaves free. A paused import, and a Resume, need that room under the caps (`reserveMissing`), not the
whole reserve: an export of a real Pause with 4,994 lines, one private participation, two seats and two hidden items has six lines left and
needs five, and imports, resumes and takes all five removals. A paused import without it is refused, 409 `reserve_missing`, before the room is
created; the Resume of a stored table without it (written before the reserve existed) is refused 409 `reserve_missing` and the sitting stays
paused; End and a close are never refused for it, and an ended export needs no reserve. A record filled past its ordinary budget before the
reserve existed that is resumed with room for what is outstanding refuses its next ordinary operation, and is reductions-only from then on. At the caps a reduction is refused
`record_full` like anything else and the access stays as it was: a change the record does not hold is never applied, since the record is
the site's whole account of the sitting. The site then Ends the sitting, which ends every ticket of it, or, to stop everything at once (a seat
joined by an invite link too), closes the table (section 4); in the next sitting's record the reserve holds again.

**Events** (`GET /rooms/{room}/events?after=n`, `events.read`; the operator, the owning site and any seat of the table). What was said
and rolled at the table, oldest first, as this caller may see it, by the one rule the socket feed follows: a seat gets the public messages
and rolls and the private ones it is in (as sender or recipient); the operator and a site, who hold no seat, the public ones. A private
message or roll is never served outside its audience. Each event is `{ id, at, type: 'chat'|'roll'|'note', seat, name, data }` (a message's
`data` is `{ text, to? }`, a note's (4.9) the same, with `sheet: true` for one about a character, a roll's its fields without the seat, name, time and dice theme); `id` is its time in milliseconds, unique
at the table (4.9), so the numbers tell a reader nothing about what it was not sent; `after` (a whole number, default 0) gives those
after it. The feed is what the table holds: the last 100 messages and 50 rolls a seat would be sent on joining (4.10). A seat's reads
share its `reads` rate limit. The record's operations stay the record's (operator and site); the feed does not serve them.

**Settings of a table** (design section 8). `invites` (default on; off: ticket only), `privateForGuests` (default the hub option,
on: a private message or roll to or from a guest is refused when off), `contract` (not kept: a whole number, the contract version the
table needs; above the Portal's `CONTRACT`, 2, which `GET /portal` answers, the open, change or import is refused with 409 and nothing is
opened, so nobody joins), `autoEndDays` (default the hub option `autoEndDays`, 30) and
`autoDeleteDays` (default the hub option `autoDeleteDays`, 180 for a table the operator or a browser opened and none for a site's); a number is whole
days from 1 to 3650, `null` is never. `PUT /rooms/{room}` changes them (operator or the owning site) and the answer's `settings`
holds the values in force. `hub.sweep(now?)` (run hourly, unref'd) ends a sitting with no activity for `autoEndDays` and deletes a table
with no change for `autoDeleteDays`, each through the operator's own `sittings.change` and `rooms.delete`, answering `{ ended, deleted }`
(the rooms). A table's activity (`activeAt`, stored with it) is the last time anything of it was stored: an accepted write, a change of
settings, a message, a roll, a snapshot, and the last seat leaving an API table (stored then, so that a restart does not lose a sitting
played with board strokes and no writes); both sweeps count from it. A table with a seat connected is skipped. A site's table with an
ended sitting whose record is not acknowledged is not deleted (design section 4); a table the operator opened has no site to take
its record and is deleted all the same.

**The built-in screens** (step 5; `src/routes/admin`, `src/routes/settings`, `src/routes/tables`, `src/routes/YourTables.svelte`, `src/routes/manage`). They are the API's first user: every button
is one request to `/portal-api` made by `src/routes/manage/api.js`, the same routes a site calls, decided by the same `authorize`; no
screen holds logic the API lacks, and no route exists for them but the sign-in below.
- **The administrator** signs in with the operator key, using the same endpoint as single-table host links and host invitations. The server issues a 12-hour
  HttpOnly, SameSite=Strict session cookie stored by hash in the data directory. API clients may use the operator key as a bearer credential.
  The home setup optionally recognizes direct localhost requests from the trusted peer set in `PORTAL_LOCAL_ADMIN`. Tunnel requests
  and browsers signed in through a host invitation use their own credentials.
- **Host invitations** are made and revoked by the administrator at `/creators`. A link signs in as a dedicated account and gives that account
  access to its own tables. The link's secret is stored by hash and is returned only at creation. Revocation ends that creator's access
  and disconnects their sockets. The tables stay available to the administrator.
- `POST /session { credential }` signs a host in to a table: their host link's `table:seat:secret` is checked by `identify`
  and answered with a token of 192 random bits (twelve hours, at most 200 at once, the oldest dropped for a new one), kept in
  memory only, since it holds a credential, so it ends with a restart;
  the answer is `{ role: 'host', room }` and a cookie `portal_session_<table>=<token>; HttpOnly; SameSite=Strict;
  Path=<base>` (`Secure` on https or `X-Forwarded-Proto: https`), one for each table, so a browser may manage several at a time. A sign-in ends the one the
  browser had at that table, so no token outlives a sign-in. Sign-ins are limited by client address with the `joinSession` rule (429 with `Retry-After`); the address is the one the
  mount passes (`handler(request, { base, address })`, `mountApi` gives the socket's) read through `limits.address`, and with none no
  limit applies.
  An invalid credential is refused (401). `GET /session` reports the administrator or host session for the management screens, `{ role: 'operator', rooms }` in the operator's own and
  `{ role: 'host', rooms }` otherwise (`rooms`: the tables of its good cookies; 401 if no one); `DELETE /session` ends the browser's administrator and host-link sessions. A request with no `Authorization` header and the cookie of the table it is about is that credential, checked again by `identify` every time, so a
  revoked seat ends it; one that is not a GET or HEAD must carry an `Origin` equal to the request's own origin
  (its host, with https when the request came so or `X-Forwarded-Proto` says https; 403 otherwise, also with no `Origin`), as must the
  sign-in. An `Authorization` header always wins over the cookie.
- `/admin` (operator): the tables, the last used first (name, players, who is there or where it stands, when it was last used, and the site where any has one), found by a table's or a player's name; open a table (`GET /rooms/{id}` first: an id in use is refused at its field, as that `PUT` would change the table that has it; then `PUT /rooms/{id}`), import one (`PUT /rooms/{id}/export` of a
  chosen file). `/admin/sites`: the sites (`POST|GET /sites`, `DELETE /sites/{site}`; a key is shown once, with a button that copies it; the names of those whose key was revoked are folded away under the list). `/admin/tables/<table>` and `/tables/<table>`
  (the host's) share `TableManager`. A browser that keeps the host's seat at a table (as "Your tables" finds it, below) opens and changes the host's page as that seat, with no sign-in: any number of
  tables at a time, after a reload and from a bookmark. Any other comes by the host link, `#<seat>:<secret>` in the address, taken out of it at once. "Open table" is there for a browser that gets to the host's seat by itself; one with
  the host link alone is told that the other link it was given leads there. Start (not on a table a site runs: it says the site starts the next sitting), Pause, Resume and End
  (`sittings.*`; none on a table opened in the browser, which has Delete table); the log (`GET …/events`, the newest first, read again every ten seconds; each line is who and what happened, and apart from it, in quiet type, who did it where that is somebody else, and "Private"; "Show more" goes back in it, and "Save the log" writes all of it to a text file, the oldest first); seats, each with whether its holder is connected and a menu (`PUT`, rename, `DELETE`, a new link by `POST …/invite`,
  which also works before the first Start and between sittings, naming no sitting, so the operator hands a host its link before play;
  on a table no site runs, players are added, renamed, removed and given links while it is paused and between sittings too: the play link is
  `/?mode=join&session=<table>#seat=<seat>&secret=<secret>`, which the Portal page keeps as the seat's credentials and takes out of the address;
  the host seat's also gives the host link; both are shown once, in a dialog, each with a button that copies it); the settings (at a table opened over the API, the operator's only); and, for the operator only, the session's record (its state in words, `Export the
  table` and `Mark as read`), Close and Delete (a table opened in the browser is its host's to delete too). What was done is said in a toast, as at the table; why something was refused stays on the page. What a caller may not do is refused by the API (a host's page does not draw those buttons, and a
  host's cookie gets 403 for them). Close, Delete, Remove a seat, End, Revoke and Turn off (a sign-in provider) open a dialog that names what is acted on and
  has a confirming button with the same name ("Delete Friday Game"); Escape and Cancel change nothing. A menu's item for one of these is in the danger colour, with the mark of `DangerMark.svelte`. The table's
  invite link stands on the page of a table opened in the browser; one opened over the API is joined by each player's own link.
- Without an answer from the Portal none of these pages says anything of it: `Shell.svelte` says that it cannot be reached, and the page asks again until it is (`reach`, `api.js`).
- `/settings`: every setting of the Portal itself (a table's are on its own page, a person's name on `/account`), for its operator: "Playing online", on a
  Portal with tunnels enabled (`PORTAL_TUNNELS`, below), and the sign-in providers (4.12). The pages require an administrator session.
- **The pages' frame.** Every page but the board stands on one centred column (`.page-column` in `page.css`, 68rem): the bar, the title, the panels and the
  footer start and end on its edges; a page that holds one thing (sign-in, a page that is missing, the operator's pages to anyone else) stands in the middle, 34rem wide. In the bar (`Nav.svelte`) stand the Portal's name, which leads to the front page, and at the end Settings for the operator and the signed-in person's name, which leads to `/account`
  ("Sign in" for a guest where a provider is on); the page one is on is marked. A host signed in by their link has Sign out there; a person signs out on `/account`, and the page of a table opened in the browser has none: its host is the seat's holder. A page that is reached from another
  has the way back to it over its title (`Shell.svelte`). `/settings`, `/admin` and `/admin/sites` are one page in three tabs: General, Tables and Sites.
- **"Your tables"** (`YourTables.svelte`) is a visitor's, with no key, and stands on the front page above the form,
  where there are any: the tables this browser holds a seat at, and, for a signed-in person (4.12), their tables on any device, those with somebody at them first, then the last used (`active` in a seat's answer: when anything of the table was last stored, the last seat leaving included). `/tables` leads there. A visitor opens a table with the front page's Create (the socket's `createSession`, rate-limited by address, refused
  when the effective table-creation policy denies their request; the front page uses the same decision as the socket), and the Portal page keeps that seat's credentials to
  rejoin; the list asks `GET /rooms/{table}` as each kept seat (`Authorization: Seat table:seat:secret`) and shows each
  with Open (the Portal page, which rejoins with the kept seat; the first card's is the page's one filled button, and the form's own an outline) and, for its host, Manage (the host's page) and Delete table (`PATCH
  …/sittings/{sitting} { state: 'ended' }` as that seat, which deletes a table opened in the browser, after a dialog that says so); a table the API opened has End session there, stays, ended, and is listed with its
  state. On the card of each table opened in the browser stands when it is deleted if nobody plays at it (`deletes` in the answer: its last change and its `autoDeleteDays`; `null` when it is not).
- The items panel and the rest of play stay the socket screens of the Portal page (`ItemsPanel` and the editor), which already call these
  commands.

**Discipline.** Every write after Start names `op` (an id the caller makes), `sitting` and `generation`. The same `op` with the same
content answers the original answer, also after a restart; with other content it is 409. A write is stored before it is answered.
`PUT /rooms/{room}` and `DELETE /rooms/{room}` take no `op`: a repeated PUT changes the settings to the same values, and a repeated
DELETE answers what the first did; a deleted id is 410 for every PUT, the operator's included, for good. `POST /sites` takes no `op`
and is not idempotent: if its answer is lost, the operator lists the sites, revokes the one whose key never arrived and asks again.
A room opened through the API has a host seat `host` and no sitting; it is kept when a sitting ends and when the host disconnects. Start
(the site's alone, on a room a site opened) begins a sitting with no participations; the items (the table's material) and seats stay, and a deleted item id stays deleted. A room
opened in a browser follows the `tableCreation` policy (env `PORTAL_TABLE_CREATION`), described under Accounts.
An API room's files are stored under a hash of its id, so no id a site chooses can name another room's files. Rooms opened through
the API are not counted in the `sessions` limit and get no default `autoDeleteDays`: there is no bound on how many a site opens
other than the operator revoking its key and deleting its rooms; each room is bounded (seats, items, participations, sizes).

**Seats and tickets.** A seat has an incarnation; deleting a seat disconnects its sockets at once and ends its tickets; adding it again
makes a new incarnation. Items and participations name seats by incarnation, so what was shown to the old holder is not shown to a
replacement. One host seat. `POST .../invite` makes a fresh secret for a seat and kills the old one; during a sitting it names the sitting
and generation like any write, while paused it is refused on a table a site runs, and between sittings (before the first Start, after an End) it names only its
`op`, so a host can be handed a link before play. **A table no site runs** takes `seats.put`, `seats.delete` and `seats.invite` while play stands still too (`seatFence`, dispatch.js): paused, naming the paused sitting and
generation, and between sittings naming neither. A change while paused is a line of the frozen record, whose header and export are made again with it until the record is marked as read;
one between sittings changes the seats the ended sitting is exported with, and so only the header's export digest. On a table a site runs both stay refused, 409 `sitting_paused`: its site has read that header. The setting `invites: false` makes the room ticket-only. A ticket (`createSeatTicket(claims, siteKey)` in `token.js`) is an HS256 token signed with a secret derived from the site
key, naming site (`iss`), Portal (`aud`), room, sitting, generation, seat, incarnation, person (`sub`), name, `mod` and an expiry
(five minutes by default). `mod` must be true for the host seat and false for any other. It is checked when the socket connects
(`auth: { ticket }`) and for each HTTP request, and refused if the site is revoked, or the room, sitting, generation or seat
incarnation is not the current one. A connected seat follows the name on the ticket. **Who a seat's holder is** is one rule, however the seat was entered: the person the credential names (a ticket's `person`, or the site's user or signed-in person whose own seat it is), else the person the seat's invite secret stands for, else nobody. The invite secret stands for the person a ticket names while that secret is the seat's (stored with the seat as `person` and `personSecret` before the ticket's holder is let in; a failed write lets nobody in and the holder is told to try again). A ticket naming another person under the same secret means the site handed the seat on: the secret then stands for nobody. A new invite (`seats.invite`) replaces the secret, so the new link stands for nobody until a ticket names someone; a socket still in by the old secret stays as it was. So a holder who enters with the seat's invite secret (a link over the socket, or `Seat room:seat:secret`) acts as that person: the record's `actor.person`, a person-bound participation's owner check and what the seat is sent follow it. A seat's `userId` is never a link's person (a seat a site's user had, re-entered by its secret once the hook is gone, is a guest's). A seat nobody is known for stays `person: null`, a seat taken away and added again starts with nobody, an import's seats start with nobody, and the person is in no export, seat list or payload. A site and the operator are staff, never a seat's person. A ticket admits; it is not checked again while
the socket stays, so its expiry does not disconnect anyone. What makes it no longer good does: deleting the seat (`seatRemoved`),
Resume, End (`ticketEnded`: a new generation or no sitting) and revoking the site (`ticketEnded`) disconnect the sockets it let in at
once, and they come back with a fresh ticket. Pause keeps the generation and keeps them. A seat taken away and added again inherits
nothing: not its items, not its participations, not the private messages and rolls to or from the old holder. A seat's reads over
HTTP (`GET /rooms/{room}`) share its `reads` rate limit with its socket; its writes share its command limit.

**Participations (targets).** `PUT /targets/{target}` registers a character at the table once, in one write: `seat`, `incarnation`,
optional `person` (the site's opaque id), `values` (up to 32 numbers; revision 1), `basics` (up to 2000 bytes of JSON, shown to every
seat), `sheet` (`{ type, revision, files, data }`, up to 100000 bytes of JSON, files as ids only, at most 64 of them; the Portal never reads `data`).
A later put on the id with `values`, `sheet`, `basics` or `audience` is 409; one without may move it to a new seat or incarnation, and a
list audience that named the seat it was played from then names the new one in its place (a change of audience: the version moves). `DELETE` marks it
left; the id is not used again in the sitting (a new sitting starts with no participations, and without the files only the ended sitting's participations named: a site puts a returning character's pictures again in each sitting, before it registers the character, and a registration naming a file that is not at the table is 409 with the file's id in the message; see Files). One audience covers the sheet and the
values: the owner and the host by default, changed with `PATCH { audience, expect }` alone. **Audience version**: each participation has
`audienceVersion`, 1 at registration (a `predecessor` return too) and up by one with every accepted change of audience, apart from `rev`
(neither moves the other). The PATCH must name it as `expect` (a whole number, else 400); it is accepted only when `expect` is the current
one, also when the audience asked is the one it has, and answers `{ ok, target, audienceVersion }`; otherwise 409 with the current
`audienceVersion` and nothing changed, told or revealed. So a delayed Show can never undo a later Hide. The registration's answer and a
move's carry it, the operator's, the site's and the host's reads of a participation show it (a player's do not), it is stored with the
participation and in the export (an import without it is 400), and the record's `target.audience` line is `{ audience, audienceVersion }`
(a move's `target.move` carries it too). The record header's `targets` are the design's and do not carry it. Every other seat gets `basics` only, in events, joins,
reconnects, `GET` and refusals; narrowing removes the copy and totals from seats that lose them. **A participation that has left is nothing to any seat, the host's seat included, on every table:** it is not in the join payload, a seat's `GET /rooms/{room}` or a reconnect, and every seat that saw it (the host's too) is sent `targetRemoved` when it is deleted. The hub keeps its sheet (a `predecessor` return, the record, `…/record`, the export and the import are as before), and the site and the operator over the API still read it in `GET /rooms/{room}` (with and without `?view=access`) with its state `left`, audience, version and final values; a host using a seat credential is a seat. Where the participation
names a person, its seat reads it as the owner only when held by that person (a ticket naming them): another person handed the seat
reads the basics, unless the audience is `everyone`. `predecessor` names a left participation of the same sitting and person (not yet followed): the new one takes
its sheet, as play left it, and basics and starts at revision 1 with its final values; it carries no `sheet`, `values` or `basics` of its own.
`values.correct` (`{ op, sitting, generation, target, expect, set }`) is the owner's alone (the seat incarnation, and the person when the
participation names one), checked when it arrives and again in its turn in the table's write order; a seat that may not read the
participation gets 404, as for one that is not there; `expect` is the revision seen, a stale one is 409 with the current `rev` and `values`, an accepted one
moves only the keys in `set` and the revision by one. No command lets a site change values after registration. `withValues` (`targets.js`)
is the one function that changes them: the rule-set actions below.

**The record of a sitting (step 4).** Every accepted write of an API room in a sitting that changes the table (seat, item and
participation changes, actions, corrections; never an item's data, a secret or a file) is one line of the sitting's record
(`records.js`): `{ n, seq, op, generation, at, actor, type, target?, data }`. `n` counts from 1 without a gap through the whole
sitting, across Pauses and Resumes, also on another Portal; `seq` is the room-wide number, which also moves for writes the record
does not hold (files, invites) and not for chat or rolls, so it may skip. A put of a held picture is the line `target.move` of every target
whose basics name it. The lines are kept in a file of their own beside the room (`records/<sitting>.ndjson`, appended through the
storage's `appendRecord` before the meta that counts them is saved; a line past the meta's `count` is ignored when the room is loaded),
never in the meta. A Pause or End freezes the record and its seats: `GET /rooms/{room}/sittings/{sitting}/record` is the
header (`op`, `room`, `sitting`, `generation`, `state`, `at`, `finalSeq`, `count`, `digest`, `export.digest`, `ruleset`, `generations`
with `firstN`/`lastN`, `targets` with `leftN`/`lastN`/`rev`/`values`), `…/record/operations` the lines as NDJSON (`?after=&limit=`: `after` a whole number of 0 or more, `limit` of 1 or more, else 400 `after is a whole number of 0 or more; limit is a whole number of 1 or more.`; neither, every line);
`digest` is SHA-256 over those bytes with the last LF. The Pause and the End answer the receipt `{ op, room, sitting, generation,
state, at, finalSeq, count, digest }`. Only the operator and the owning site read them; another site gets the 404 of a missing room. A
Pause is not acknowledged; `POST …/ack { op, generation, finalSeq, digest }` of an ended sitting answers `{ state: "acknowledged" }` and
drops the lines; the same ack sent again answers the same, also after a close. A public dice roll (`requestDiceRoll` with no `to`) is a record line `dice.roll` `{ expression, result }`; a scene the host shows is `scene.show` `{ scene }`; a private roll never is, and a roll on an ended or closed sitting is refused. A table keeps at most 5000 operations in a sitting, and 8 000 000
bytes of their lines (409 "the record is full: end the sitting" past either); ended sittings not acknowledged are not counted.

**Close.** `PATCH /rooms/{room} { op, state: "closed" }` (any other state is 400) names no generation and works in any state, a Pause
included. It discards the unfinished sitting and its record, ends every socket's seat (a ticket gets nothing afterwards) and answers the
receipt `{ op, room, sitting, generation, state, at, finalSeq, discarded }`; a repeat of the close, under any op id, answers that receipt
again, also after the room was deleted. The room accepts nothing but `ack` and `delete` afterwards, and its id is never opened again.
`GET /rooms/{room}` of a closed room is `{ ok, room, name, state: "closed", receipt }`: no items, participations or seats. A sitting that had ended before the close is kept and is still exported, byte for byte as its header's `export.digest` names it; the discarded one is not.

**Export and import.** `GET /rooms/{room}/export?sitting=` is the frozen sitting's room (`dimm-city-portal-room/1`: seats without
secrets, as they were frozen, participations, items, files as base64, the board, the scenes `{ id, name, notes, board }` (`notes` is optional: absent means none) and for a Pause the record so far). The Portal draws
no pictures, so the board is the last snapshot with the strokes since it (`uptoId`, `elements`, `owners`, `ownersUptoId`, `tokens`,
`commands`) and the fog's operations: a client that joins draws it as it would after a restart. Its SHA-256 is the `export.digest` of the
record's header. Each file is `{ id, type, sha256, data }`, `sha256` as `files.put` answers it, and an import refuses one that is missing or is not its bytes'. Only the sitting that is frozen now is exported (409 while active or after a later Start). `PUT /rooms/{room}/export`
(operator or site, checked before the body is read) opens a room from it, all or nothing (400 names the first
fault: an item or a target naming a file the export lacks, a record line that is not one line, a fog operation that is not one, a board
that does not hold together); an import keeps the scene ids it is given (1 to 128 characters of `A-Z a-z 0-9 _ -`, no two alike); imported seats get new secrets, so tickets of the other Portal are refused. A paused import is resumed by
`PATCH …/sittings/{sitting} { op, generation, state: "active" }` with the export's generation, and gets a new one; the pinned rule set
must be installed at that exact version, else 409 before anyone joins, and the record must have room for what is still outstanding
(409 `reserve_missing`, above). A storage without `appendRecord`, `loadRecord` and `removeRecord`
answers Start and import with 501. One export or import runs at a time, on the whole Portal: an export holds it until its
body has been read to the end or the download is dropped, and for at most ten minutes (`MOVE_HOLD_MS`): a download not
taken by then fails, and the slot is free. Another, while one runs, answers
`503 { ok: false, error: "Another room export or import is under way. Try again in a moment.", retryAfterMs: 1000 }` with
`Retry-After: 1`, before an import's body is read or any table is looked at. A Pause or an End is never held by it.

**A seat taken away leaves its marks.** The hub never rewrites what named a seat when it is taken away: a participation, present or
left, keeps its seat id, its incarnation and its evidence, and an audience (a participation's or an item's) keeps naming the seat at the
incarnation it had (`inc`); a seat put again under the id is a later incarnation (`epochs`), a stranger to both. An export holds them as
they are, and an import takes back what the hub writes and nothing more: a participation is played from a player seat, seated or gone, at an
incarnation its id has reached (the seat's own while it is seated, else the last `epochs` shows), and every seat a list audience names, seated or
gone, comes with the incarnation it had in `inc`, at most the one its id has reached, never the host's. The hub reads a member with no `inc` as
any incarnation, so one with none, one at an incarnation its id has not reached yet, or a seat the table never had would let a later holder of
the id in: each is 400.

**What an export can be, and what an import takes.** Every room this Portal accepted exports to a document its import takes: the
import reads up to `importLimit(maxLogBytes)` bytes (`roomExport.js`), the sum of what each part of an export can be at the limits the
hub holds a table to while it is played, and nothing is refused at Pause, End or a close for size. The limits it sums, each checked
when the table is written: files 50 MB (66.7 MB as base64); the sheets and basics of every participation of the table, left
ones and returns included, 20 000 000 bytes as exported (`MAX_TABLE_COPY_BYTES`: a registration or a return past it is 413 and
changes nothing; a return writes its predecessor's copy again, so it counts again), and the rest of each of 200 participations; 100
items and 1000 item ids; a sitting's record, 5000 lines and 8 000 000 bytes (written twice over at worst inside the export's JSON);
1000 seat ids over the table's life (a new one past it is 409) and 1000 generations of a sitting (a Resume past it is 409: end it);
the fog, 1 MB; and the board, whose elements and commands cost their JSON's UTF-8 bytes against `maxLogBytes`, at most 2.25 times
`maxLogBytes` with its owner entries. With the default `maxLogBytes` (16 MiB) the limit is 115 529 067 bytes, 77 780 331 of them
for everything but the board: a string a Portal reads whole. (The old default, 256 MB, made the limit 681 760 107 bytes, more than the
process can parse as one JSON string, so a full board could be exported and not imported; the bound follows `maxLogBytes`, so a
larger one raises the import limit with it, and the Portal's guarantee holds for the value in use. `tests/server/storage/exportLimit.test.js`
fills a board to the default bound, exports, imports on a second Portal, compares the record's digest and Resumes.) A board stored over
`maxLogBytes` (a table saved under a larger value, or with its pictures as data URLs before pictures were files) loads and plays: its
bound is what it holds plus `maxLogBytes`, a snapshot is wanted at once, and the bound is `maxLogBytes` again once a compaction brings
the board under it. So its host draws, erases the old pictures (an erase carries the element, so one picture larger than
`maxLogBytes` cannot be erased) and compacts. It exports; another Portal takes the export only if it is within that Portal's import
limit. What an operator does with such a table: let the host erase old pictures and compact (put again as files, they cost next to
nothing), or run with a larger `maxLogBytes` until they have, knowing the import limit grows with it (2.25 bytes for each).

**Files.** `PUT|GET|DELETE /rooms/{room}/files/{id}` (`files.js`): PNG, JPEG, GIF or WebP checked by its first bytes, up to 5 MB, 100 a
table and 50 MB in all (413 past either; puts take turns in the table's write order, on a hub without storage too, so parallel
puts never pass a limit); the raw bytes are the body and `op`, `sitting`, `generation` are in the query. The caller is identified and allowed before a byte
of the body is read, and the body is cut at the limit whether a length was sent or not (413). A file is put once: a put of a held id
under another op is 409, and a delete is 409 while an item or a target names it, so what a record names stays the same picture. An item
may name `files` (ids); a participation's copy names them in `sheet.files` and its basics as `file:<id>` values; they must exist before
the put. Each request is checked at that moment: a file is read by a seat that may see at least one item or one *present* participation's copy or
basics naming it (a participation that has left grants no read to any seat, the host's too: its portrait is refused until a present one, a return, or an item names the same file; the site and the operator read any file), or, for a file nothing else names, the board names it (see Pictures). **A sitting's sheet files leave the table with it.** A fresh Start removes every file only the ended sitting's participations named (copy files and basics) and that no item names (`retiredFiles`, `files.js`; one a board stored before the board and the protected files were disjoint names too goes as well, so it never becomes every seat's): gone from the table, its quota released, absent from later exports, its bytes deleted. The Start stores the table without them first, then deletes the bytes (a failure there is logged and never undoes the Start; bytes left by a crash are named by no metadata, so they are not listed or read and the id can be put again). Nothing is retired within a sitting (Pause, Resume, a same-sitting return), and a file an item still names stays, protected by the item. The ended sitting's record (its header and operation lines) holds no file bytes and only the sitting that is frozen now is exported, so nothing recovers from those files after the Start, acknowledged or not. The site, the operator and the host may put and delete; a player seat puts the picture of its token (see Pictures) and never deletes. Files are kept beside the room (`saveFile`, `loadFile`, `removeFile` on the
storage; a custom storage without them answers 501).

**Actions and rule sets** (`rulesets.js`). `createPortalServer(io, { ruleSets: [set] })` installs pure modules
`{ name, version, actions: { name: { who: ['owner'|'host'], roll?(input) → ['1d20'], act({ before, sheet, ref, input, rolls }) → { result } | { error, status } } } }`.
`POST …/targets/{t}/actions { op, sitting, generation, action, ref: { abilityId, revision, actionId }, input }` runs one in
its turn: the Portal rolls the dice, computes `result` and stores one operation `{ action, ref, input, rolls, rev, before, result }`
before it answers. `result` is every tracked value after the action (the Portal checks the names and that each is a finite number, else
500 and nothing changes) and `input` is recorded as it was asked. `rev` moves by one and `before` is the last `result`, so a
Console can replay the chain. A `cost: null` action is used by hand and debits nothing; `cost` is otherwise opaque to the Portal. Start
may pin `ruleset: { name, version }` (409 if not installed); the pin is in the export and the record's header.

### 4.12 Accounts on a standalone Portal

Design: `docs/contract-design.md` section 9a; for the operator, `docs/accounts.md`. Off until the operator turns a provider on; a Portal
with none on is as it was. A site that runs tables brings its own people (tickets, `authenticate`) and never uses this: a hub with
`authenticate` keeps no accounts, and one with no data folder (`storage.directory`, the file storage's folder) cannot keep any.
Code: `src/lib/server/accounts/`.

- **Providers** (`providers.js`): Google (client id and client secret) and itch.io (client id), entered by the operator
  (`GET /accounts/providers`, `PUT|DELETE /accounts/providers/{google|itch}`; the operator alone; `PUT` replaces, a Google secret left out keeps the
  saved one; `DELETE` turns it off and forgets what it issued). Kept in `providers.json` of the data folder, mode 0600, replaced in one step; never read
  from an environment variable; a saved secret is never in an answer (the list says `secretSet`), a log or an error.
- **A person** (`people.js`, `people.json`): an id the Portal made (`u` and 32 hex, never derived from the provider's), the provider, the
  provider's id for the account, a display name (1 to 60 characters; the provider's name at the first sign-in, then the person's own: `PATCH
  /accounts/me { name }`), and the tables they have a seat at. No email address, no token, nobody matched by address or name: a second
  provider's account is a second person.
- **Sign-in** (`service.js`, `oauth.js`, `routes.js`): `GET /accounts/{provider}/start?next=<path>` makes a state and a PKCE verifier (256 random bits
  each), keeps them with `next` in one HttpOnly, SameSite=Lax cookie (`portal_oauth`, 10 minutes, Path `<base>/accounts`: Lax
  because the provider's redirect back is a cross-site navigation) and sends the browser (303) to the provider with the S256 challenge. The cookie is
  not signed: it binds the sign-in to the browser, and nothing in it is trusted beyond that (`next` is checked again when used, the redirect
  address is made again from the request, an expiry more than 10 minutes ahead is refused). The redirect address is `<own origin><base>/accounts/<provider>/callback`,
  the own origin as the operator's sign-in has it (`Host`, and `X-Forwarded-Proto`); a wrong one is refused by the provider, which redirects only to registered addresses.
  `GET /accounts/{provider}/callback` refuses (303 to `/account?signin=failed`) a missing cookie, a flow for another provider or past its time, a
  state that is missing or not the cookie's (compared in constant time), a state already used, a provider that is off by now (also one turned off
  while its answer was awaited) and anything the provider did not confirm; else it trades the code, makes or finds the person, sets the session
  cookie (`portal_person`: HttpOnly, SameSite=Strict, Path `/`, Secure behind TLS, 12 hours, a random token of which only the hash is kept, in
  `signins.json` with kind `person` and the person's id, so a restart keeps it; one that cannot be written is answered 303 to `/account?signin=failed` with no cookie; the session the browser had before is ended) and sends the browser to `next` if it is a path on this Portal
  (no scheme, host, `//` or backslash, also once normalised: `/.//x` is not), else `/`. Both
  addresses are throttled by client address as the operator's sign-in is. Google (`google.js`): the OpenID Connect endpoints with scope `openid
  profile`; who the person is comes from the userinfo endpoint with the access token the token endpoint gave over TLS (the id token is not read,
  so no signature or nonce check is needed), and the token is dropped. itch.io (`itch.js`): the authorization code with PKCE at itch.io's OAuth
  address (scope `profile:me`), the token traded at `api.itch.io/oauth/token` (no client secret), the account's number and display name read from
  `api.itch.io/profile`, and the token revoked at `api.itch.io/oauth/revoke` (one try; its failure changes nothing). A provider's name is cut to 60
  characters. Each provider is one module with `start` and `finish`, which the tests replace (the `accounts: { clients }` option of
  `createPortalServer`).
- **The caller** (`callers.js`): `{ kind: 'person', person }`, from `Authorization: Person <token>` or the cookie. Which cookie stands for a request
  with no `Authorization` is a fixed rule of the handler (`byCookie`, `http.js`), never the request's choice: `/accounts/providers` the screen
  sign-in's, the other `/accounts/...` addresses the person's; elsewhere the screen sign-in where it can be the one meant (the operator's everywhere,
  a host link's at its own table), else the person. A person cookie is never more than the person. A write by cookie must come from the Portal's own
  origin, as the operator's must. `authorize` decides: at a table whose host seat is
  bound to them a person is a host, at one with another seat bound to them a player, anywhere else 404; a table a site runs is never theirs; with no
  table in question they may list their tables (`GET /accounts/rooms`, `GET /rooms` as a person: `{ room, name, state, role }`) and do what is about
  themselves (`account.get`, `.rename`, `.signout`, `.claim`: `GET|PATCH|DELETE /accounts/me`, `POST /accounts/claim`). The hub then runs the command as that seat, so
  nothing else checks a person. The operator's and a site's keys are unchanged, and only the site starts a sitting on its table.
- **What a person gets.** A table opened on the front page by a signed-in person has its host seat bound to them (`userId` of the seat, with the person's id; the
  seat follows their name), and so has a new seat `joinSession` gives them. Coming back to an existing seat by its id and secret binds nothing: a
  person with no seat bound to them at that table sits in it as a guest does. Only `POST /accounts/claim { seats: [{ room, seat, secret }] }` (at
  most 50) binds: each unbound seat whose secret is shown, at a table no site runs that still takes invite links, where the person has no seat yet
  and their list is not full, and nothing else. The screens send it only when the person presses **Keep as <name>** on `/account`, never on sign-in,
  so a login CSRF gives the attacker's account nothing unasked. A bound seat (a `userId` of a person's id's shape, `PERSON_ID`, read from the seat
  alone so an unreadable `people.json` unbinds nothing) is the person's alone: its secret (a link, `Seat room:seat:secret`) gets a guest and another
  person nothing (401 as a credential, `rejoinFailed` at the socket), and the person rejoins from any device with no secret. A person's list holds
  at most `MAX_TABLES` (200): with it full, `createSession`, a new seat from `joinSession` and a claim are refused. The room export holds no person
  and no secret, so an imported table has no bound seat and leaves its people's lists. The socket carries the cookie, so a signed-in person's
  connection is a user as a site's token makes one (`createSession`, `joinSession` and the rejoin of their bound seat work as they do with a hook); a
  connection whose `Origin` is not the `Host` it came to is a guest, and at a site's table a person is a guest. Sign-out ends the session and the
  person's connections.
- **Table creation** is `public`, `signed-in`, `invite` or `disabled`. The standalone server defaults to `invite`. An administrator
  always has browser creation access. Site integrations create via their scoped API credentials. `GET /portal` reports the browser's
  effective decision, including `canCreateTables` and a refusal message, from the same policy the socket uses for `createSession`.
- **Screens.** `/account` (name, sign out, **Keep as <name>** for what the browser holds, the ways to sign in for a guest), the person's name and tables on the front page, the host's page
  `/tables/<table>` for a person who hosts it with no host link, and the providers card on `/settings`. The front page does not ask a signed-in person for a name.

## 5. Client behaviour

### 5.1 Connection and config

- `PortalStore.js` creates no socket at import and does not import `$env`. It exports
  `connectPortal(config)` (called by `Portal.svelte` when it mounts, with its `config` prop) and
  `disconnectPortal()` (called when `Portal.svelte` is destroyed).
- `config` fields the library reads: `hubUrl` (empty or missing means same origin), `hubPath`
  (default `/portal-hub`), `portalId` (session id to join or rejoin, from the URL in the
  standalone app), `mode` (`'join'` opens the form in join mode, anything else is create mode; a `portalId`
  means join mode whatever `mode` says; `connectPortal` sets the `sessionMode` store from the two), `backgroundImageUrl`, `diceOptions` (`[{ label, value }]`, `value` is a dice
  expression; default the common dice, `1d4`, `1d6`, `1d8`, `1d10`, `1d12`, `1d20` and `1d100`), `assetsBase` (see below), `auth` (an object, or a function
  returning an object or a promise of one: merged into the handshake `auth` on every connect and
  reconnect; `sessionId`, `playerId` and `secret` are the hub's and a site's values under them are never
  sent; when set the session form does not ask for a name). When `auth` is a function that throws or rejects, no
  handshake is sent for that attempt: the client warns "config.auth failed" in the console, closes the transport
  (not the engine, which would wait for an upgrade under way), sets the connection to `offline` ("Can’t reach the
  Portal. Trying again…") and socket.io-client's own retry schedule repeats the attempt, calling the function
  again each time. The hub's `authenticate` hook is not called, a person in a session stays in it, and when the
  function works again the connection is made without anyone pressing anything and the person is back in the same
  seat, as after a connection that dropped. A Create or Connect pressed meanwhile is sent once connected (only the
  latest). A function that returns, whatever it returns, the object form, and a page without `auth` are unchanged.
  A `connect_error` after which the socket is no longer `active` (the hub's middleware refused, and
  socket.io-client does not retry) is shown as a refusal with the hub's message; any other
  `connect_error` is "Can’t reach the Portal. Trying again…". The refusal line is shown whenever the
  connection is refused, together with any other notice. These and why a person is back (`notice`: `text`, and `bad` for a seat that was taken away
  or a link that leads nowhere, in the warning tone and with the form at "Join a table") are drawn by `FormNotice.svelte`: over the
  form, or at the top of the page round it where that page says so (`noticeOnPage`, the front page). A refusal while in a session returns the page
  to the form (join mode, the session id filled in) and keeps the seat's stored details; it is not
  retried on a timer, the user's next Create or Connect connects again (`config.auth` runs again) and
  a request made while there is no connection is sent only once connected (only the latest; it is
  kept through failed retries and dropped if the connection is refused). While a seat from before the
  refusal is kept, the next connection takes that seat back whatever was asked for, and the user is
  told ("You still have a seat in this session. Leave it to create or join another."); if the hub says
  the seat is gone, the form is reset without a notice and what the user asked for is sent.
- `Portal.svelte` takes `config` and `player` props. If `player` is given it seeds the `player`
  store, so an embedding site passes its user in.
- `assetsBase` (default `''`) is put in front of every asset path the library uses (`/assets/...`,
  `/dice/...`): the icon sprite, the token placeholder, the dice textures and
  sounds. `connectPortal` sets it (`assets.js`: `setAssetsBase`, `assetUrl`). The fonts do not use it: they are the library's (`@dimm-city/ui/fonts.css`, imported by `Portal.svelte` and by the standalone layout), and the bundler serves them from the package; the standalone app's pages
  have those of their first words fetched with them (`src/hooks.server.js`). The sprite is used with
  an SVG `<use>` and so has to be on the page's own origin.
- `Portal.svelte` renders everything the client needs: the session form or the editor, the 3D dice
  roller (bound to the `roller` store) and the toast container. It imports its own stylesheet.
  The editor (`editor/Editor.svelte`, which brings js-draw) and `DiceRoller.svelte` (which brings
  the dice box) are loaded with a dynamic import in `onMount`; the dice roller is mounted for the portal's whole life (one dice box, however many sessions) and sizes its box from its container before each roll; away from a table its layer is hidden and its dice cleared, so nothing of them stands over the form; neither is imported statically, so
  importing the package or rendering `Portal` on the server never touches `window`. Until it has
  mounted, and while a session has no editor loaded yet, `Portal` renders a placeholder (`.portal-loading`, "Opening the table…").
- Toasts: every library file imports `toast` from `toast.js`. Its `push` puts the message in the portal's own
  `ToastQueue` (`toasts`), with the tone from `classes` ('error', 'warning', else a status); `Portal` shows the queue
  with the library's `ToastRegion`, a popover in the top layer at the foot of the window on a page, and at a table at the top, under the table's bar and what is said on the board (the editor measures where that ends and sets `--portal-toast-top`), two at a time with the rest waiting in the queue, so host chrome
  cannot cover it and a host's own toasts never show in it. A message is shown as text. A toast's words let a press
  through to the board under them (the library's `ToastRegion` does it); only its buttons take presses. An error toast belongs to the
  screen it was shown on: going from the form to the table, or back, dismisses the error toasts (`clearErrors`).
- Styles: the library's stylesheet (`styles.css`, `theme.css`, `editor/Editor.css`)
  applies only inside `.portal-container` (custom properties on it, the reset and element rules
  under `:where(.portal-container)`). `.portal-container` paints its own background
  (`--dc-surface-page`), except one inside another, which is transparent (so a host's wrapper carrying the class is painted once), and sets its text colour, font and line height. Page-level rules (`html`,
  `body`) are in `src/routes/page.css`; `src/app.html` gives `<body>` the class `portal-container` so the
  standalone page gets the theme. The dice container's element id is unique per page.
  The dice layer is drawn above the canvas while there are dice on it (and hidden otherwise) but takes no pointer
  input at any time: a stroke started while dice roll reaches the canvas under them.
- Theme variables: the muted text colour is `--dc-text-muted` in both themes (light `#5a5a5a`, dark
  `#c4c0c0`); there is no other name for it, and every use reads that one.
  Nothing the library draws needs a stylesheet from the page. The player list and the questions are the library's `Dialog`, which plays its own entrance and exit.
- Layout rules that hold at phone widths. A player's name is up to 60 characters and may have no space: it
  wraps (`overflow-wrap`) in the roll message, the player list, the recent rolls and the chat panel, so none of them is wider than
  its box or the window at 375 px. The create and join form is a library `Card` with `Field`s and a `Button`, no wider than the window
  at 320 px in either mode. Headings are the library's roles (title, heading, subheading) and break a word that does not fit (`overflow-wrap: anywhere`).
- The module state is a singleton: one `Portal` per page.
- Socket `auth` is a function, so each (re)connect sends the current credentials.
- Credentials live in `localStorage` under `dc-portal:<sessionId>` as `{ playerId, secret }`.
  Saved on `sessionCreated` and `sessionJoined`. Removed on leave, `sessionEnded`, `rejoinFailed`.
  Before a session is active, the credentials used are those stored for `config.portalId`.

### 5.2 Session state

- Server-assigned fields (`id`, `name`, `host`, `tokenComponentId`) are **merged into** the local
  `player` object. Local profile fields (`token`, `characters`, dice themes) must survive joining.
- Every element a page adds has a whole-number z-index in that page's own class (z = `zSlot` mod `zSlots`): after each command it
  reads or makes, the page moves js-draw's counter up to the next number of its class. So two pages that add elements at the same
  moment never give them one z-index, and every page, a late joiner's and a snapshot's included, stacks them in the same order.
  Elements a board already holds keep the z-index they were stored with. More than 2048 pages at one table (beyond the hub's
  default limit of connections) share classes.
- Known limit: two players who drag overlapping elements at the same instant may give them the same z-index, and then their
  pages may stack the two differently. js-draw computes a drag's z-index itself, as one above what the selection
  overlaps, so a page's class does not apply to it.
- `host` and `players` stores come from the payload and are replaced on `playersUpdated`. The roster is how a client learns *other* players' token ids; its own comes only from the join payload and `postCommand` acks.
- `rejoinFailed`: clear credentials, return to the form, tell the user the session is gone. A page that opened
  an invitation (`?mode=join&session=ID`) and has no session yet is told "Your saved seat in this portal is no
  longer valid. You can join again." and stays in join mode, because the session exists and only the seat is
  wrong; when the payload says `gone: true` (no such session) it takes the other branch instead: the form in
  create mode with "You are no longer in that session; it may have ended. Create a new portal or join another one."
  (the invitation would only be answered "No table has that ID."). A page that had left or asked for something is not told either.
- `sessionEnded`: clear credentials, return to the form; non-hosts are told the Dream Master ended
  it.
- Socket `disconnect` while in a session: tell the user the connection dropped and that it is
  reconnecting, and `connectionStatus` is `offline` until the connection is back. Successful rejoin:
  tell them they are back.
- Page reload on `/?session=<id>` with stored credentials puts the user straight back in their
  seat (host stays host) with the canvas restored. No form.
- The standalone route keeps the URL in step: in a session the address bar shows
  `?mode=join&session=<id>`; after leaving or ending it shows the bare path. This lives in
  `src/routes`, not in the library.

### 5.3 Command sync

- **Seat and restarts.** The join payload carries no `secret` on a rejoin, so the page keeps the secret it
  joined with (this page's seat, or the stored credentials the handshake used) and goes on sending it.
  With the site's `authenticate` hook there is none to keep and the seat has an empty secret. The page
  remembers the payload's `epoch`; a rejoin of the same session with a live editor and another `epoch` means the
  hub restarted (or unloaded the session and loaded it again): the editor is rebuilt from the hub in the user's current view, with
  the warning "The Portal restarted. Check that your last change is there.",
  instead of catching up with the old watermark. Credentials are saved from every join and rejoin payload
  that carries a seat (with `authenticate` too). A page that is in the session when its rejoin gets `rejoinUnavailable`
  shows itself offline and rejoins every 2 s (one retry pending at a time) until the hub can load the session,
  then is rebuilt and told; a page only rejoining from stored credentials (a reload) shows the form as it
  does when the rejoin is refused, with the message once, and keeps the credentials. While the hub has not
  answered a rejoin the page is offline (chat and dice as offline); Leave pressed then shows the form at once
  and is told to the hub, End Session is held until the page is back in.

- `clientId`: a random string regenerated every time a fresh editor instance starts syncing. It
  identifies "commands this editor instance already applied locally".
- `postSerializedCommand(data)` returns a Promise of the hub's ack object, passed through
  unchanged including fields the store does not use (`{ ok, id?, error?, resync?, tokenComponentId? }`).
  If `JSON.stringify(data).length > limits.maxCommandBytes` it resolves `{ ok: false, error }`
  **without sending**. Otherwise it hands the command to the outbox (below), which emits
  `postCommand({ data, clientId, seq, sitting, generation }, ack)` (the sitting and generation the store
  had when the command was made, `commandFence()`) and resolves with the ack. It resolves
  `{ ok: false, dropped: true }` for a command dropped by `reset`.
- `lastCommandId` is a watermark: every command with an id at or below it is already reflected in
  this editor. It advances **only** when a command from the server's feed is processed, in id
  order: a live `newCommand`, or an entry of a fetched batch (applied, or skipped as this
  instance's own). **An ack for our own `postCommand` must not advance it** (after a reconnect,
  buffered own commands are acked with higher ids before the missed commands of others arrive),
  with one exception: an accepted command of this editor instance (the client id it was sent with
  is still the current one) whose id is exactly `lastCommandId + 1` moves it to that id, because
  no command of anybody else lies between. Without this, a snapshot that ends with this editor's own
  command would leave the watermark below it, and the next short reconnect would be told to start
  over.
- `beginCommandSync()`: called once per editor instance right after the editor exists. New
  `clientId`, `lastCommandId = 0`, fetch `commandsSince(0)`, apply everything. If the answer
  carries `snapshot: { uptoId }`, the fresh editor first reads the snapshot with `snapshotPage`,
  page by page, and adds each element (`add-element`, applied locally and never posted), then
  continues from `uptoId`. `canvasCurrent` stays false until the snapshot and the commands after
  it are in. If `uptoId` changes between two pages (a newer snapshot replaced it), the load starts
  over with an editor rebuild.
- A live editor whose watermark is below a snapshot (it was away during a compaction: the
  catch-up after a reconnect gets `snapshot`) cannot be fixed by applying commands. The editor is
  rebuilt (a new instance and client id, as for `resync`) and the user gets the toast
  "The board was updated while you were away."
- A fetch is a loop: call `commandsSince(lastCommandId)`, process the page, and repeat while the
  ack says `hasMore`.
- **A refused read.** An answer `{ ok: false, retryAfterMs }` to `commandsSince` or `snapshotPage` (the hub's read
  limit, 4) is neither the end of the log nor a compaction: the client waits `retryAfterMs` (1 second when it is
  missing or not a positive number) and asks for the same page again, as often as it takes, unless
  the catch-up was replaced meanwhile (a new editor, leaving the session).
- Live `newCommand`: if its id is at or below `lastCommandId` ignore it, otherwise apply it and
  set the watermark (the server already excluded the sending socket, so gaps in the live feed are
  this socket's own commands).
- After a reconnect (`sessionJoined` with `rejoined: true` while an editor exists): fetch
  `commandsSince(lastCommandId)`.
- One rule for every fetched batch: walk it in order; skip entries whose `clientId` equals the
  current `clientId` (already applied locally), apply the rest; set the watermark to the last id.
- While a fetch is in flight, incoming `newCommand`s are queued and handled after the batch, so
  nothing is applied twice or out of order.
- Remote commands are applied with `SerializableCommand.deserialize(data, editor).apply(editor)`
  so they stay out of the local undo history.
- **The outbox.** `src/lib/components/commandOutbox.js` (no Svelte, no DOM) numbers this editor
  instance's commands 1, 2, 3 and keeps them in a first-in, first-out queue with **one command in
  flight**: the next goes out only when the previous one is answered. `post(data)` returns a promise
  of the hub's answer. It sends only while the socket is connected and the seat is bound again
  (after a drop, from the rejoin on), so it does not plan on Socket.IO's own offline buffer. That
  buffer can still catch an `emit`: when the heartbeat has expired and the close has not been
  noticed yet, socket.io-client buffers the packet, which goes out at the reconnect after the seat is
  bound again, and the command is still applied once (a repeat of it is recognised). If the
  connection drops with a command in flight (the pending `emitWithAck` rejects), that command stays
  at the head; `resume()` after the rejoin sends it again with the same `seq`, and the hub answers a
  number it already processed with the answer it gave then. So a change is neither lost nor
  applied twice. `reset(clientId)` (a new editor instance, or leaving the session) drops everything
  not yet answered, resolving it `{ ok: false, dropped: true }`, and restarts the counter at 1: the
  hub leaves the sending socket out of the broadcast, so a command still queued from an old
  instance and sent later would never reach the new instance. The one command already in flight is
  fine: the hub handles it before the new instance's `commandsSince(0)` on the same connection.
  After a rejoin with a live editor the client catches up from the watermark, then calls `resume()`.
  Known limits: (1) a client id that has fallen out of the seat's table of 16 and then resends its
  sequence number 1 after a lost answer is applied twice (it takes 16 other client ids on the same
  seat in between); (2) a command that the path to the hub drops every time (for example a proxy
  whose body limit is below the hub's `maxHttpBufferSize`) is resent at every reconnect and holds
  back what is queued behind it. No retry cap is added.
- **Taking a snapshot (host).** While the hub wants one (`snapshotWanted` in the join payload or
  as an event; the store keeps it as a flag), the host's editor checks every 500 ms for a quiet
  moment and then calls `sendSnapshot`. A quiet moment is when all of these hold:
  1. The outbox is empty and every answer has been dealt with (the post's `Promise.all` of the
     editor has settled, no rebuild after a refused command is pending).
  2. No catch-up fetch is in flight and no live command is queued.
  3. No chunked apply (`asyncApplyOrUnapplyCommands`) is running.
  4. No pointer is down and no text input is open (text input: `TextTool.textInputElem`, or a
     removal still pending in it; pointer: js-draw's pointer table is not empty or a tool is
     active). These are js-draw internals read by name, and the editor checks at start that they
     are there; if not it logs an error and never takes a snapshot. A test (`js-draw state`) fails
     when an upgrade moves them.
  5. No scene file is being opened (5.6).
  In one synchronous step the client then serializes the canvas, computes `uptoId =
  max(lastCommandId, the id of its own last accepted command)` and emits `snapshotBegin`, so
  nothing can change in between. It sends the elements in `snapshotPart`s that each fit the command limit (at most 8 MB)
  and ends with `snapshotEnd`. An element too large for one message means no snapshot. On success it raises `lastCommandId` to at least `uptoId` and
  sets the flag from the `wanted` of the `snapshotEnd` answer. The client counts the `snapshotWanted`
  events; an answer's `wanted` is applied only if no event has arrived since the upload began. Over HTTP
  long-polling an event can arrive in the same task as an answer, behind it, and the answer's
  continuation then runs after the event's handler: the event is the newer word and must not be undone.
  (An event older than the answer, for example a refusal `wanted: false` after another tab compacted,
  leaves the flag true for one more attempt, which the hub refuses with `wanted: false`.) The hub tells the
  host's other sockets of a still-wanted snapshot by event after a compaction, and the uploader by the
  answer. On a refusal it does not try again for 30 s, and stops for good when the answer
  says `wanted: false` (under the same rule). The snapshot is exactly the canvas at that moment because in a quiet moment the canvas
  equals the commands up to `uptoId`; the hub confirms the part it can see (4.3).
  Known limits: a component the host's js-draw cannot deserialize was never on its canvas and is
  not in the snapshot; backgrounds and commands that are not about components (none are sent by
  this app) are not in a snapshot; a seat whose table of 16 client ids no longer knows the
  uploading instance is refused at every attempt (the editor tries again every 30 s) until one of its
  posts is answered `resync`, which rebuilds the editor under a new client id.
- A text being edited: js-draw takes the text off the canvas while its input is open. Escape on an input that was
  emptied cancels the edit and js-draw puts the text back (on an input that still has text, Escape commits it,
  as js-draw does). When the edit ends with the input empty by any other way
  (focus lost, a click elsewhere) the removal is shared like any command, one microtask after
  a blur so that Escape, which blurs the input first, can cancel it. The canvas is not quiet until it
  has been shared or undone.
- There are no ack timeouts. A large map on a slow uplink took longer than any reasonable timeout
  and was uploaded again and again.
- An answer `{ ok: false, resync: true }` means the hub no longer knows this editor instance. The
  editor is rebuilt (a new instance, a new client id), never fixed by undoing one step.

### 5.4 Session form

- Fields: "Your name" (not when `config.auth` is set); in create mode "Table name" and the rule set, with the button "Create table"; in join mode the invite link (a bare table ID is taken too, and an address that is no invite link is told at the field),
  with the button "Join table". Who came by an invite link is asked only for a name, under the table's name. No password anywhere.
- "Your name" is filled in with the name last given in this browser (`dc-portal-name` in `localStorage`, for a year) and stays free to change; not for a signed-in user, whose name is the account's.
- The host's display name is what they typed as their name (with `config.auth`, the hook's). The portal name is the session name.
- `config.auth` is for a signed-in user. A hook answers guest for a connection with no credential and refuses one that
  fails (see 4.1), so the page is told the hub refused it and keeps its seat. If a hook does answer guest for a page that
  has it, the client does nothing special: the page leaves the session and shows the form in create mode (no name
  field), the session id is no longer in the address and the saved seat is forgotten. Create makes a session as a guest
  under the name the page still holds; the user's seat stays and they return to it by opening the session's link again
  while signed in. A function that throws or rejects is not a guest: nothing is
  sent and the page retries (see 5.3), so a site's function may let a failed request reject and return the empty token
  (which the hook refuses) only for an answer that means "not signed in". A refused page keeps its
  seat's details, and its next Connect calls `config.auth` again: that returns the person to the seat only when
  `config.auth` is a function that now gives a valid token (with an object, after a reload with a valid token the person
  opens the session's link again). A site leaves `config.auth` unset for a guest, and gives a function so each
  connection gets a fresh credential.
- No dev-only prefills inside `src/lib`.

### 5.5 Dice

- The dice tray (`DiceTray.svelte`) is a small box in the board's lower left corner, at any time beside whatever panel is open; its button, in that corner or in the bar, opens it and
  puts it away. It lists `diceOptions` in one row, each a die to press, which requests that expression. The dice are pictures the dice box itself draws, in the look
  this person's dice have (`diePictures.js`). With the common dice it takes how many and a number to add. A plain
  `d100` is thrown as two dice, one of tens and one of ones, and the two show the number that is told (`thrown`, `rolls.js`).
- My dice, in the tray (`DiceLook.svelte`, `diceLooks.js`), is how this person's dice look: one of the ready-made looks, or their own colours and
  finish, and one of three sizes. It is kept in the browser and goes with each roll (`diceTheme`), and every page draws the roll with it
  (`DiceRoller.svelte`). A page takes from a theme it is sent only what is one of these looks, finishes and sizes or a colour, and the Portal's own
  dice for the rest.
- Everyone sees who rolled what, said once per roll over the board (`RollNotes.svelte`), in the toasts' place: the result large, then who rolled what. Section 5.5.1 says how a roll is named
  and what a Dimm City check adds. With Secret roll on (Only the host sees it, in a player's tray), a player's roll goes to the host and themselves, the host's to the host alone (`to`, 4.10).
- The rolls stay as lines of the chat, among its messages in the order they came (`ChatPanel.svelte`, from the store `diceRolls`, seeded from
  `JoinPayload.diceRolls`, max 50). A roll in the join payload whose age (`JoinPayload.now`
  minus its `at`) is under the reveal time (6 seconds) is held back from the list until that time
  has passed, so a tab that reloads while dice are rolling does not show the result before the
  dice have landed for the others. Older rolls are listed at once, and so is a roll the page already
  lists when it rejoins: only rolls the page has not yet listed are held back.
- The Dimm City rules live in their own module (5.5.1).
- A failure in the 3D roller must not stop the note on the board and the chat's line.
- The dice stay on the board for 4 seconds after they have stopped, to be read beside the result. A press anywhere, or Escape, takes
  them off at once, rolling or at rest, and the result is told; the press does its own work too.

### 5.5.1 Dice rules are applied by the hub

The client applies no game rules. It sends what the player asked for and renders what
the hub reports. Section 4.7 defines the hub side. On the client:

- `requestDiceRoll(asked)` sends `{ expression: asked, diceTheme }` and nothing else is decided
  locally. There is no pending-state derivation, no per-player memory and no expression rewriting
  in the client.
- **One roll at a time per participant.** From the moment a participant asks for a roll until
  that roll has been revealed, their own dice buttons are disabled and `requestDiceRoll` sends
  nothing and returns `false` (it returns `true` when it sent). The store exposes this as
  `rollBusy`; the dice control shows "Rolling…" in a `role="status"` element meanwhile. Other
  participants can roll during that time. Each phase (waiting for the hub, waiting for the dice
  to land) is capped at 10 seconds so the buttons can never stick, and a refused roll (`error`)
  releases them. This is the only restriction on rolling: do not add others.
- A roll is rendered from the fields the hub sends (4.7): its `name`, the `dice` thrown, the
  `kept` value, and when present the `outcome`, its `description`, a `note`, and `next`. One
  note on the board per roll, for everyone, and the same sentence in the list: who rolled, the name, any note,
  the dice when more than one was thrown ("a, b, kept X" when `picked` is true, otherwise
  "a + b = X"; the kept value alone for one die), the outcome, the description, then "Next roll is <next>." **only on a roll that has an
  outcome**: a plain roll made while a state is pending must not read as if it caused the state.
  A roll with no outcome shows its dice and total.
- Rolls are told in the order the hub rolled them. Rolls from different participants overlap, and
  each roll is revealed after its own animation (or after 6 seconds if the 3D roller does not
  finish), so a later roll can land first: a roll's note is held until every earlier roll has
  been shown.
- The dice control shows the local player "Your next roll is <label>." (the rulebook's wording;
  the note uses the same word) from the server: the
  `player.diceNext` value in the join payload, then the `next` of their own most recent roll
  (the one the hub made last) once it has been revealed. While a roll of the player's own is held back after a join (5.5), the join
  payload's value is not used (it is what that roll made): the control keeps what it showed before the
  join (nothing after a reload) and takes the roll's `next` when the roll is listed. No per-button hints.
- Rolls are still not sent while offline (the player is told), and the 3D roller still gets the
  hub's result string.
- When no `diceOptions` are configured and the table has no rule set (or one with no dice of its own), the menu offers
  the common dice (`PLAIN_DICE`: d4, d6, d8, d10, d12, d20 and d100) with How many dice (1 to 50, the hub's limit):
  each button names and rolls that many, `3d6`, through `requestDiceRoll`, and a Modifier field ("Added to the total": a whole number from -1000
  to 1000, empty for none) that each button names and rolls with them, `2d6+3`; the roll's sentence adds it
  (`Dana rolled 2d6+3: (4 + 5) + 3 = 12.`). A value that is not one is told at the field and nothing is rolled. A rule set's
  menu has no Modifier: its rolls take none. The standalone route
  configures the Dimm City options (`1d20{success}` labelled `1d20`, plain `2d20`, Lucid
  `2d20{success}{l}`, Surreal `2d20{success}{s}`).

### 5.5.2 Chat

- Messages live in the `chatMessages` store. The join payload (`JoinPayload.chat`) fills it, so
  the history of a late join, a reload or a rejoin is there at once, and `chatMessage` appends to
  it (kept to the last 100). The `chatMessage` listener is registered in `connectPortal` with the
  others, so it exists for the whole connection; the panel adds and removes no socket listener.
  The store is emptied, and the panel closed, whenever the session is forgotten (it ended, the
  user left, the seat was lost).
- Chat is one of the table's panels (5.6), for everyone (`ChatPanel.svelte`).
- While the panel is closed, what someone else wrote or rolled, or a note of what someone else did to a sheet, is counted on the button (99+
  at most), whether it arrives or came in while the connection was down and is in the rejoin payload. The notes of the table (who joined, 4.9) are
  not: each is told in a toast. Opening the panel clears the count; nothing is counted while it is open. The button's accessible name
  is "Chat, N unread" while there are any. The history of a join or reload is not unread.
- While the panel is closed, a message from another player is also announced: the editor's box holds an
  element that is `aria-live="polite"`, not visible and out of the layout, and a message puts
  `New chat message from NAME. N unread.` into it (N is the count the button names; NAME is set as text, never
  markup). Opening the panel (or forgetting the session) empties it. Nothing is announced while the panel is
  open (its list is a `role="log"`), nor for the page's own messages, nor for the history of a join or rejoin.
- The panel shows each message as the sender's name, the time and the text, a private one with who it is for, and each note as one small line. What one person goes on to say to the
  same people within five minutes stands under their name, a private word in the same frame. Three or more changes one person makes on end to one character's sheet are one line but for the last ("Vex Marrow: 5 earlier changes"), which opens them.
  New lines come into view at the end of the list, unless the reader
  has gone back in it: then it stays where they read, and New messages, over the box, takes them to the end. The
  text is rendered as text (Svelte's escaping, which the hub does not duplicate), never as HTML; the `http` and `https` addresses in it are links that
  open in a new tab (`links.js`). A message the seat may delete (4.9) has a button for it, which asks first.
- To (everyone, or one person) stands over the box, and stays as it was set until it is changed or that person goes.
- The text box is named "Message" and says in itself who reads it ("Message to everyone"), allows 500 characters (it says how many are left from 100 down), and Enter or the Send
  button sends; Shift and Enter goes to the next line, and the box grows with what is written, up to five lines. After sending, the box is empty and keeps the focus. Opening the panel focuses the
  box; Escape or the close button closes it and the focus goes back to the button that opened it (on a phone, the tab).
  The panel is outside the editor's keyboard handling, so typing in it triggers no canvas shortcut.
- While the connection is down (`connectionStatus` is not `connected`) the box and the Send
  button are disabled; the notice on the board says "You are offline. Reconnecting…". Nothing is queued. A message the hub refuses
  comes back to the box with the reason under it.

### 5.6 Editor

- No editor instance outlives its session. Leave, end, or `rejoinFailed` then create or join again
  must give a working canvas and bar without a page reload.
- **The bar** (`BoardBar.svelte`). From 48rem wide and 34rem high (`free`, `Portal.svelte`) the map has the whole window and everything else floats over it: the scene under the table's
  name at the upper left (a player has the table's name alone there), under it the host's tools one under another, or a player's Point and measure and Player token, the dice in the lower left corner, and the panels' buttons with the Table menu at the
  upper right. In a smaller window the same stand in a bar over the board, in one line where the portal is more than 61.5em wide. Icons alone, each with its
  name as a tooltip on hover and on keyboard focus, until it is pressed, and to a screen reader; the scene has words. js-draw's own toolbar and menus are not used: the editor makes none, and `tools.js` works its tools. The pen's arrow has a head of its own (`arrow.js`).
- **Tools (host).** Select, Pan, Pen, Eraser, Text, Fog of war and Point and measure are chosen, in groups with a line between them, the one in hand marked in magenta as every open panel is; Add a token and Add a picture
  do their work at once. Undo and Redo stand with the view's buttons at the board's lower right (`Steps.svelte`). The options of the tool in hand stand in one row at the board's upper edge, from 80rem wide between the scene and the panels' buttons (`ToolOptions.svelte`), each one press, none hidden in a menu: the pen's shape, width and
  colour, the eraser's width (it takes drawings and texts; a picture or a token is deleted by selecting it), the text's size and colour (Enter goes to its next line; a press elsewhere on the board, or Escape, ends the text and does no more, and it stays where it was written: `textBox.js`), the fog's (below), and for what is selected its colour, a token's name and Change picture, Duplicate, Bring to front, Send to back, Delete, and Use as the
  map for one picture on a scene that has no map. A tool with no options has no row. The rows that are asked for (a new token, a player's own token, the map and its squares) close with their cross, or with Escape wherever the keyboard is. Opening one for a token puts the tool in hand down. Escape lets go of what is selected, and with nothing selected puts any other tool down for Select (Pan, for a player). The number keys 1 to 7 choose the tools in the bar's order (`TOOLS`, `tools.js`), and a tool's tooltip has its key. The arrows move what is selected, or the view; js-draw's other keys on plain letters and signs, which turn the view and bend what is selected, are off for everybody (`KEYS`, `Editor.js`). The numbers, Escape, Delete, Undo and Redo work too
  while the focus is on nothing or on a button or a panel, but not in a field, a menu or a dialog. A thing is picked up
  where it is pressed (`PickTool.js`).
- **The pointer** (`pointer.js`) says which tool is in hand: a hand for Pan, closed while it holds the board; a text cursor for Text; a cross for the pen, pointing and the box round a map's squares; with Select an arrow, over a thing that can be
  moved the move cursor, and on the frame's handles those for sizing and turning (that one stands over the frame, so that a small token is seen whole). The frame, its handles and the box that is dragged round things are in the accent with an edge in the page's colour, so that they are seen on any map. The eraser and the fog brush have an outline round the cross as large as what they take at the present zoom, square for the eraser, as js-draw's is, and round for the brush; a finger has none. While play stands still only the hand is left.
- **Pointing and measuring** (`PointTool.js`, `PointOverlay.js`). With the tool in hand, a press points at a place and a drag measures from the middle of one square of
  the map to the middle of another, straight, in squares; on a board with no map the squares are the grid's, and on a map with none a line has no number. While the
  pointer is down only this page shows it; when it is lifted it is shown here and, with the name of who did it, on every other page at the scene for four seconds
  (`point`, 4.3). It is drawn over the board and its fog and is no part of the drawing. A place outside a page's view is marked at the view's edge with an arrow towards it. A player's
  button puts the tool down again; meanwhile a drag does not move their view, but two fingers and the wheel do.
- **The map** (`map.js`, `squares.js`). One picture of a scene is its map: it lies under everything, and is not selected or moved until the host presses Resize. While it is taken up the view leaves room round it for the frame's handles. A press on it with the Select tool, or Map and squares in the Scenes menu, opens its options: Change picture, and Use as the map on a picture that is selected, put another in its place with its width and its squares. The host says how many
  squares it is across and whether everyone sees them drawn (`Grid.js`); a token then fills whole squares, one, two or more across, and stands on them, also when it is moved with the pointer or an arrow key, copied or pasted. While the host
  drags its corner it goes from one whole size to the next; one that has another size (from an older table, or from a scene with no squares) takes the nearest when it is next moved. With no squares any size and place is free. What the map is
  goes with its element (its label), so everyone's page and a scene file have it. On a map with a border the host presses Skip border and drags a box round the
  squares (`BoxTool.js`): the map keeps that part of itself, and its squares start there; Keep border has them all over the map again. While the map's options are open, or the box is in hand, the squares are drawn on the host's own page, as many as are typed there: in whole lines when the table sees them, dashed when only the host does. Show squares is there from the start, off until there is a number, so that nothing in the row moves as one is typed.
- **Scenes (host)** (4.8.1; `ScenePicker.svelte`). The button at the bar's start names the scene the page shows and opens the list of them, which says which one is on the table: a press on another
  opens it for the host alone, and each can be renamed or, but for the one on the table, deleted (asked first). While the host's page shows one that is not on the table, a notice on the board says so, with Show to
  players and Back, to the one on the table. Under the list are New scene, which makes an empty one, opens it and asks for its name at once, and what is done with the one the page shows: Map and squares (Add a map while it has no picture; with a picture and no map, its options offer the largest picture as the map), its background colour, Open a
  scene file and Save this scene to a file. A colour shows on the host's own page as it is picked, and is everyone's, as one step to undo, once the picker or the list closes.
  A picture dropped on the board is added to it.
- **An empty scene** says so to the host in the middle of the board, with the ways to start: Add a map, Open a scene file and, while nobody has joined, Invite players. With something to draw with in hand the board is clear. A player
  is told that the host has put nothing on it yet.
- **Undo** (`keptHistory.js`). The host's last 50 steps on a scene can be undone after they opened another scene and came back, or reloaded the page: they are written to the
  browser's session storage when the board is left and handed to the next editor of that scene, which reads each one as it is undone. What an undo takes off the board is not selected any more. A canvas that had to be rebuilt (5.3) starts with none.
- **Turn order** (`TurnOrder.svelte`, `TurnNote.svelte`; 4.9.1). The host starts one in the Players panel, with every player's characters, or the player who has none, in it; writes what each rolled, which puts the highest
  first once the host has left the list; adds anyone else by name (that of somebody at the table, or of their character, is that seat's turn); and can take one out, make it their turn, or end the order (asked first). While there is one it stands first in the panel, over who is at the table. The board says to everybody which round it is, whose turn and who is next ("Your turn" to the player whose it is, on a plate in the colour of what is current), and has the host's First turn and Next turn. What the table says there (this, a scene that only the host sees, a paused table) has one place, whatever tool is in hand: for the host the line over the options where the map has the whole window, so that Next turn stays where it is as those come and go and names of any length follow each other, else the end of the options' line, or the line over them where
  the board is too narrow for both; for a player the middle; on a phone a line from edge to edge. A board that is seen whole stays so as they come and go.
- **The Table menu** (`TableMenu.svelte`). The host's has Manage table, Pause table, Leave table and, at a table opened in the browser, Delete table (asks, then `endSession()`), at an API table End session (asks); a
  player's has Leave table. Leaving asks nothing: the seat is kept. Manage table is
  there where the page's site serves the Portal's host page (`hostPage` in the config, a function from a table's
  id to its address; the standalone app passes `/tables/<table>`'s): it opens that address in the same tab
  with `#<seat>:<secret>` (`hostPageLink`), so the host's own seat signs that page in, and "Go to the table" there leads back.
- **Panels** (`SidePanel.svelte`, `PanelTabs.svelte`). Handouts (with the Gifts under them; a player's only while something is shown to them), Characters (where the rule set has a view of
  them and the table was opened in the browser or has any), Chat and Players (the seats, Invite players, the lock and the turn order; for the host each seat's menu). One is open at a time, over the map at its right, beside the board in a low window, and on a phone under it, and the board makes room
  for it; its button closes it again, as do Escape and its close button, and the keyboard goes back to that button. On a phone the dice and a panel are not open together either. The options on the board are put away there while a panel is open, and what is asked for on the board closes the panel; everywhere else a panel stays open whatever tool is taken up. A panel that is not open keeps what was typed in it. A handout the host shows a player opens Handouts when no
  other panel is open; else it is counted on the button and a toast has Open, until Handouts is opened. It is marked New until the player leaves the panel. A press on a handout's picture shows it in the whole window (`LargePicture.svelte`): the wheel, two fingers, + and - zoom it, a drag and the arrows move it, a press on it shows it at its own size and all of it again, and its cross, Escape or a press beside it closes it.
- **Questions.** The yes-or-no questions (clear the fog, delete the table, a scene, a handout or a message, remove a player or an entry of a sheet, end the turn order) are asked
  in the library's `ConfirmDialog` (rendered once by `Portal.svelte`, driven by `confirm.js`), never with
  `window.confirm`. Its title is the question ("Delete handout?"), its message what follows from a yes (a player who is removed: which characters are deleted with them), and its two buttons are Cancel and the yes by its name
  (Delete handout). Yes is the last button only, in the danger colour unless it can be undone; the first button (Cancel, the quiet outline with the back mark), Escape, a
  click on the backdrop and the close button ("Close") are no. Focus is on Cancel when it opens (the library's ConfirmDialog) and returns to where it
  was when it closes. One question is shown at a time; later ones wait and are shown in the order asked. When the page leaves
  the session, the session ends or the editor is destroyed, the open and waiting questions close and answer no. Yes is
  checked again when given: the fog is cleared and the table deleted only if the page is still in the session the
  question was asked in.
- **A player who was removed.** Their token goes with their seat, from every scene (4.6). A player who leaves keeps
  their seat, and the token stays for them.
- **The view** (`view.js`). Three buttons at the board's lower right, for every seat: Zoom in, Zoom out and Fit to window, which draws the board's contents (every shared
  element, tokens too) in the middle of the window and as large as it takes them, up to twice their size, clear of what stands over the board: at the top room for one row of options or one notice (3.25rem) is always kept, more
  where more is there at that moment, with 8px under it, and the contents lie beside or above the buttons at the lower right and the dice tray. Where the map has the whole window they may go on under those buttons, and with up to a quarter of them under the tray, so that opening it moves nothing. W and S zoom too, as far as the buttons do, and so does the wheel, at the pointer, wherever the focus is (with Ctrl as well, which is how a browser tells of a pinch on a touchpad); with Shift it moves the view left and right, with Alt up and down, and with the host's Pan tool in hand it scrolls. A drag with the right or the middle button moves the view whatever tool is in hand (`view.js`). The board's contents are not made smaller than 120px that way, nor a unit of the board larger than 12px. Two fingers turn the view as well, once they have turned by more than some 30 degrees: a pinch is never quite straight. A tool's row that comes or goes later moves nothing. Only this seat's view moves and nothing is sent. A seat's
  view is brought to the board's contents once its canvas has caught up with the hub (a rebuild keeps the view it had) and, where they are not in it already, when
  somebody else puts the first thing on an empty board; the host's is fitted after a scene file has added anything. Where a square of the map (or, with none, the token) would be under 28px that way, a player's first view is instead near
  their own token with a square 44px wide, no further than the board goes. Select my token brings the token into view where it is not or something stands over it, and makes a square 44px wide where it is smaller; else the view stays.
  When the board's room changes (a panel opened, the map's options, a turn order or a scene that is being prepared taking a line of it, the dice tray over its corner, or a phone's whole foot, the window resized) a view that Fit to window made is fitted again. Where that would draw everything under 0.7 of the size it had and under 320px, as
  behind a panel on a phone, it keeps its size and shows the part round the token this seat holds (a player's own, the one the host has selected), or with none the middle, until there is room for the whole again. Any other view
  keeps what was in the middle, and that token in view, also when a notice or the dice tray comes over it; when the room is as it was, so is the view.
- **Players cannot draw, erase or add text.** Those tools are removed from the player's
  `toolController` (not just hidden), so keyboard shortcuts cannot enable them.
- **Players can select and move only their own token.** Band-selecting several objects must not
  recurse or throw. The player's token is known from `player.tokenComponentId` after a reload
  (`editor.image.lookupElement(id)`), and from local placement otherwise.
- One token per player, placed in the middle of what nothing covers of their view, or on the spot nearest to it where it and its name are clear of the other tokens, the options, the notices and the buttons. The token image is made a disc of 256px with a white ring, as the plain ones are
  (`tokenPicture`): the middle of a wide picture, and of a tall one a part near its top, where a face is. A picture that is cut out already, with see-through corners, keeps its shape and is downscaled so its longest side is at most 256px. The button shows it as it will be; a token that is on a board keeps the picture it has. A player can choose their own image file for the token; the choice is remembered
  in `localStorage`. Without a choice, use `player.token.src` when it is a usable image URL or
  path, else a plain one: a disc in the player's own colour (`colour`, 4.2; `seats.js`) with the first letters of their name (`plainToken`). A player moves their token and does nothing else to it: no key, handle or menu takes it off
  the board, turns it, sizes it or copies it.
- **The host's tokens.** Add a token puts one on the scene, named, with a picture or a plain disc, placed as a player's is, as large as a square of the map or as the other tokens. The next one starts plain again, but a name used before (another Goblin) brings the picture that one had, which the form shows. The host selects, renames,
  duplicates (Goblin, Goblin 2) and deletes them, and moves anybody's. The letters of a plain one follow its name, and Change picture gives any of them another picture where it stands. Copy, cut and paste work on tokens, pictures and drawings alike, on this scene and the table's others, and what is pasted is as large as what was copied. Tokens stay above everything else on the board.
- Two people who drag the same token: the first to put it down moves it, and the other's drag is let go (`giveWay`, `layers.js`), as it is when somebody deletes what is being dragged.
- A seat's token has its seat's name under it, by the roster (the seat whose `tokenComponentId` it is), so tokens of the same
  picture are told apart. The name belongs to the token (an image labelled `Token: …`, `SafeImageComponent.js`), so it moves with it, but it stays level under the picture when that is turned, and under the frame when it is selected. The names are drawn with js-draw's text rendering, over every token, in the library's name type on its panel surface (`.portal-token-label`, Editor.css), 13px high at every zoom and on everybody's screen. A name is cut with an ellipsis after some twenty letters, but for the number of one of several (Go… 2). Tokens side by side share the room between
  them, and one right under another has the name between the two. Where the tokens are smaller than 20px on the screen, or so close that a name would lie over another or over a token's face, it is left out, but never that of the seat's own token or of one that is selected, which are there in full. At the window's edge a name moves in as far as it can and stay under its token.
  A token that fog hides from a player has no name on their screen, and none gives way to it. A name that changes is drawn again; nothing about it is sent or saved.
- When `postSerializedCommand` resolves `{ ok: false }` the local canvas is put back to what
  everyone else sees, the user gets a toast with the reason, and nothing loops. If the refused
  command is still the most recent thing in the local undo history, undo just that command (or
  redo it, when the refused post was an undo) with posting suppressed. Only when that is not
  possible is the editor rebuilt from the hub log. An answer with `resync: true` always takes the
  rebuild, never the one-step undo: the instance's client id is no longer accepted by the hub.
- The player's token id comes from the server: `player.tokenComponentId` is set from the join
  payload and from every `postCommand` ack, never guessed before the hub has answered.
- Remote content can never break rendering: an image that cannot be decoded is skipped, not
  allowed to abort the canvas render.
- The grid (`Grid.js`) is drawn over the map and under the tokens, the drawings and everything else on every client: lines one pixel wide on the screen at any zoom, on
  a map a light one with a dark one along it, so that they are seen on any picture.
- The grid is local chrome: never posted to the hub, never part of an exported scene. The
  canvas draws it right after the map (on a board with no map, after the background); it is not a js-draw component.
- js-draw's own helpers that tell what is on the board in words or by sound (Re-render as text, Enable sound-based exploration) are taken out of the page: they would name what fog hides. Nothing else in the page names it, and a player's selection never holds more than their own token.
- **While the session is paused or has ended** (`playStopped`), what the hub would refuse is switched off on every seat's
  page: the editor is in js-draw's read-only mode (the tools that change the board, Undo, the scenes but for Save this scene to a file, the token and the dice are
  off; the view still moves, and commands on their way still arrive), the chat can be read and not written to, and what changes something in
  the Handouts, Gifts and Characters panels is disabled (`WhilePlaying.svelte`), while they still open, close and show a picture large. One notice under the bar says why, and offers the host Resume (after an End, the table's page where no site runs the table). A message the hub refuses because the Pause was on its way comes back to the box.
- **Ink on a light and a dark board** (`ink.js`). The board is light or dark as each person's device asks, and ink keeps
  the colour it was made in. Ink with less than 3:1 contrast with the board it is drawn on (a background colour the host chose
  included) is drawn lighter or darker on that screen, by no more than it takes; see-through ink stays as see-through. The
  drawing itself is never changed: what is posted, stored, exported and saved is the ink as it was made. A picture is
  the same on every screen, so it and the names under tokens are drawn as they are, and so is a stroke as far as it lies on a picture other than a token; beyond its edge the stroke is in the board's shade. A text has 4.5:1 with the board, or its own colour where it starts on
  a picture, and one that touches a picture has a thin edge round its letters, black or white, so that it is read there and on the board beside it. It looks the same while it is typed. js-draw has no option for this: the editor's own renderers are wrapped.
- **Host duplicate.** The host's editor posts one `add-element` per copy (and one `erase` of the copies
  on undo) instead of js-draw's `duplicate` command. On js-draw 1.23.1 that command carried only the ids
  of the originals. On 1.33.0 it also names the copies' ids, which is not enough: it carries no content,
  so each client builds a copy from its own copy of the original when it applies the command. A copy is
  skipped where the original has been deleted meanwhile and made from the moved element where it has
  moved, so the canvases disagree (the host, which applies it with the copies it already built, does
  not). Its inverse also removes nothing on a client that only deserialized the command, because
  `Duplicate` undoes by erasing the objects it holds, which are new objects there. The hub still
  accepts a host's `duplicate` without tracking it.
- **A narrow or low window.** Where there is a bar, it has two lines at 61.5em and under, the tools on the second (one, with smaller buttons, on a phone on its side). Under 37.5em (600 px at the usual text size, wider with larger text), a phone's:
  - the tools share the line's width, from 320 px up; with large text the scene has a line of its own, and a tool's options are one
    line that moves sideways;
  - the panels' buttons stand in a bar of tabs with their names under the board, and a panel opens over at most the lower half of the
    board (more of it with large text or in a short window), so the board stays in view above it. In a window as low as a phone's keyboard leaves, the tabs and the view's buttons are put away while a panel is open.
  The page never scrolls sideways from 320 px up, at twice the text size too.
- **Notices.** What stands between a seat and the board is said on the board, under the bar and the tool's options, for as long as it is so: the connection is
  out, the session is paused or has ended, the host has hidden the map (a player's). Toasts stand under them.
- **Fog (4.8).** The client keeps the hub's list in a store (`fog`), filled from the join payload (replacing
  what it held) and kept current by `fogChanged`; the host's own change reaches its store the same way, by
  the event. `changeFog(event, op, quiet)` asks the hub and shows a refusal as a toast unless `quiet`. An answer lost to a
  dropped connection is not a refusal: the result has `lost: true` and says the change may or may not have reached the hub.
  - The layer: a `<canvas class="dc-fog-overlay">` over js-draw's canvas (on every client),
    pointer-transparent, sized to the canvas, redrawn at most once a frame when the viewport, the display or the
    list changes. Drawing a thousand strokes every frame of a pan is too slow, so the list is drawn into a cache
    bitmap of the view plus half a view on each side (the view alone above 25 million pixels), and a frame copies the
    cache with the matrix between the cache's view and the current one. The cache is drawn again when it no longer
    reaches every corner of the view (so no edge is left without fog, not for one frame, whether the view moves or the
    window grows: the layer is resized and redrawn in the same frame as js-draw's canvas) or is at a scale outside
    0.7 to 1.4, and, to be exact, 150 ms after the view last changed; one more operation is drawn onto the cache alone,
    and undo, clear or a new list draws it again. Strokes being drawn or not yet answered go straight onto the layer.
    The pixels are those of drawing the list directly once the view has been still for 150 ms; in between, a cache
    that is scaled or turned is resampled, so edge pixels can differ (by up to about half in alpha at a zoom of 1.35). It draws the list in canvas coordinates through the viewport's own matrix, so it follows pan,
    zoom and rotation: `cover` fills the visible area, `paint` and `erase` stroke the points with round caps and
    joins at `width` (a single point is a filled disc of that diameter), `erase` removing what is under it. A
    player's is painted, once per picture and at full opacity, as the empty space round the scene is (`paintVoid`), and again when the look changes from light to dark. The host's
    is black with CSS opacity 0.5, so it is translucent as a
    whole and overlapping strokes do not darken each other. The fog is drawn over tokens, but a player's own token is drawn once more, with its name, over the fog that hides any of it: they always see where they stand.
  - The host's tool: `FogTool`, a js-draw `BaseTool` added to the host's tool controller as a primary tool (choosing it
    switches the pen off). It receives canvas coordinates, keeps a stroke's points that are at least an eighth of the
    brush width apart plus the first and last, shows it as pending while it is drawn and until the hub has answered, and
    sends one `fogAdd` when the pointer is lifted; at 2,000 points it sends the stroke and goes on with a new one from
    the same point. Players have no fog tool (it is not added to their controller) and no fog control.
  - Its options (host only): Hide (`paint`) or Reveal (`erase`), three brush widths, Hide all (`fogAdd` of
    `cover`), Reveal all (`fogClear`; asks in the question dialog) and "Look under the fog". Undo and its key take back the last fog operation while the brush is in hand (`fogUndo`); there is no redo of one. After Hide all the brush is Reveal, and after Reveal all it is Hide.
    "Look under the fog" only hides the host's own layer for as long as that table is open; it sends nothing. While it is hidden and the brush is not in hand a notice says so, with Show fog.
  - The host works under the fog as before: the layer takes no pointer events, so every other tool reaches the canvas.
    A player can select and move their own token under and beside fog.
  - Scene files carry the fog (below).
- **Scene files (host).** "Save this scene to a file" downloads the scene on the table. "Open a scene file" reads one: on an empty scene its contents fill that one,
  which takes the file's name if it still has the one it was given ("Scene 2"; a name another scene has gets a number); on one in use the file becomes a new scene, which only the host sees until they show it to the players. On the scene that is on the table the contents
  appear for everyone connected and for anyone who joins later. Commands reach the hub one at a time (5.3), so imported components are
  posted together in `union` commands of `add-element`s under 256 KB of JSON each, and a component
  that is larger by itself is posted alone: one large image cannot sink the rest. What the hub
  refuses is skipped and the host is told how many.
  The file also carries `fog`: the host's list as the store has it. Opening a file that has a `fog` array replaces
  the scene's fog with it, whole or not at all, in one `fogLoad`. This is
  done before the canvas elements are posted, so a connected player has the file's fog before the first element of its
  map arrives. When it could not be loaded the toast says so and why, and for an answer lost to a
  dropped connection that some of the fog may be missing; a file without `fog` leaves the
  session's fog alone. Fog does not go in the `union` groups and not through the outbox.
  Saving leaves out the elements whose ids are the `tokenComponentId` of a current seat (on a scene that is not on the table, those in `playerTokens`), and decides by nothing else (the image label `Token: <name>` is only alt text). Known limit: a scene saved in the same instant as the host's own undo of a token erase still decides by the roster as it was, because the roster follows the host's own canvas change by one round trip. Loaded content keeps its own stacking order but is re-based to sit under what is already on the
  canvas, and never carries the file's raw z-index values or non-`data:` image sources.
  Scene files written by older js-draw versions (1.23.1 on) keep loading.

## 6. Deploy, packaging, tooling

- SvelteKit 3 reads its configuration only from the `sveltekit(...)` plugin in `vite.config.js`;
  there is no `svelte.config.js`. The adapter is `@sveltejs/adapter-node`. Toolchain: SvelteKit 3,
  Vite 8, `@sveltejs/vite-plugin-svelte` 7, adapter-node 6, TypeScript 6 (`@sveltejs/package` 2 and `svelte-check` 4 are unchanged).
  `src/env.js` declares `PUBLIC_PORTAL_HUB_URL` (public, read at run time); SvelteKit 3 exposes only
  declared variables. The routes import `src/lib` by relative path (the `$lib` alias was
  removed in SvelteKit 3). There is no other deployment
  target; the Azure Static Web Apps deployment, which served the client with no hub, was removed.
- Root `server.js`: a Node HTTP server that serves the built app (`build/handler.js`) and attaches
  Socket.IO at `/portal-hub` with `createPortalServer(io, { ruleSets: [dimmCity] })`. `npm start`
  runs it. `PORT` (default 3000), `HOST` (default `0.0.0.0`), `CORS_ORIGIN` and `ALLOWED_ORIGINS`
  (comma separated, becomes `allowedOrigins`; `authenticate` only with `PORTAL_AUTH_SECRET`, below) come from the
  environment. After `npm run build && npm start` the whole app including the hub works on one
  port with no environment variables. It shuts down on SIGTERM and SIGINT.
- `PORTAL_AUTH_SECRET`: when set (not empty and not only white space), `server.js` passes
  `portalTokenAuth(secret)` as the `authenticate` hook to the hub: a handshake with no `auth.token` (`undefined`, `null`, or no `auth`) is a guest, any
  other `auth.token` goes to `verifyPortalToken(auth.token, secret)`: valid, it is that user; not valid (expired, damaged,
  another secret, not a string, empty) the answer is `null`, which refuses the connection (`Authentication failed`), so a
  signed-in person whose token expires keeps their seat (a refused page keeps its seat's details, see 5.4 and docs/server-example.md) instead of becoming a guest.
  Unset, empty or only white space: no hook, as before. `src/lib/server/token.js` holds `createPortalToken(user, secret, { expiresInSeconds })`,
  `verifyPortalToken(token, secret)`, `portalTokenAuth(secret)` and `portalName(name)`: HS256, claims `sub`, `name`, `iat`, `exp`, 12 hours by default, at most 4096
  characters, imports only `node:crypto`; `user.id` is 1 to 128 characters and `user.name` 1 to 60 after trimming (the
  hub's limits; the token carries the trimmed name), `createPortalToken` throws without them and `verifyPortalToken`
  answers `null` for a token without them. A secret that is empty or only white space is no secret: `createPortalToken`
  and `portalTokenAuth` throw a `TypeError`, `verifyPortalToken` answers `null`; any other secret is used exactly as given
  (not trimmed). `portalTokenAuth(secret)` returns a function for the `authenticate` option that answers `{ guest: true }` for a
  handshake whose `auth.token` is `undefined` or `null` (or with no `auth`), otherwise what `verifyPortalToken(auth.token, secret)`
  answers (the user, or `null`); it never throws. `portalName(name)` answers the name the hub accepts, made from any string,
  or `null`: not a string is `null`, the name is trimmed (nothing left is `null`), a name over 60 (by `String.prototype.length`) is
  cut to at most 60 without splitting a surrogate pair and trimmed again; a non-null answer is always accepted by
  `createPortalToken`. `createPortalToken` and `verifyPortalToken` keep their own rule (a name over 60 still throws and fails). The package exports it as `dimm-city-portal/token`. `PortalServer.js` does not
  import it. A site passes the token as `config.auth = { token }` or `() => ({ token })`.
- `DATA_DIR`: when set, `server.js` passes `storage: createFileStorage(DATA_DIR)` and logs at startup where
  sessions are kept (or that they are not). Per session a directory (named by the session id) holds `meta.json`, a file for each part of the metadata
  (configuration.md, "A table's metadata in parts"), and `snapshot.json`, each replaced atomically (temporary file, then rename), and `commands.ndjson`, appended to
  (each command starts a new line, so a line cut off by a crash cannot swallow the next one). A snapshot with
  commands it covers, or a last line that does not parse, is what a crash can leave; loading ignores both.
  The file store deletes nothing by itself: the hub's `sweep` deletes a table, a browser's too, through the hub's own removal. The file store refuses an id that is not 16 characters of `A-Za-z0-9_-`.
  On shutdown `server.js` waits for `flush()` (within the existing 3 second limit; writes still pending then are logged and
  the process exits with code 1, `src/lib/server/shutdown.js`). Several hub processes on one
  directory are not supported.
- `PORTAL_TUNNELS=on`, together with `DATA_DIR`, enables the tunnel controls (docs/home.md): `server.js` makes `createSharing({ server, dir })`
  (`sharing.js`; not in the package). The host picks `cloudflare` (a quick tunnel: `cloudflared tunnel --url`) or `tailscale` (`tailscaled` with userspace networking, `tailscale up --json`,
  `tailscale funnel`); the program runs as a child process, is started again 10 seconds after it ends, and ends with the server. The choice is kept in `DATA_DIR/sharing.json`, so it is on again after a restart.
  The tunnel leads to a second listener on a random port of `127.0.0.1`, which sets `x-portal-visitor` (always, over whatever the request carried) to the address the service names (`cf-connecting-ip`, or the
  `x-forwarded-for` Tailscale sets) and hands the request to the main server. `tailscale serve --http=<PORT>` brings what the host's other Tailscale devices send to the Portal's own port to that listener too: Tailscale would
  otherwise hand it on from `127.0.0.1`. Incoming requests keep their normal application permissions, and a visitor's address is used for rate limits.
  `/portal-api/sharing` requires an administrator session for reads and writes. `GET` returns the current state and the links needed to manage it.
  `PUT ?service=` and `DELETE` start or stop sharing, and require the Portal's own origin. While sharing is on, the administrator's browser
  copies invites with the shared address.
- `/healthz`: `server.js` answers it itself, `200` with the body `ok`, before the request reaches the SvelteKit
  handler; `503` once the hub's storage or keys failed to become ready (`ready` rejected: a `DATA_DIR` it cannot write). The image's `HEALTHCHECK` calls it with Node.
- `Dockerfile`: two stages on `node:22-alpine`. The build stage runs `npm ci`, `npm run build` and `npm prune --omit=dev`; the run stage holds
  `build/`, `server.js`, `sharing.js`, `src/lib/server/`, `package.json`, `package-lock.json`, the build stage's `node_modules`
  (adapter-node leaves `dependencies` external) and `cloudflared`, `tailscale` and `tailscaled` from their official images, at fixed versions, runs as `node`, with `DATA_DIR=/data` (created and owned by `node` before
  `VOLUME /data`), `PORT=3000` and `CMD ["node", "server.js"]`. `compose.yaml` maps the port, mounts the named volume
  `portal-data` on `/data` and lists the variables `server.js` reads. The CI job `docker` builds the image, runs it with a
  named volume, checks `/healthz` and the front page, creates a session and a player seat
  (`.github/scripts/session-survives-restart.mjs`), restarts the container and rejoins both with the kept credentials
  (4.5), comparing the seats and `commandsSince(0)`. On `main`, when the version in `package.json` has no tag yet (`0.2.0`; not `0.2.0-beta.1`) and every other job
  has passed, the job `publish` starts the arm64 image and pushes both to `ghcr.io/dimm-city/dimm-city-portal`, amd64 and arm64, as `latest` and as `v` and the version, then creates the
  GitHub Release of that name, with its tag and the `npm pack` tarball attached.
- In development the hub is attached to the Vite dev server by a plugin in `vite.config.js`, with
  the same options. Because `vite.config.js` imports the hub, saving a hub file restarts the dev
  server.
- `src/routes/+layout.js` sets `ssr = false`: the app is client-rendered, and without it unknown
  URLs answered 500 instead of 404.
- `package.json`: packages imported at runtime by `src/lib` are in `dependencies`.
  `import { createPortalServer } from 'dimm-city-portal/server'` resolves.
  `npm run package` finishes with no warning about SvelteKit-specific imports. One `override`
  pins a patched version of `ws` (under `engine.io-client`); SvelteKit 3 uses `cookie` 2, so the `cookie`
  override is gone. `engines.node` is `>=22.17` and `license` is `MIT` (the `LICENSE` file).
- The package builds itself when it is installed from git: the `prepare` script runs
  `svelte-kit sync && svelte-package` when `@sveltejs/package` is installed and `src/lib` exists, and does
  nothing otherwise (`npm ci --omit=dev`, and the `Dockerfile`'s runtime stage and its first `npm ci`, which have
  only `package.json` and the lock file). It adds no dependency.
- The package version is `0.1.4` in `package.json` and in the `version` that `createPortalServer` returns (a literal in
  `limits.js`, because `src/lib` is packaged without `package.json`; `tests/server/package/version.test.js` compares them).
- The main entry exports `Portal`, `player`, `sessionId` and `invitedPortalId` (both read-only) and `requestDiceRoll`. `files` lists `dist` and the
  run-time assets from where they are: `static/dice` and `static/assets/bootstrap-icons.svg` (`server.js` lets the browser keep both for a day, so that an icon first shown while the
  connection is down is there);
  files only the standalone page uses (the banner images) stay out.
  `npm pack` gives a tarball that installs; the embedding site copies the assets (see
  `docs/configuration.md`). The tarball is attached to each GitHub Release (README, "Releasing"); the package is not on npm.
- `tests/server/package/ssr.test.js` loads the entry through Vite's server-side module loader and renders
  `Portal` with `svelte/server`: it must not throw and must contain the placeholder.
- The tests are the hub's, split into areas, a folder each (`tests/server/<area>/`); `docs/testing.md`
  lists them and the scripts that run a part (`npm run test:quick`, `npm run test:server -- <area>`).
- `npm test` runs the hub tests (`scripts/test-server.js`: `node --test` over `tests/server/**/*.test.js`, several
  files at once). `.github/workflows/ci.yml`
  runs `npm ci`, `npm run lint` (ESLint only), `npm run check` and `npm test` on Node 22, on pull requests and
  on pushes to `main`. Prettier is not part of CI; the repository is not Prettier-clean.
- `docs/configuration.md`, `docs/server-example.md` and `README.md` describe what the code does.

**Pictures.** Every picture the Portal shows is a file of the table's files, named by its id: a map or board image, a token or
portrait, a handout's image, a picture in an item or in a participation's basics or copy. None travels as a data URL inside a board
command, snapshot, item, target or chat message, and a new write that carries one (`data:image/` in an image component's `src`, in an item's
`data`, or in a participation's basics or copy) is refused with "A picture is a file of the table: put it as a file first, then name it
by its id. A data URL is not accepted (a picture a table saved that way can be moved or erased, not added again)." (`pictures.js`).
- **Putting.** Through the one files command (`files.put`: `authorize`, `writeOp`, magic-byte type, 5 MB, 100 files, 50 MB), by HTTP, by the
  socket event `filePut` (`{ op?, file, type, bytes, board? }`, acked `{ ok, file, … }`) or the function. A client uploads first, then refers. With `board: true`, a picture for the board, one that the same seat put before
  and that no item or participation names is that file again: the answer names it, and nothing is added. So a token's picture is one file, in however many scenes the token stands. A file a
  seat puts is marked with the seat (`by`).
- **A player's token.** **Deviation from the design's table**, which gives `files.put` to the host, the site and the operator: players
  choose their own token pictures (they did before pictures were files, as data URLs in their commands), so a player seat puts too, and
  never deletes. Bounded so it cannot crowd the host: a player's put first frees that seat's earlier files that nothing names (the token's
  picture is replaced, not kept), a seat holds at most 3 on the board that is shown (`MAX_PLAYER_FILES`: a token changed twice before the board is compacted; those that only a scene set aside names are not counted; past it
  413, and a compaction is wanted, which frees the ones only the board's history named), and the players' files together are at most
  half of the table's (`MAX_PLAYERS_FILES` 50, `MAX_PLAYERS_FILE_BYTES` 25 MB, 413 past either), so the host always has the other half.
  Nobody frees or overwrites another seat's file (a file id is put once). One line of `callers.js` takes the player's put back.
- **How the board names a file.** An image component's `data.src` is `file:<id>` (the id pattern of files), as a participation's basics
  name theirs. A command or snapshot naming a file that is not the table's is refused ("That picture is not a file of this table: <id>.
  Put the file first."). **The board's files and the protected files are disjoint, for every writer.** A file any item names, or any participation (its copy's `files` and its basics, a left one's too: it stays protected though no seat can read it), is protected: no board command (the host's too) and no snapshot may name it anywhere in it (an image added, nested in another element, in an erase, under a union or an inverse), unless the board names it already (a table stored before this rule: it is not migrated, its overlapping picture can still be moved and erased, and only its audiences read it). The host is told the file belongs to an item or a participation and to Show the item or put a file of its own; a player gets the same answer as for a file that is not there. A player otherwise names board material only: a file the board names already, or one a seat put; the host any file nothing protects. A snapshot is checked when it is installed, in the table's turn after any write being stored (`snapshotEnd`). The reverse order is refused too: an item (put, update) or a new participation (a return included) naming a file the board names (its log or its snapshot, `boardFiles`, an erased picture included until a compaction drops it) is 409 with a message that says so. A room export whose board (elements, commands, however deep) names a file an item or a participation names is not a room export (`readExport`). The decisions are `protectedFiles` and `boardNamesRefusal` (`files.js`) and `pictureRefusal` (`pictures.js`). A reveal is an item's Show. A snapshot's image is `file:<id>` of the table's,
  or a data URL for an element the table already holds (an old table); anything else (an address) is refused. `boardFiles(session)` is
  the set of files the snapshot and the retained commands name, kept as they grow.
- **Reading.** `files.get` (HTTP, or the socket event `fileGet`, answered `{ ok, raw: { body, type } }`) is checked on every request: a seat
  reads a file of an item shown to it, or of a participation it may read, or, only when nothing names it (it is not protected), one the board names. A file that is none of these is a 404.
  A file the board names is not deleted (409); compaction without the element frees it. Every seat reads what the board names because
  every seat is sent the whole board: the fog is drawn by each browser over the canvas it holds (4.8), there are no host-only layers and
  no hidden elements, and an erased element stays in the commands every client replays until a compaction drops it. Before pictures
  were files those pictures were in the commands themselves, sent to every seat; the files rule sends no seat more than that.
- **Old tables.** A stored command or snapshot with a data-URL picture is replayed and drawn as it is; nothing is rewritten. It can be
  moved and erased; the hub refuses a command that adds it again, and the browser does not send one: the undo of its erase, or a copy of
  it, puts the picture as a file first, as any picture the host adds (below). A snapshot keeps a data-URL element only for an id the
  table already holds. A board too large for `maxLogBytes`: "What an export can be".
- **The client** (`PortalStore.putPicture`, `pictureUrl`, `pictureAccess`, `Picture.svelte`, `SafeImageComponent`, `pictureFit.js`): a picture
  is put as a file before anything names it. `putPicture` makes one larger than the file limit (or than the connection carries)
  smaller first: drawn again as WebP (JPEG where the browser writes no WebP) at quality 0.85, its sides 1, 0.85, 0.7 … 0.25 of what
  they were, until it fits; one that does not fit even then is refused with the limit, and the user is told. A token is downscaled to
  256 pixels, put once and placed as `file:<id>`. A picture the host puts on the board as a data URL (js-draw's Insert image, a paste,
  the undo of an old picture's erase) is put as a file and the command, and the component on the host's canvas (what a snapshot saves),
  name the file; changes made meanwhile wait their turn, so the hub gets them in order; a picture that cannot be put undoes the change
  and says why. The board loads `file:` pictures through `fileGet` into the image's blob URL (kept for the session, revoked when it is
  left; at a new sitting, `sittingStarted` or a rejoin naming another sitting, every file is read again, because a fresh Start
  retires the old sitting's sheet files and the site may put another picture under such an id; that event also brings the new
  sitting's fence, items and participations) and draws again; a read the hub refuses for its rate is asked again after the wait it names (up to five times), and a picture the
  hub did not send is asked for again when what the seat may read may have changed (`pictureAccess`: the seat joined or came back, an item
  or a participation changed), and at no other time. A scene file is written with its pictures inline, and the host is told how many
  could not be read and are not in it; loading one puts each picture as a file first.
