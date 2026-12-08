# 19: The smaller follow-ups (closes #19)

Read `../developer-rules.md` first, then the issue. The end-to-end suite the issue asks for is
item 00, and the lint script and the unused dependency are item 24. This brief is the rest. It
runs last, when nothing else is changing the same files.

## The branch as it is now

Every other item is merged. What this brief touches, as measured on the branch head by the
orchestrator (fresh pages loaded at each width, host and one player in a session):

- **The host's tool row** (`div.toolbar-element.toolbar-tool-row`, from js-draw) has 12 children,
  in this order: 1 Page, 2 Image, 3 Pen 1, 4 Pen 2, 5 Pen 3, 6 Eraser, 7 Select, 8 Text, 9 Pan,
  10 Fog of war (item 20), 11 chat (item 21), 12 Roll Dice. A player's row has 5: Player Token,
  Select, Pan, chat, Roll Dice.
- **The narrow rules in `editor/Editor.css`** (container queries on `.editor-container`, host
  only): at 800 px and below `nth-child(4)` and `(5)` hide **Pen 2 and Pen 3**; at 600 px and
  below `nth-child(6)` and `(8)` hide **Eraser and Text**. Each hides what it was written for.
- **How far the host's row overflows:** at 1280 and 1100 px it fits. At 700 px it spans
  x = 352 to 832, three buttons past the right edge, and the page is 858 px wide. At 375 px, with
  four buttons hidden, it spans 16 to 400, one button past the edge, and the page is 426 px wide.
  The row's width pushes the editor's own boxes (`.imageEditorContainer` and the canvases) past
  the window.
- **Button size:** each tool button is 48 px wide (js-draw sets `min-width: 40px` and 8 px
  padding; the icon is 32 px), and the toolbar root has 16 px padding each side. At 375 px that
  leaves 343 px; the ten buttons the host must have there (twelve less Pen 2 and Pen 3) take
  480 px at their current size.
- **The extra 10 px** at every width, host and player, comes from js-draw's `label.long-label`.
- **Dice:** the hub stamps each roll with `at: Date.now()` (`PortalServer.js`, the `requestDiceRoll`
  handler) and keeps the recent ones in `session.diceRolls`; the join payload is built in
  `joinPayload`. The page seeds its list from `data.diceRolls` when it joins (`PortalStore.js`,
  `onSessionStarted`), and reveals a live roll when its dice settle or after `ROLL_REVEAL_MS`
  (6 s), through `reveals` and `flushReveals`.
- **Unused code**, checked with a search of `src/`, `tests/` and the docs:
  - `PortalStore.js`: `backgroundUrl`, `showPlayerSettings`, `showSceneSettings` and
    `getPlayerToken` are used nowhere. `diceRoller` is already gone (item 16; `ssr.test.js` checks
    it stays gone).
  - `DiceStore.js`: `showDiceConfig`, `availableDiceThemes` and `loadAvailableDiceThemes` are used
    nowhere outside the file (the last two only by each other). Removing them leaves the
    `getDiceThemes` import and `src/lib/components/getDiceThemes.js` unused: remove those too.
    `clearDiceDelay` is used by `processDiceResult` in the same file: keep it. `DiceStore.js` is not
    part of the package entry (`src/lib/index.js`).

## Contract

### Layout

- **The host's toolbar overflows the window** at 700 px and at 375 px, and fits at 1100 and
  1280 px (the numbers are above). Fix it so every button is inside the window from 375 px to
  1280 px.
- **The page is about 10 px wider than the viewport** at every width, because of a label inside
  js-draw's toolbar. Find the element and stop it widening the page. There must be no horizontal
  scrollbar on the page at any width.
- **Eraser and Text on a phone:** the narrow-screen rules in `editor/Editor.css` hide tools from
  the host to shorten the row, Eraser and Text among them. The owner has asked for those two
  back: at every width from 375 px up, the host's toolbar offers Eraser and Text and both work.
  The row must still fit the window (the layout rule above). Stop hiding Eraser and Text, and
  change nothing else about which buttons a narrow host toolbar shows (Pen 2 and Pen 3 stay hidden
  at 800 px and below). Ten buttons at their current size do not fit at 375 px: make them
  narrower at narrow widths, or let the row take a second line. Choose one, say which in your
  report, and show it in the screenshots.

### Dice

A tab that reloads or reconnects while dice are rolling shows the result in its recent-rolls
list before the dice have landed for everyone else.

- The join payload gains `now`: the hub's clock when the payload was built. A roll's age is
  `now - roll.at`, which is free of clock differences between hub and browser.
- A roll in the join payload that is younger than the reveal time (6 seconds) is held back from
  the list until the rest of that time has passed. Older rolls are listed at once, as now.

### Housekeeping

- Remove the unused code listed above, and only that. For each one, show in your report that
  nothing imports it. Remove nothing that is merely suspicious.
- `TODO.md`: delete the entries that are done or that an issue or this pull request now covers.
  Keep what is still a real intention and was not built. Do not add new ones.
- The styling half of `docs/configuration.md`: make it describe the CSS custom properties and
  files that exist after item 16. Remove what describes things that are gone.

## Acceptance

- End-to-end layout test: at 375, 700, 1100 and 1280 px, as host and as player, in a session and
  on the form, `document.documentElement.scrollWidth` equals `clientWidth`, and every toolbar
  button's box is inside the viewport. It fails on the base commit at 700 px.
- End-to-end: at 375 px wide the host picks Eraser from the toolbar and erases a stroke, and
  picks Text and adds a text element; both changes reach a player. It fails on the base commit.
- End-to-end dice test: a player reloads one second after a roll was requested; the roll is not
  in their list until about the time it is revealed for the others, and it is in the list
  afterwards.
- `npm run check` and `npx eslint .` are clean after the removals, and the package still builds
  (`npm run package`).
- Screenshots at the four widths, before and after, in your report.

## Traps

- The CSS rules that hide toolbar buttons on narrow screens are scoped to the host (`.host`).
  A player's toolbar must keep every button at every width; round one fixed a bug where those
  rules hid the player's dice button.
- Toolbar markup comes from js-draw and changed with item 18. Style what is there now.
- Do not format files. Do not tidy code that this brief does not name.

## Out of scope

A redesign of the toolbar. New documentation.

## Spec

Section 4.2 (`now` in the join payload) and 5.5 (the held-back roll).
