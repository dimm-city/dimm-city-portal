# 13: Sessions survive a server restart (closes #13)

Read `../developer-rules.md` first. This item needs items 12, 14, 20 and 21 merged, so that what
it stores is everything a session has. Item 15 is built alongside it and merges first: expect to
rebase onto it.

## The branch as it is now

The brief was written before most of the branch existed. This is what you build on (the
pull-request head, with items 00, 24, 23, 17, 18, 11, 14, 16, 12, 21 and 20 merged):

- **Toolchain** (item 23): SvelteKit 3.5, Vite 8, Node 22.17 or newer. No `$lib` alias and no
  `svelte.config.js`. js-draw is 1.33.0 (item 18).
- **The client package stands on its own** (item 16) and **renders on the server**
  (`tests/server/ssr.test.js`): anything `Portal` imports must not touch `window` or `document`
  when the module loads. Toasts come from `./toast.js`. The package entry exports `Portal`,
  `player`, `requestDiceRoll` and a read-only `sessionId`; add no export to it.
- **The hub** (`src/lib/server/PortalServer.js`). Every handler but `disconnect` is registered
  through the `on(event, fn)` wrapper at the top of the `connection` handler, which catches what
  a handler throws (it does not catch a rejected promise). The fog events go through `onFog`.
  `context(socket)` gives `{ session, player }` from `socket.data`. Player records are made by
  `newPlayer`; `session.players` holds every seat by id, the host included.
- **Seats** (items 14 and 17). With an `authenticate` hook the seat belongs to the site's user
  (`seatOf`); without it a rejoin presents `playerId` and `secret` (`tryRejoin`, at connection,
  and `joinSession`). A seat whose user leaves stays, as not connected. The roster carries
  `tokenComponentId`.
- **Canvas commands** (item 11). A client numbers its commands per client id (`clientId`,
  `seq`) and sends them through `commandOutbox.js`; the hub answers each one, a refusal included,
  and the sender's editor takes a refused change back and says why.
- **Accepted commands** (`postCommand`). The effects of an accepted command are applied inline:
  a player's through `checkPlayerCommand`'s `changes` and the next token id, the host's through
  `trackHostEffects`. Each command's JSON size and cost (`size + NODE_COST * nodes`) are kept in
  `commandSizes` and `commandCosts`; `lastId` is the last id given.
- **Compaction** (item 12). Past `compactAfterCommands` (2,000) retained commands the hub asks the
  host's client for a snapshot (`snapshotBegin`, `snapshotPart`, `snapshotEnd`). On
  `snapshotEnd` it drops the commands the snapshot covers, keeps `session.snapshot` =
  `{ uptoId, elements, sizes }`, and recomputes `logBytes` (the snapshot, the retained commands
  and a charge per ownership entry, `ENTRY_COST`). The ownership map `session.elements` is kept
  across a compaction and never forgets an id. A client behind the snapshot reads it with
  `snapshotPage`; `commandsSince` tells it to. The client rebuilds its editor through
  `setRebuildHandler` (`PortalStore.js`, handler in `editor/Editor.js`).
- **Chat** (item 21, spec 4.9): `sendChat`, no ack; the session keeps the last 100 messages.
  **Fog** (item 20, spec 4.8): `fogAdd`, `fogUndo`, `fogClear`, host only, each with an ack;
  `session.fog` and `fogBytes`; a scene load sends one `fogClear` and up to 1,000 `fogAdd` at
  once before its canvas commands (`editor/scene.js`).
- **Tests.** Hub tests in `tests/server/` make hubs with options. The end-to-end harness
  (`tests/e2e/helpers/`) gives each test its own server; a spec file sets hub options with
  `test.use({ hubOptions })`, as `compaction.spec.js` does. Read two existing spec files before
  writing yours.
- **A known flaky test**: `tests/e2e/live.spec.js` "a Connect / Create pressed while the hub
  cannot be reached" fails rarely under heavy load. If it fails, run the suite again and report
  both runs.

Working next to you, in the same files:

- **Item 15 (rate limits and caps)** is built at the same time and merges first; you will rebase
  onto it when told. It adds a `limits` option to `PortalServer.js`, counts events per seat and
  per address, and makes `PortalStore.js` ask a refused read (`commandsSince`, `snapshotPage`)
  again. Rate-limit state is not stored (Contract). Keep your additions in those files in few,
  separate blocks, and do not reshape code you do not need to change, so the rebase is easy.

You will be told when something lands in a file you touch. Do not rebase unless told to.

## Goal

A restart or a deploy no longer ends every game. With storage configured, a session is written
as it changes, and is loaded again the first time someone returns to it. A site embedding the hub
can supply its own storage, backed by its database.

## Contract

### The option

