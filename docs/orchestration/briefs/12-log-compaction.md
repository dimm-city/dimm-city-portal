# 12: Compact a session's command log with snapshots (closes #12)

Read `../developer-rules.md` first, then spec sections 4.3, 4.6 and 5.3 as they stand after
items 11, 17 and 18. This item needs all three merged.

## Goal

A long session no longer runs into the command limit, and joining it no longer means replaying
everything that ever happened. From time to time the host's client hands the hub the canvas as it
stands; the hub keeps that and drops the commands it covers.

This is the most delicate item in the plan. The whole risk is one sentence: **the snapshot must
equal the dropped commands exactly.** If it does not, people who join later see a different
canvas from people who were there, and nothing will ever notice.

## Contract

### What a snapshot covers

A snapshot is the serialized form of every component on the host's canvas (the same
`comp.serialize()` form that scene files and `add-element` use), **with ids and z-indexes
unchanged**, taken at one instant, and it claims: "this is the canvas after every command with an
id up to and including `uptoId`".

The host's client may take one only at a quiet moment, when all of these hold:

- its outbox is empty (every command it made has been answered);
- no catch-up is in flight and no live command is waiting in the queue.

Then, in one synchronous step, it serializes the components, computes
`uptoId = max(lastCommandId, the id of its own last accepted command)`, and emits
`snapshotBegin`. Because that all happens in one tick, nothing of its own can get in between.

The snapshot **includes player tokens**. It leaves out local chrome: the backdrop image and
backgrounds, exactly what `sceneComponents` in `scene.js` leaves out, minus the token rule. The
grid is not a component and is not involved.

### Hub

- Option `compactAfterCommands`, default 2000. When a session holds more retained commands than
  that, it wants a snapshot: it emits `snapshotWanted({ sessionId })` to the host's sockets, and
  a host's join payload carries `snapshotWanted: true` while that is so.
- Upload, host sockets only, each with an ack:
  - `snapshotBegin({ uptoId, clientId, seq, count })`
  - `snapshotPart({ elements: [...] })`, as many as needed; each part respects the message size
    limit
  - `snapshotEnd()`
- One upload at a time per session. It is discarded if its socket disconnects or sends another
  `snapshotBegin`. An upload when none is wanted is refused.
- **The hub checks the claim against its own records** at `snapshotBegin`, and refuses unless:
  `uptoId` is an integer no lower than the current snapshot's and no higher than the last
  command id; the last sequence number it has processed for that seat and `clientId` is exactly
  `seq` (a client the hub has never heard from must claim 0); and no command from that client has
  an id above `uptoId`. This is the hub-side proof that the client's outbox really was empty.
  Keep the id of each client's last accepted command next to its sequence state for this.
- Each element must be a plain object with a string `id` of at most 128 characters, a string
  `name` and a finite `zIndex`, JSON-safe and depth-limited like a command. Duplicate ids in one
  snapshot are refused. The total cost may not exceed `maxLogBytes`.
- At `snapshotEnd`, with `count` elements received, in one step:
  - the snapshot replaces the previous one and commands with ids up to `uptoId` are dropped;
  - command ids keep counting from where they were. An id is never reused;
  - the log cost becomes the snapshot's cost plus the retained commands' cost. `maxCommands`
    counts retained commands;
  - ownership: every id in the snapshot is live and keeps its recorded owner (the host, if the
    hub had never seen it); every other known id is not live; not-live entries owned by the host
    are forgotten; a player whose token id is not in the snapshot has no token, and the roster is
    updated as in item 17.
- Reading:
  - `commandsSince(sinceId)` with `sinceId` below the snapshot's `uptoId` answers
    `{ commands: [], hasMore: false, snapshot: { uptoId } }`;
  - `snapshotPage({ offset }, ack)` answers `{ uptoId, elements, nextOffset }`, a page of at
    most 8 MB, `nextOffset` null on the last. Members of the session only.
- The join payload never contains the snapshot.

### Client

- A fresh editor (watermark 0) that is told there is a snapshot loads it page by page, applying
  each element as a remote add that stays out of the undo history, then sets its watermark to
  `uptoId` and carries on with `commandsSince(uptoId)`. If `uptoId` changes between pages, it
  starts over.
- A live editor that is told it is behind a snapshot (it was offline across a compaction) cannot
  catch up. It is rebuilt: a fresh editor instance, in the user's current view, which then loads
  the snapshot. The user is told the canvas was reloaded. Unsent changes of the old instance are
  dropped, as on any rebuild.
- The host's client answers `snapshotWanted` at the next quiet moment. If the hub refuses, it
  waits for another quiet moment, and tries no more often than every 30 seconds. With several
  host tabs, the first upload wins and the others stop when refused.
- If the host is away, nothing happens and the existing limits still protect the server.

## Where

`src/lib/server/PortalServer.js` (session record, `postCommand`, `commandsSince`, new handlers,
the join payload); `PortalStore.js` (catch-up, the outbox's idle state); `Editor.svelte` and
`editor/Editor.js` (taking the snapshot, the rebuild); possibly a small new module for
serializing the canvas, shared with `scene.js`.

## Acceptance

- Hub tests:
  - the accept and refuse cases of `snapshotBegin`, one by one;
  - ids continue after a compaction and `commandsSince` is right on both sides of the boundary;
  - a second compaction on top of the first;
  - an interrupted upload leaves everything as it was;
  - a snapshot over the size budget is refused and the log is untouched;
  - after a compaction a player can still move and remove their own token, cannot touch anyone
    else's, cannot place a token under an id that is live in the snapshot, and can still undo the
    removal of their own token;
  - a player who left (item 17) owns nothing afterwards.
- End-to-end, with `compactAfterCommands: 20`:
  - the host draws thirty strokes while two players move their tokens; a compaction happens (the
    hub's retained log gets shorter); a late joiner and a reloading player then have exactly the
    same element ids, positions and stacking order as the host;
  - after the compaction the host undoes something drawn before it, and that reaches everyone;
  - a player who was offline across the compaction comes back, is rebuilt, and matches;
  - a second compaction, and everyone still matches.
- Joining a compacted session transfers far less than joining the same session uncompacted. Show
  the two sizes.
- Every existing test passes.

## Traps

- `postCommand` computes a command's id as `session.commands.length + 1`, and `commandsSince`
  treats ids as array positions. Both stop being true. Find every place that assumes it.
- Scene loading gives elements new ids and re-bases their z-indexes. A snapshot must do neither:
  later commands refer to elements by id.
- A component the host's editor could not deserialize is not on the host's canvas, so a
  compaction drops it. Say so in the docs.
- The host's canvas is the source because it is what the host sees. Do not try to make the hub
  replay js-draw commands itself.

## The argument a reviewer must attack

"When the host's outbox is empty and it is not catching up, its canvas is exactly the result of
the commands with ids up to `uptoId`." In your report, give the argument for it, including
answers arriving during a catch-up, a command sent again after a reconnect, and two host tabs.
Then try to break it yourself before the reviewer does.

## Out of scope

Compacting without a host present. Hiding canvas content from players.

## Spec

Sections 4 (option), 4.2, 4.3 (`commandsSince`, the new events), 4.6 (ownership after a
snapshot) and 5.3.
