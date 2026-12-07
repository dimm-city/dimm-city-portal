# 11: Canvas commands arrive in order, exactly once, across reconnects (closes #11)

Read `../developer-rules.md` first, then spec sections 4.3 (`postCommand`) and 5.3.

## Goal

When a connection dies with a canvas change in flight, that change is neither lost nor applied
twice. Today the client cannot tell whether the hub received it, so it reloads the canvas from
the hub and the change may be gone. After this item it sends the change again and the hub
recognises a repeat. The "canvas was reloaded" path disappears.

## Contract

### Hub

- `postCommand({ data, clientId, seq }, ack)`. `seq` is required: a positive safe integer.
  `clientId` is a non-empty string of at most 64 characters. A payload without a valid `clientId`
  and `seq` is answered `{ ok: false, error }` and nothing else happens.
- Each **seat** remembers, per `clientId`, the last sequence number it processed and the answer
  it gave: `clientId -> { lastSeq, lastAnswer }`. At most 16 entries per seat; the least recently
  used is dropped.
- **Why per seat and not per `clientId` alone:** client ids are public. Every `newCommand`
  carries its sender's. If the hub kept one table for the session, any member could post under
  the host's `clientId`, use up the host's next sequence number, and the host's next real
  command would be answered as a repeat and silently discarded.
- For a valid payload:
  - unknown `clientId` for this seat: `seq` must be 1;
  - `seq === lastSeq + 1`: process the command exactly as today, then record the answer against
    that `seq`, **whatever the answer is**. A command refused for its content, for permissions or
    for a limit has still used its number;
  - `seq === lastSeq`: a repeat. Change nothing, broadcast nothing, and give the recorded answer
    again;
  - anything else: `{ ok: false, error: 'Out of sequence.', resync: true }`, and nothing is
    recorded. This editor instance and the hub no longer agree on what was sent, and no later
    number from this client id can be accepted either, so the only way back is a new editor
    instance with a new client id (see Client).
- A non-host's answer carries `tokenComponentId` as today. On a repeat that field is read from
  the seat **now**, not from the recorded answer: another tab of the same player may have changed
  it since.
- The stored and broadcast `Command` becomes `{ id, playerId, clientId, seq, data }`. Item 12
  needs the `seq`.

### Client

- A new module, `src/lib/components/commandOutbox.js`, with **no Svelte and no DOM imports**, so
  it can be tested with `node:test` against a real hub. It owns the sequence counter and a
  first-in, first-out queue, with **one command in flight at a time**: the next is sent only
  after the previous one is answered.
  - `post(data)` returns a promise of the hub's answer for that command.
  - When the connection drops, the command in flight stays at the head of the queue.
  - `resume()`: the connection is back and the seat is bound again; send the head again, with
    the same `seq`.
  - `reset(clientId)`: a new editor instance has started. Everything not yet answered is
    dropped and its promises resolve `{ ok: false, dropped: true }`. The counter restarts at 1.
- `PortalStore.js`: `postSerializedCommand` keeps its size check, then hands the command to the
  outbox. After a rejoin with a live editor it catches up from the watermark as today and calls
  `resume()`. `beginCommandSync` calls `reset` with the new client id.
- The outbox sends only while the socket is connected and the seat is bound. It does not lean on
  Socket.IO's own offline buffer.
- **Delete** what this replaces: `resyncNeeded`, the `lost` result, the `resyncRequests` store
  and its subscription in `Editor.svelte`, the "canvas was reloaded from the session" toast, and
  the `!r.lost` filter in `Editor.js`.
- An `{ ok: false }` answer goes through the refusal handling that `Editor.js` already has: undo
  that one step if nothing has happened since, otherwise rebuild the editor from the hub. The
  exception is an answer with `resync: true`: it always takes the rebuild path, never the
  one-step undo. An undo would leave the instance on a client id the hub will refuse from then
  on, and every later change would be refused and undone in turn.
- Leaving the session (`stopSync`) drops the queue the same way `reset` does.
- No acknowledgement timeouts, as now. A large map on a slow uplink took longer than any
  reasonable timeout and was uploaded again and again.

### Scene loading

`loadScene` posts 25 elements at a time. With one command in flight they now go one round trip
each. Measure it: load a scene of 300 strokes through a hub whose acks are delayed by 50 ms, on
this branch and on its base. If it is more than about twice as slow, batch scene elements into
`union` commands of `add-element`s under 256 KB each, with any larger element sent alone as it is
today. Do not add a send window to the protocol.

## Where

The `postCommand` handler and `newPlayer` in `src/lib/server/PortalServer.js`; the "Command
sync" section of `PortalStore.js`; `Editor.svelte`; `share` in `editor/Editor.js`;
`editor/scene.js` only if the measurement says so. In `tests/server/fixtures.js`, the `post`
helper should number its commands per socket and client id so the existing tests keep their
meaning.

## Acceptance

- Hub tests:
  - a repeated `seq` gets the same answer, and the log and the other clients see the command
    once;
  - a gap and a first `seq` other than 1 are refused;
  - a refused command uses its number;
  - a second player posting under the host's `clientId` does not disturb the host's sequence;
  - the seventeenth client id of a seat evicts the least recently used, and the evicted one is
    answered `resync: true` when it continues;
  - a repeat's `tokenComponentId` is the current one.
- Outbox tests against a real hub:
  - the hub received a command and the answer was lost: after `resume()` the log has it once
    and the promise resolves with the original id;
  - the command never arrived: after `resume()` the log has it once;
  - fifty commands queued while offline arrive in order;
  - `reset` drops what was not sent.
- End-to-end:
  - a player goes offline, moves their token twice, the host draws three strokes meanwhile, the
    player comes back: every canvas is identical, nothing is doubled, and nobody is told the
    canvas was reloaded;
  - the connection is closed in the same tick as an action (`socket.io.engine.close()` right
    after the action, as `reference/e2e.cjs.txt` does for the outage test): after the reconnect the
    element exists exactly once on every client.
  - an editor whose client id the hub has forgotten (use sixteen other client ids on the same
    seat through raw sockets, then draw): the editor is rebuilt once, the user is told, the next
    stroke is accepted, and every canvas matches. It must fail if `resync` answers take the
    one-step undo.
- The scene-loading measurement, with numbers.
- Every existing test passes.

## Traps

- **The watermark rule does not change.** An answer to one's own `postCommand` must not advance
  `lastCommandId`. After a reconnect, own commands are acknowledged with ids above commands of
  others that have not arrived yet.
- **The hub leaves the sending socket out of the broadcast, not the sending client id.** After
  an editor rebuild on the same socket, a command still queued from the old instance must never
  be sent: the hub would not echo it back, and the new instance would never have it. That is why
  `reset` drops the queue. The one command already in flight is fine: the hub handles it before
  the new instance's `commandsSince(0)` on the same connection, so the fetch contains it.
- Two tabs of one player are two client ids on one seat.
- Check how the installed `socket.io-client` treats a pending `emitWithAck` when the connection
  drops: `PortalStore.js` relies on the promise rejecting. Keep relying on it only if you have
  confirmed it in `node_modules`; otherwise fail the in-flight command yourself on `disconnect`.

## Out of scope

Two people changing the same element at the same moment can still end up applied in different
orders on different clients, because each client applies its own change first. That is a
property of the design, not of this item. A persistent outbox that survives a page reload.

## Spec

Sections 4.2 (`Command`), 4.3 (`postCommand`) and 5.3 (replace the "lost acknowledgement"
point; describe the outbox).