`createPortalServer(io, { storage })`. Without it the hub is in memory only, exactly as now.

```
storage = {
  load(sessionId)                    -> Promise<{ meta, snapshot, commands } | null>
  saveMeta(sessionId, meta)          -> Promise<void>   // replaces the whole metadata object
  appendCommand(sessionId, command)  -> Promise<void>
  saveSnapshot(sessionId, snapshot)  -> Promise<void>   // replaces the snapshot; stored commands
                                                        // with ids up to snapshot.uptoId may go
  remove(sessionId)                  -> Promise<void>
}
```

Keep it this small. Document it in `docs/server-example.md` for someone writing their own.

### What is stored

Enough to rebuild the session exactly: its name; every seat (id, name, host flag, the hash of
its secret, the user id from item 14 when there is one, dice state); recent rolls; fog and chat
(items 20 and 21, with the next chat id); the snapshot and the commands after it; the ownership
map (below); and the last command id. What the hub derives (`logBytes`, each command's size and
cost, `fogBytes`, whether a snapshot is wanted) is computed again on load by the same functions,
not stored.

- **Secrets are stored hashed** (SHA-256), and compared as hashes in constant time. The hub
  keeps only the hash in memory too. So the join payload can carry the secret only when the seat
  is created; on a rejoin it carries none.
