# 15: Hub limits and rate limiting (closes #15)

Read `../developer-rules.md` first, then the issue and the comment on it. This item needs items
11, 12, 14, 20 and 21 merged.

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
  address.
- **The client address** is `limits.address(handshake)`, default `handshake.address`. Behind a
  proxy every connection has the proxy's address, so the embedder supplies the function.
  `server.js` reads `ADDRESS_HEADER`: when set, the address is the last comma-separated value of
  that request header.
- **Limits and starting defaults.** Tune the defaults by measuring; the rule they must meet is
  in Acceptance.

  | Limit | Default |
  |---|---|
  | live sessions in the process | 200 |
  | sessions created per address per hour | 10 |
  | joins per address per minute | 30 |
  | total log cost across all sessions | 1 GB |
  | canvas commands, host seat | burst 600, then 100 per second |
  | canvas commands, player seat | burst 60, then 20 per second |
  | reads (`commandsSince`, `snapshotPage`), per seat | burst 100, then 20 per second |
  | dice rolls (`requestDiceRoll`) per seat | burst 10, then 60 per minute |
  | chat messages (`sendChat`) per seat | burst 10, then 30 per minute |
  | fog events (`fogAdd`, `fogUndo`, `fogClear`), host seat | burst 1,001, then 20 per second |
  | a player seat's share of a session's retained commands | a quarter of `maxCommands`, and a quarter of `maxLogBytes` |

  Fog has its own bucket: a scene load sends one `fogClear` and up to 1,000 `fogAdd` at once
  (spec 4.8) before its canvas commands, more than the host's canvas burst. Not counted: the
  snapshot upload (`snapshotBegin`, `snapshotPart`, `snapshotEnd`), which the hub takes only from
  the host while a snapshot is wanted and bounds by `maxLogBytes`; `leaveSession`; `endSession`.
- **The total.** Every session's `logBytes` (item 12: the snapshot, the retained commands and the
  ownership entries) plus the cost of each snapshot upload under way, which can hold up to
  `maxLogBytes` while it lasts. Over the total, a command is refused like one over `maxLogBytes`
  and an upload part like an upload over `maxLogBytes` (`{ ok: false, error, wanted }`; the host
  tries again later). Chat and fog are bounded per session (spec 4.8, 4.9)
  and by the session cap; they are not part of the total.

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
  and 1,000 fog operations loads without a refusal.** Normal use must never meet a limit. If it does, the default is wrong.
- Existing hub tests that fill a log on purpose pass `limits: false` or an override, and say why
  in a comment.
- The memory measurement, with numbers.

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

Section 4 (the `limits` option and the cost constant), 4.3 (the refusal shapes), 4.8 and 4.9
(replace their "Rate limits" sentences), 5.3 (a refused read is asked again).
