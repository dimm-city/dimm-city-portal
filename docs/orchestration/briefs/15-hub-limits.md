# 15: Hub limits and rate limiting (closes #15)

Read `../developer-rules.md` first, then the issue and the comment on it. This item needs items
11, 12, 14, 20 and 21 merged.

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

- **Item 13 (persistence)** is built at the same time. It changes `PortalServer.js` (a
  `storage` option; `joinSession` and the rejoin at connection may load a session first;
  session creation and removal) and `PortalStore.js`. Item 15 merges first and item 13 rebases
  onto it: keep your additions in those files in few, separate blocks, and do not reshape code
  you do not need to change.

You will be told when something lands in a file you touch. Do not rebase unless told to.

## Goal

One client, or one address, cannot exhaust a public hub: not by creating sessions, not by
flooding events, not by filling a shared log. Normal play never meets a limit.

## Contract

- One option on `createPortalServer`: `limits`, an object. Every field has a default; a field set
  to `Infinity` switches that one limit off; `limits: false` switches all of them off (for an
  embedder with its own limiter, and for tests that fill a log on purpose).
- **No new dependency.** A token bucket is a few lines.
- **Who is counted.** Events inside a session are counted per **seat**, not per socket: a new
  socket must not reset the count. `createSession` and `joinSession` are counted per client
  address. What is shared by the whole process (live sessions, the total log cost, what the hub
  has not yet sent) is capped, and one address may hold at most a share of each cap
  (`addressShare`), so that one address alone cannot use a cap up. A session counts for the
  address that created it.
- **The client address** is `limits.address(handshake)`, default `handshake.address`. Behind a
  proxy every connection has the proxy's address, so the embedder supplies the function.
  `server.js` reads `ADDRESS_HEADER`: when set, the address is the last comma-separated value of
  that request header.
- **Limits and starting defaults.** Tune the defaults by measuring; the rule they must meet is
  in Acceptance.

  | Limit | Default |
  |---|---|
  | live sessions in the process | 200 |
  | an address's part of each process-wide cap (`addressShare`) | a quarter |
  | sessions created per address per hour | 10 |
  | joins per address per minute | 30 |
  | total log cost across all sessions | 1 GB |
  | what the hub has not yet sent, across the process (`unsentBytes`) | 256 MB |
  | canvas commands, host seat | burst 600, then 100 per second |
  | canvas commands, player seat | burst 60, then 20 per second |
  | reads (`commandsSince`, `snapshotPage`), per seat | burst 100, then 20 per second |
  | dice rolls (`requestDiceRoll`) per seat | burst 10, then 60 per minute |
  | chat messages (`sendChat`) per seat | burst 10, then 30 per minute |
  | fog events (`fogAdd`, `fogUndo`, `fogClear`), host seat | burst 2,002, then 100 per second |
  | a player seat's share of a session's retained commands | a quarter of `maxCommands`, and a quarter of `maxLogBytes` |

  Fog has its own bucket: a scene load sends one `fogClear` and up to 1,000 `fogAdd` at once
  (spec 4.8) before its canvas commands, more than the host's canvas burst. Two scenes loaded one
  after the other are normal use (the host picked the wrong one), so the burst holds two loads
  and refills one load in ten seconds. Not counted: the
  snapshot upload (`snapshotBegin`, `snapshotPart`, `snapshotEnd`), which the hub takes only from
  the host while a snapshot is wanted and bounds by `maxLogBytes`; `leaveSession`; `endSession`.
- **The total.** Every session's `logBytes` (item 12: the snapshot, the retained commands and the
  ownership entries) plus, for each snapshot upload under way, how far it would take its session
  above that session's `logBytes` now. A snapshot replaces what it covers, so it normally costs
  no more than the log it replaces, and a session at the total can still compact; only a snapshot
  bigger than its log counts, by the difference, checked on every part and at `snapshotEnd`.
  Over the total, or over the creating address's share of it, a command is refused like one over
  `maxLogBytes` and an upload like an upload over `maxLogBytes` (`{ ok: false, error, wanted }`).
  Chat and fog are bounded per session (spec 4.8, 4.9) and by the session cap; they are not part
  of the total.
