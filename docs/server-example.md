# Adding Dimm City Portal Server to Your Site

The portal hub is a Socket.IO event handler. `createPortalServer(io, options)` attaches it to a
Socket.IO `Server` and returns `{ version, io, flush }`. Sessions are kept in memory, so they end when the
process stops, unless you pass `storage` (or set `DATA_DIR` for `server.js`): then they survive a restart and are
kept for 30 days after their last change (see "Keeping sessions across restarts").

There are three ways to run it. Whichever you use, the client connects to the path `/portal-hub`
unless you set `hubPath` in the [portal configuration](configuration.md).

## The built-in standalone server

`server.js` at the root of this repository serves the built app and the hub from one port.

```sh
npm run build
npm start
```

It reads these environment variables:

- `PORT`: the port to listen on. Defaults to `3000`.
- `HOST`: the address to bind to. Defaults to `0.0.0.0`.
- `CORS_ORIGIN`: an origin that is allowed to make cross-origin requests to the hub, for example
  when the client is hosted as a static site somewhere else. Without it no CORS headers are sent.
  CORS does not apply to WebSockets, so this setting does not stop other origins from opening a
  WebSocket connection to the hub. Use `ALLOWED_ORIGINS` for that.
- `ALLOWED_ORIGINS`: comma separated exact origins, for example `https://dimm.city,https://play.dimm.city`.
  Becomes the `allowedOrigins` option (see below). Unset, or no entry left after trimming: no check.
- `PORTAL_AUTH_SECRET`: a secret shared with your site's server. When set (not empty and not only white space), the
  standalone server passes `portalTokenAuth(secret)` as the `authenticate` hook, which reads `auth.token` (see
  "Example: the portal token" below): no token is a guest, a valid token is that user, any other token refuses the
  connection. Unset, empty or only white space: no hook.
- `ADDRESS_HEADER`: the request header that holds the client's address, for example `X-Forwarded-For`. Becomes
  `limits.address` (see "Limits" below). The last comma separated value is used, the one the nearest proxy added.
  Unset, or the header absent: the connection's own address. Behind a proxy every connection has the proxy's address, so
  without it all clients share the per-address limits. Set it only when a proxy you control always sets the header.
