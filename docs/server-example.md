# Adding Dimm City Portal Server to Your Site

The portal hub is a Socket.IO event handler. `createPortalServer(io, options)` attaches it to a
Socket.IO `Server` and returns `{ version, io }`. Sessions are kept in memory, so they end when the
process stops.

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
  Becomes the `allowedOrigins` option (see below). Unset, or no entry left after trimming: no check. The standalone server sets
  no `authenticate` hook.
- `ADDRESS_HEADER`: the request header that holds the client's address, for example `X-Forwarded-For`. Becomes
  `limits.address` (see "Limits" below). The last comma separated value is used, the one the nearest proxy added.
  Unset, or the header absent: the connection's own address. Behind a proxy every connection has the proxy's address, so
  without it all clients share the per-address limits. Set it only when a proxy you control always sets the header.
- `DATA_DIR`: a directory where sessions are kept, so a restart or a deploy does not end them. Made if it
  does not exist. Unset: nothing is kept, as before. Sessions nobody has changed for 30 days are deleted.
  The server says at startup whether sessions are kept and where. It becomes the `storage` option
  (`createFileStorage(DATA_DIR)`, see below). What is stored holds no secret in the clear.

It stops cleanly on `SIGTERM` and `SIGINT`.

## SvelteKit / Vite Dev Server

`npm run dev` attaches the hub to the Vite dev server with a small plugin. This is the plugin from
this repository's `vite.config.js`. It does nothing when `NODE_ENV` is `production`.

`vite.config.js`
```js
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

import { Server } from 'socket.io';
import { createPortalServer } from './src/lib/server/PortalServer.js'; // in a site that installed the package: from 'dimm-city-portal/server'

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

		const portalServer = createPortalServer(io);
		console.log('Started Portal Server v' + portalServer.version);
	}
};

export default defineConfig({
	plugins: [sveltekit(), webSocketServer]
});
```

## Your own Node server

The package is not published to npm yet, and it cannot be installed straight from git (the built
`dist` folder is not committed). Until it is published, build it and install the tarball:

```sh
# in a checkout of this repository
npm install
npm run package          # builds dist/ and checks it with publint
npm pack                 # creates dimm-city-portal-<version>.tgz

# in your own project
npm install /path/to/dimm-city-portal-<version>.tgz
```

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
  - `maxLogBytes`: a limit on the size of a session's log (its snapshot, its retained commands and its element ownership entries). Each command costs its JSON
    length plus 64 for every node of its data, so this is a cost and not a raw byte count. New
    commands are refused once the total would pass it. Defaults to 256 * 1024 * 1024.
  - `diceRules`: an optional dice ruleset. Without one the hub rolls exactly the expression it is
    asked for. A ruleset is an object (a class instance is fine) with a string `id` and the functions `resolve`, `read`, `after` and `label`; anything else makes `createPortalServer` throw at startup.
    For each `requestDiceRoll` the hub calls `resolve(asked, state, { host })` to decide what to
    roll, rolls it, calls `read(result)` to summarise it, and stores `after(summary, state, { host })`
    as that player's state. The state lives on the player's seat, so it survives reconnects and
    cannot be raced from two tabs. `label(state)` is text for a pending state ('' when none). Each
    roll then carries `asked`, `name`, `dice`, `kept`, `picked` (whether `kept` is one of the dice rather than a total), `outcome`, `description`, `note` and `next`,
    and the join payload's `player.diceNext` is the label of that player's state. A ruleset that
    throws or returns something invalid makes that roll an `error` to the roller and changes nothing.
    A ruleset is trusted code that runs inside the hub: it is guarded against throwing and against
    bad return values, not against never returning. The package exports `dimmCityDice`, the Dimm City
    rules. The hub is the authority on the carry-over from a natural 20 (next check Lucid) or a natural 1
    (Surreal), and notes "Lucid carried over" or "Surreal carried over" on the roll it applies to; players can
    still ask for Lucid or Surreal themselves, for example from an ability, and asking for the opposite of a
    pending state cancels it. The Dream Master is exempt. `dimmCityDice` is exported next to `createPortalServer`:
    `createPortalServer(io, { diceRules: dimmCityDice })`. The standalone server uses it.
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
  - `storage`: where sessions are kept; see "Keeping sessions across restarts" below. Without it the
    hub keeps everything in memory only.

## Keeping sessions across restarts: `storage`

With `storage`, a session is written as it changes and loaded again the first time someone joins it or
rejoins it with a seat after a restart. `createFileStorage(directory, { retentionMs })` is exported next to
`createPortalServer`: one directory per session holding `meta.json`, `snapshot.json` and `commands.ndjson`.
Sessions unchanged for `retentionMs` (default 30 days) are deleted, at startup and every six hours.
It also has `sweep()`, which does that once.

```js
import { createFileStorage, createPortalServer } from 'dimm-city-portal/server';
createPortalServer(io, { storage: createFileStorage('/var/lib/portal') });
```

To keep sessions in your own database, pass an object with these five functions, each returning a promise:

```
load(sessionId)                    -> { meta, snapshot, commands } | null
saveMeta(sessionId, meta)          -> void   // replaces the whole metadata object
appendCommand(sessionId, command)  -> void
saveSnapshot(sessionId, snapshot)  -> void   // replaces the snapshot; stored commands with ids up to snapshot.uptoId may go
remove(sessionId)                  -> void
```

- Store `meta` and `snapshot` as the JSON the hub gives you, and give back exactly that. `load` returns
  `snapshot: null` when there is none (before the first compaction) and the commands in the order they were
  appended; the hub ignores any with an id the snapshot covers, and a duplicate. `load` returns `null` for a
  session you do not have, and rejects when it cannot tell: the client is then told to try again and keeps its seat.
