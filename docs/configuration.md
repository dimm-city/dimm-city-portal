# Portal Configuration and Styling

This document provides an overview of configuring and styling the portal in your application, including information on configuration options and CSS custom properties for creating a unique theme.

## Portal Configuration

The portal configuration defines various settings that control its behavior and appearance. It is a JavaScript object passed to the `Portal` component as its `config` prop. Every field is optional.

- **hubUrl**: A string representing the URL of the portal hub, for example `https://hub.example.com`. An empty or missing value means the hub is on the same origin as the page. See [Adding Dimm City Portal Server to Your Site](server-example.md) for how to host the hub.

- **mode**: `'join'` opens the session form in join mode (a Portal ID field and Connect); anything else, or no value, is create mode. A `portalId` means join mode whatever `mode` says. The standalone page passes the `mode` query parameter.

- **hubPath**: The Socket.IO path of the hub. Defaults to `/portal-hub`. It must match the `path` the server was created with.

- **auth**: An object, or a function returning an object or a promise of one. Its fields are merged into the Socket.IO handshake `auth` on every connect and reconnect, for the hub's `authenticate` hook (for example `{ idToken }`); the hub's own names (`sessionId`, `playerId`, `secret`) are never sent from it. When it is set the session form does not ask for a name, because the site already knows who the user is, and the hub uses the hook's name. Set it for a signed-in user only; leave it unset for a guest, and the form asks for a name. Use the function form (`() => ({ token })`) so each connection gets a fresh credential. If the function throws or rejects, no connection is made for that attempt: the client warns "config.auth failed" in the console, the hub's hook is not called, the page behaves as for a hub it cannot reach ("Can’t reach the Portal. Trying again…", a person in a session stays in it) and the attempt is repeated on socket.io-client's own schedule, calling the function again, until it works; then the person is back in the same seat with nothing pressed. So let a failed request reject, and return the empty token (which the hub refuses) only for an answer that means "not signed in". A hook should answer guest only for a connection with no credential and refuse one that fails; if it answers guest for a page that has `config.auth`, the page leaves the session and shows the create form with no name field, and Create makes a session as a guest under the name the page still holds. If the hub refuses the connection (an origin it does not allow, or the hook says no) the form says the hub refused the connection and shows the hub's short message, also when the refusal comes in the middle of a session (the page returns to the form); it does not try again by itself, and the user's next Create or Connect does. While a seat from before the refusal is kept, that next connection takes the seat back whatever was asked for (the user is told); if the seat is gone, what they asked for is sent. See [server-example.md](server-example.md).

- **portalId**: The ID of a session to join or rejoin. The standalone app fills this in from the `session` parameter of the invite link. When the browser holds saved credentials for that session, the user is put back in their seat; otherwise the form is shown with the ID filled in.

- **onSitting**: A function the Portal calls with `{ sitting, generation, paused, ended }`, where the table's sitting stands as the hub says it: when the page joins or rejoins, at a Start and at each Pause, Resume and End. A lost connection does not call it, so a page that embeds the Portal can show a Pause as a Pause and a dropped connection as one. It is the same for any game; the Portal keeps no state for it.

- **hostPage**: A function from a table's id to the address of the host's page for that table, where your site serves the Portal's own host page. The host's Table menu then has Manage table, which opens that address, signed in by the host's seat (`<address>#<seat>:<secret>`), in the same tab. Missing: no Manage table. The standalone app passes `(table) => '/tables/' + encodeURIComponent(table)`.

- **backgroundImageUrl**: A URL of an image placed behind the canvas. Empty or missing means no image.

- **assetsBase**: Where the files the portal needs are served (the icon sprite, the token placeholder image and the dice textures and sounds), as a path or URL without a trailing slash. It is put in front of every asset path the portal uses: `/assets/...` and `/dice/...`. The default, an empty string, is the root of the site, which is where the standalone app serves them. The icon sprite is loaded with an SVG `<use>`, which browsers only allow from the page's own origin, so `assetsBase` should point at your own site. See [Embedding the client in another site](#embedding-the-client-in-another-site).

