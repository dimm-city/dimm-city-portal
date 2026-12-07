# 21: Text chat for a session (closes #21)

Read `../developer-rules.md` first, then the issue, which records three defects of an earlier
attempt. Item 16, which this item needs, is merged.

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

People in a session can type to each other, and someone who joins late or reloads sees what was
said.

## Contract

### Hub

- `sendChat({ text })` from a member of a session. `text` is a string, trimmed, 1 to 500
  characters. Anything else is refused with `error`.
- A message is `{ id, playerId, playerName, text, at }`. `playerName` comes from the seat, never
  from the payload. `id` counts up per session.
- The hub keeps the most recent 100 messages on the session, broadcasts each new one to the whole
  session including the sender (`chatMessage`), and **puts the kept messages in the join
  payload**.
- **The hub does not escape the text.** Svelte escapes when it renders. Escaping twice is how
  `don't` became `don&#039;t` in the earlier attempt.

### Client

- Messages live in a store that the join payload fills and the `chatMessage` event appends to.
  **The event listener is registered in `connectPortal` with the others**, not by the panel when
  it mounts. In the earlier attempt the panel subscribed too late to get the history, and removed
  everyone's listeners when it unmounted.
- A chat panel that both roles open from a toolbar button. Text is rendered as text, never as
  HTML.
- While the panel is closed, the button shows that there are unread messages.
- The text box has a visible label. Enter sends; the box is cleared and keeps focus.
- **The panel must not cover the canvas controls**: not the toolbar, not the dice control, not
  the dialogs. On a narrow screen it may take the lower part of the screen, with the toolbar
  still reachable.
- Messages are not sent while offline: the box is disabled and says so.
- The store is cleared when the session ends or changes.

The markup and styles of `ChatPanel.svelte` on the branch of closed pull request #9 may be
reused (`git show origin/pr-9:src/lib/components/ChatPanel.svelte`; the branch is fetched in
your repository). Its logic may not. Whatever is reused has to meet the rules above: icons from
the sprite, styles that stay inside the portal, no icon font.

## Where

`src/lib/server/PortalServer.js` (session record, join payload, one handler); `PortalStore.js`
(store, listener, reset); a new `ChatPanel.svelte`; `editor/Editor.js` (the button);
`Portal.svelte`; `docs/`.

## Acceptance

- Hub tests: the name comes from the seat even when the payload supplies another; length and
  type checks; the history is capped at 100; the join payload carries it; a socket in no session
  is refused.
- End-to-end:
  - a message containing `don't <b>x</b> & more` appears on every client exactly as typed, as
    text;
  - a late joiner and a reloading player see the earlier messages;
  - a message that arrives while the panel is closed marks the button;
  - end the session, create another in the same page: chat works and is empty;
  - with the panel open at 1100 px and at 375 px, every toolbar button and the dice control can
    still be clicked;
  - keyboard only: open the panel, type, send, close.
- Every existing test passes.

## Traps

- Chat is rate-limited by item 15, which is not merged. Build no limiter; say in your report
  that chat belongs in its table at a burst of 10 and 30 a minute per seat.
- Dice results already reach everyone through toasts and the roll list. Do not route rolls
  through chat.
- js-draw takes keyboard shortcuts when the canvas has focus. Typing in the chat box must not
  trigger them, and after sending the box keeps focus.

## Out of scope

Private messages, emoji pickers, markdown, message editing or deletion, typing indicators, a
switch to turn chat off.

## Spec

New section 4.9 (chat: shapes, event, caps; 4.8 is left for fog of war, item 20), the join
payload in 4.2, and a chat paragraph in section 5.
