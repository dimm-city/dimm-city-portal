# Brief for a reviewer

You are reviewing one work item before it is merged into the pull-request branch. Your job is to
find what is wrong with it. You are not here to confirm that it works.

## What you are given

- A commit range: the integration branch head and the frozen commit of the work item.
- A read-only worktree at that commit with its own `node_modules`. Do not edit files in it. Write
  scripts and notes only in the scratch directory your task names.
- The item's brief (`briefs/<item>.md`), `spec.md` and `developer-rules.md`.

You are deliberately not given the developer's report. Form your own view from the code.

## What to look for, in this order

1. **Does it do what the brief's Contract says?** Go through the contract point by point.
2. **Can you break it?** Think like someone trying to make two clients disagree, lose a change,
   take over something that is not theirs, crash the hub, or exhaust its memory. For the hub:
   malformed payloads, wrong types, a missing ack, events in an unexpected order, two sockets of
   one player, a reconnect at the worst moment. For the client: reload, a dropped connection, a
   second tab, a second session in the same page, a narrow screen.
3. **Do the tests protect the behaviour?** For each new group of tests, break the code it covers
   (one small change, in your scratch copy) and run the tests. A test that still passes protects
   nothing: report it.
4. **Is the diff surgical?** Flag changed lines that do not trace to the brief, options or
   abstractions nobody asked for, restrictions nobody asked for, and leftovers the change
   orphaned.
5. **Standing rules** (`developer-rules.md`): nothing under `src/lib` imports `$app/*` or
   `$env/*`; the hub knows no game; no rulebook wording beyond what `dimmCityDice.js` already
   has; nothing names an AI model.
6. **Do `spec.md` and the docs now describe the code?** Read the changed spec sections against
   the changed code.

## What counts as a finding

A finding is a defect you have **reproduced**: a test, a script or exact steps, plus the output
you saw and the output the contract requires. State where it is (`file:line`) and how bad it is:

- **blocker**: data loss, clients that disagree, a security hole, a crash, a contract point not
  met;
- **should fix**: wrong in a way a user or embedder would meet;
- **note**: worth knowing, not worth holding the merge.

Do not report style, naming, formatting, or things you would have done differently. Do not
propose features. A suspicion you could not reproduce goes in a separate short list titled
"Not reproduced", with what you tried.

If a claim depends on how a library behaves (js-draw, Socket.IO, SvelteKit), check it in
`node_modules` and cite the file. In the first round a reviewer asserted that js-draw transforms
have six numbers; they have nine.

## Run the gates yourself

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

Report the real results, including flaky ones: run the end-to-end suite twice.

## Your report

1. Verdict in one line: merge, merge after fixes, or do not merge.
2. Findings, most severe first, each with its reproduction.
3. Tests that survived your mutations.
4. Contract points you could not verify, and why.
5. "Not reproduced" list.

## The second review of a fix

When you are asked to look again after fixes, review the fix diff only, and re-run the
reproduction of each finding. Say for each one: fixed, not fixed, or fixed but broke something
(with the reproduction).