- **diceOptions**: An array of `{ label, value }` objects listed in the Dice panel. `label` is shown to the user. `value` is the dice expression requested from the hub. If the array is empty or missing, the table's rule set's dice buttons are offered (its `views.dice`, [rulesets.md](rulesets.md)), and where it has none the common dice, d4, d6, d8, d10, d12, d20 and d100, with how many of them (1 to 50) and a whole-number modifier, and the exported `requestDiceRoll(expression)` defaults to `1d20` and returns `true` when the request was sent and `false` when it was not (the player is offline, or one of their own rolls is still in progress). The standalone page passes none: a table there has its rule set's dice, the Dimm City rule set's being `1d20{success}` labelled `1d20`, a plain `2d20`, Lucid and Surreal. A page may still pass its own `diceOptions`, which win (for example `[{ label: 'd20', value: '1d20' }, { label: '2d6', value: '2d6' }]`). See [Dice expressions](#dice-expressions).

Here is an example configuration:

```javascript
const portalConfig = {
  hubUrl: '', // empty: the hub is on the same origin as the page
  hubPath: '/portal-hub',
  backgroundImageUrl: '',
  assetsBase: '', // empty: assets are served at /assets/... and /dice/...
  diceOptions: [
    { label: '1d20', value: '1d20{success}' },
    { label: '2d20', value: '2d20' },
    { label: 'Lucid', value: '2d20{success}{l}' },
    { label: 'Surreal', value: '2d20{success}{s}' }
  ]
};
```

### Dice expressions

The hub only accepts dice expressions of the form `NdS` followed by up to four modifiers in braces, for example `1d20`, `2d20{success}{l}` or `4d6`:

- `N` (the number of dice) is 1 to 50 and `S` (the sides) is 2 to 1000.
- Each modifier is `{` followed by 1 to 16 lowercase letters and `}`.
- Anything else is refused with an error.

What happens to a roll depends on the hub. A table with no rule set (or a rule set without dice) rolls exactly what it is asked and the client shows each roll's dice and their total, nothing more. A table whose pinned rule set has dice (`createPortalServer(io, { ruleSets })`, see [server-example.md](server-example.md) and [rulesets.md](rulesets.md)) applies the game's rules itself, and the client only displays what the hub reports: the roll's name, its dice, the kept value, an outcome and its description when there is one, any note, and what the player's next roll will be. The standalone servers install the Dimm City rule set (`packages/ruleset-dimm-city`). An embedding page asks for a rule set with the option `ruleSet` (the name of an installed rule set; a table made in the browser pins its newest version). The standalone page names none: a table opened there plays by no rule set, with plain dice, unless the person opening it picks one of the hub's installed rule sets (`GET /portal`'s `ruleSets`, each `{ name, title, version }`, listed by its `title`) in the form's "Rule set". The page lists the rule sets of its own hub (the one serving the page), so where `PUBLIC_PORTAL_HUB_URL` points at another hub, a rule set picked there may be refused by that hub. A table made through the API or the table manager chooses its rule set with the setting `ruleset`. Its dice:

- **A check** is exactly `1d20{success}`, or `2d20{success}` with `{l}` or `{s}`: one kept d20 read on this ladder.

  | Kept die | Outcome | Description |
  |---|---|---|
  | 20 | Triumph | Best-case outcome, extra impact |
  | 11 to 19 | Success | You do it |
  | 6 to 10 | Hard Choice | You succeed, but it costs you |
  | 2 to 5 | Failure | You don't get what you wanted |
  | 1 | Catastrophe | It goes bad, and then worse |

  The outcome and description are shown in the roll's toast and in the dice control's list, for checks only.

