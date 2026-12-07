# 19: The smaller follow-ups (closes #19)

Read `../developer-rules.md` first, then the issue. The end-to-end suite the issue asks for is
item 00, and the lint script and the unused dependency are item 24. This brief is the rest. It
runs last, when nothing else is changing the same files.

## Contract

### Layout

- **The host's toolbar at about 700 px** is slightly wider than the window, so its last button
  sits partly past the right edge. Fix it so every button is inside the window from 375 px to
  1280 px.
- **The page is about 10 px wider than the viewport** at every width, because of a label inside
  js-draw's toolbar. Find the element and stop it widening the page. There must be no horizontal
  scrollbar on the page at any width.
- **Eraser and Text on a phone:** the narrow-screen rules in `editor/Editor.css` hide tools from
  the host to shorten the row, Eraser and Text among them. The owner has asked for those two
  back: at every width from 375 px up, the host's toolbar offers Eraser and Text and both work.
  The row must still fit the window (the layout rule above). Find out which tool each
  `nth-child` rule hides on the toolbar as it is now, stop hiding Eraser and Text, and change
  nothing else about which buttons a narrow host toolbar shows.

### Dice

A tab that reloads or reconnects while dice are rolling shows the result in its recent-rolls
list before the dice have landed for everyone else.

- The join payload gains `now`: the hub's clock when the payload was built. A roll's age is
  `now - roll.at`, which is free of clock differences between hub and browser.
- A roll in the join payload that is younger than the reveal time (6 seconds) is held back from
  the list until the rest of that time has passed. Older rolls are listed at once, as now.

### Housekeeping

- Remove the unused exports `backgroundUrl`, `showPlayerSettings`, `showSceneSettings`,
  `getPlayerToken` and `diceRoller` from `PortalStore.js` (item 16 may already have removed the
  last), and the unused stores in `DiceStore.js`. For each one, show that nothing imports it.
  Remove nothing that is merely suspicious.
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