- **What the hub has not yet sent.** Socket.IO queues what the hub sends a connection without
  any cap. A connection that stops reading leaves all of it in the hub's memory: read answers,
  join answers, and every broadcast to its session (commands, fog, chat, rolls, the roster).
  Counting requests cannot bound that.
  - **What is counted.** For each connection, what the hub has handed Socket.IO for it and the
    network has not yet taken:
    - the bytes in its write buffer, counted as engine.io creates each packet and no longer
      counted once it hands them to the transport (the `packetCreate` and `flush` events on
      `socket.conn`);
    - plus what the transport holds and has not yet written (WebSocket: its `bufferedAmount`).
    A connection closed is counted as nothing. Do not count "everything since the connection was
    last idle": a reader that keeps up but is never idle at the moment of a send would be counted
    without end and dropped.
  - **The caps.** `unsentBytes` caps these counts across the process, and an address's
    connections together by its share of it.
  - **Measuring.** What is counted is real bytes, as above. To decide before sending a read or a
    join answer, estimate the answer by the size the hub already has for it where it has one (a
    command's cost, `fogCost`), otherwise by its JSON length.
  - **Broadcasts are overcounted, on purpose.** A broadcast is encoded once and shared by every
    connection it goes to, so counting it once per connection overstates the memory. That is
    accepted: it keeps the rule simple and errs on the safe side.
  - **Reads.** A read (`commandsSince`, `snapshotPage`) whose answer would pass either cap is
    refused like a read over its rate (`retryAfterMs`), and the client asks again.
  - **Joins.** A join (`createSession`, `joinSession`, the rejoin at connection) whose answer
    would pass either cap is refused before anything changes.
    - `createSession` and `joinSession` answer with the error shape and `retryAfterMs`.
    - A rejoin at connection is refused by disconnecting the connection before it is bound. Its
      page tries again as after any drop.
  - **Everything else.** Anything else that would pass either cap is not sent: the connection it
    was for is disconnected. Its page reconnects as after any drop and catches up with reads.
  - **Cost of checking.** Checking one send must not walk every connection, nor every packet a
    connection holds. Keep each connection's count, and its address's and the process's, as
    running totals. The transport's part changes without an event: refresh it when sending to
    that connection, and recount the connections a cap counts only when that cap would be
    passed.

- **Nothing is dropped silently.**
  - An event with an ack is refused through the ack: `{ ok: false, error, retryAfterMs }`. For a
    canvas command that is an ordinary refusal: it uses its sequence number (item 11) and the
    sender's editor undoes it and says why.
  - An event without an ack gets `error({ message, action, retryAfterMs })`.
  - A refused read answers `{ ok: false, error, retryAfterMs }`. Today the client takes an answer
    without `commands` as the end of the log and an answer without `elements` as a compaction
    (`catchUp` and `loadSnapshot` in `PortalStore.js`): it must instead wait `retryAfterMs` and
    ask for the same page again.
- **The share** counts a seat's commands still in the retained log, and their cost, so it is
  recounted when a compaction (item 12) drops commands. Without it one player can fill a session:
  a token placed again and again with a 1 MB image fills the default `maxLogBytes` in seconds.
- **When a snapshot is wanted.** A share per seat does not stop several seats filling a session
  together. Nor does it stop an address's sessions filling its share of the total, or all
  sessions filling the total. So a snapshot is wanted (item 12) past `compactAfterCommands`
  retained commands, as now, and also when a command is refused because something is full.
  - **What can be full:** the session (`maxLogBytes`, `maxCommands`), a seat's share, the
    address's share of the total, or the total.
  - **Which sessions then want one:** every session that counts toward what is full and whose
    retained commands cost at least as much as the refused command.
    - For the session or a seat's share: that session.
    - For an address's share: the sessions that address created.
    - For the total: every session.
  - **The host is told** as for any other reason a snapshot is wanted.
  - **Why the cost condition.** Churn (a token placed and removed again and again) is folded into
    a snapshot instead of filling a session, a share or the total for good. A command refused
    with less than its own cost retained cannot be helped by a compaction, so it wants none.
  - There is no other trigger. The trigger at half of `maxLogBytes` is gone: this replaces it.
- **The memory charge.** A command's cost is its JSON length plus 32 per node, and the issue
  notes that this undercounts very small values. Measure the real heap cost per node for the
  small shapes (numbers, short strings, small arrays) with a script, set the constant from the
  measurement, and put the numbers in your report.

## Where

`src/lib/server/PortalServer.js`; `server.js` (`ADDRESS_HEADER`); `PortalStore.js` for refused
reads, and the `error` handler only if it needs the new fields; `docs/configuration.md` and
`docs/server-example.md`.

## Acceptance

- Hub tests for every row of the table, written so they do not wait on real time (use tiny
  windows or mocked timers; no test sleeps longer than about 100 ms).
- A new socket for the same seat does not reset that seat's buckets.
- An over-limit command is answered, never ignored, and the sender's next command is still in
  sequence.
- With a session at a player's share, that player's commands are refused and the host's are not;
  after a compaction the player can post again.
- A refused `commandsSince` or `snapshotPage` is asked again after `retryAfterMs`, and the
  canvas ends up the same as the host's (an end-to-end test with a tiny read limit).
- **With the default limits on, the whole end-to-end suite passes, and a scene with 500 elements
  and 1,000 fog operations loads without a refusal, twice in a row.** Normal use must never meet a limit. If it does, the default is wrong.
- Existing hub tests that fill a log on purpose pass `limits: false` or an override, and say why
  in a comment.
- The memory measurement, with numbers.
- Hub tests, each with limits small enough to run in well under a second:
  - **Reads:** a player that asks for reads and stops reading its socket does not take the hub's
    unsent data past either cap.
  - **Broadcasts:** a connection that stops reading while its session receives commands, or fog,
    is disconnected before its address passes its part of `unsentBytes`.
  - **Rejoins:** connections that rejoin a session and never read are refused once the address's
    part is used, and the seat is unchanged.
  - **Shares:** one address cannot hold more than its share of the live sessions or of the total.
  - **Compacting when full:**
    - a session at the total can still compact;
    - a log filled by several seats placing and removing a large token asks for a snapshot, and
      after it the host can post again;
    - the same when the session's snapshot already costs more than half of `maxLogBytes`;
    - an address at its share of the total with no session past `compactAfterCommands`: a
      refused command makes its sessions want a snapshot, and after the host compacts, it can
      post again;
    - the same for the process-wide total.
  - **Pins:** the address's part of the unsent cap; `snapshotPage` answers counted; fog refills
    one scene load in ten seconds; every default in the table.

## Traps

- A per-address join limit that is too low locks out a table sharing one network. Thirty a
  minute is the floor, not a target.
- Rate-limit state is per hub: two hubs in one process stay independent.
- Do not key anything by socket id.
- Bucket state must not grow without bound: forget an address once its bucket is full again, and
  a seat's buckets go with the seat.
- `authenticate` (item 14) already decides who may create a session. Do not duplicate that here.

## Out of scope

Banning. Limits configured per session. Persisting rate-limit state.

## Spec

Section 4 (the `limits` option and the cost constant), 4.3 (the refusal shapes and when a snapshot is wanted), 4.8 and 4.9
(replace their "Rate limits" sentences), 5.3 (a refused read is asked again). Remove the #15 row from section 2 ("Not built yet").
