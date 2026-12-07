# 16: A client package that stands on its own (closes #16)

Read `../developer-rules.md` first, then the "Embedding the client in another site" section of
`docs/configuration.md`, which says where things stand.

## Goal

Another Svelte or SvelteKit site installs the package, renders `<Portal>`, and gets the whole
thing: canvas, dice, toasts, styles, icons and fonts. It works with server-side rendering switched
on, and it does not disturb the rest of the host page.

## Contract

- **`Portal` brings what it needs.** It renders its own dice roller and its own toast container
  and imports its own styles. The standalone page (`src/routes/+page.svelte`,
  `+layout.svelte`) stops supplying them.
- **Toasts must not collide with the host site's.** The host site may already use
  `@zerodevx/svelte-toast` with its own container; a second default container would show every
  toast twice. Give the portal's container a named target and push every portal toast to that
  target.
- **No global styles from the library.** `src/lib/components/styles.css` resets `*`, `html` and
  `body`. That belongs to the standalone page. What `Portal` imports must only style what is
  inside `.portal-container`. Split the file accordingly: page-level rules stay with the routes.
- **Safe to import and render on a server.** Importing the package entry and rendering `Portal`
  on the server must not throw. `Portal` loads the editor and the 3D dice with a dynamic import
  when it mounts, and renders a placeholder until then. The modules that touch `window` at
  import are js-draw (through `editor/Editor.svelte` and `editor/Editor.js`) and
  `@3d-dice/dice-box-threejs` (through `DiceRoller.svelte`); check for others.
- **One `assetsBase`.** A config value, default `''`, placed in front of every asset path the
  library uses, so the standalone app's paths do not change: `/assets/...` and `/dice/...`.
  Today those paths are hard-coded in `theme.css` (the font), `BootstrapIconProvider.js` (the
  icon sprite), `tokens.js` (the placeholder image), `DiceRoller.svelte` (textures and sounds)
  and `PortalStore.js`.
- **The assets ship in the package.** The files the library needs are included in the published
  package, and `docs/configuration.md` gives the copy step for an embedding site.
- **No CDN.** Icons come from the bundled sprite. `DCIconProvider.js` and `Dialog.svelte` use
  the icon font from a CDN today (`<i class="bi ...">`); move them to the sprite. `theme.css`
  imports a font from Google Fonts; the library must not fetch from third parties, so that
  import moves to the standalone page or goes.
- **Exports.** The package entry exports `Portal`, `player` and `requestDiceRoll`. Remove
  `diceRoller`: it is a snapshot taken at import and is always `undefined`.
- **Publishing is the owner's step.** Make `npm pack` produce a tarball that installs and works.
  Document the release steps in the README. Do not publish and do not add a publishing workflow.

## Where

`src/lib/index.js`, `Portal.svelte`, `DiceRoller.svelte`, `DiceStore.js`, `PortalStore.js`,
`StoreUtils.js` (toast calls), `styles.css`, `theme.css`, `icons/`, `editor/tokens.js`,
`src/lib/types.js`, `package.json` (`files`, `exports`), `src/routes/`, `docs/configuration.md`,
`README.md`.

## Acceptance

- A `node:test` test that loads the library entry through Vite's server-side module loader and
  renders `Portal` with `svelte/server`: it does not throw, and the HTML contains the
  placeholder.
- **A consumer check, from the tarball.** In a scratch directory, create a fresh SvelteKit app
  with server-side rendering on, install the tarball from `npm pack`, copy the assets as the
  docs say, set `assetsBase`, render `<Portal>`, and attach `createPortalServer` to its dev
  server as `docs/server-example.md` describes. Then, with Playwright: the page server-renders
  without error, two browser contexts create and join a session, draw, place a token and roll;
  the icons and the font load from the app's own origin; **no request leaves for another
  host**; a toast pushed by the host app to its own container is not shown by the portal's, and
  the other way round. Put the steps and results in your report. The scratch app is not
  committed.
- The standalone app looks and behaves as before: the end-to-end suite passes, and screenshots
  of the form and of a session at 1100 px and 375 px, before and after, are in your report.
- `npm run package` passes `publint`. The tarball's file list is in your report.

## Traps

- **CSS cannot read the config.** The font is declared in `theme.css` with an absolute URL.
  With `assetsBase` it has to be registered from script (the `FontFace` API), or the library
  has to do without it.
- The store module is a singleton: one `Portal` per page. Say so in the docs; do not try to
  lift that limit here.
- `svelte-package` copies `.svelte` files to `dist` uncompiled and does not rewrite asset URLs.
- js-draw's stylesheet (`js-draw/bundledStyles`) is imported by `Editor.svelte`. It must end up
  in the dynamically loaded part, and must still be applied.
- The dice box is created against the element id `#dice-container`. In a host page that id is
  global; pass the element instead if the library allows it.
- Keep `export const ssr = false` in the routes as it is. The server-rendering proof is the
  test and the consumer check, not the standalone app.

## Out of scope

Several portals on one page. A theming API. Publishing to npm.

## Spec

Section 5.1 (`assetsBase`, what `Portal` renders) and section 6 (what the package contains).
