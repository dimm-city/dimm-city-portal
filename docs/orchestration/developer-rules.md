# Rules for every developer agent

You are building one work item of a larger plan. Your brief in `briefs/` says what to build.
`spec.md` says how everything else behaves. These rules apply to every item.

## Before you write code

1. Read your brief, then the sections of `spec.md` it names, then the code it names. Read the
   issue the brief closes (`gh api repos/dimm-city/dimm-city-portal/issues/<n>`).
2. The brief's **Contract** section holds decisions that are already made. Build them. If you
   find one is wrong or cannot work, stop and say so in your report with the evidence; do not
   quietly build something else, and do not quietly build the wrong thing either.
3. Anything the brief does not decide: choose the simplest thing that meets the acceptance list,
   and state the choice in your report.

## While you work

- **Minimum code.** No options, hooks, modes or abstractions that the brief does not ask for. If
  you wrote 200 lines and 50 would do, rewrite it.
- **Surgical changes.** Every changed line traces to your brief. Do not reformat, rename or tidy
  neighbouring code. The repository is not Prettier-clean: never run Prettier over existing
  files. Match the style of the file you are in (tabs in most).
- **Existing code is not a specification.** If the code contradicts the brief, the code changes.
  Do not build around something "to be safe".
- **Subtract before you add.** When your change makes something unnecessary, delete it: the
  imports, variables and functions your change orphaned. Do not delete dead code that was already
  dead; list it in your report.
- **Do not invent restrictions.** Nothing may be refused, disabled or rate-limited unless the
  brief says so or stable play needs it and you can show why.
- **The hub knows no game.** Dimm City rules live only in `src/lib/server/dimmCityDice.js`.
- **The library is portable.** Nothing under `src/lib` imports `$app/*` or `$env/*`. Deployment
  details reach it through props and config.
- **The rulebook is private.** The only rulebook text allowed in this repository is what
  `dimmCityDice.js` already contains: five outcome names, their ranges and their one-line
  descriptions. Add no other rulebook wording, anywhere.
- **Nothing you write names an AI model**: not in code, comments, docs, commit messages or
  reports that will be pushed.
- Every handler on the hub survives any payload (`undefined`, wrong types, a missing ack) and
  never throws out of the handler. Session and player always come from `socket.data`, never from
  the payload.
- Tests come with the change. A hub change has `node:test` tests in `tests/server/`. A change a
  user can see has a Playwright test in `tests/e2e/`. A test must fail when the behaviour it
  protects is removed: check that by breaking the code once, and say in your report which break
  you tried for which test.
- Update `spec.md` in the same change: the sections your brief lists, plus anything else your
  change made untrue. Update `README.md` and `docs/` where they describe what you changed.

## Your workspace

- You work in your own git worktree on your own local branch, with your own `node_modules`.
  Commit to that branch as you go. Never push. Never touch another worktree or the integration
  branch.
- Do not run `npm ci` or `npm install` unless your brief changes dependencies. `npm install`
  rewrites `package-lock.json` even when nothing changed; if your item does not change
  dependencies, the lock file must come out byte-identical.
- Use the dev-server port your task gives you. Saving a file under `src/lib/server/` restarts the
  Vite dev server (the Vite config imports the hub), so expect that. Vite 8 allows one `vite dev`
  per checkout: stop yours before you start another, and run one end-to-end run at a time.
- There is no `$lib` alias (SvelteKit 3): the routes import `src/lib` by relative path.
- Scratch files go in the scratch directory your task names, never in the repository. Remove
  build output you create (`dist`, `build`, `.svelte-kit/output`) before you finish.

## Gates you run before you report

```bash
npm test
```

```bash
npx eslint .
```

```bash
npm run check
```

```bash
npm run test:e2e -- --trace off
```

All four pass with zero errors (`npm run check`: 0 errors and 0 warnings). Until the end-to-end
suite exists (work item 00), skip the last one and say so.

## Your report

Write it for someone who will check every claim.

1. What you built, in a few lines, and the files you changed.
2. Each acceptance point from the brief, with the command you ran and its real output (trimmed).
3. Which break you tried for each new test, and that the test failed.
4. Every deviation from the brief or from `spec.md`, and why.
5. What you did not do, what you are unsure about, and dead code you noticed.

"All green" without the output is not a report. A wrong "done" costs more than an honest "this
part failed".
