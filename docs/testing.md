# Testing

Two suites: the hub's tests (`node --test`, `tests/server/`) and the end-to-end tests (Playwright,
`tests/e2e/`). Both are split by area, in a folder for each, with the same names where both have the area, so
a change can be checked by the part it touches before the whole suite runs.

## What to run

| Command | What it runs | Time on 4 cores |
| --- | --- | --- |
| `npm run test:quick` | lint, type check and every hub test: the check to run while working | about 2 min |
| `npm run test:server -- <area> [<area>…]` | the hub tests of those areas | 1 to 60 s an area |
| `npm test` (or `npm run test:server`) | every hub test | about 95 s |
| `npm run test:e2e:smoke` | ten end-to-end tests of the main paths (tagged `@smoke`) | about 35 s |
| `npm run test:e2e -- <area>/` | the end-to-end tests of one area (several may be named) | 15 s to 3 min an area |
| `npm run test:e2e` | every end-to-end test: the dev project, then the built app | about 11 min |
| `npm run test:e2e:production` | the built app alone (`vite build` and `node server.js`) | about 40 s |
| `npm run test:all` | lint, type check, every hub test and every end-to-end test | about 13 min |

`npm run test:server` takes a file too (`npm run test:server -- tests/server/dice/dice.test.js`) and passes
any argument that starts with `-` to `node --test` (`npm run test:server -- session --test-name-pattern="operation ids"`).
`npm run test:e2e` passes its arguments to Playwright: a folder (`auth/`), a file, `-g "<title>"`,
`--project=dev`.

## The areas

| Area | What it covers | Hub tests (`tests/server/<area>`) | End-to-end (`tests/e2e/<area>`), run alone |
| --- | --- | --- | --- |
| `session` | seats, joining and leaving, the roster, the turn order, ordered and exactly-once commands, the outbox, store before confirm, operation ids, sittings and generations | 86 tests, 9 s | 41 tests, 55 s |
| `board` | the command log, permissions, compaction and snapshots, scenes, the host's tools, fog, the canvas kept in step | 109 tests, 12 s | 106 tests, 3 min |
| `storage` | persistence, restarts, loading and unloading, ending a session, what an export can be | 68 tests, 63 s | 17 tests, 45 s |
| `audiences` | items shown to some players, private messages and rolls (the marker test), chat | 28 tests, 4 s | 30 tests, 35 s |
| `dice` | rolls, dice rules of a rule set, how each person's dice look | 57 tests, 7 s | 22 tests, 75 s |
| `rulesets` | rule sets: chosen per table and pinned at Start, the contract every installed rule set must keep (stale revision, overdraft, purity), what the Portal holds a rule set to at the table (result shape, refusals, throws, views), the sheet link's safety, the package export, replay of a recorded action, delivery to the seats; the Dimm City package's own tests are `packages/ruleset-dimm-city/*.test.js` (run with `npm test` or `npm run test:server -- packages`) | 51 tests, 1 s | 14 tests, 15 s |
| `auth` | sign-in hooks, origins, seats of signed-in users, portal tokens | 63 tests, 12 s | 22 tests, 45 s |
| `limits` | the limits, what the hub holds for a client that does not read, malformed and hostile input | 132 tests, 25 s | 5 tests, 15 s |
| `api` | hub tests only: the site API (operator and site keys, HTTP routes beside the functions), seat tickets, participations and their targets, corrections of tracked values | 99 tests, 4 s | |
| `records` | the lasting record of a sitting, acknowledgement and forced close, export and import, files, sheets, gifts, values and rule-set actions: the step 4 fixtures of `docs/fixtures.md` | 193 tests, 61 s | |
| `admin` | the built-in screens: the operator in their own browser and nowhere else, the sign-in cookie for a host link (origin behind a proxy, rate limit, a sign-in ending the last), a host link before the first Start, the settings of a table, the contract version and the sweeps, the events feed (hub); the operator's, table, host and "Your tables" pages (end-to-end) | 32 tests, 1 s | 25 tests, 30 s |
| `accounts` | signing in with Google or itch.io: the providers and their settings, the sign-in and its cookie, a person's name and tables | 76 tests, 4 s | 9 tests, 15 s |
| `pictures` | pictures as files: the board names a file by id, a data URL or an address is refused (board, items, targets), reads by seat and the protection of a file the board names, a player's token pictures (replaced, at most 3 held, the players' half of the table's files) and what a player may place, a table from before (data URLs replay, erase, are not added again) and a board stored over the bound; the client's fitting of a picture (`pictureFit.test.js`); the board's pictures end-to-end are in `board`, item views in `rulesets` | 47 tests, 2 s | |
| `sharing` | hub tests only: sharing a Portal from home (`sharing.js`) with stand-ins for `cloudflared` and Tailscale: each step, a restart, a lost connection, who is the host and who a visitor; the page is in `production` | 8 tests, 8 s | |
| `package` | what the package ships: assets, the version, server-side rendering; on a page: icons, fonts, toasts | 8 tests, 3 s | 18 tests, 15 s |
| `ui` | end-to-end only: layout at each width and text size, the Portal's dialogs, the address bar of an embedding page | | 74 tests, 65 s |
| `production` | end-to-end only: the built app behind `server.js` | | 12 tests, 45 s (`npm run test:e2e:production`) |

