# 21: Text chat for a session (closes #21)

Read `../developer-rules.md` first, then the issue, which records three defects of an earlier
attempt. This item needs item 16 merged.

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
reused. Its logic may not.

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

- Chat is rate-limited by item 15. If that item is already merged when you start, add chat to
  its table at a burst of 10 and 30 a minute per seat. If it is not, say so in your report so it
  is added there.
- Dice results already reach everyone through toasts and the roll list. Do not route rolls
  through chat.
- js-draw takes keyboard shortcuts when the canvas has focus. Typing in the chat box must not
  trigger them, and after sending the box keeps focus.

## Out of scope

Private messages, emoji pickers, markdown, message editing or deletion, typing indicators, a
switch to turn chat off.

## Spec

New section 4.9 (chat: shapes, event, caps), the join payload in 4.2, and a chat paragraph in
section 5.
