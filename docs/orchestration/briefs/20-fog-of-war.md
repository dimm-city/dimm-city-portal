# 20: Fog of war (closes #20)

Read `../developer-rules.md` first, then the issue, which records what an earlier attempt got
right and wrong. Item 16, which this item needs, is merged.

## The branch as it is now

The brief was written before most of the branch existed. This is what you build on (the
pull-request head, with items 00, 24, 23, 17, 18, 11, 14 and 16 merged):

- **Toolchain** (item 23): SvelteKit 3.5, Vite 8, Node 22.17 or newer. No `$lib` alias and no
  `svelte.config.js`; `$app/state`, not `$app/stores`. js-draw is 1.33.0 (item 18).
- **The client package stands on its own** (item 16). `Portal.svelte` is what an embedding site
  mounts, and it brings its own toast container, dice box, styles, icons and fonts:
  - toasts: `import { toast } from './toast.js'`, never `@zerodevx/svelte-toast` directly;
  - icons: from the bundled Bootstrap Icons sprite. Toolbar buttons made in `editor/Editor.js`
    take an icon from `icons/DCIconProvider.js` (`spriteIcon('<bootstrap icon name>')`); Svelte
    markup uses `<svg class="bi"><use href="{assetUrl('/assets/bootstrap-icons.svg')}#name" />`
    as `Dialog.svelte` does. No `<i class="bi ...">`, no icon font, no CDN, no request to another
    origin;
  - styles: every rule applies only inside `.portal-container` (see the head of `styles.css`).
    A component's own `<style>` block is scoped by Svelte; anything you add to the shared CSS
    files follows the `:where(.portal-container)` pattern. `tests/e2e/package.spec.js` fails
    when the portal changes an element outside itself;
  - files under `static/` are addressed with `assetUrl()` from `./assets.js`;
  - **it renders on the server.** `tests/server/ssr.test.js` renders `Portal` in Node. Anything
    `Portal` imports must not touch `window` or `document` when the module loads or while it
    renders on the server;
  - the package entry `src/lib/index.js` exports `Portal`, `player`, `requestDiceRoll` and a
    read-only `sessionId`. Add no export.
- **Canvas commands are numbered and sent through an outbox** (item 11:
  `commandOutbox.js`, `postCommand({ data, clientId, seq })`). What this item adds is **not** a
  canvas command: it is session state with its own events and its own acks. It does not go into
  the command log and does not use the outbox.
- **Seats** (items 14 and 17): every player record is made by `newPlayer` in `PortalServer.js`.
  With an `authenticate` hook the seat belongs to the site's user, its name is the site's, and
  it stays (shown as not connected) when its user leaves; a host is found again by user id.
  The roster carries `tokenComponentId`.
- **End-to-end harness** (`tests/e2e/helpers/`): `fixtures.js` gives each test `participant`
  (a page in its own browser context) and `app` (its own server; a spec file sets hub options
  with `test.use({ hubOptions })`); `portal.js` has `createSession`, `joinSession`, `state`,
  `inApp`, `toasts`, `drawStroke`, `placeToken` and more. Read two existing spec files before
  writing yours.

Working next to you, in the same files:

- **Item 12 (log compaction)** is in review and will merge while you work. It changes
  `PortalServer.js` (the join payload gains `snapshotWanted`; new snapshot events),
  `PortalStore.js`, `editor/Editor.js` and `editor/scene.js`. Snapshots cover the canvas only;
  what this item adds is outside them.
- **The other wave-2 item** (chat, item 21, and fog of war, item 20, run in parallel). Both add
  a field to the join payload, a store and listeners in `PortalStore.js`, a toolbar control in
  `editor/Editor.js` and a section in the spec. Item 21 merges first; item 20 rebases onto it.
  Keep your additions in those shared places small and in one block each, so the rebase is easy.
- **Item 15 (rate limits and caps) is not merged.** Do not build a limiter. Say in your report
  what this item needs in item 15's table.
- Item 19 (later) changes the phone layout of the host's toolbar. Your 375 px checks are against
  the toolbar as it is on the head.

You will be told when something lands in a file you touch. Do not rebase unless told to.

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
- Fog events are rate-limited like the host's canvas commands by item 15, which is not merged.
  Build no limiter; say so in your report.

### Client

- The fog list lives in a store filled from the join payload and kept current by the hub's
  events. The overlay renders from the store.
- **The overlay** is a canvas element above js-draw's canvas, positioned with the viewport's own
  matrix, the way `editor/GridOverlay.js` positions the grid. It follows pan, zoom and rotation.
  It takes no pointer events.
- The host sees the fog at about half opacity. Players see it opaque.
- **The host's fog tool** is a js-draw tool: a subclass of js-draw's `BaseTool` (exported by
  js-draw 1.33), added to the host's tool controller, with a toolbar control to pick paint or erase and a brush width, plus
  buttons for "Cover all", "Undo fog" and "Clear fog". A js-draw tool receives pointer positions
  in canvas coordinates, so no pointer events are forwarded between elements. Players have no
  fog tool.
- "Hide fog" for the host is a local view toggle. It changes nothing for anyone else.
- **Scene files** carry the fog: saving writes the list, loading replaces the session's fog with
  the file's. A scene file without fog loads as before. Read `editor/scene.js` as it is now: a
  load posts the canvas elements in groups through the outbox (item 11) and leaves seated
  players' tokens out (item 17). The fog goes to the hub by the fog events, not in those groups.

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

New section 4.8 (fog: shapes, events, caps; 4.9 is taken by chat, item 21), the join payload in
4.2, and a fog paragraph in 5.6.