- **`{l}`** (Lucid) keeps the higher die of the `2d20`. **`{s}`** (Surreal) keeps the lower.
- **Carry-over, players only.** After a player's check keeps a 20, that player's next roll is Lucid; after a 1 it is Surreal. The next check uses the state up, whatever it comes up, and a kept 20 or 1 on it starts another. Plain rolls that are not checks neither use it nor change it. Lucid and Surreal do not stack: if a pending state meets a roll that asks for the opposite, they cancel and the check is a plain `1d20{success}`. The host is not subject to the carry-over.
- **The hub decides what the carry-over does.** The client sends what the player picked. The hub combines it with the player's pending state (a player pressing `1d20{success}` gets a Lucid roll when Lucid is pending), rolls, judges the result and updates the state. The state lives with the player's seat on the hub, so it survives a reload or reconnect, does not depend on how many rolls the table has made since, and cannot be raced from two tabs. Players can still ask for Lucid or Surreal themselves at any time, because abilities in the game grant them and the hub cannot know about abilities; asking for the opposite of a pending state cancels both. The only restriction is that a participant's dice buttons are disabled while one of their own rolls is in progress, from the press until its dice have landed and its toast is shown (also when the roll was made in another tab of the same player, and for the host); other participants can roll at the same time, nothing is refused because of what is pending, and the buttons come back when the roll is shown, or after 10 seconds if the hub does not answer. The menu says "Rolling…" while they are disabled. Every roll that differs from what was asked says why in a note shown beside its name ("Lucid carried over", "Surreal carried over" or "Lucid and Surreal cancel"), so the table can see it. A player who leaves and joins again has a new seat, which starts clean (on a hub with an `authenticate` hook a user keeps their seat, and so this state, when they leave).
- **What the player sees.** The dice control says "Your next roll is Lucid." (or Surreal) from the hub's report: the join payload's `player.diceNext`, then the `next` of the player's own latest roll once its dice have landed. A roll that was changed by the carry-over is named by what was rolled ("Lucid") with the note. The toast and the list say the same sentence: who rolled what, the dice ("15, 6, kept 15" when the kept value is one of the dice, "2 + 6 = 8" for a total), then the outcome and its description; "Next roll is Lucid." is added only to a roll that has an outcome. Toasts follow the order the hub rolled the dice, even when a later roll's animation finishes first.
- A roll made while the connection is down is not queued: it is not sent and the user is told.

Any other expression, including other dice with `{success}` (`3d6{success}`, `2d20{success}` without `{l}` or `{s}`, `1d20{success}{l}`), has no outcome and no carry-over, and is shown by its dice and their total. A plain `2d20{l}` or `2d20{s}` shows the higher or lower die as its kept value, and `{l}` with `{s}` together cancel and show the total. A hub without a ruleset shows only the dice and their total for every roll.

**A breaking change: `diceRules` is gone.** The hub option `diceRules` and the export `dimmCityDice` were removed, with no
shim: a site that passed `createPortalServer(io, { diceRules: dimmCityDice })` now passes
`createPortalServer(io, { ruleSets: [dimmCity] })`, with `import { dimmCity } from 'dimm-city-portal/ruleset-dimm-city'`, and its
page passes the client option `ruleSet: 'dimm-city'` so that a table made in the browser chooses it. The dice rules now belong to
the table, not to the hub: a table with no rule set rolls plain dice, as a hub without `diceRules` did. A table that was saved
before this change has no rule set, so it loses the dice rules (no outcome, no carry-over) until its host chooses one in the table
manager and starts a new sitting (an API table) or a new table is made; a browser table cannot choose one afterwards.

### The player prop

`Portal` also takes a `player` prop, an object that seeds the current user. The standalone app builds it in `src/routes/+page.js`. Fields the portal uses:

- **name**: the name filled into the form. The user can still change it.
- **token**: `{ src }` where `src` is an image URL, path or `data:` URI used for the player's token when they have not chosen an image of their own. Anything else falls back to a placeholder image.

Other fields (for example `characters` and the dice theme fields) are kept with the player but nothing acts on them yet. When a session is created or joined, the hub's `id`, `name`, `host` and `tokenComponentId` are merged into this object.

## Running tables from a site (the API)

The hub also answers HTTP commands, so a site can open tables, seat people and register characters without a socket. `server.js` mounts
the handler at `/portal-api`; in your own server mount it where you like.

- **The operator key.** The hub makes it on its first start and keeps it in the data folder (`DATA_DIR/admin.json`, readable by its
  owner only). It is never written to a log or an environment variable. Read it from the file
  (`node -e "console.log(JSON.parse(require('fs').readFileSync(process.env.DATA_DIR + '/admin.json')).operatorKey)"`), or
  `hub.operatorKey` after `await hub.ready`. Without a data folder the key is made again at each start.
- **A site key.** `curl -X POST -H "Authorization: Bearer $OPERATOR_KEY" -H 'content-type: application/json' -d '{"name":"My site"}' https://host/portal-api/sites`
  answers `{ site, key, portal }`. The key is shown once; the hub keeps a hash of it. Revoke with `DELETE /sites/{site}`: its keys and
  tickets stop working, and the sockets its tickets let in are disconnected. A lost answer cannot be asked again: list the sites
  (`GET /sites`), revoke the one whose key never arrived and issue another.
