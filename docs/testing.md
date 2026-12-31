# Testing

The hub's tests (`node --test`, `tests/server/`), split by area, in a folder for each, so a change can be
checked by the part it touches before the whole suite runs.

## What to run

| Command | What it runs | Time on 4 cores |
| --- | --- | --- |
| `npm run test:quick` | lint, type check and every hub test: the check to run while working | about 2 min |
| `npm run test:server -- <area> [<area>…]` | the hub tests of those areas | 1 to 60 s an area |
| `npm test` (or `npm run test:server`) | every hub test | about 95 s |

`npm run test:server` takes a file too (`npm run test:server -- tests/server/dice/dice.test.js`) and passes
any argument that starts with `-` to `node --test` (`npm run test:server -- session --test-name-pattern="operation ids"`).

## The areas

| Area | What it covers | Tests (`tests/server/<area>`) |
| --- | --- | --- |
| `session` | seats, joining and leaving, the roster, the turn order, ordered and exactly-once commands, the outbox, store before confirm, operation ids, sittings and generations | 86 tests, 9 s |
| `board` | the command log, permissions, compaction and snapshots, scenes, the host's tools, fog, the canvas kept in step | 109 tests, 12 s |
| `storage` | persistence, restarts, loading and unloading, ending a session, what an export can be | 68 tests, 63 s |
| `audiences` | items shown to some players, private messages and rolls (the marker test), chat | 28 tests, 4 s |
| `dice` | rolls, dice rules of a rule set, how each person's dice look | 57 tests, 7 s |
| `rulesets` | rule sets: chosen per table and pinned at Start, the contract every installed rule set must keep (stale revision, overdraft, purity), what the Portal holds a rule set to at the table (result shape, refusals, throws, views), the sheet link's safety, the package export, replay of a recorded action, delivery to the seats; the Dimm City package's own tests are `packages/ruleset-dimm-city/*.test.js` (run with `npm test` or `npm run test:server -- packages`) | 51 tests, 1 s |
| `auth` | sign-in hooks, origins, seats of signed-in users, portal tokens | 63 tests, 12 s |
| `limits` | the limits, what the hub holds for a client that does not read, malformed and hostile input | 132 tests, 25 s |
| `api` | the site API (operator and site keys, HTTP routes beside the functions), seat tickets, participations and their targets, corrections of tracked values | 99 tests, 4 s |
| `records` | the lasting record of a sitting, acknowledgement and forced close, export and import, files, sheets, gifts, values and rule-set actions: the step 4 fixtures of `docs/fixtures.md` | 193 tests, 61 s |
| `admin` | the built-in screens: the operator in their own browser and nowhere else, the sign-in cookie for a host link (origin behind a proxy, rate limit, a sign-in ending the last), a host link before the first Start, the settings of a table, the contract version and the sweeps, the events feed | 32 tests, 1 s |
| `accounts` | signing in with Google or itch.io: the providers and their settings, the sign-in and its cookie, a person's name and tables | 76 tests, 4 s |
| `pictures` | pictures as files: the board names a file by id, a data URL or an address is refused (board, items, targets), reads by seat and the protection of a file the board names, a player's token pictures (replaced, at most 3 held, the players' half of the table's files) and what a player may place, a table from before (data URLs replay, erase, are not added again) and a board stored over the bound; the client's fitting of a picture (`pictureFit.test.js`) | 47 tests, 2 s |
| `sharing` | sharing a Portal from home (`sharing.js`) with stand-ins for `cloudflared` and Tailscale: each step, a restart, a lost connection, who is the host and who a visitor | 8 tests, 8 s |
| `package` | what the package ships: assets, the version, server-side rendering | 8 tests, 3 s |

A hub test file that is not in an area folder still runs with `npm test`; put it in a folder.

## Which to run for a change

- While working: `npm run test:quick`.
- A change to storage, restarts or sittings: `npm run test:server -- storage session`.
- A change to a rule set, or to how the hub uses one: `npm run test:server -- rulesets packages dice api`.
- A change to the site API, seat tickets or participations: `npm run test:server -- api session storage`.
- A change to the build, `server.js` or the package's files: `npm run build` and `npm run test:server -- package`.
- A change to a screen: open it, as the host and as a player, on a wide window and on a phone.

## By hand: `BoardEditor`

`tests/server/board/standalone.test.js` holds what `BoardEditor` saves (`savedBoard`, editor/savedBoard.js) to the server: a saved board imports
as a scene set aside, keeps its id, is shown at a table with its seat's token and fog, and exports as it was saved. The editor itself and
the store's one-at-a-time rule (`startBoard`, `connectPortal`) need a browser, so they are run by hand before a release: open a page that
renders `<BoardEditor board files onsave />` on a board with a map (with squares), a drawing, fog and a seat's token; draw, erase a drawing,
press Save; check that a second `startBoard()` and a `connectPortal()` on that page throw; feed the saved `{ board, files }` to
`PUT /rooms/{room}/export` as a scene set aside, resume, show it at a table and export again: the scene's board is what was saved.

## How they run

- The hub test files run as separate processes, twice as many at once as there are cores
  (`scripts/test-server.js`): they mostly wait on sockets and timers. The tests in a file run one after
  another. The longest file, `limits/unread.test.js` (about 22 s), pushes hundreds of megabytes through
  clients that do not read and is what the whole run waits for.
- CI runs lint, the type check and these tests in one job; another builds the image and restarts it with a table in it.

## Writing tests

- Put a test in the folder of its area, next to the tests of the same thing. A new area is a new folder;
  `scripts/test-server.js` finds it by itself.
- A hub test never waits a fixed time for something to happen: `once` waits for an event, `until`
  (`tests/server/fixtures.js`) for a condition. `settle` is only for an assertion that something did not
  happen, after a positive control.
