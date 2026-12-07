# 24: Small tooling updates (closes #24)

Read `../developer-rules.md` first. This item changes dependencies, so you may run
`npm install`.

## Goal

The package metadata says what the project needs, `npm run lint` runs what CI runs, and the two
audit findings that sit in build tooling are gone.

## Contract

- `publint` to the latest 0.3.x (0.3.25 when this was written). Fix what it newly reports when
  the fix is a metadata line; list anything larger in your report.
- `"engines": { "node": ">=22" }`. CI runs Node 22 and Node 20 is past its end of life.
- `"license": "CC-BY-SA-4.0"`, which is what the `LICENSE` file is. This states the existing
  licence; it does not choose one.
- Remove `@neodrag/svelte`. Nothing imports it.
- `"lint": "eslint ."`. The Prettier check leaves the script, because the repository is not
  Prettier-clean and the script has never passed. The `format` script stays. Do not format the
  repository. CI calls `npm run lint` instead of `npx eslint .`.
- `svelte-adapter-azure-swa`: bump to the latest 0.22.x, **unless** the orchestrator tells you
  the owner has decided to drop the Azure deployment. In that case leave it alone; item 23
  removes it.

## Acceptance

- `npm ci` from a clean checkout succeeds.
- `npm run lint`, `npm run check`, `npm test`, `npm run test:e2e` pass.
- `npm run package` passes with no new `publint` warnings.
- `npm audit` before and after, both in your report. Expected: the `publint` chain is gone, and
  the Azure adapter's `esbuild` finding is gone if you bumped it.
- The `package-lock.json` diff touches only the packages named above and what they pull in.
  Show `git diff --stat` and name anything unexpected.

## Traps

- Do not run Prettier, not even on the files you touch.
- `overrides` in `package.json` (`ws`, `cookie`) stay as they are.

## Out of scope

SvelteKit, Vite, the Svelte plugin, adapter-node and TypeScript major versions: that is item 23.
