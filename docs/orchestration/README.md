# Orchestrator's brief: closing the open issues

You are starting with no memory of how this project got here. This file is everything you need
to run the next round of work. Read it once in full before you do anything.

## 1. The job

Close every open issue (#11 to #24) in **one pull request into `main`**, built from pieces that
were each developed in isolation, verified by you, and reviewed independently **before** they
were merged into the pull-request branch.

You do not write feature code. You own the plan, the contract, the briefs, the verification and
the merges. Developer agents build. Reviewer agents try to break what was built.

Issue #3 ("Add Contributors") is the owner's running list for the all-contributors bot. It needs
no code. Leave it open and do not comment on it.

## 2. The project in one page

Dimm City Portal is a small virtual tabletop. A host (the "Dream Master") and players share a
js-draw canvas over Socket.IO, place and move tokens, and roll 3D dice.

Three goals decide every question:

1. **Real-time play that holds together, and easy setup for the Dream Master.** A reload, a
   network blip or a closed tab must not end anyone's game.
2. **It ships two ways:** as a standalone app (`src/routes`, `server.js`), and as an npm package
   (`src/lib`, built to `dist`) that another Svelte site imports: `Portal` on the client,
   `createPortalServer` on the server. The first embedder is dimm.city, which has its own
   accounts.
3. **Dice follow the Dimm City rules today and must be replaceable.** The rules are one ruleset
   module handed to the hub; the hub itself knows no game.

Where things are:

| Path | What |
|---|---|
| `src/lib/server/PortalServer.js` | The hub: sessions, seats, the command log, permissions, dice |
| `src/lib/server/dimmCityDice.js` | The Dimm City dice ruleset, pure functions |
| `src/lib/components/PortalStore.js` | The client: connection, session state, command sync, dice |
| `src/lib/components/Portal.svelte` | The component an embedder renders |
| `src/lib/components/editor/` | The js-draw editor: tools, tokens, scenes, grid, widgets |
| `src/routes/`, `server.js`, `vite.config.js` | The standalone app and its two servers |
| `tests/server/` | 168 hub tests (`npm test`) |
| `docs/orchestration/spec.md` | **The contract**: what the code does, section by section |

`spec.md` describes the code as merged in pull request #10, plus the removal of the Azure
deployment. It is the reference for every brief
and every review, and it is only useful while it is true: each work item updates it in the same
commit as the code.

## 3. Standing rules from the owner

These came out of the first round, some of them as corrections. They outrank your own judgment.

- **Minimum code.** Nothing speculative: no option, hook, mode or abstraction that an issue does
  not need. Subtract before you add.
- **Surgical changes.** Every changed line traces to the work item. No drive-by tidying.
- **Existing code is not a specification.** When code and the stated goal disagree, the code
  changes. "It shipped" and "it was reviewed" are not reasons to keep something.
- **Do not invent restrictions.** The owner's words: "Players should simply be able to roll
  whenever. Do not invent restrictions that we do not need for stable gameplay." And when the
  owner corrects something, apply the correction as narrowly as it was given. In round one that
  sentence was over-applied: the in-progress lock on a player's own dice buttons was removed
  too, and the owner had to ask for it back.
- **The hub stays game-agnostic**, and nothing under `src/lib` imports `$app/*` or `$env/*`.
- **The rulebook is private.** The only rulebook text allowed in this public repository is what
  `dimmCityDice.js` already holds: five outcome names, their ranges, their one-line
  descriptions.
- **Nothing pushed names an AI model**: not commits, not the pull request, not code, not docs.
- **GitHub:** comment on issues or pull requests only when the owner asks. Do not post to any
  other repository.
- **When the owner has decided something, do not reopen it**, and do not offer options that
  contradict what they said. If your recommendation disagrees with their stated goal, you have
  drifted; re-read the request.
- **Report what happened.** If something failed, say so with the output. In round one the audit
  was called clean when only `npm audit --omit=dev` was; the owner had to be told afterwards.

## 4. Roles

| Role | Does | Does not |
|---|---|---|
| **Orchestrator** (you) | Keeps the plan, `spec.md` and the briefs true; dispatches; verifies every claim; triages review findings; merges | Write feature code; accept "done" without running the gates |
| **Developer agent** | Builds one work item in its own worktree, with tests, and reports with evidence | Push; touch the pull-request branch; decide contract questions silently |
| **Reviewer agent** | Reads a frozen commit, read-only, and reports reproduced defects | Edit code; see the developer's report |

Which model tier runs each role is in your launch instructions from the owner.

**Briefs are yours.** The fifteen briefs in `briefs/` were written with full knowledge of round
one. They are still only as good as the code they describe. Before you dispatch an item, re-read
its brief against the pull-request branch as it is *then*, and against what the items before it
actually built; fix the brief first and commit the fix. Never hand a developer the bare issue.
Never ask a developer or a reviewer to write or revise a brief: writing the brief is the part of
the work that needs the most context, and you are the one who has it.

## 5. Before you start

Send the owner one message with the points below, then carry on. Nothing here blocks work; do
not wait for answers.

**Already decided by the owner**

- **The Azure Static Web Apps deployment is dropped.** Its workflow, its adapter and the config
  branch that selected it are already removed from this branch. Item 23 is not blocked.

**Defaults already chosen: the owner may overrule any of them**

- Fog of war (#20) is built as a synced overlay, not left as "draw opaque shapes".
- Chat (#21) is built.
- Persistence (#13) is on when `DATA_DIR` is set, off otherwise; stored sessions are kept 30
  days after their last activity.
- `package.json` declares the licence the `LICENSE` file already states (CC BY-SA 4.0).
- On a phone the host gets Eraser and Text back (#19). The owner asked for this after the round
  started; it replaces the earlier default of leaving them hidden.
- When a player leaves, the host is asked whether to remove their token (#17).

**Things only the owner can do**

- Publish the package to npm (#16). The agents make `npm pack` produce a working tarball.
- File the js-draw listener-leak report upstream (#18). The agents write it.
- Remove the Azure Static Web Apps resource and the repository secret `DEPLOYMENT_TOKEN`. The
  repository no longer deploys there.
- How dimm.city signs users in: answered, with Google sign-in. Item 14's brief aims its docs
  example at that. Whether the hub shares the site's origin is still unknown; the hook handles
  both.

## 6. The work items and their order

Fifteen items. "Needs" is the real rule: an item may start as soon as everything it needs is
merged. The waves only show what that allows to run together.

| Item | Closes | What | Needs | Wave |
|---|---|---|---|---|
| 00 | part of #19 | Committed end-to-end suite and its CI job | nothing | 0 |
| 24 | #24 | Tooling: publint, engines, licence field, lint script | 00 | 0 |
| 23 | #23 | SvelteKit 3, Vite 8, adapter-node 6 | 24 | 0, running on alongside wave 1 |
| 17 | #17 | Token ids in the roster | 00 | 1 |
| 18 | #18 | js-draw upgrade, upstream leak report | 24 | 1 |
| 11 | #11 | Ordered, exactly-once command delivery | 00 | 1 |
| 14 | #14 | Authentication hook, stable seats, allowed origins | 00 | 1 |
| 16 | #16 | Self-contained, server-renderable client package | 24 | 1 |
| 12 | #12 | Log compaction with snapshots | 11, 17, 18 | 2 |
| 20 | #20 | Fog of war | 16 | 2 |
| 21 | #21 | Text chat | 16 | 2 |
| 15 | #15 | Rate limiting and process-wide caps | 11, 12, 14, 20, 21 | 3 |
| 13 | #13 | Persistence | 12, 14, 20, 21 (15 merges first) | 3 |
| 22 | #22 | Docker image and compose file | 13 | 4 |
| 19 | #19 | Layout fixes, held-back dice reveal, housekeeping | everything else | 4 |

### Why this order

- **00 first.** Round one's browser checks lived in scripts that were never committed. Every
  later item is verified with this suite and adds to it.
- **Dependency changes:** 00 (adds a dev dependency), 24, 18 and 23 all rewrite
  `package-lock.json`. 00 and 24 go one after the other. 18 and 23 may be open together;
  whichever merges second rebases and regenerates the lock file with `npm install`. A lock file
  is never merged by hand.
- **18 before 12 and 13.** Snapshots and stored sessions hold js-draw's serialized forms. Settle
  the version first.
- **11 before 12 before 13.** Compaction needs the sequence numbers to check a snapshot's
  claim. Persistence without compaction would store a log that only grows.
- **16 before 20 and 21.** Both add UI inside `Portal`, and 16 changes what `Portal` owns.
- **14 before 15 and 13.** Limits count per seat and per address; stored seats carry the user
  id.
- **20 and 21 before 13 and 15,** so that persistence stores them and the limits cover them.
- **23 starts right after 24 and does not hold wave 1 back.** The sooner it lands, the more of
  the work is verified on the final toolchain. But it crosses three major versions and may
  take a while, and the critical path (11, 12, 13) must not wait for it. It merges when it is
  clean; whoever is in flight rebases onto it and runs the gates again.

### Merge order when several are ready

Smallest first, so the larger ones rebase once:

- Wave 1: 17, then 18, then 11, then 14, then 16.
- Wave 2: 21, then 20, then 12.
- Wave 3: 15, then 13.
- Wave 4: 22, then 19 last.
- 23: whenever it is clean.

Do not hold a finished item back to keep this order. If 11 is reviewed and clean while 18 is
still in fixes, merge 11.

### What runs in parallel, and where it collides

Up to five developers at once in wave 1, three in wave 2, two or three after that. The limit is
not the agents; it is you. Every item costs you a verification, a review triage and a merge. Do
not start more than you can check properly.

Two files are touched by most items:

- `src/lib/server/PortalServer.js`: 11, 12, 13, 14, 15, 17, 18 (the command reducer only), 20,
  21.
- `src/lib/components/PortalStore.js`: 11, 12, 13, 14, 16, 17, 19, 20, 21.

Parallel work on them is fine when the regions differ, and it mostly does. The collisions to
plan for:

| Region | Items | What to do |
|---|---|---|
| The `postCommand` handler | 17 (the end), 11 (the start and the answer), 12 (ids, budget), 15 (limits) | 17 and 11 overlap in wave 1: merge 17 first and tell 11's developer at dispatch what 17 adds. 12 and 15 never run together. |
| `leaveSession`, `joinSession`, `bind` | 17, 14, 13 | 17 merges before 14. Tell 14's developer what 17 does on leave. |
| The join payload and the session record | 12, 14, 17, 20, 21, 13, 19 | Additive; expect small rebases. |
| `connectPortal` and `resetSession` in the store | 14, 16, 20, 21 | Additive. |
| The catch-up code in the store | 11, then 12, then 13 | Strictly one after another. |
| `editor/Editor.js` | 18, 17, 11, 12, 20, 21 | Mostly separate functions; 18 merges early. |
| `server.js` | 14, 15, 13, 22 | A few lines each. |

When an item merges, tell every developer still working in the same file: which regions
changed, and what changed in the contract. They rebase before they report.

## 7. The loop for one work item

1. **Check the brief.** Re-read it against the pull-request branch as it is now. Correct it if
   anything moved. Commit the correction.
2. **Prepare the workspace.** A git worktree on a new local branch `work/<item>-<slug>` from the
   pull-request branch head, with its own `node_modules`, a dev-server port and a scratch
   directory of its own (section 8).
3. **Dispatch the developer** with a message like this, and nothing that argues for a solution:

   ```
   You are the developer for work item <item>.
   Worktree: <path>, on branch work/<item>-<slug>, created from <commit>.
   Dev-server port: <port>. Scratch directory: <path>.
   Read, in this order: docs/orchestration/developer-rules.md,
   docs/orchestration/briefs/<file>, the spec sections it names, and issue #<n>.
   Changed since the brief was written: <list, or "nothing">.
   Other items in flight that touch your files: <item: what it changes>, or "none".
   Report as developer-rules.md describes.
   ```

4. **Verify the report yourself.** Rebase the work branch onto the current pull-request branch
   head (hand a rebase with real conflicts back to the developer). Run every gate in section 9
   in that worktree. Read the diff. Check each acceptance point against evidence, not against
   the developer's word. If anything is missing, send it back; do not start a review on work
   you already know is incomplete.
5. **Freeze and review.** Note the commit. Give a reviewer a read-only worktree at that commit
   with its own `node_modules`, the item's brief, `spec.md` and `review-brief.md`. Do not give
   them the developer's report or your own opinion of the work.
   - Items **11, 12, 13 and 14** get **two** reviewers working independently: one told to make
     two clients disagree or lose a change, one told to take over something that is not theirs
     or bring the hub down. These four are where a mistake is silent.
   - Every other item gets one.
6. **Triage.** A finding counts when it comes with a reproduction and you have seen the
   reproduction fail. Anything else goes back to the reviewer or is dropped. Check claims about
   libraries in `node_modules`.
7. **Fix and re-review.** Send accepted findings to the same developer, so they keep their
   context. They fix, with a test for each. You run the gates again. The same reviewer checks
   the fix diff and re-runs their reproductions. Repeat until no accepted finding is open.
   **Three rounds is the limit.** If the third round still finds blockers, the design in the
   brief is wrong. Stop, rethink the contract, rewrite the brief, and tell the owner.
8. **Merge.** Squash the item into **one commit** on the pull-request branch: code, tests,
   `spec.md`, docs. The message says what changed for a user or an embedder and ends with the
   issue number. Push.
9. **Check the branch.** Run every gate on the pull-request branch head. If it is red, fix it
   now or revert that one commit. The pull-request branch is never left red, and nothing else
   merges while it is.
10. **Tell the others**, as described in section 6, and update the checklist in the pull
    request description.

## 8. Isolation

Round one lost hours to agents sharing one tree.

- **One worktree per agent**, developers and reviewers alike. A reviewer's tree is at a frozen
  commit and is never edited.
- **Each worktree has its own `node_modules`.** Install once in a clean tree and copy it
  (`cp -a`); it is about 160 MB. Never run `npm ci` or `npm install` in a tree someone else is
  using.
- **Each agent has its own dev-server port and its own scratch directory.** The end-to-end
  harness picks free ports by itself.
- **Saving a hub file restarts that tree's dev server**, because `vite.config.js` imports the
  hub. That is why trees are not shared.
- Developers commit to their local work branch. They never push and never touch the
  pull-request branch. Only you merge.
- Work branches exist only in your container. If your session may end before an item is merged,
  the work is lost unless it is pushed; push a work branch only under a name your session's
  rules allow.

## 9. Gates

Run in the tree being judged. All must pass, with no errors and no warnings.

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

```bash
npm run build
```

- The end-to-end suite includes a production smoke project, once item 00 has landed.
- Run the end-to-end suite twice before a merge. A test that fails once in two runs is a defect
  in the product or in the test; either way it is fixed before the merge, not retried.
- After any dependency change, also check that an unknown URL returns 404 and run
  `npm audit` both ways (`npm audit`, and `npm audit --omit=dev`). Report both numbers.
- Before item 00 lands, the end-to-end gate is the scripts in `reference/`, adapted by hand.

## 10. The pull request

The owner wants one pull request from your branch into `main`.

- CI runs on pull requests, not on pushes to other branches. Until a pull request exists,
  nothing has run on GitHub's machines: not the end-to-end job, and not the Docker build, which
  your sandbox may be unable to run at all.
- So open the pull request **as a draft as soon as the first item is merged**, if your session's
  rules let you open one without being asked. If they do not, ask in your first message.
- The description is rewritten as items land. It holds: a summary; one short section per item;
  behaviour changes an existing user would notice; how each was verified; known limitations; a
  checklist of items; `Closes #n` for each issue actually closed; and the list of things only
  the owner can do.

## 11. Finishing

When the last item is merged:

1. **Two whole-branch reviews**, independent, on the full diff against `main`:
   - one adversarial: several clients, reconnects, compaction, restart, permissions, limits, all
     at once;
   - one as a newcomer following the docs to the letter: a self-hoster with `npm start` and with
     Docker, and an embedding site installing the tarball into a fresh SvelteKit app with an
     authentication hook. Every place where the docs and the behaviour disagree is a finding.
2. Fix what they find, through the same loop.
3. Run every gate twice on the final head. Run `npm audit` both ways and `npm pack`.
4. Move `spec.md` to `docs/spec.md`: it is the project's behaviour reference and stays. Move
   `reference/jsdraw-command-fixtures.json` to `docs/reference/` with it, so the spec's pointer
   to the captured commands (section 4.6) still leads somewhere. Delete the rest of
   `docs/orchestration/`: the briefs are spent. Give the owner the js-draw upstream report in
   the pull request description before you delete it.
5. Rewrite the pull request description for a reader who saw none of this, mark it ready, and
   tell the owner what is left for them.

## 12. What went wrong last time

Read this as a list of ways you will be tempted to fail.

- **The contract was wrong, more than once, and only independent review caught it.** The first
  permission policy let a player claim any existing element as their token. A deeply nested
  payload could be stored and then never read again. The first sync design advanced the
  watermark on the client's own acks. The memory budget counted JSON length and missed that
  many tiny values cost far more. Treat every "Contract" section as a claim to be attacked, and
  tell reviewers to attack the design, not only the code.
- **A clever fix made things worse.** The first answer to a lost acknowledgement was client
  logic that guessed what the hub had seen. It made clients diverge. It was deleted and replaced
  by something that fits in two sentences. If you cannot state a design in a few sentences, it
  is not ready to brief.
- **A reviewer was confidently wrong.** One asserted js-draw transforms have six numbers. They
  have nine. Findings need reproductions.
- **Shared trees.** Agents restarted each other's dev servers and changed each other's
  `node_modules`.
- **A dependency update changed behaviour silently.** After a SvelteKit update, unknown URLs
  returned 500. Hence the 404 check.
- **Layout was only checked wide.** A CSS rule hid the player's dice button under 800 px. Check
  both roles at phone width.
- **Checkpoint commits.** The session's stop hook forced pushes of half-finished work, labelled
  `wip`. One squashed commit per item avoids that being the history anyone reads.

## 13. Environment notes

These were true of the sandbox in round one. Check them; yours may differ.

- **GitHub** is reached with `gh api` (REST) only. `gh pr`, `gh issue` and GraphQL are refused.
  Access is limited to this repository.
- **Playwright and Chromium are preinstalled.** `require('playwright')` works from anywhere. Do
  not install browsers.
- **Outbound network is restricted.** The CDN that serves the app's icon font is blocked, so
  icons are blank in the sandbox. The public demo host is unreachable.
- **A stop hook** required every change to be committed and pushed before the session could
  stop.
- **Docker** may be installed without a usable daemon. Try it; do not assume.
- **Node 22.** `node --test <directory>` does not work on it; the test script uses a glob.
- **Forcing dice results:** `reference/force-dice.cjs.txt`, loaded into the hub process with
  `--require`, replaces `crypto.randomInt` with values read from a queue file.
- **Reading the live app from a test:** in the Vite dev server,
  `await import('/src/lib/components/PortalStore.js')` in the page returns the app's own module
  instance. `reference/lib.cjs.txt` is built on that.

## 14. Files here

| File | For |
|---|---|
| `README.md` | You |
| `spec.md` | Everyone: what the code does |
| `developer-rules.md` | Every developer agent |
| `review-brief.md` | Every reviewer agent |
| `briefs/NN-*.md` | One developer brief per work item |
| `reference/` | Round one's own scripts and captured fixtures, as starting points. The scripts are stored as `.txt` so the linter skips them. They contain paths from that sandbox and predate some changes; adapt, do not run blindly. |