- **A seat ticket.** Tickets are HMAC-signed (HS256) with a secret derived from the site key, so a site signs its own and the hub
  checks them:
  ```js
  import { createSeatTicket } from 'dimm-city-portal/token';
  const ticket = createSeatTicket({ site, portal, room, sitting, generation, seat, incarnation, person, name, moderate: seat === 'host' }, siteKey);
  ```
  `site` and `portal` are what `POST /sites` answered; `sitting` and `generation` what Start or the site's own Resume answered, or what `GET /rooms/{room}` answers after a Resume the host made at the table; `incarnation` what the
  seat's `PUT` answered. `moderate` is true exactly for the host seat. The client connects with `auth: { ticket }`; the same ticket is an
  `Authorization: Bearer` credential for that seat. A ticket admits its seat as often as it is shown, until it expires, the seat is taken away or replaced, or the sitting resumes or ends: after Resume or End the site signs fresh ones, so `config.auth` is a function that answers the current ticket each time it is asked.
- **In SvelteKit,** `src/routes/portal-api/[...path]/+server.js`:
  ```js
  import { portal } from '$lib/server/portal.js'; // where your server keeps what createPortalServer returned
  export const fallback = ({ request }) => portal.handler(request, { base: '/portal-api' });
  ```
  The handler answers JSON (a file, a record's operations and an export are sent as bytes), sends no CORS headers (same origin), reads at most about 1 MB of a body (a file's picture 5 MB, a room import up to what an export of this Portal can be: 155 529 067 bytes with the default `maxLogBytes` (16 MiB), 117 780 331 of them for everything but the board; docs/spec.md, "What an export can be"), and wants
  `content-type: application/json` on a JSON body. Called from the same process, the functions (`portal.api.rooms.put(caller, params)`,
  with `portal.callers.site(id)` or a caller from `portal.identify(header)`) are the same commands without HTTP.