- **Ownership.** Since item 12 the hub keeps its ownership map across a compaction and never
  forgets an entry (erased elements keep their ids taken), so the map cannot be rebuilt from the
  snapshot and the commands after it. Store it, with each seat's token, together with the
  snapshot, as it stands when the snapshot is installed, and the last command id at that moment
  (`ownersUptoId`, which can be above the snapshot's `uptoId`). Before the first compaction the
  stored map is empty and `ownersUptoId` is 0. On load, the hub starts from that map and runs the
  stored commands with ids above `ownersUptoId` through **the same function** that applies an
  accepted command's effects during play. Do not write a second interpretation of commands for
  loading. A seat that has left since is still a seat while its commands are replayed: a host's
  erase clears its token as it did during play.
- Rate-limit state and the per-client sequence state are not stored (see "After a restart").

### Writing

- The hub's handlers stay synchronous in what they decide. Writes go to storage in the
  background, in order, one chain per session. The ack does not wait for the write.
- A storage call that fails is logged and the session carries on in memory. Storage must never
  take the hub down or stall a session.
- Whenever the process stops, what storage holds loads as the session was at some earlier
  moment: never a stored snapshot whose ownership map is ahead of the commands stored with it,
  never a command, token or ownership entry of a seat the stored metadata does not have (unless
  that seat has left), and never two commands with the same id. A crash may lose the last
  moments, nothing else.
- `endSession` removes the session from storage. From that moment its id is no such session,
  also while the removal is still being written or has failed; a failed removal is tried again.

### Loading

- A session is loaded when a `joinSession` or a handshake rejoin names an id the hub does not
  have in memory. Two requests for the same id share one load. A load that has not settled after
  10 seconds is answered as a failed load, and the next request loads again. A page that was in
  the session (its editor live) and whose rejoin could not be loaded shows offline and tries
  again every 2 seconds, one try at a time, until it is back in. A page that is only rejoining
  from stored credentials (a reload, or an invite opened again) shows the form as it did before
  this item, with the message once, and keeps its stored credentials for the next reload.
- A session id is used as a storage key and, in the file store, as a directory name. Before
  anything else, it must match `^[A-Za-z0-9_-]{16}$`. Anything else is "no such session"
  without touching storage.
- With storage, `emptySessionTtlMs` unloads an empty session from memory instead of deleting it,
  and only once everything it has to write is stored; until then, each time the timer runs out, it
  tries the writes again. There is never more than one writer for a session id. A load writes
  nothing (a refused rejoin must not restart the retention clock).

### After a restart

A restarted hub may have lost the last moments before it stopped, and live clients hold
watermarks from the old process. So:

- The join payload carries `epoch`, a random string chosen each time a session is created or
  loaded into memory.
- A client that rejoins with a live editor and sees a different `epoch` rebuilds its editor from
  the hub, in the user's current view, and tells the user the server restarted and the canvas
  was reloaded.
- That is also why sequence state need not be stored: every editor is rebuilt, with a new client
  id.

### The file store

`createFileStorage(directory, { retentionMs })`, exported next to `createPortalServer`.

- One directory per session: `meta.json`, `snapshot.json`, `commands.ndjson`.
- `meta.json` and `snapshot.json` are replaced atomically (write a temporary file, rename).
  `commands.ndjson` is appended to.
- A crash can leave a snapshot together with commands it already covers, or a cut-off last line.
  Loading ignores commands with ids up to the snapshot's `uptoId`, and ignores a final line that
  does not parse.
- Sessions idle for longer than `retentionMs` (default 30 days) are deleted, by a sweep at
  startup and then every six hours on an unreferenced timer.

### The standalone server

`server.js` uses the file store when `DATA_DIR` is set, and logs at startup whether sessions are
kept and where. With `DATA_DIR` unset it keeps nothing, as now.

## Where

`src/lib/server/PortalServer.js`; a new `src/lib/server/fileStorage.js`; `server.js`;
`PortalStore.js` (the `epoch`, and the seat when a rejoin payload has no secret); the rebuild
goes through the path item 12 added (`setRebuildHandler` in `PortalStore.js`, the handler in
`Editor.js`) with its own message; `docs/`.

## Acceptance

- **Restart test.** A hub with the file store in a temporary directory: create a session, join
  two players, place tokens, draw, roll, add fog and chat, compact once, draw more. Close the
  hub. Start a second hub on the same directory. Then, through the protocol only:
  - all three rejoin with their old credentials and get their seats, the host still the host;
  - the log and snapshot they fetch are the same as before;
  - each player can still move their own token and nobody else's, and can undo removing it;
  - an element erased before the compaction keeps its id taken: no player can add under it;
  - each seat's pending dice state is unchanged;
  - fog, chat and recent rolls are there.
- File store tests: a snapshot plus commands it covers; a cut-off last line; a session id with
  path characters never reaches the file system; the retention sweep deletes old sessions and
  keeps new ones.
- A storage whose every call rejects: the hub keeps serving and the session keeps working.
- Without `storage`, every existing test passes unmodified.
- End-to-end: with the harness on a temporary directory, restart the hub in the middle of a
  session. Every client reconnects, is told, is rebuilt, and all canvases match. A change made
  after the restart reaches everyone.
- Nothing on disk contains a secret in the clear. Show it with a search of the stored files.
- End-to-end: Leave pressed with the connection up after the hub has bound the page's rejoin and
  before its answer reaches the page (delay what the hub sends to that page) leaves the page on
  the form and the seat left, with and without the site's `authenticate` hook.
- End-to-end with the `authenticate` hook: Leave pressed with no connection, its ack lost with the
  connection, then Connect to the same portal: the user is back in their seat.
- Hub tests for each of: a socket that pressed Leave during a load that then fails is sent
  nothing; a session loaded after a restart counts for no address (its creator's address can
  create as many sessions as a fresh one); a loaded session does not want a snapshot.

## Traps

- **The client's seat.** `PortalStore.js` sets its in-memory seat from the payload's `secret`.
  After a page reload it rejoins with stored credentials, and now the payload has no secret. It
  must keep the credentials it used, or it loses the seat on the next reconnect. The same holds
  for a seat found through `authenticate` (a second browser, a user who left and came back): it
  is saved for the next page load as on the branch before this item.
- Loading makes `joinSession` and the handshake rejoin asynchronous. The wrapper that stops a
  handler from throwing must also catch rejections. While a socket's rejoin is loading it is in
  no session. A client sends nothing until it has `sessionJoined` (it looks offline until then),
  with one exception: the user can press Leave Session while the page is reconnecting or its
  rejoin could not be loaded. A `leaveSession` that arrives during a load, or after a load that
  failed, wins once the session is loaded in this process: the socket is not bound, and the seat
  is left as a leave leaves it, if its credentials check out. The page shows the form at once and
  can create or join straight away. Queue no other event on the hub; the page holds End Session
  until it is back in.
- A rejoin the hub bound before it read the Leave is answered with `sessionJoined` (`rejoined`)
  for the portal just left, and that answer can look exactly like the answer to the user joining
  the same portal again (with `authenticate` the seat stays). The page cannot tell them apart by
  their content: the hub acknowledges `leaveSession` (an ack, called once the leave is handled),
  and until that ack the page does not take a `sessionJoined` with `rejoined` for the portal it
  left. Everything the hub sends after the ack is an answer to what the page did after the Leave.
  This holds for every Leave the page sends, with the connection up or not: a page that is
  connected but not back in (its rejoin is being loaded, or the answer is on its way) is in the
  same race as one that left with no connection.
- After a load, command ids continue above every id storage holds (ids are never reused,
  item 12).
- A write chain must not grow without bound when storage is slow: measure what happens when
  storage is slower than the host draws.
- Commands can be several megabytes each.

## Out of scope

Running several hub processes against one store. A database implementation. Encrypting what is
stored.

## Spec

Section 4 (the option), 4.1 (secrets), 4.2 (`epoch`), 4.5, 5.1, 5.3, and section 6 (`DATA_DIR`). Remove the #13 row from section 2 ("Not built yet").