- `DATA_DIR`: a directory where sessions are kept, so a restart or a deploy does not end them. Made if it
  does not exist. Unset: nothing is kept, as before. Sessions nobody has changed for 30 days are deleted.
  The server says at startup whether `DATA_DIR` is set and where; it does not check that the directory can be
  written. One the server cannot write to shows as `Portal storage failed; the session carries on in memory`
  with the error, logged when saving a session starts to fail; saving is tried again with the next change (for a bind mount, see the note on its owner in the
  [README](../README.md#run-with-docker)). `DATA_DIR` becomes the `storage` option
  (`createFileStorage(DATA_DIR)`, see below). What is stored holds no secret in the clear.
- `HOME_SHARING`: `on` for a Portal on someone's own computer, to share it with friends over the internet from its Settings page
  (see [Host a game from home](home.md)). Needs `DATA_DIR`, and a port only that computer reaches. Do not set it on a server.

It stops cleanly on `SIGTERM` and `SIGINT`.

## SvelteKit / Vite Dev Server

`npm run dev` attaches the hub to the Vite dev server with a small plugin. This is the plugin from
this repository's `vite.config.js`. It does nothing when `NODE_ENV` is `production`; for a
SvelteKit site's production server, see "A SvelteKit site's production server" below.

`vite.config.js`
```js
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

import { Server } from 'socket.io';
import { createPortalServer } from './src/lib/server/PortalServer.js';
import { dimmCity } from './packages/ruleset-dimm-city/index.js'; // in a site that installed the package: from 'dimm-city-portal/ruleset-dimm-city'

const webSocketServer = {
	name: 'webSocketServer',
	configureServer(server) {
		if (!server.httpServer || process.env.NODE_ENV == 'production') return;

		const io = new Server(server.httpServer, {
			path: '/portal-hub',
			cors: {
				origin: '*',
				methods: ['GET', 'POST']
			},
			maxHttpBufferSize: 10e6, // 10MB, adjust according to your needs
			pingTimeout: 120000 // 120 seconds, adjust according to your needs
		});

		// `ruleSets` installs the Dimm City rule set: it adds the outcome and its description to each roll, and the carry-over from a natural 20 or 1.
		const portalServer = createPortalServer(io, { ruleSets: [dimmCity] });
		console.log('Started Portal Server v' + portalServer.version);
	}
};

export default defineConfig({
	plugins: [sveltekit(), webSocketServer]
});
```

## Your own Node server

The package is not published to npm yet. It can be installed straight from git: npm builds the
`dist` folder on install (the `prepare` script), so a site can depend on
`git+https://github.com/dimm-city/dimm-city-portal.git`. Or build the tarball yourself and install that:

```sh
# in a checkout of this repository
npm install
npm run package          # builds dist/ and checks it with publint
npm pack                 # creates dimm-city-portal-<version>.tgz

# in your own project
npm install /path/to/dimm-city-portal-<version>.tgz
```

`npm audit` in a project that installs the package reports `ws` (GHSA-37g9-w4hg-h9qr), reached through
`socket.io-client` and `engine.io-client`. The portal does not use it: `ws` is only used when
`socket.io-client` runs under Node, and the portal connects from the browser. The `overrides` in this
repository's `package.json` do not apply to an install; a site that wants the report gone adds one to its own
`package.json` and runs `npm install` again: `"overrides": { "ws": "^8.22.3" }`.

Then import `createPortalServer` from the package's `./server` export. Your project needs
`socket.io` (it is installed with the package).

`portal-hub.mjs`
```js
import http from 'node:http';
import { Server } from 'socket.io';
import { createPortalServer } from 'dimm-city-portal/server';

const httpServer = http.createServer((req, res) => {
	res.end('Portal hub is running');
});

const io = new Server(httpServer, {
	path: '/portal-hub',
	cors: {
		origin: 'https://your-site.example', // the site that serves the portal client
		methods: ['GET', 'POST']
	},
	maxHttpBufferSize: 10e6, // 10MB, adjust according to your needs
	pingTimeout: 120000 // 120 seconds, adjust according to your needs
});

const portalServer = createPortalServer(io);
console.log('Started Portal Server v' + portalServer.version);

httpServer.listen(3000, () => console.log('Listening on http://localhost:3000'));
```

Notes:

- Give the portal its own Socket.IO `Server` instance. The hub handles every connection made to the
  instance it is given, so do not share it with other Socket.IO features of your site.
- `maxHttpBufferSize` is the largest single message the server accepts. For the host, it is the
  largest single command (the hub tells clients about a limit slightly smaller than it, and clients
  refuse to send more). A map image placed on the canvas travels in one command, which is what
  limits its size. Players are capped lower: a player's command may not exceed 1,000,000
  characters of JSON, whatever `maxHttpBufferSize` allows. Each client is told the limit that
  applies to it. If you omit `maxHttpBufferSize`, Socket.IO's default is 1 MB.
- A picture put by the `filePut` event travels as one binary message, so `maxHttpBufferSize` must be above
  the largest picture (5 MB, `MAX_FILE_BYTES`) for the socket to carry one: the 10e6 above does. With less,
  the browser makes a picture smaller to fit what the connection carries (the limit the client is told),
  and a site that sets `maxHttpBufferSize` above 5 MB needs nothing else for pictures. The HTTP route and
  the transport are limited separately, so a picture of 5 MB is accepted by both.
- `createPortalServer(io, options)` accepts these optional settings:
  - `emptySessionTtlMs`: how long a session with nobody connected is kept before it is deleted.
    Defaults to 2 hours. A person reconnecting in that time returns to their seat. With `storage`
    the session is only taken out of memory, and loaded again when someone returns to it.
  - `maxCommands`: the number of retained commands (those not covered by a snapshot) a session
    accepts before it refuses more. Defaults to 10000. Commands are dropped only when the host's
    snapshot replaces them.
  - `compactAfterCommands`: the number of retained commands above which the hub asks the host's
    browser for a snapshot of its canvas, so the log does not grow without end and a joiner
    downloads the canvas instead of its history. Defaults to 2000. A snapshot is also asked for when a command is refused because something is full (the session, a seat's share, an address's share of the total, or the total) and the retained commands cost at least as much as that command.
  - `maxLogBytes`: a limit on the size of a session's log (its snapshot, its retained commands and its element ownership entries). Each command costs its JSON's UTF-8
    bytes plus 64 for every node of its data, so this is a cost and not a raw byte count. New
    commands are refused once the total would pass it. Defaults to 16 * 1024 * 1024 (pictures are files, not part of the log);
    the largest room import the API takes follows it (docs/spec.md, "What an export can be"). A board stored over it (a table saved
    under a larger value, or before pictures were files) still loads, with this much room on top of what it holds, until a
    compaction brings it under.
  - `ruleSets`: an optional array of rule sets ([rulesets.md](rulesets.md)); a table chooses one by name and a Start pins its version. Without one, or at a table with none, the hub rolls exactly the expression it is
    asked for. A rule set's optional `dice` is an object with the functions `resolve`, `read`, `after` and `label`; anything else makes `createPortalServer` throw at startup.
    For each `requestDiceRoll` the hub calls `resolve(asked, state, { host })` to decide what to
    roll, rolls it, calls `read(result)` to summarise it, and stores `after(summary, state, { host })`
    as that player's state. The state lives on the player's seat, so it survives reconnects and
    cannot be raced from two tabs. `label(state)` is text for a pending state ('' when none). Each
    roll then carries `asked`, `name`, `dice`, `kept`, `picked` (whether `kept` is one of the dice rather than a total), `outcome`, `description`, `note` and `next`,
    and the join payload's `player.diceNext` is the label of that player's state. A rule set that
    throws or returns something invalid makes that roll an `error` to the roller and changes nothing.
    A rule set is trusted code that runs inside the hub: it is guarded against throwing and against
    bad return values, not against never returning. The Dimm City rule set is `packages/ruleset-dimm-city`. The hub is the authority on the carry-over from a natural 20 (next check Lucid) or a natural 1
    (Surreal), and notes "Lucid carried over" or "Surreal carried over" on the roll it applies to; players can
    still ask for Lucid or Surreal themselves, for example from an ability, and asking for the opposite of a
    pending state cancels it. The Dream Master is exempt. `createPortalServer(io, { ruleSets: [dimmCity] })`. The standalone server installs it.
  - `allowedOrigins`: an array of exact origins, for example `['https://dimm.city']`. Not set: no
    check. Set: a connection whose request carries an `Origin` header is accepted only when the header
    equals an entry (an exact string comparison, so an entry is what the browser sends: scheme, host and
    port, no trailing slash, lower case; an entry with a default port never matches, because a browser sends `https://dimm.city`,
    never `https://dimm.city:443`). **A request with no `Origin`
    header is accepted.** Browsers send none on a same-origin GET, which is how Socket.IO's polling
    transport starts, and always send one on a cross-origin request and on every WebSocket handshake.
    The check stops another website using a visitor's ambient credentials; a client that is not a
    browser can send any header it likes and was never what it stops. An empty array is a valid, strict
    setting: it refuses every cross-origin browser and every WebSocket from a browser. A refused
    connection gets `connect_error` with the message `Origin not allowed`. With this option set, a
    JSONP polling request (one with a `j` query parameter) is refused too: a `<script src>` on any site
    sends it with no `Origin` and can read the answer, so accepting it would let that site in. The
    client never uses JSONP.
  - `limits`: caps and rate limits, see "Limits" below. Not set: the defaults. `false`: none.
  - `authenticate(handshake)`: see the next section.
  - `guestsCanCreate`: `false` refuses `createSession` to a connection that has no user, see the next section. Any other value: guests may create.
  - `storage`: where sessions are kept; see "Keeping sessions across restarts" below. Without it the
    hub keeps everything in memory only.

## A SvelteKit site's production server

The Vite plugin above does nothing in production, and a hub on a port of its own (the section above) is a second
origin, which a site that reads its own session cookie in `authenticate` cannot use (see the end of this page).
To serve the hub from the same origin, build the site with `@sveltejs/adapter-node` and give SvelteKit's `handler`
(`build/handler.js`) and the hub one HTTP server, as this repository's `server.js` does:

`hub-server.mjs`, in the site's root
```js
import http from 'node:http';
import { Server } from 'socket.io';
import { handler } from './build/handler.js';
import { createFileStorage, createPortalServer } from 'dimm-city-portal/server';

const server = http.createServer(handler);
const io = new Server(server, { path: '/portal-hub', maxHttpBufferSize: 10e6, pingTimeout: 120000 });
const portalServer = createPortalServer(io, { storage: createFileStorage('./portal-data') });

function shutdown() {
	io.close(() => portalServer.flush().then(() => process.exit(0)));
	server.closeAllConnections?.();
	setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(Number(process.env.PORT) || 3000, () => console.log('Site and hub v' + portalServer.version));
```

Run `npm run build`, then `node hub-server.mjs` instead of `node build/index.js` (which serves the site only: the hub's
path answers 404). Pass `authenticate`, `allowedOrigins` and the other options to `createPortalServer` as before.

## Keeping sessions across restarts: `storage`

With `storage`, a session is written as it changes and loaded again the first time someone joins it or
rejoins it with a seat after a restart. `createFileStorage(directory, { retentionMs })` is exported next to
`createPortalServer`: one directory per session holding `meta.json`, a file for each part of the metadata, `snapshot.json`
and `commands.ndjson` (configuration.md, "A table's metadata in parts").
Sessions unchanged for `retentionMs` (default 30 days) are deleted, at startup and every six hours.
It also has `sweep()`, which does that once. The sweep leaves alone every session the hub holds (in memory or being
loaded): the hub tells the store which with `setHeld(isHeld)` when it is made, so a session that is still in use is not
deleted under it.

```js
import { createFileStorage, createPortalServer } from 'dimm-city-portal/server';
createPortalServer(io, { storage: createFileStorage('/var/lib/portal') });
```

To keep sessions in your own database, pass an object with these six functions, each returning a promise. If your storage
deletes old sessions by itself, also give it `setHeld(isHeld)`: the hub calls it once, when it is made, and `isHeld(sessionId)`
answers true for a session it holds (in memory or being loaded), which your storage must not delete. It is optional.

```
load(sessionId)                    -> { meta, snapshot, commands } | null
loadMeta(sessionId)                -> meta's small fields, no part | null   // see configuration.md
saveMeta(sessionId, meta)          -> void   // the small fields, and only the parts that changed: see configuration.md
appendCommand(sessionId, command)  -> void
saveSnapshot(sessionId, snapshot)  -> void   // replaces the snapshot; stored commands with ids up to snapshot.uptoId may go
remove(sessionId)                  -> void
```

- Store `meta` and `snapshot` as the JSON the hub gives you, and give back exactly that: `meta` with the last value of each part. `load` returns
  `snapshot: null` when there is none (before the first compaction) and the commands in the order they were
  appended; the hub ignores any with an id the snapshot covers, and a duplicate. `load` returns `null` for a
  session you do not have, and rejects when it cannot tell: the client is then told to try again and keeps its seat.
- `saveSnapshot` is given the commands between `uptoId` and the last id it covers too (`snapshot.commands`);
  keep them with it. A `load` whose commands have a gap in their ids fails in the hub, and the client tries again.
- `sessionId` is 16 characters of `A-Za-z0-9_-`; the hub checks that before it calls you. Treat it as a key.
- The hub does not wait for storage. Calls for one session never overlap and arrive in order; changes to the
  metadata made while a call is under way are written together afterwards. A call that rejects is logged when saving the
  session starts to fail (not again for each call that fails after it), the session carries on in memory, and what failed is tried again with the next change. A session leaves
  memory only once everything is written. `remove` that fails is tried again every 30 s; the session is gone
  for clients meanwhile. A `load` that takes over 10 s counts as failed. A Leave from a page whose session could not be loaded is kept by the hub until the session loads.
- `meta` holds each seat's `secretHash` (SHA-256 of its secret), not the secret. Nothing else needs protecting
  from storage, but all of it is the players' content and is stored unencrypted.
- `hub.flush()` resolves once what is pending has been written (or has failed); call it before you exit.
- A hub that restarts may have lost the last moments before it stopped. Every client that reconnects to a
  restarted hub rebuilds its canvas from it and tells the user. Running several hub processes against one store
  is not supported.

## Limits

The `limits` option bounds the process as a whole, the part of it that one address may hold, and the part of a session's log
that one player may hold, what the hub holds for a connection that does not read what it is sent, and the rate of requests. Normal play never meets a limit. Every field has a default; set a field to `Infinity` to switch that one limit
off, or pass `limits: false` to switch all of them off (for a site with its own limiter, or a test that fills a log on purpose).

```js
createPortalServer(io, { limits: { sessions: 500, chat: { burst: 20 }, fog: Infinity } });
```

| Field | Default | What it limits |
|---|---|---|
| `connections` | 2000 | every open connection to this `io`, whether or not it has joined anything yet (a page that upgrades from polling to WebSocket is one). One address may hold `connections * addressShare` (500). A connection over either bound is refused at once and holds nothing; the page shows "Cannot reach the portal hub. Retrying..." and gets in by its own retry once there is room. Connections already open are not touched. TCP connections that never send a request are not counted: they are the HTTP server's or the proxy's to bound |
| `sessions` | 200 | live sessions in the process; `createSession` over it is refused |
| `createSession` | burst 10, 10 an hour | sessions created per client address |
| `joinSession` | burst 30, 30 a minute | joins per client address. A table that shares one network shares this: keep it at 30 a minute or more |
| `addressShare` | 0.25 | the part of each process-wide cap (`connections`, `sessions`, `totalLogBytes`) that one address may hold. A session counts for the address that created it |
| `totalLogBytes` | 1 GB | the cost of every session's log (its snapshot, retained commands and ownership entries) plus, for each snapshot upload under way, how far it would take its session above that session's log. Over it, or over the address's share, a command or an upload is refused; a session at the total can still compact |
| `unreadBytes` | 64 MB | what the hub holds for one connection that does not read: the packets queued for it plus what its transport has not written. A command that waits counts twice, as its text and as its WebSocket frame. Over it, the connection is dropped at once |
| `totalUnreadBytes` | 1 GB | what the process holds for all connections together, each thing once (a command broadcast to a table is held once for the whole table), checked once a second. While over it, connections are dropped by their share: what is held for one connection alone counts in full, what is held for several is divided among them |
| `hostCommands` | burst 600, 100 a second | canvas commands (`postCommand`) from the host's seat |
| `playerCommands` | burst 60, 20 a second | canvas commands from a player's seat |
| `reads` | burst 100, 20 a second | `commandsSince` and `snapshotPage`, per seat |
| `diceRolls` | burst 10, 60 a minute | `requestDiceRoll`, per seat |
| `chat` | burst 10, 30 a minute | `sendChat`, per seat |
| `fog` | burst 2,002, 100 a second | `fogAdd`, `fogUndo` and `fogClear`, host's seat. The burst is two scene loads: one `fogClear` and up to 1,000 `fogAdd` at once each |
| `playerShare` | 0.25 | the part of `maxCommands` and of `maxLogBytes` that one player seat's commands may take of a session's retained log. A compaction frees it |
| `address` | `handshake => handshake.address` | the client address of a connection, from its Socket.IO handshake (`headers`, `address`, `auth`...); the standalone server's `ADDRESS_HEADER` sets it. For `connections` it is called before the handshake, with only the `headers`, `address` and `query` of the request. A throw falls back to `handshake.address` |

A rate is a token bucket: `{ burst, perSecond }` is the number of uses allowed at once, and how many come back each second
(`burst: 10, perSecond: 1` is ten rolls and then one a second). A field you set may give one of the two numbers; the other keeps its default. Seat limits
count the seat, not the socket, so a new tab or a reconnect does not start again. A bucket that has refilled is forgotten.
Not counted: the snapshot upload (`snapshotBegin`, `snapshotPart`, `snapshotEnd`), `leaveSession` and `endSession`.
`authenticate` decides who may create a session; nothing here repeats that.

Nothing is dropped silently. An event with an ack is answered `{ ok: false, error, retryAfterMs }` (a canvas command is an
ordinary refusal that uses its sequence number: the sender's editor takes the change back and says why); an event without
one gets `error({ message, action, retryAfterMs })`. A client that is refused a read waits `retryAfterMs` and asks for the
same page again. A refusal for the session cap, the total or a player's share has no `retryAfterMs`: waiting does not
free it.

A client that does not read what it is sent (a stuck page, or a hostile one that asks for reads and leaves the answers
unread) makes Socket.IO queue everything for it. The hub counts what each Engine.IO connection holds, at the transport
(unsent packets, the WebSocket's unwritten bytes, long-polling answers not yet written out), and drops a connection over
`unreadBytes` at once: the TCP connections that hold its data are destroyed, with no close handshake (a keep-alive
connection that has written its answers and now carries another request is left alone). `totalUnreadBytes` bounds what the
process holds in all, checked once a second. A broadcast is held once for all its recipients, as its text and its
WebSocket frame, and counts once; a read answer or a long-polling answer is made for one connection and counts for it.
While the hub is over the total, the connection with the largest share goes first (a thing held for n connections counts
an n-th for each), so a connection that holds answers of its own, or a broadcast few others hold, goes before the
players of a table who are behind on the same commands. Players who are behind can still be dropped, when their shares
are the largest left. A page that is dropped reconnects by itself, takes its seat again and catches up by paged reads, as
after any lost connection; a page that reads holds next to nothing. Keep `unreadBytes` well above one page of a read
(8 MB and one command) and twice the largest message you accept (`maxHttpBufferSize`). Only the default Engine.IO server
(Node `http` and `ws`) is covered.

## Signed-in users: `authenticate`

A site with user accounts passes `authenticate`, called once per connection with the handshake
(`{ headers, auth, query, address }`; not the socket) and allowed to be async. It returns
`{ id, name, canCreate }`, `{ guest: true }`, or a falsy value to refuse the connection.

- `id`: the site's stable user id, a string of 1 to 128 characters. It is never sent to any client.
- `name`: the display name, 1 to 60 characters after trimming. A longer name makes the whole result
  invalid and the user is refused, so cut it to 60 characters in the hook.
- `canCreate`: optional, `true` by default. `false` lets the user join sessions but not create one. It applies to users: a guest (below) may create a session unless the hub is created with `guestsCanCreate: false`.

`{ guest: true }` says that this connection has no user. Answer it for a connection that has no credential at all;
refuse a credential that fails (a falsy answer), so that a person whose token has expired is told so and can sign
in again, instead of being turned into a guest in the middle of a session. The hub then
treats it exactly as on a hub without the hook: the name is the one typed in the form, the seat is found by its
id and secret, Leave removes the seat, and it may create a session (see `guestsCanCreate` below). Return it for a visitor who is not signed
in, so that guests and signed-in people can share a page. Only `true` counts: `{ guest: false }` and a falsy
value still refuse the connection.

`createPortalServer(io, { guestsCanCreate: false })` keeps guests from creating sessions: a connection that has no user (the
hook answered `{ guest: true }`, or there is no hook) is refused `createSession` with the message a user without
`canCreate` gets ("You are not allowed to create a portal."), and no session is made. Such a connection joins sessions
as before, and `canCreate` still decides for users. Only `false` turns it off; the form is not changed, so a guest who
presses Create is shown the message. The standalone server has no environment variable for it.

A falsy or invalid result, a throw and a rejection each refuse the connection (`connect_error` with the
message `Authentication failed`) and never affect other connections. The hub writes nothing about the
handshake to its log: it carries credentials. The origin check runs first, then the hook. A hook that
never settles leaves the connection waiting until Socket.IO's own connect timeout. With Socket.IO's
connection state recovery, `skipMiddlewares: false` is required, because a recovered connection would
skip the hook; `createPortalServer` throws if a hook is combined with recovery that skips middlewares.

With the hook, a user has one seat per session, from any browser or tab. `joinSession` takes the user
back to their seat if they have one (the join payload says `rejoined: true`); the name is always the
hook's, whatever the client sends, and a seat takes the hook's current name each time it is bound. A
connection whose handshake carries `auth.sessionId` is bound to the user's seat in that session or told
`rejoinFailed`; it never creates a seat, and the per-seat secret is not used. A player who leaves keeps
the seat, with its token and dice state, shown as not connected; their other tabs go back to the form,
and joining again returns them to it. A host who leaves ends the session, as without the hook. A seat
that stays keeps counting towards the session's limit of 64 players until the session ends.

**A seat that belongs to a user is given only to that user.** A guest connection that presents such a seat's
id and secret (a browser with no token, signed out, that still holds the credentials it saved) is answered as for a wrong secret: `rejoinFailed` at the handshake, and a Leave it sends does nothing to
the seat. This holds only on a hub with the hook: a hub without it gives a seat back to its id and secret whether
or not the stored seat carries a user id (sessions kept by a hub with the hook and loaded by one without). A
user's seat and a guest's seat can sit in one session; the roster shows both and the user id is in no payload.
What Socket.IO keeps for a lost connection (connection state recovery) never contains a session: the hub takes the
connection out of the session's room before Socket.IO stores its rooms. A recovered connection gets none of the
session's traffic, not even what was said while it was away, until its handshake binds it to a seat; it then catches
up as any reconnecting player does. Rooms a site joined itself are recovered as Socket.IO does it.

The client passes the site's credential through `config.auth`, an object or a function returning one
(or a promise of one), merged into the handshake `auth` on every connect and reconnect. When it is set
the form does not ask for a name, so leave `config.auth` unset for a guest: the form then asks for one. The
fields `sessionId`, `playerId` and `secret` belong to the hub and are never sent from `config.auth`. A hub that
cannot be reached is shown as "Cannot reach the portal hub. Retrying..." and retried. A function that throws or
rejects is treated like a hub that cannot be reached (the fourth case below). For a signed-in person
there are three other outcomes when the connection drops in the middle of a session.

- **A function that returns a valid token at each connect.** The person stays in the session.
- **A credential that fails, with a hook that refuses it.** The credential that fails is an object, a function that
  returns an old token, or the empty token that the `portalAuth` function above returns for an answer that means
  "not signed in". The hub
  refuses the connection. The page goes back to the form, which says "The portal hub refused the connection:
  <the hub's message>." next to any other notice, and does not try again by itself. The seat's stored details are
  kept; the next Create or Connect tries again and is refused again until the token is valid (with `portalAuth`,
  once its request works again, one Connect returns the person to the seat). With an object, after a reload with
  a valid token the person opens the session's link again and is back in the seat (a Connect for the session
  returns them to it; while a seat from before is kept, the next connection takes it back whatever they asked
  for, and they are told).
- **A hook that answers guest for a credential that fails.** The person is out of the session as a guest: the form
  is in create mode with no name field, the session id is no longer in the address and the saved seat is forgotten.
  Create makes a session as a guest under the name the page still holds. The user's own seat stays: they return
  to it by opening the session's link while signed in with a valid token, which shows the connect form, and
  pressing Connect.
- **A function that throws or rejects.** No connection is made for that attempt, so the hub's hook is never called and
  the person is not turned into a guest. The console warns "config.auth failed", the page behaves as for a hub it
  cannot reach (the form says "Cannot reach the portal hub. Retrying..."; a person in a session stays in it, with the
  connection shown as offline) and the attempt is repeated on socket.io-client's own retry schedule, calling the function
  again each time. When the function works again the connection is made without anyone pressing anything, and a
  person who was in a session is back in the same seat. A Create or Connect pressed meanwhile is sent once connected
  (only the latest).

### Example: a site that signs users in with Google

The page obtains a Google ID token (Google Identity Services) and hands it to the portal:

```svelte
<script>
	import { Portal } from 'dimm-city-portal';
	// `idToken` is the credential string Google Identity Services gave the page. A function lets
	// the page return a fresh one on each reconnect.
	const config = { auth: () => ({ idToken: getGoogleIdToken() }) };
</script>

<Portal {config} />
```

The hub's side verifies the token with Google's library, which your project installs (this package does
not depend on it), and returns the Google account id (`sub`) and the profile name:

```js
import { OAuth2Client } from 'google-auth-library';
import { createPortalServer } from 'dimm-city-portal/server';

// Fail closed: without an audience a token issued to any other Google client would be accepted.
if (!process.env.GOOGLE_CLIENT_ID) throw new Error('GOOGLE_CLIENT_ID is not set');
const google = new OAuth2Client();

createPortalServer(io, {
	allowedOrigins: ['https://dimm.city'],
	async authenticate({ auth }) {
		if (typeof auth.idToken !== 'string') return null;
		const ticket = await google.verifyIdToken({
			idToken: auth.idToken,
			audience: process.env.GOOGLE_CLIENT_ID
		});
		const payload = ticket.getPayload();
		if (!payload?.sub) return null;
		// The hub refuses a name over 60 characters, and an empty one: cut it, and fall back.
		const name = (payload.name ?? '').trim().slice(0, 60) || 'Player';
		return { id: payload.sub, name };
	}
});
```

A site that keeps its own session cookie instead, on the same origin as the hub, sends nothing from the
client: the browser sends the cookie with the handshake and the hook reads it. The client still passes
`auth: {}` (`const config = { auth: {} }`): without `config.auth` the form asks for a name and Create waits
for one, whatever the hook says.

```js
authenticate: async ({ headers }) => {
	const user = await mySessions.lookup(headers.cookie); // your own code
	return user ? { id: String(user.id), name: user.displayName, canCreate: user.isMember } : null;
}
```

Cross-origin cookies are not supported: a site on another origin passes a token through `config.auth`.

### Example: the portal token

A site that has its own sign-in does not need a third party's token. The package makes and checks its own:
`dimm-city-portal/token` exports `createPortalToken(user, secret, { expiresInSeconds })`,
`verifyPortalToken(token, secret)`, `portalTokenAuth(secret)` and `portalName(name)`, a plain HS256 JWT valid for 12 hours by default. The module imports nothing
but `node:crypto`. The same secret is on both sides: the site's server makes the token, the page passes it on,
the hub checks it. Never ship the secret to a browser.

```js
// The site's server. An endpoint that makes a token for the person who is signed in to the site
// (never in code the browser gets; the secret stays here):
import { createPortalToken, portalName } from 'dimm-city-portal/token';
app.get('/portal-token', (req, res) => {
	const user = req.user; // your own sign-in
	if (!user) return res.status(401).end();
	// portalName makes the name the hub accepts (trimmed, at most 60 characters), or null when nothing is left of it.
	// createPortalToken throws for a name that is blank or too long, which would be a 500: choose what to do instead.
	const name = portalName(user.displayName) ?? 'Player';
	res.json({ token: createPortalToken({ id: String(user.id), name }, process.env.PORTAL_AUTH_SECRET) });
});
```

```svelte
<script>
	import { Portal } from 'dimm-city-portal';
	// A function, so each connection gets a fresh token. A token made when the page was rendered would expire
	// while the page is open (12 hours by default), and the next reconnect would be refused. For a guest leave
	// config.auth unset. A request that fails rejects: the page then makes no connection and tries again, so the person
	// keeps their seat. Only an answer that means "not signed in" returns the empty token, which the hook refuses.
	async function portalAuth() {
		const response = await fetch('/portal-token');
		if (response.status === 401) return { token: '' };
		if (!response.ok) throw new Error(`/portal-token answered ${response.status}`);
		const { token } = await response.json();
		return { token };
	}
	const config = { auth: portalAuth };
</script>

<Portal {config} />
```

```js
// The hub, with the same secret. With the standalone server.js, set PORTAL_AUTH_SECRET instead of writing this:
import { portalTokenAuth } from 'dimm-city-portal/token';
createPortalServer(io, {
	// no token: a guest; a valid token: that user; a token that fails: `null`, the connection is refused.
	// Throws at startup for a secret that is empty or only white space.
	authenticate: portalTokenAuth(secret)
});
```

`user.id` is 1 to 128 characters and `user.name` is required, 1 to 60 characters after trimming: they are the
hub's own limits, so a token never carries a user the hub would refuse. `createPortalToken` throws without
them, and `verifyPortalToken` answers `null` for a token that lacks them, for one that has expired, was changed,
or was made with another secret or another algorithm. In the hook above that `null` refuses the connection
(`Authentication failed`): a person whose token has expired is told so and keeps their seat, and the page's next
Connect, which calls the function again, returns them to it. Only a connection with no token is a guest, which is
why the page's function above returns the empty string, not nothing, for an answer that means "not signed in". A secret
that is empty or only white space is no secret (`createPortalToken` and `portalTokenAuth` throw, `verifyPortalToken` answers
`null`); any other secret is used exactly as given, not trimmed, because the site's server signs with the value it was given.
`portalName(name)` is `null` for anything that is not a string and for a name with nothing left after trimming; a name over 60
characters is cut to 60 without splitting a surrogate pair and trimmed again, so a non-null answer is always one
`createPortalToken` accepts (`createPortalToken` itself still throws for a name over 60).

The standalone `server.js` does this when `PORTAL_AUTH_SECRET` is set (see the README). The hub itself,
`PortalServer.js`, does not import the token module: the `authenticate` hook stays its one way to know a user.