- **Settings** (design, section 8). Each is set on the server and, for a table, with `PUT /rooms/{room}` `{ name, settings }` (the operator or
  the site that opened it; a host changes none). `createPortalServer(io, { tableCreation: 'disabled' })` restricts browser creation to the administrator. The library defaults to `public`. The standalone server defaults to `invite` and reads `PORTAL_TABLE_CREATION`. See [Accounts](accounts.md#who-can-create-tables). A table's `settings`: `invites: false` turns its invite links
  off (joined by ticket only); `privateForGuests: false` refuses private messages and rolls from or to a guest at that table (the hub option
  `privateForGuests` is the default for new tables); `autoEndDays` ends a sitting with no activity for that many days, and `autoDeleteDays`
  deletes a table with no activity for that many days (`null`: never). Activity is anything stored of the table (a write, a message, a roll,
  the last seat leaving) or a seat at it now. `contract: n` is not kept: a table that needs a contract version above the Portal's (`GET
  /portal` answers `contract`, now 2) is refused with 409 when it is opened, changed or imported, before anyone joins. The hub options `autoEndDays` and `autoDeleteDays` are the defaults
  of a new table: 30 and 180, `null` to turn one off; a browser's table gets the `autoDeleteDays` (it has no sitting to end), and with
  `autoDeleteDays: null` a browser's table is kept until it is removed (its host's Delete table, or the operator's Delete). A table a site
  opens never gets a default `autoDeleteDays`: the site deletes its tables, or sets it. An hourly sweep applies both through the operator's
  own End and Delete commands (a browser's table goes as an empty one does, leaving no id behind); a table keeps the days it was opened with. A table
  with a seat connected is never swept, and a table whose ended sitting's record is not acknowledged is never deleted (the operator
  acknowledges it on the table's page, a site with `POST …/ack`). There are no environment
  variables for these. Tables opened through the API are otherwise kept, and a sitting's End does not delete them. See `docs/spec.md` 4.11.
- **The built-in screens.** `/admin` (the operator: every table, open and import one), `/admin/sites` (the operator: the sites), `/admin/tables/<table>` (one table),
  `/tables/<table>` (the host's page for their own table) and the front page's "Your tables" (the tables this browser hosts) call the API above,
  the same commands a site sends. They need the API reachable
  at `/portal-api` on the page's own address (`server.js` and `npm run dev` do so; behind a proxy forward `/portal-api` with the `Host` header
  and, on https, `X-Forwarded-Proto: https`, so the sign-in cookie is marked `Secure`).
  **The administrator** can sign in at `/settings` with the operator key. The server exchanges it for a 12-hour, HttpOnly session cookie. The operator key also works as a bearer credential for API clients. In the home setup, `PORTAL_LOCAL_ADMIN` identifies the trusted direct peer allowed to open Settings without a key. A creator-link session keeps its own permissions when tested on localhost. In development, set `DATA_DIR` to keep the operator key available on disk.
  **A host** has a host link, which the operator or a site makes by the host seat's `POST …/seats/host/invite` (the button "Get links" before the first Start, later "New links" in
  the seat's menu, between sittings too): its last part, `host:<secret>`, is the address's fragment, `…/tables/<table>#host:<secret>`,
  which the page takes out of the address at once and which no browser sends to a server. The page posts it to `POST /portal-api/session`,
  which answers an `HttpOnly; SameSite=Strict; Path=/portal-api` cookie holding a random token, one for each table (`portal_session_<table>`). It is in memory, ends with a restart, and a request
  that signs on by it must carry this origin's `Origin` header (https when `X-Forwarded-Proto` says so). Sign-ins are limited by client address as joins are
  (`limits.joinSession`, the address from `limits.address`, which `ADDRESS_HEADER` sets in `server.js`); a SvelteKit mount passes it as
  `handler(request, { base, address: event.getClientAddress() })`. Nothing is stored in the browser's storage.
  A visitor's "Your tables" lists the tables opened on the front page whose host seat this browser keeps
  (the same seat the Portal page rejoins with), asks the API about each as that seat, and ends one with the API's End; that browser opens
  `/tables/<table>` as the same seat and needs no host link.
- **Rule sets, records and files.** `createPortalServer(io, { ruleSets: [set] })` installs the pure rule-set modules a table may pin at
  Start (there is no environment variable). A room's record, rule-set pin and files are kept with the room: a storage given to
  `createPortalServer` may implement `saveFile`, `loadFile` and `removeFile`, and `appendRecord(room, sitting, lines)`, `loadRecord(room,
  sitting)` and `removeRecord(room, sitting)` (the file storage does, under the room's folder: `files/` and `records/<sitting>.ndjson`);
  without a storage both are kept in memory. A custom storage without the file functions answers 501 to a file, and one without the record
  functions answers 501 to a Start and an import of an API table.
- **A table's metadata in parts.** `saveMeta(sessionId, meta, durable)` is given the table's small fields on every write, and each of its
  parts (`targets`, `gifts`, `items`, `chat`, `diceRolls`, `fog`, `itemOps` and `ruleset`) only in a write that changes it; the
  first write of a table, and of an import, carries all of them. A storage keeps the last value it was given of each part, and
  `load` gives the metadata back whole, the parts in it. `loadMeta(sessionId)` gives the small fields alone (null for a table it does
  not have): the hourly sweep and the room list decide from them and read no part, snapshot, log or record. The file storage writes each part given to a new file of its own
  (`<part>.<n>.json`), then replaces `meta.json`, which names those files, in one step (a temporary file, then a rename), and
  removes the files it no longer names: a crash before the rename leaves the table as it was. The operations remembered
  (`itemOps`, every one of the sitting) are `itemOps.<n>.ndjson`, a line each: a write that only adds operations appends their
  lines to the file `meta.json` names, and `meta.json` counts the lines (`opsCount`), so a line a crash left is not read; a list
  that changed otherwise (earlier sittings' operations dropped), or the first write after a start, goes to a new file whole. A write a site or a host relies on
  surviving a power loss is synced to the disk before it is renamed or answered, and its folder after a rename or a new entry: a
  sitting's Start, Pause, Resume, End and close and every other site or operator call (`saveMeta` with `durable` true), a record's
  lines, a table's files, its creation, `admin.json` and the accounts' and sign-ins' files. `durable` is a required argument. Every
  file is synced before a name points at it, a write not durable too (a part, `meta.json`'s temporary file, a snapshot), so a power
  loss never leaves `meta.json` naming a file cut short; a write not durable (a fog stroke, a snapshot, a chat message, a roll the
  record does not hold and the background writes of names, seats and activity) syncs no folder, and a board command is not synced
  at all (a line cut short is skipped): a power loss may take the last of them, never the table, and a crash of the process takes none.
  That promise for the writes not durable rests on the file system journaling its metadata in order (ext4, xfs): a network share is
  not a supported data folder where a power loss must leave the tables whole. A table's folder is then
  `meta.json`, a file for each part, `snapshot.json`, `commands.ndjson`, and for an API table `files/` and `records/`; a
  delete and the sweep take the folder whole.

## Sign-in on a standalone Portal

A Portal that runs alone can let people sign in with Google or itch.io, so a host finds their tables and a player their seat on any device. It is
off until the operator turns a provider on, on the Settings page or by the API, which needs a data folder (`DATA_DIR`); the settings are never environment variables. A
Portal whose people a site signs in (`authenticate`, `PORTAL_AUTH_SECRET`) keeps no accounts of its own. `createPortalServer(io, { storage:
createFileStorage(dir) })` has them; its `accounts: { clients }` option replaces a provider's module (for tests). See [accounts.md](accounts.md).

## Portal Styling

The portal reads the roles of the Dimm City core, `@dimm-city/ui/tokens.css`, directly as `--dc-*` custom properties (`--dc-surface-page`, `--dc-text-body`, `--dc-accent`, `--dc-link`, `--dc-danger`, `--dc-font-body`, `--dc-card-radius`, the `--dc-space-*` steps and so on). Its own few properties are set on `.portal-container`, the portal's root element, in [/src/lib/components/theme.css](/src/lib/components/theme.css). The portal's root carries `data-dc-theme="system"`, so the colours are the core's light look (`paper`), or its dark look (`neon`) where the device asks for a dark one. The page must load `tokens.css` before the portal's styles: the standalone app imports it in `src/routes/+layout.svelte`, and a site that embeds the portal imports it, or defines the same `--dc-*` roles, itself. `styles.css` imports `theme.css`. The portal's toasts are the library's (`ToastRegion`): they read the library's `--dcg-toast-*` properties, which `@dimm-city/ui/game/theme.css` defines and the portal imports itself. The portal's own properties:

- **Fonts:** none of the portal's own. Headings, buttons and body text use the library's roles (`--dc-type-*`, `--dc-font-*`), and the faces (Titillium Web, Tomorrow, Creaturepunk) come from `@dimm-city/ui/fonts.css`, which the portal's component imports: your bundler serves them from the package, so no font file is copied and `assetsBase` does not apply to them.
- **Washes:** `--color-bg-transparent` and `--color-bg-secondary-transparent`, made from `--dc-surface-page` and `--dc-text-body`.
- **Borders:** `--border-width`; `--dcg-radius` and `--dcg-radius-tight`, the library's corners, are 0. Times are the library's: `--dc-dur-state` for hovers.
- **Toasts:** the library's `--dcg-toast-*` properties (`game/theme.css`).

The editor's own colours (`--background-color-1` and so on, from js-draw) are set from these in `src/lib/components/editor/Editor.css`, so changing the `--dc-*` roles themes what it draws over the board too.

To create your own theme, override the `--dc-*` roles with your preferred values. For example, in Svelte:

```css
<style>
  :global(body .portal-container) {
    --dc-surface-page: #08000f;
    --dc-text-strong: #f3f3f3cc;
    --dc-text-body: #ffffffe6;
    --dc-accent: #e6ff00;
    --dc-link: #c643ff;
  }
</style>
```

Override them on `.portal-container` (as above) or on an element inside it; setting them on `body` has no effect. A role you override keeps your value in both looks. The washes (`--color-bg-transparent`) follow the roles they are built from.

## Embedding the client in another site

A Svelte or SvelteKit site installs the package, renders `<Portal>` and gets the whole client: the canvas, the 3D dice, the toasts, the styles and the icons. Run a hub as described in [server-example.md](server-example.md).

```sh
npm install https://github.com/dimm-city/dimm-city-portal/releases/download/v<version>/dimm-city-portal-<version>.tgz
```

The package entry exports `Portal` (the component), the `player` store, the read-only `sessionId` and `invitedPortalId` stores and `requestDiceRoll`. `createPortalServer` is exported from `dimm-city-portal/server`.

### 1. Copy the assets

The package ships the files the client loads at run time in its `static` folder. Copy them to a folder your site serves, and pass that folder's address as `assetsBase`:

```sh
# from your project root; static/portal is served at /portal
mkdir -p static/portal
cp -r node_modules/dimm-city-portal/static/assets node_modules/dimm-city-portal/static/dice static/portal/
```

(`static/` is SvelteKit's folder for served files. Any folder your site serves works.)

```svelte
<script>
  import { Portal } from 'dimm-city-portal';
  const config = { assetsBase: '/portal', hubUrl: '' };
</script>

<Portal {config} />
```

The next section adds what a site needs to make invite links work.

With the default `assetsBase` of `''` the files must be at `/assets/...` and `/dice/...`, as in the standalone app. The files are `assets/bootstrap-icons.svg` (every icon) and everything under `dice/`.

### 2. Invite links and returning after a reload

The portal builds an invite link as `<page>?mode=join&session=<id>`. A site that wants invite links to work passes the `session` query parameter on as `config.portalId` and the `mode` parameter as `config.mode`: the form then opens in join mode with the id filled in, and reloading that address returns a player who has already joined to their seat. Someone who created or joined without a link returns after a reload only if the id is in the address, so keep it there while `sessionId` is set. This is what the standalone page (`src/routes/+page.svelte`) does, using only what the package exports; in SvelteKit:

```svelte
<script>
  import { onMount } from 'svelte';
  import { page } from '$app/state';
  import { replaceState } from '$app/navigation';
  import { Portal, invitedPortalId, sessionId } from 'dimm-city-portal';

  const config = {
    assetsBase: '/portal',
    portalId: page.url.searchParams.get('session'),
    mode: page.url.searchParams.get('mode')
  };

  // Keep the address bar in step with the session: the invite link while in one, the bare path otherwise.
  let ready = $state(false);
  // replaceState throws until the router is up, which is after the first paint.
  onMount(() => {
    const timer = setTimeout(() => (ready = true), 0);
    return () => clearTimeout(timer);
  });
  let wasInSession = false;
  $effect(() => {
    if (!ready) return;
    const id = $sessionId;
    const invited = $invitedPortalId;
    // page.url does not follow replaceState, so read the real address.
    const current = window.location.pathname + window.location.search;
    let target = current;
    if (id) {
      target = `${page.url.pathname}?mode=join&session=${id}`;
      wasInSession = true;
    } else if (wasInSession && !invited) {
      target = page.url.pathname; // left or ended: back to the bare path
      wasInSession = false;
    }
    if (target !== current) replaceState(target, page.state);
  });
</script>

<Portal {config} />
```

`sessionId` and `invitedPortalId` are read-only stores: a site can subscribe to them, not set them. `invitedPortalId` is the session the form points at: the invite link's id, kept when the hub refuses the connection of a player who is in a session (a cookie that has gone, say), and empty after a leave or an end. The snippet keeps the invite link in the address while it is set, so a reload tries that session again, and goes back to the bare path after a leave.

### 3. What the portal does and does not do to your page

- **Server-side rendering is safe.** Importing the package and rendering `Portal` on the server does not throw. On the server `Portal` renders the line "Opening the table…"; the canvas and the 3D dice are loaded in the browser when it mounts. You do not need `ssr = false` for the page.
- **Toasts do not collide with yours.** The portal shows its own toasts with the library's `ToastRegion`, from a queue of its own, so a toast library or `ToastRegion` of your own never shows the portal's toasts and the portal's region never shows yours. The region is a popover in the browser's top layer, centred at the top of the window under the table's bar and what is said on the board (the portal reads where that ends in the window, also when the page around it scrolls, and sets the library's `--dcg-toast-inset` from it), two at a time with the rest waiting in the queue. It is above your page's fixed headers. It reads the library's `--dcg-toast-*` properties, which the portal's `Portal.svelte` imports from `@dimm-city/ui/game/theme.css`, and takes the portal's `data-dc-theme` look.
- **No global styles.** Everything the portal's stylesheet does applies inside `.portal-container`, the portal's root element. It does not reset `html`, `body` or elements outside it. The portal's text takes the colours and font of its theme (see Portal Styling), not of your page, and the portal paints its own background from that theme inside its own box. A `.portal-container` inside another one paints nothing, so a wrapper of yours that carries the class (as the standalone app's `<body>` does) is painted once and can set its own background. The portal sets its text colour on its root and paints its own background, so it is readable on a host page of any colour. A host rule that names an element type (`label { color: ... }`) also applies inside the portal, because the portal's own element rules do not outrank it.
- **No third-party requests.** Icons come from the bundled sprite, and the fonts are the library's own files, served by your bundler from the package (`@dimm-city/ui/fonts.css`); the portal shows them without your page loading anything. The portal fetches nothing from a CDN. (The standalone app's own layout loads an icon font for its footer; that is not part of the package.)
- **One `Portal` per page.** Its state lives in module-level stores, so a second `Portal` on the same page would share the first one's session. Several portals on one page are not supported.

The standalone app does one thing a host site does not have to: `src/app.html` gives `<body>` the class `portal-container`, so that the theme covers the whole page and not only the portal.

### Editing one scene on its own

`BoardEditor` (exported beside `Portal`) opens one scene's board, in the shape a room export holds a scene set aside, with its pictures,
and gives `onsave` the board and the pictures it names. It needs no hub: no table, no seats, no players. A page holds one table or one
editor: the page's store is one, so a second `BoardEditor` on the page, a `Portal` beside it, or an editor beside a table, throws
"A page holds one table or one board editor…". The board is opened when the editor mounts (never on the server); a different `board` or
`files` closes the open board and opens the new one, so a page that moves from one scene to another cannot save one scene's board as the other's.
What was drawn since the last Save is discarded when that happens, without a question: pass the same `board` and `files` objects while a
scene is open, and ask the person before you move to another scene.
Save names, in a toast, any picture the board uses that was not in `files`, and saves nothing.

```svelte
<BoardEditor board={scene.board} files={room.files} onsave={({ board, files }) => save(board, files)} />
```

- `board`: a room export's `scenes[i].board` (`{ elements, owners, tokens, seats, commands, fog }`), or null for an empty board.
- `files`: `{ id, type, sha256?, data }[]`, the room export's `files` entries (base64 `data`) for the pictures the board names.
- `onsave({ board, files })`, when Save is pressed: `board` is the board as it is now in that same shape, so it imports as a scene
  set aside (`PUT /rooms/{room}/export` keeps the scene id it is given) and exports unchanged. Its elements are the canvas, so `commands` is
  empty. `owners` keeps the opened board's entries (an element erased since is `[id, owner, false]`) and adds `[id, "host", true]` for
  each element drawn since; `tokens` and `seats` keep a seat's token, with its incarnation, while its element is on the canvas; `fog` is
  the board's fog. `files` is `{ id, type, sha256, data }[]` for each picture the elements name, `sha256` as `files.put` answers it.
- `theme` (optional): the look, as the library names it (`data-dc-theme`: `system`, the default, follows the device; `neon`, `paper`).
  Pass the look of the page around the editor, so that it is not the one light or dark thing on it.

The editor is the window's height. A page that puts something of its own beside it (a bar with the way back) gives the editor's parent
a height and sets `--portal-board-height: 100%` there. Where the window is wide enough (80em of the editor), each tool's name stands
beside its icon; below that the name is told on hover and on keyboard focus. Its bar is the tools in one row, with Map, Token and
Picture among them and Save at its end. It has no Point and measure (nobody else is at the board) and no way to open a scene file:
the page that embeds it decides which board it edits.

### When the hub says "too many requests"

A hub limits how fast one seat may send commands, rolls and messages, and how many sessions and joins one address may make
(see "Limits" in [server-example.md](server-example.md)). The portal shows what the hub says in a toast. A command that is
refused is taken back from the sender's canvas, like any refused command. A read the hub refuses (catching up, or loading
a snapshot) is asked again after the wait the hub names, so a joining client still ends with the same canvas. An embedding
site behind a proxy sets the hub's `limits.address`, or the standalone server's `ADDRESS_HEADER`, so that each visitor is
counted separately.

### Allowed origins and same-origin pages

A hub started with `allowedOrigins` checks the `Origin` header of a connection when there is one. A page
served from the hub's own origin (no `hubUrl`) sends no `Origin` header on the handshake, because browsers
send none on a same-origin GET, so it connects whatever the list holds. For example, with
`allowedOrigins: ['http://127.0.0.1:3000']`, the app opened as `http://localhost:3000` is the same origin
as its hub and connects, although `localhost` is not in the list. This is a consequence of accepting
requests with no `Origin` header, and is not closed. A page on another origin whose `hubUrl` points at the
hub always sends an `Origin` and must be listed.
