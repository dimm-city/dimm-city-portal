# 17: Token ids in the roster (closes #17)

Read `../developer-rules.md` first.

## Goal

Every client knows which canvas element is each player's token. The host's saved scenes leave
tokens out by identity instead of by guessing from a label, and a player who leaves does not
leave an ownerless token behind unnoticed.

## Contract

**Hub**

- `PublicPlayer` becomes `{ id, name, connected, tokenComponentId }`. `tokenComponentId` is
  `null` when the player has no token. The host's is always `null`.
- The hub sends `playersUpdated` when, and only when, an accepted command changed some player's
  `tokenComponentId`: a player places or removes their token, a player undoes a removal, the host
  erases a player's token, the host undoes that. Compare before and after the command. **Moving a
  token sends nothing.** Tokens move constantly; a roster broadcast per move would be noise.
- When a non-host leaves for good (`leaveSession`, the seat is deleted), the session's ownership
  map is left as it is. The leaver's entries stay under the seat that no longer exists, so their
  ids stay taken: no other player can place a token under one of them, and the host can still
  erase and restore the element. Do not hand the entries to the host and do not delete them.
  (An earlier version of this brief asked for a hand-over. It had no effect anyone could
  observe, so no test could protect it, and item 12 no longer needs it.)

**Client**

- A participant's own token id still comes from the join payload and from `postCommand` acks, as
  now. The roster is how they learn *other* players' tokens. Do not make the roster a second
  source for one's own.
- **Saving a scene** leaves out the elements whose ids are the `tokenComponentId` of a current
  seat. It no longer looks at the image label. The label (`Token: <name>`) stays as the image's
  alt text, but nothing decides by it any more.
- **When a player leaves**: if a roster update removes a player who had a `tokenComponentId`,
  and that element is on the host's canvas, the host is asked with `window.confirm`:
  "<name> left the session. Remove their token from the board?" On yes, the host's editor
  erases that element through the normal path, so it is shared and can be undone. On no it stays
  as an ordinary element. Only the host is asked. This is the same pattern as the existing
  "End Session" and "Leave Session" confirms.

## Where

`publicPlayer`, the end of the `postCommand` handler, `trackHostEffects` and `leaveSession` in
`src/lib/server/PortalServer.js`; `onPlayersUpdated` in `PortalStore.js`; `sceneComponents` in
`editor/scene.js`; `Editor.js` for the host's prompt.

## Acceptance

- Hub tests: the roster in the join payload and in `playersUpdated` carries token ids; an update
  is sent on place, remove, undo of remove, host erase and host undo of erase; none is sent on a
  move or on a host command that touches no token.
- Hub test: after a player with a token on the board leaves, a second player cannot place a
  token under the id of the leaver's token or of a token the leaver removed earlier, and the
  host can still erase and restore the leaver's token. It must fail if the leaver's entries are
  deleted when they leave.
- End-to-end: with a player's token on the board and a host image whose label starts with
  "Token: ", the saved scene contains the host image and not the token.
- End-to-end: a player leaves, the host accepts the prompt, the token is gone on every client;
  in a second run the host declines and it stays.
- Every existing test still passes.

## Traps

- With two host tabs, both ask. If the first already removed the element, the second finds
  nothing under that id and must do nothing.
- A disconnect is not a leave. The seat and the token stay, and nobody is asked anything.
- After item 14, a signed-in player who leaves keeps their seat and their token, and nobody is
  asked. You do not need to build that; do not make it harder.

## Out of scope

A "remove player" action for the host. Showing whose token is whose on the canvas.

## Spec

Sections 4.2 (`PublicPlayer`), 4.3 (`leaveSession`, `postCommand`), 4.4, 5.2 and the scene-file
paragraph of 5.6.
