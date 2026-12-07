# 00: A committed end-to-end suite (part of #19)

Read `../developer-rules.md` first.

## Goal

The browser behaviour that was verified by hand for pull request #10 is protected by tests in the
repository that run in CI. Every later work item adds its own tests to this suite, so the harness
you build here has to make that easy.

## Contract

- **Playwright Test.** Add `@playwright/test` as a dev dependency, pinned to the exact version
  that is preinstalled in the agent sandbox, so the sandbox's browser is found without a
  download. Find it with:

  ```bash
  node -e "console.log(require('playwright/package.json').version)"
  ```

  It was 1.63.0 when this was written. Never run `playwright install` in the sandbox. CI installs
  its own browser.
- **Layout.** `playwright.config.js` at the root. Tests in `tests/e2e/*.spec.js`. Helpers in
  `tests/e2e/helpers/`. Script `"test:e2e": "playwright test"`. `npm test` stays the hub tests
  only.
- **The harness starts the app itself.** A helper starts an HTTP server on a free port, a Vite
  dev server in middleware mode on it, and Socket.IO at `/portal-hub` with
  `createPortalServer(io, hubOptions)`. It returns the URL and a `close()`. A spec file passes
  the hub options it needs (the default is `{ diceRules: dimmCityDice }`, the same as the real
  servers). Later items depend on this: they need a hub with a low compaction threshold, an
  authentication hook, small limits, a storage directory.
- **Reading the canvas.** The canvas is not DOM. In the Vite dev server a page can reach the
  app's live modules: `await import('/src/lib/components/PortalStore.js')` returns the same
  instance the app uses, so a test can read the stores and, through the `editor` store, the
  elements on the canvas (ids, bounding boxes). `reference/lib.cjs.txt` shows the technique
  (`state`, `ev`, `bboxes`, `tokenInfo`, `hubLog`). Use it to **read**. Drive the app the way a
  user does, with clicks and keys on accessible names. Use a raw socket emit only for what no UI
  can do (a malicious or malformed post).
- **No sleeping.** The scripts in `reference/` wait with fixed sleeps. Port them to
  `expect.poll` or `waitForFunction` on the state you are waiting for. A fixed wait is allowed
  only to show that something did *not* happen.
- **One participant per browser context**, so each has its own storage.
- **`retries: 0` and `trace: 'off'`** in the config. A test that fails now and then is a defect
  to fix, not to retry.
- **Every spec fails on a page error.** Collect `pageerror` in the shared fixture and assert the
  list is empty at the end of each test.
- **A production smoke test** in its own Playwright project: `npx vite build`, start
  `node server.js` on a free port, then create a session, join it by the invite link in a second
  context, and roll. DOM assertions only (the module import trick does not exist in a build).
- **CI.** Add a job to `.github/workflows/ci.yml` that installs the browser
  (`npx playwright install --with-deps chromium`) and runs both projects. Upload the Playwright
  report as an artifact when it fails.

## Behaviours to cover

Port these from `reference/e2e.cjs.txt`. Group them into a handful of spec files by area.

1. Create and join: the host's display name is their name and the session name is the portal
   name; there is no password field; in a session the address bar shows
   `?mode=join&session=<id>`.
2. The roster lists the same players on every client; a player's local profile fields survive
   joining.
3. A host stroke and a player's token appear on every client with the same element ids and
   positions.
4. A player pressing Ctrl+D on their token: refused, all canvases still identical, the hub log
   did not grow, the player is told.
5. A player cannot draw: the pen shortcut and a drag add nothing anywhere.
6. The host reloads: same session, still host, same canvas, "End Session" still there.
7. A player goes offline, the host draws meanwhile, the player comes back: same canvas
   everywhere, and the roster's `connected` flag followed.
8. Dice: one toast per roll on every client naming the roller; the roll appears in the recent
   list; while a participant's own roll is in progress their dice buttons are disabled and
   another participant's are not.
9. Save scene, end the session, create a second session in the same page, load the scene, a
   player joins afterwards: the strokes match the original on every client.
10. The host duplicates a selection: the copies have the same ids on every client.
11. A player posts an image that cannot be decoded: nobody's canvas goes blank, and a late
    joiner draws normally.
12. The grid overlay exists on a player's canvas and does not take pointer events.
13. Two tabs of one player share a seat; leaving in one returns the other to the form.
14. At 375 px wide a player still has a visible "Roll Dice" button.

## Acceptance

- `npm run test:e2e -- --trace off` passes three times in a row in the sandbox, in under about
  three minutes each.
- For at least five of the behaviours above, break the product code that provides it and show
  the matching test fails. Good candidates: the player tool restriction in `Editor.js`, saving
  credentials in `PortalStore.js`, `disabled={$rollBusy}` in `DiceMenu.svelte`, the hub's
  exclusion of non-token player commands, the narrow-screen CSS scoping in `Editor.css`.
- The CI job is in the workflow file. It can only be seen running once a pull request exists;
  say so in your report rather than claiming it passed.

## Traps

- The Vite config's own plugin attaches a hub only when `server.httpServer` exists. In
  middleware mode it does not, so your harness's hub is the only one. Confirm that; two hubs on
  one path would be a silent mess.
- In middleware mode Vite opens its hot-reload WebSocket on a fixed port (24678) unless it is
  given the HTTP server or hot reload is switched off (`createWebSocketServer` in
  `node_modules/vite/dist/node/chunks`). Several harness instances at once, in one run or in two
  worktrees, would collide on it. The tests do not need hot reload.
- Every Vite instance in a tree shares the dependency cache in `node_modules/.vite`. CI always
  starts with none. Run the suite once from a cold cache (delete that directory first) with the
  worker count CI will use, and make sure a page reload forced by dependency optimisation cannot
  fail a test.
- Playwright writes `test-results/` and `playwright-report/`. Add them to `.gitignore` and to
  the ESLint ignores; `playwright.config.js` and everything under `tests/e2e/` must pass
  `npx eslint .`.
- The app loads an icon font and a stylesheet from CDNs. The sandbox blocks them, so icons are
  blank there. Select controls by role and accessible name, never by icon.
- Confirm dialogs (`End Session`, `Leave Session`) are `window.confirm`: accept them with
  `page.on('dialog')`.
- A roll is revealed when the dice settle, or after 6 seconds when the 3D roller cannot finish
  (it often cannot in a headless browser). Poll for the toast with a 15 second limit.
- js-draw's internals (`.imageEditorContainer`, `canvas.dryInkCanvas`, toolbar classes) will
  change with the js-draw upgrade (item 18). Keep every such selector in one helper file.
- The token button's container class is misspelled in the source (`token-selector-contianer`).
  Do not fix it in this item; select the button by its role.
- Dice results are random. Assert on the shape of what is shown (who rolled, an outcome name
  from the ladder, the numbers), not on values. `reference/force-dice.cjs.txt` shows how rolls were
  forced in round one by replacing `crypto.randomInt` in the hub process; use it only if a test
  truly needs a fixed result.

## Out of scope

Unit tests for the client stores. Visual snapshot tests. Any change to product code.

## Spec

Add a short "End-to-end tests" paragraph to section 6: how to run them and how the harness
starts the app.
