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
  WebSocket connection to the hub.

It stops cleanly on `SIGTERM` and `SIGINT`.

## SvelteKit / Vite Dev Server

`npm run dev` attaches the hub to the Vite dev server with a small plugin. This is the plugin from
this repository's `vite.config.js`. It does nothing when `NODE_ENV` is `production`.

`vite.config.js`
```js
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

import { Server } from 'socket.io';
import { createPortalServer } from './src/lib/server/PortalServer.js';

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