- `saveSnapshot` is given the commands between `uptoId` and the last id it covers too (`snapshot.commands`);
  keep them with it. A `load` whose commands have a gap in their ids fails in the hub, and the client tries again.
- `sessionId` is 16 characters of `A-Za-z0-9_-`; the hub checks that before it calls you. Treat it as a key.
- The hub does not wait for storage. Calls for one session never overlap and arrive in order; changes to the
  metadata made while a call is under way are written together afterwards. A call that rejects is logged,
  the session carries on in memory, and what failed is tried again with the next change. A session leaves
  memory only once everything is written. `remove` that fails is tried again every 30 s; the session is gone
  for clients meanwhile. A `load` that takes over 10 s counts as failed. A Leave from a page whose session could not be loaded is kept by the hub until the session loads.
- `meta` holds each seat's `secretHash` (SHA-256 of its secret), not the secret. Nothing else needs protecting
  from storage, but all of it is the players' content and is stored unencrypted.
- `hub.flush()` resolves once what is pending has been written (or has failed); call it before you exit.
- A hub that restarts may have lost the last moments before it stopped. Every client that reconnects to a
  restarted hub rebuilds its canvas from it and tells the user. Running several hub processes against one store
  is not supported.

## Limits

One client, or one address, cannot exhaust a public hub: the `limits` option bounds the process as a whole and the rate
of requests. Normal play never meets a limit. Every field has a default; set a field to `Infinity` to switch that one limit
off, or pass `limits: false` to switch all of them off (for a site with its own limiter, or a test that fills a log on purpose).

```js
createPortalServer(io, { limits: { sessions: 500, chat: { burst: 20 }, fog: Infinity } });
```

| Field | Default | What it limits |
|---|---|---|
| `sessions` | 200 | live sessions in the process; `createSession` over it is refused |
| `createSession` | burst 10, 10 an hour | sessions created per client address |
| `joinSession` | burst 30, 30 a minute | joins per client address. A table that shares one network shares this: keep it at 30 a minute or more |
| `addressShare` | 0.25 | the part of each process-wide cap (`sessions`, `totalLogBytes`) that one address may hold. A session counts for the address that created it |
| `totalLogBytes` | 1 GB | the cost of every session's log (its snapshot, retained commands and ownership entries) plus, for each snapshot upload under way, how far it would take its session above that session's log. Over it, or over the address's share, a command or an upload is refused; a session at the total can still compact |
| `hostCommands` | burst 600, 100 a second | canvas commands (`postCommand`) from the host's seat |
| `playerCommands` | burst 60, 20 a second | canvas commands from a player's seat |
| `reads` | burst 100, 20 a second | `commandsSince` and `snapshotPage`, per seat |
| `diceRolls` | burst 10, 60 a minute | `requestDiceRoll`, per seat |
| `chat` | burst 10, 30 a minute | `sendChat`, per seat |
| `fog` | burst 2,002, 100 a second | `fogAdd`, `fogUndo` and `fogClear`, host's seat. The burst is two scene loads: one `fogClear` and up to 1,000 `fogAdd` at once each |
| `playerShare` | 0.25 | the part of `maxCommands` and of `maxLogBytes` that one player seat's commands may take of a session's retained log. A compaction frees it |
| `address` | `handshake => handshake.address` | the client address of a connection, from its Socket.IO handshake (`headers`, `address`, `auth`...); the standalone server's `ADDRESS_HEADER` sets it. A throw falls back to `handshake.address` |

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

The hub does not bound what it holds for a connection that does not read what it is sent: Socket.IO queues it without a cap.
Reads are limited by rate only.

## Signed-in users: `authenticate`

A site with user accounts passes `authenticate`, called once per connection with the handshake
(`{ headers, auth, query, address }`; not the socket) and allowed to be async. It returns
`{ id, name, canCreate }`, or a falsy value to refuse the connection.

- `id`: the site's stable user id, a string of 1 to 128 characters. It is never sent to any client.
- `name`: the display name, 1 to 60 characters after trimming. A longer name makes the whole result
  invalid and the user is refused, so cut it to 60 characters in the hook.
- `canCreate`: optional, `true` by default. `false` lets the user join sessions but not create one.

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

The client passes the site's credential through `config.auth`, an object or a function returning one
(or a promise of one), merged into the handshake `auth` on every connect and reconnect. When it is set
the form does not ask for a name. The fields `sessionId`, `playerId` and `secret` belong to the hub and
are never sent from `config.auth`. If the hub refuses the connection, also in the middle of a session
(a revoked token, say), the page goes back to the form, which says "The portal hub refused the
connection: <the hub's message>." next to any other notice, and does not try again by itself. The seat's
stored details are kept. The user's next Create or Connect tries the connection again, calling
`config.auth` again so it can supply a fresh token; if that is refused too the form says so again, and a
Connect for the session returns the user to their seat. While a seat from before the refusal is kept, the
next connection takes that seat back whatever the user asked for, and they are told; if the seat is gone,
what they asked for is sent. A hub that cannot be reached is still shown as
"Cannot reach the portal hub. Retrying..." and retried.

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

A site that keeps its own session cookie instead, on the same origin as the hub, needs nothing on the
client: the browser sends the cookie with the handshake and the hook reads it.

```js
authenticate: async ({ headers }) => {
	const user = await mySessions.lookup(headers.cookie); // your own code
	return user ? { id: String(user.id), name: user.displayName, canCreate: user.isMember } : null;
}
```

Cross-origin cookies are not supported: a site on another origin passes a token through `config.auth`.
