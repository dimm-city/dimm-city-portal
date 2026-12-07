# 23: SvelteKit 3, Vite 8, adapter-node 6 (closes #23)

Read `../developer-rules.md` first. This item changes dependencies, so you may run
`npm install`.

The issue names a blocker: `svelte-adapter-azure-swa` supports SvelteKit 2 only. That is settled.
The owner dropped the Azure Static Web Apps deployment, and its adapter, workflow and config
branch are already gone from the repository.

## Goal

The two audit findings rated high are gone: SvelteKit's runtime, which is bundled into the built
server, and Vite, which is the dev server. Everything works as before on the new versions.

## Contract

- Upgrade together: `@sveltejs/kit` 3, `vite` 8, `@sveltejs/vite-plugin-svelte` 7,
  `@sveltejs/adapter-node` 6 and `typescript` 6. Upgrade another package (`@sveltejs/package`,
  `svelte-check`, the ESLint Svelte plugin) only when a peer requirement of those forces it, and
  name the requirement in your report.
- `engines.node` in `package.json` (item 24 set `>=22`) becomes the highest Node version the
  upgraded packages require. SvelteKit 3.5.0 declared `>=22.17` when this was written; read it
  again. CI's `node-version: 22` resolves to the latest 22.x and stays.
- Read the version requirements from the registry again and read each project's migration guide
  before changing code. The versions in the issue were read on 2026-12-07. Do not work from
  memory: these releases are recent.
- Remove the `cookie` override if SvelteKit 3 no longer needs it. Revisit the `ws` override.
- No behaviour change. If a migration forces one, stop and report it.

## Acceptance

Everything in the issue's "What to check" list, each with evidence:

- The dev-server plugin in `vite.config.js` still receives the HTTP server and attaches the hub
  under Vite 8.
- The end-to-end harness (`tests/e2e/helpers/server.js` and `global-setup.js`) still works. It
  leans on Vite in four places; check each one under Vite 8 and change only what broke:
  middleware mode with `hmr: { server }` (otherwise Vite opens its WebSocket on a fixed port that
  instances fight over); the `e2e-no-watcher` plugin, which sets `config.server.watch = null` in
  `configResolved` because SvelteKit's own `server.watch` wins the config merge; a private copy
  of the dependency cache (`node_modules/.vite`) per instance; and the warm-up in global setup
  that fills that cache before any test. The proof is the suite passing twice in a row with no
  page reload in the middle of a test, once while another copy of the suite runs in a second
  tree.
- `server.js` still finds `build/handler.js` with the same shape under adapter-node 6.
- An unknown URL returns 404, not 500, in the dev server and in the built server.
- `npm run package` still produces `dist` with the `./server` export, and `publint` passes.
- `npm run lint`, `npm run check`, `npm test`, `npm run test:e2e` (both projects) pass.
- `npm audit` output, full and with `--omit=dev`. The target is no finding rated high.

## Traps

- The routes import `page` from `$app/stores`, `replaceState` from `$app/navigation` and `env`
  from `$env/dynamic/public`. Check what SvelteKit 3 did with them.
- **You run alongside five other items.** Keep to `package.json`, `package-lock.json`, the
  config files, `src/routes` and the test harness. If the upgrade forces a change under
  `src/lib`, make it as small as it can be and list the files in your report, because other
  developers are editing them. Other items change `package.json` too (the js-draw version,
  `files`, `exports`). When you rebase, never merge `package-lock.json` by hand: take the
  branch's `package.json`, apply your version changes to it, and let `npm install` write the
  lock file again.
- `src/routes/+layout.js` sets `ssr = false` to keep error pages from returning 500. Do not
  remove it as part of the upgrade; the test is the 404.
- `svelte-package` writes `.svelte` files to `dist` uncompiled. Check that the consumer-facing
  output did not change shape.

## Out of scope

Rewriting stores to runes, or any other modernisation the upgrade does not force.

## Spec

Section 6: versions and any changed command.
