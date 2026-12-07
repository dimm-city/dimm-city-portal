# 23: SvelteKit 3, Vite 8, adapter-node 6 (closes #23)

Read `../developer-rules.md` first. This item changes dependencies, so you may run
`npm install`.

**This item is blocked on an owner decision.** `svelte-adapter-azure-swa` supports SvelteKit 2
only. Do not start until the orchestrator tells you the owner has chosen to drop the Azure Static
Web Apps deployment. If the owner keeps it, this item is not done and the issue stays open.

## Goal

The two audit findings rated high are gone: SvelteKit's runtime, which is bundled into the built
server, and Vite, which is the dev server. Everything works as before on the new versions.

## Contract

- Remove the Azure deployment from the repository: the `svelte-adapter-azure-swa` dependency, the
  `GITHUB_ACTIONS` branch in `svelte.config.js`, and
  `.github/workflows/azure-static-web-apps-deployment.yml`. Say in your report that the Azure
  resource and its repository secret are the owner's to remove.
- Upgrade together: `@sveltejs/kit` 3, `vite` 8, `@sveltejs/vite-plugin-svelte` 7,
  `@sveltejs/adapter-node` 6, `typescript` 6, and whatever else those require
  (`@sveltejs/package`, `svelte-check`, the ESLint Svelte plugin).
- Read the version requirements from the registry again and read each project's migration guide
  before changing code. The versions in the issue were read on 2026-12-07. Do not work from
  memory: these releases are recent.
- Remove the `cookie` override if SvelteKit 3 no longer needs it. Revisit the `ws` override.
- No behaviour change. If a migration forces one, stop and report it.

## Acceptance

Everything in the issue's "What to check" list, each with evidence:

- The dev-server plugin in `vite.config.js` still receives the HTTP server and attaches the hub
  under Vite 8.
- The end-to-end harness (Vite in middleware mode, item 00) still works.
- `server.js` still finds `build/handler.js` with the same shape under adapter-node 6.
- An unknown URL returns 404, not 500, in the dev server and in the built server.
- `npm run package` still produces `dist` with the `./server` export, and `publint` passes.
- `npm run lint`, `npm run check`, `npm test`, `npm run test:e2e` (both projects) pass.
- `npm audit` output, full and with `--omit=dev`. The target is no finding rated high.

## Traps

- The routes import `page` from `$app/stores` and `replaceState` from `$app/navigation`. Check
  what SvelteKit 3 did with them.
- `src/routes/+layout.js` sets `ssr = false` to keep error pages from returning 500. Do not
  remove it as part of the upgrade; the test is the 404.
- `svelte-package` writes `.svelte` files to `dist` uncompiled. Check that the consumer-facing
  output did not change shape.

## Out of scope

Rewriting stores to runes, or any other modernisation the upgrade does not force.

## Spec

Section 6: versions, the removed Azure adapter, and any changed command.
