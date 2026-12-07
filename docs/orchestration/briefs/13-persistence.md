# 13: Sessions survive a server restart (closes #13)

Read `../developer-rules.md` first. This item needs items 12, 14, 20 and 21 merged, so that what
it stores is everything a session has. Item 15 is built alongside it and merges first: expect to
rebase onto it.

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
  loading.
- Rate-limit state and the per-client sequence state are not stored (see "After a restart").

### Writing

- The hub's handlers stay synchronous in what they decide. Writes go to storage in the
  background, in order, one chain per session. The ack does not wait for the write.
- A storage call that fails is logged and the session carries on in memory. Storage must never
  take the hub down or stall a session.
- `endSession` removes the session from storage.

### Loading

- A session is loaded when a `joinSession` or a handshake rejoin names an id the hub does not
  have in memory. Two requests for the same id share one load.
- A session id is used as a storage key and, in the file store, as a directory name. Before
  anything else, it must match `^[A-Za-z0-9_-]{16}$`. Anything else is "no such session"
  without touching storage.
- With storage, `emptySessionTtlMs` unloads an empty session from memory instead of deleting it.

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

## Traps

- **The client's seat.** `PortalStore.js` sets its in-memory seat from the payload's `secret`.
  After a page reload it rejoins with stored credentials, and now the payload has no secret. It
  must keep the credentials it used, or it loses the seat on the next reconnect.
- Loading makes `joinSession` and the handshake rejoin asynchronous. The wrapper that stops a
  handler from throwing must also catch rejections. While a socket's rejoin is loading it is in
  no session; a client sends nothing until it has `sessionJoined`, so that is fine. Do not queue
  events on the hub.
- After a load, command ids continue above the stored last command id (ids are never reused,
  item 12).
- A write chain must not grow without bound when storage is slow: measure what happens when
  storage is slower than the host draws.
- Commands can be several megabytes each.

## Out of scope

Running several hub processes against one store. A database implementation. Encrypting what is
stored.

## Spec

Section 4 (the option), 4.1 (secrets), 4.2 (`epoch`), 4.5, 5.1, 5.3, and section 6 (`DATA_DIR`).
