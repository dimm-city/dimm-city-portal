# 20: Fog of war (closes #20)

Read `../developer-rules.md` first, then the issue, which records what an earlier attempt got
right and wrong. This item needs item 16 merged.

## Goal

The Dream Master can hide parts of the map and reveal them during play. The host sees the fog
as a translucent layer and can work under it; players see it solid.

## Contract

### What fog is

Fog is session state of its own, not canvas content. It is an ordered list of operations in
canvas coordinates:

- `{ op: 'cover' }`: everything is fogged;
- `{ op: 'paint', width, points }`: a brush stroke that adds fog;
- `{ op: 'erase', width, points }`: a brush stroke that removes it.

Drawing them in order gives the fog. "Cover everything, then reveal room by room" is the usual
way a table uses it, which is why `cover` exists.

### Hub

- Host-only events: `fogAdd(op)`, `fogUndo()` (removes the last operation), `fogClear()`.
  Anything from a non-host is refused. Each is answered through an ack.
- An operation is checked like a command: JSON-safe, `width` a finite positive number, `points`
  an array of at most 2,000 `[x, y]` pairs of finite numbers.
- The list is capped at 1,000 operations and 1 MB of JSON. Past that, `fogAdd` is refused with a
  message telling the host to clear the fog. Nothing is dropped silently.
- Every change is broadcast to the session, and **the join payload carries the whole list**, so
  late joiners and reloads have it.
- Fog events are rate-limited like the host's canvas commands once item 15 is merged.

### Client

- The fog list lives in a store filled from the join payload and kept current by the hub's
  events. The overlay renders from the store.
- **The overlay** is a canvas element above js-draw's canvas, positioned with the viewport's own
  matrix, the way `editor/GridOverlay.js` positions the grid. It follows pan, zoom and rotation.
  It takes no pointer events.
- The host sees the fog at about half opacity. Players see it opaque.
- **The host's fog tool** is a js-draw tool: a subclass of js-draw's base tool, added to the
  host's tool controller, with a toolbar control to pick paint or erase and a brush width, plus
  buttons for "Cover all", "Undo fog" and "Clear fog". A js-draw tool receives pointer positions
  in canvas coordinates, so no pointer events are forwarded between elements. Players have no
  fog tool.
- "Hide fog" for the host is a local view toggle. It changes nothing for anyone else.
- **Scene files** carry the fog: saving writes the list, loading replaces the session's fog with
  the file's. A scene file without fog loads as before.

## Where

`src/lib/server/PortalServer.js` (session record, join payload, three handlers);
`PortalStore.js` (the store and the events); a new `editor/FogOverlay.js`; `editor/Editor.js`
(the tool and toolbar); `editor/scene.js`; `docs/`.

## Acceptance

- Hub tests: non-hosts are refused; malformed operations are refused; the caps; undo and clear;
  the join payload carries the list; a rejoining host still controls it.
- End-to-end:
  - the host covers everything: a player's canvas is opaque where the map was (read pixels from
    the overlay), and the host's is translucent;
  - the host erases a stroke: the same region is clear on the player's overlay, **and a straight
    stroke counts** (the earlier attempt drew nothing for one);
  - after the host pans, zooms and rotates, the revealed region is still over the same part of
    the map on both;
  - a late joiner and a reloading player see the same fog;
  - undo and clear reach everyone;
  - "Hide fog" on the host changes nothing for the player;
  - a player can still select and move their token under and beside fog, and the host can draw
    under fog;
  - save a scene with fog, load it into a new session, and the fog is there.
- At 375 px wide the host's fog controls are reachable.

## Traps

- **State the limit plainly in the docs and in the fog control's help text:** this hides things
  on screen. Every client still receives the whole canvas, so a player who opens developer tools
  can see under the fog.
- A token under fog is hidden, the player's own included. That is what fog means; do not
  special-case it.
- Redraw on viewport change must stay cheap with a thousand operations. Measure it.
- The earlier attempt stored every stroke after the first twice and kept undo local. Both are
  designed out here: the hub's list is the only list.
- The overlay must sit above the grid overlay or below it consistently. Choose, and make it the
  same on every client.

## Out of scope

Withholding canvas content from players on the hub. Line of sight, lighting, per-player vision.

## Spec

New section 4.8 (fog: shapes, events, caps), the join payload in 4.2, and a fog paragraph in 5.6.
