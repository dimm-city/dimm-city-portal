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

The snapshot **includes player tokens**. It leaves out local chrome: the backdrop image and
backgrounds, exactly what `sceneComponents` in `scene.js` leaves out, minus the token rule. The
grid is not a component and is not involved.

### The quiet moment

The host's client may take a snapshot only when **all** of these hold. Each one names a way the
canvas can differ from the log; none may be skipped.

1. **Nothing of its own is unanswered or unsettled.** The outbox is empty, and every answer has
   been dealt with: `Editor.js` puts a refused change right some time *after* its answer arrives
   (`onRefused` undoes one step in a later microtask, or rebuilds the editor on a 50 ms timer).
   Between the answer and that step the outbox is empty and the canvas still holds a change the
   hub never logged.
2. **Nothing from others is waiting.** No catch-up is in flight and no live command is in the
   queue.
3. **No command is still being applied.** js-draw applies some commands over several animation
   frames: `Editor.asyncApplyOrUnapplyCommands` in `node_modules/js-draw/dist/mjs/Editor.mjs`,
   used by unions with a chunk size and by transforms of large selections. `PortalStore.js`
   calls `apply` on a remote command without waiting for it, and js-draw announces the host's
   own command (`CommandDone`, which is what posts it) when the apply starts, not when it ends.
   So the hub can have answered a command that is half applied on the host's canvas.
4. **js-draw holds no temporary change of its own.** Its tools change `editor.image` without
   dispatching a command while the user is in the middle of something, and put it back or
   dispatch at the end:
   - the selection tool takes the selected elements off the image for the length of a drag
     (`addRemoveSelectionFromImage` in `tools/SelectionTool/Selection.mjs`);
   - the eraser applies its erasing as the pointer moves and dispatches on release
     (`tools/Eraser.mjs`);
   - the text tool erases an existing text element locally for as long as its input is open
     (`removeExistingCommand` in `tools/TextTool.mjs`), which can be minutes.

   So: no pointer is down on the canvas, and no text input is open. Read those three files in the
   installed js-draw, look for any other place that changes the image outside a dispatched
   command, and list each in your report with how the quiet moment excludes it.
5. **No scene load is running.** `loadScene` in `editor/scene.js` (as item 11 left it) posts a
   group of elements and puts it on the host's canvas only after the hub's answer (`settle`
   calls `applyPosted`). Between the answer and that step the outbox is empty, the hub has
   logged the elements, and the host's canvas does not hold them yet. This is the opposite
   direction from point 1: a snapshot taken there claims to cover commands whose elements it
   lacks. The whole time from a scene load's first post to its last `settle` is not quiet. It is
   the only place where the host posts before it applies; check that this is still so
   (`postSerializedCommand` has two callers) and say so in your report.

When all five hold, the client, **in one synchronous step**, serializes the components, computes
`uptoId = max(lastCommandId, the id of its own last accepted command)`, and emits
`snapshotBegin`. Because that is one tick, nothing can get in between. The upload that follows
may take as long as it needs: commands made meanwhile get ids above `uptoId` and are kept.

### Hub

- Option `compactAfterCommands`, default 2000. While a session holds more retained commands than
  that, it wants a snapshot: it emits `snapshotWanted({ sessionId })` to the host's sockets when
  the count first passes the threshold, and a host's join payload carries `snapshotWanted: true`
  while that is so.
- Upload, host sockets only, each with an ack:
  - `snapshotBegin({ uptoId, clientId, seq, count })`
  - `snapshotPart({ elements: [...] })`, as many as needed; each part respects the message size
    limit
  - `snapshotEnd()`
- One upload at a time per session. It is discarded if its socket disconnects or sends another
  `snapshotBegin`. A `snapshotBegin` from another socket while one is under way is refused, and
  so is an upload when none is wanted. A refused `snapshotBegin` is answered
  `{ ok: false, error, wanted }`, where `wanted` says whether the session still wants a
  snapshot, so the client knows whether to try again.
