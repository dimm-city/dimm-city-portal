# Adding Dimm City Portal Server to Your Site

The portal hub is a Socket.IO event handler. `attachPortalHub(httpServer, options)` puts it on a
Node HTTP server: it creates the Socket.IO server with the settings the hub is tested with and
returns `{ io, version }`. Sessions are kept in memory, so they end when the process stops.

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
  WebSocket connection to the hub.
- `PORTAL_AUTH_SECRET`: the secret a site signs its users' tokens with. Unset means everyone is a
  guest. See [Signed-in users](#signed-in-users).

It stops cleanly on `SIGTERM` and `SIGINT`.

## SvelteKit / Vite Dev Server

`npm run dev` attaches the hub to the Vite dev server with a small plugin. This is the plugin from
this repository's `vite.config.js`, which also holds the SvelteKit 3 configuration (there is no
`svelte.config.js`; the repository's file also picks the Azure adapter in GitHub Actions). It does
nothing when `NODE_ENV` is `production`. In your own SvelteKit site, import from
`dimm-city-portal/server` instead of the relative path.

`vite.config.js`
```js
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

import { attachPortalHub, dimmCityDice } from './src/lib/server/index.js';

const webSocketServer = {
	name: 'webSocketServer',
	configureServer(server) {
		if (!server.httpServer || process.env.NODE_ENV == 'production') return;

		const portalServer = attachPortalHub(server.httpServer, {
			corsOrigin: '*',
			diceRules: dimmCityDice
		});
		console.log('Started Portal Server v' + portalServer.version);
	}
};

export default defineConfig({
	plugins: [sveltekit({ adapter: adapter() }), webSocketServer]
});
```

## Your own Node server

Install the package from npm once it is published. Until then install it from GitHub; the package
builds itself when it is installed from git:

```sh
npm install github:dimm-city/dimm-city-portal
```

Then import `attachPortalHub` from the package's `./server` export. `socket.io` is installed with
the package.

`portal-hub.mjs`
```js
import http from 'node:http';
import { attachPortalHub, dimmCityDice } from 'dimm-city-portal/server';

const httpServer = http.createServer((req, res) => {
	res.end('Portal hub is running');
});

const portalServer = attachPortalHub(httpServer, {
	corsOrigin: 'https://your-site.example', // the site that serves the portal client
	diceRules: dimmCityDice, // leave out to roll exactly what is asked
	authSecret: process.env.PORTAL_AUTH_SECRET // leave out, or unset, for guests only
});
console.log('Started Portal Server v' + portalServer.version);

httpServer.listen(3000, () => console.log('Listening on http://localhost:3000'));
```

`attachPortalHub(httpServer, options)` accepts these optional settings:

- `path`: the Socket.IO path. Defaults to `/portal-hub`. The client's `hubPath` has to match it.
- `corsOrigin`: an origin, or an array of origins, allowed to make cross-origin requests to the
  hub. Without it no CORS headers are sent. CORS does not apply to WebSockets.
- `diceRules`: a dice ruleset, see below.
- `authSecret`: turns on [signed-in users](#signed-in-users).
- every option of `createPortalServer` listed below; they are passed on.

It creates the Socket.IO server with `maxHttpBufferSize: 10e6` (10 MB) and `pingTimeout: 120000`,
and returns `{ io, version }`. Close the hub with `io.close()`, which also closes the HTTP server.

### With your own Socket.IO server

`attachPortalHub` is a few lines around `createPortalServer(io, options)`, which attaches the hub
to a Socket.IO `Server` you created yourself and returns `{ version, io }`. Use it when you need
other Socket.IO settings:

```js
import { Server } from 'socket.io';
import { createPortalServer } from 'dimm-city-portal/server';

const io = new Server(httpServer, {
	path: '/portal-hub',
	maxHttpBufferSize: 10e6, // 10MB, adjust according to your needs
	pingTimeout: 120000 // 120 seconds, adjust according to your needs
});
const portalServer = createPortalServer(io);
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
    Defaults to 2 hours. A person reconnecting in that time returns to their seat.
  - `maxCommands`: the number of commands a session accepts before it refuses more. Defaults to 10000.
    Existing commands are never dropped.
  - `maxLogBytes`: a limit on the size of a session's command log. Each command costs its JSON
    length plus 32 for every node of its data, so this is a cost and not a raw byte count. New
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
  - `authenticate`: tells the hub which signed-in user a connection belongs to, see
    [Signed-in users](#signed-in-users). Without it everyone is a guest.

## Signed-in users

Without anything more, nobody signs in to the hub. A seat is a player ID and a secret that the
browser keeps, so a person returns to their seat from the same browser only. A site that has its
own sign-in can tell the hub who its users are, and then a signed-in person gets their seat back
on any device. This is optional, and guests keep working exactly as before next to signed-in
users.

The site's server makes a token for its user, the page passes it to the portal, and the hub checks
it with the secret the two share:

```js
// On your site's server, for the signed-in user of this request. Never in the browser:
// whoever has the secret can be anyone.
import { createPortalToken } from 'dimm-city-portal/token';

const authToken = createPortalToken(
	{ id: user.id, name: user.name },
	process.env.PORTAL_AUTH_SECRET
);
// Give authToken to the page, which passes it on: <Portal config={{ authToken }} />
```

```js
// On the hub
attachPortalHub(httpServer, { authSecret: process.env.PORTAL_AUTH_SECRET });
```

- `createPortalToken({ id, name }, secret, { expiresInSeconds })` returns an HS256 JWT with the
  claims `sub` (the id), `name`, `iat` and `exp`. `id` is what identifies the person from one
  device to the next: a string of 1 to 255 characters that never changes for them. The token is
  valid for 12 hours unless you pass `expiresInSeconds`. It throws when the secret or the id is
  missing.
- `verifyPortalToken(token, secret)` returns `{ id, name }`, or `null` when the token is malformed,
  was signed with another secret, names another algorithm than HS256, was changed or has expired.
  It never throws, and it compares signatures in constant time.
- `dimm-city-portal/token` imports nothing but `node:crypto`, so your server code can use it
  without loading Socket.IO. Any JWT library can make the same token.

What the hub does with a user:

- A seat created by a signed-in connection, by creating a session or by joining one, remembers
  the user's id. The id stays on the hub; it is never sent to any client.
- When a signed-in person joins a session in which they already have a seat, they get that seat
  back instead of becoming a second player: the same player, token and dice state, and for the
  person who created the session the host seat. The answer is the usual `sessionJoined` payload
  with `rejoined: true` and the seat's secret, so that browser keeps the seat from then on. The
  seat keeps the name it has.
- The player's name comes from the form, as for a guest. Fill it in for your user with the
  `player` prop.
- A browser's saved seat keeps working when the person is signed out or the token has expired: the
  seat's secret is enough. It is not given to a different signed-in user, so someone who signs in
  on a browser another user has signed out of does not land in that user's seat: they get
  `rejoinFailed` and join as themselves. A person who leaves a session gives up their seat,
  signed in or not.
- A connection without a token, or with one that does not verify, is a guest.

`authSecret` is a shorthand. `createPortalServer(io, { authenticate })` (and `attachPortalHub`,
which passes it on and then ignores `authSecret`) takes your own function instead:
`authenticate(handshakeAuth)` is called once for every connection with a copy of what the client
sent in its handshake (`{ token, sessionId, playerId, secret }`, each only when present) and
returns `{ id }` for a signed-in user or `null` for a guest. It has to answer at once: a promise is
treated as a guest. Like a dice ruleset it is trusted code that is guarded against throwing and
against bad return values, either of which makes that connection a guest.