A hub test file that is not in an area folder still runs with `npm test`; put it in a folder.

## Which to run for a change

- While working: `npm run test:quick`, and the end-to-end area of what changed (`npm run test:e2e -- board/`).
- A change to `PortalServer.js` or its helpers: `npm run test:quick`, then `npm run test:e2e:smoke`.
- A change to a component: `npm run test:e2e -- <area>/` for the area it shows, `ui/` for its layout, and
  `npm run test:e2e:smoke`.
- A change to storage, restarts or sittings: `npm run test:server -- storage session` and
  `npm run test:e2e -- storage/ session/`.
- A change to a rule set, or to how the hub or the Characters panel use one: `npm run test:server -- rulesets packages dice api` and `npm run test:e2e -- rulesets/`.
- A change to the site API, seat tickets or participations: `npm run test:server -- api session storage`.
- A change to the build, `server.js` or the package's files: `npm run test:e2e:production` and
  `npm run test:server -- package`.
- Before a push: `npm run test:all`, or `npm run test:quick` and let CI run the rest.

## How they run

- The hub test files run as separate processes, twice as many at once as there are cores
  (`scripts/test-server.js`): they mostly wait on sockets and timers. The tests in a file run one after
  another. The longest file, `limits/unread.test.js` (about 22 s), pushes hundreds of megabytes through
  clients that do not read and is what the whole run waits for.
- Playwright runs as many workers as there are cores (`PW_WORKERS` sets another number), and the tests of a
  file are spread over them (`fullyParallel`). Each worker starts the app once for each set of hub options it
  meets (`helpers/server.js`). The `production` project builds the app once and keeps its tests in one worker;
  it runs after the `dev` project because both write under `.svelte-kit`, so `--project=production` alone
  needs `--no-deps` (as `npm run test:e2e:production` has). Naming `production/` with the dev project
  runs every dev test first.
- CI runs lint, the type check and the hub tests in one job, and the end-to-end tests in four jobs at once:
  the dev project in three shards (`--shard=1/3` …) and the production project alone.

## Writing tests

- Put a test in the folder of its area, next to the tests of the same thing. A new area is a new folder in both
  suites; `scripts/test-server.js` finds the hub's folders by itself.
- A hub test never waits a fixed time for something to happen: `once` waits for an event, `until`
  (`tests/server/fixtures.js`) for a condition. `settle` is only for an assertion that something did not
  happen, after a positive control.
- An end-to-end test that shows a main path everyone should check before a push may carry `{ tag: '@smoke' }`;
  keep the smoke run under a minute.