- **The hub checks the claim against its own records** at `snapshotBegin`, and refuses unless:
  `uptoId` is an integer no lower than the current snapshot's and no higher than the last
  command id; the last sequence number the host's seat has processed for `clientId` is exactly
  `seq` (a client id the seat has no record of must claim 0); and the last command the hub
  accepted from that client id has an id no higher than `uptoId`. This is the hub-side proof
  that the client's outbox really was empty. Item 11 gave each seat a table
  `clientId -> { lastSeq, lastAnswer }`; keep the id of the last accepted command in the same
  entry.
- Each element must be a plain object with a string `id` of at most 128 characters, a string
  `name` and a finite `zIndex`, JSON-safe and depth-limited like a command. Duplicate ids in one
  snapshot are refused. A snapshot's cost is counted like a command's (JSON length plus the
  charge per node) as the parts arrive, and the upload is refused as soon as it passes
  `maxLogBytes`.
- At `snapshotEnd`, with `count` elements received, in one step:
  - the snapshot replaces the previous one and commands with ids up to `uptoId` are dropped;
  - command ids keep counting from where they were. An id is never reused;
  - `maxCommands` counts retained commands;
  - **ownership: nothing is forgotten and nothing the hub already knows is changed.** An id in
    the snapshot that the hub has no entry for is recorded as live and owned by the host. Every
    existing entry keeps its owner and its `live` flag, and no seat's token changes. Two
    reasons. The ownership map already reflects every accepted command, including those after
    `uptoId`, which the snapshot does not cover: a player who places a token while the upload is
    under way must still have it afterwards. And an entry that is not live must stay known: if
    the hub forgot the id of an element the host erased, a player could place a token under
    that id, the host's later undo of the erase would put the old element back under the same
    id on the host's canvas only, and the clients would disagree from then on;
  - the session's cost (what `maxLogBytes` limits) becomes the snapshot's cost, plus the
    retained commands' cost, plus a charge for every ownership entry of its id's length plus
    64. The entries are now the only thing that grows without the log, and this charge is what
    bounds them. If that total is over `maxLogBytes`, the snapshot is refused and nothing
    changes.
- Reading:
  - `commandsSince(sinceId)` with `sinceId` below the snapshot's `uptoId` answers
    `{ commands: [], hasMore: false, snapshot: { uptoId } }`;
  - `snapshotPage({ offset }, ack)` answers `{ uptoId, elements, nextOffset }`, a page of at
    most 8 MB, `nextOffset` null on the last. Members of the session only.
- The join payload never contains the snapshot.

### Client

- A fresh editor (watermark 0) that is told there is a snapshot loads it page by page, applying
  each element as a remote add that stays out of the undo history, then sets its watermark to
  `uptoId` and carries on with `commandsSince(uptoId)`. Live commands wait in the queue
  meanwhile, as during any catch-up. If `uptoId` changes between pages, the editor is rebuilt
  and starts over.
- A live editor that is told it is behind a snapshot (it was offline across a compaction)
  cannot catch up. It is rebuilt, with the rebuild `Editor.js` already has for a `resync`
  answer: a fresh editor instance, in the user's current view, which then loads the snapshot.
  The user is told the canvas was reloaded. Unsent changes of the old instance are dropped, as
  on any rebuild. Do not add a second rebuild path.
- `canvasCurrent` (item 17: true while the editor has applied everything the hub's log holds;
  the host's question about a leaver's token waits for it) stays false while a snapshot is
  loading, and becomes true only when the catch-up after it is done.
- The host's client answers `snapshotWanted` at the next quiet moment. After a refusal that says
  a snapshot is still wanted it waits for another quiet moment, and tries no more often than
  every 30 seconds; after one that says none is wanted it stops. With several host tabs, the
  first upload wins.
- If the host is away, or never quiet, nothing happens and the existing limits still protect
  the server.

## Where

`src/lib/server/PortalServer.js` (session record, `postCommand`, `commandsSince`, new handlers,
the join payload; item 11's table is `sequences` on the player record); `PortalStore.js` and
`commandOutbox.js` (catch-up, the outbox's idle state, the id of the last accepted command);
`Editor.svelte` and `editor/Editor.js` (the quiet moment, taking the snapshot, the rebuild);
`editor/scene.js` (a scene load in progress); possibly a small new module for serializing the
canvas, shared with `scene.js`.

## Acceptance

- Hub tests:
  - the accept and refuse cases of `snapshotBegin`, one by one, including the `wanted` flag;
  - ids continue after a compaction and `commandsSince` is right on both sides of the boundary;
  - a second compaction on top of the first;
  - an interrupted upload leaves everything as it was;
  - a snapshot over the size budget is refused and the log is untouched;
  - after a compaction a player can still move and remove their own token, cannot touch anyone
    else's, cannot place a token under an id that is in the snapshot (whether or not the hub had
    seen that id before), and can still undo the removal of their own token;
  - a player places a token while an upload is under way (its command id is above `uptoId`):
    after `snapshotEnd` the roster still shows the token and the player can still move it;
  - a player cannot place a token under the id of an element the host erased before the
    compaction, and the host's undo of that erase is accepted afterwards;
  - the token of a player who left (item 17) is still nobody else's after a compaction: no
    player can add under its id, move it or remove it;
  - ownership entries are charged: with a small `maxLogBytes`, a host that keeps adding and
    erasing elements, compacting in between, is refused with the session-full error in the end,
    and the session's cost after a compaction is what the contract says.
- End-to-end, with `compactAfterCommands: 20`:
  - the host draws thirty strokes while two players move their tokens; a compaction happens (the
    hub's retained log gets shorter); a late joiner and a reloading player then have exactly the
    same element ids, positions and stacking order as the host;
  - after the compaction the host undoes something drawn before it, and that reaches everyone;
  - a player who was offline across the compaction comes back, is rebuilt, and matches;
  - a second compaction, and everyone still matches;
  - a compaction falls due while the host has an existing text element open for editing; the
    host then cancels the edit: a late joiner has that text. It must fail if the snapshot is
    taken while the input is open;
  - a compaction falls due while the host is dragging a selection: no snapshot is taken until
    the pointer is released, and a late joiner then matches the host;
  - a compaction falls due while the host loads a scene that goes out in several groups (hold
    back the hub's answers so the groups are apart): no snapshot is taken until the load has
    finished, and a late joiner then has every element of the scene. It must fail if a snapshot
    is taken between two groups.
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
- Serializing a large canvas in one synchronous step blocks the host's page for a moment. That
  is the price of an exact snapshot: components change in place, so their serialized form
  cannot be produced later.
- A seat remembers 16 client ids (item 11). A host editor whose client id was pushed out of
  that table is refused at `snapshotBegin` until it is rebuilt, which happens the next time it
  posts. Say so in the spec; do not work around it.
- Whether a text input is open and whether a pointer is down are not in js-draw's public API.
  Whatever you read them from, say what it is in your report, and make sure a test fails if a
  js-draw upgrade changes it.

## The argument a reviewer must attack

"At a quiet moment the host's canvas is exactly the result of the commands with ids up to
`uptoId`." In your report, give the argument for it, covering: answers arriving during a
catch-up; a command sent again after a reconnect; two host tabs; a refused change that has not
been rolled back yet; a command js-draw is still applying; a drag, an erase and a text edit in
progress; a scene load in progress. Then try to break it yourself before the reviewers do.

## Out of scope

Compacting without a host present. Hiding canvas content from players. Making js-draw apply
remote commands strictly one after the other (it does not today, with or without this item).

## Spec

Sections 4 (option), 4.2, 4.3 (`commandsSince`, the new events), 4.6 (ownership after a
snapshot) and 5.3.
