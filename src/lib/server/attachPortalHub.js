/**
 * The Socket.IO server the Portal hub runs on, with the settings the hub is tested with. This is
 * the only server module that imports `socket.io`; `PortalServer.js` is handed the instance.
 */

import { Server } from 'socket.io';
import { createPortalServer } from './PortalServer.js';
import { verifyPortalToken } from './token.js';

const DEFAULT_PATH = '/portal-hub';

/**
 * Create the hub on an HTTP server: its own Socket.IO server plus `createPortalServer`.
 * @param {import('node:http').Server | import('node:https').Server | import('node:http2').Http2SecureServer} httpServer
 * @param {{
 *   path?: string,
 *   corsOrigin?: string | string[],
 *   diceRules?: import('./PortalServer.js').DiceRules,
 *   authSecret?: string,
 *   authenticate?: import('./PortalServer.js').Authenticate,
 *   emptySessionTtlMs?: number,
 *   maxCommands?: number,
 *   maxLogBytes?: number
 * }} [options]
 *   - `path`: the Socket.IO path. Defaults to `/portal-hub`; the client's `hubPath` has to match.
 *   - `corsOrigin`: the origin (or origins) allowed to make cross-origin requests to the hub. Without
 *     it no CORS headers are sent. CORS does not apply to WebSockets.
 *   - `diceRules`: a dice ruleset, for example `dimmCityDice`.
 *   - `authSecret`: turns on signed-in users. A connection whose handshake carries a token made
 *     with `createPortalToken` and this secret is that user; every other connection is a guest.
 *   - anything else is passed to `createPortalServer`. An `authenticate` given here is used
 *     instead of `authSecret`.
 * @returns {{ io: import('socket.io').Server, version: string }}
 */
export function attachPortalHub(httpServer, options = {}) {
	const { path = DEFAULT_PATH, corsOrigin, diceRules, authSecret, ...hubOptions } = options;

	const io = new Server(httpServer, {
		path,
		// With no origin, no CORS headers are sent, so browsers block cross-origin HTTP polling
		// requests. This does not stop WebSocket connections from other origins (browsers do not
		// apply CORS to WebSockets).
		cors: corsOrigin ? { origin: corsOrigin, methods: ['GET', 'POST'] } : false,
		maxHttpBufferSize: 10e6, // the largest single message, so the largest single command
		pingTimeout: 120000
	});

	const authenticate =
		hubOptions.authenticate ??
		(authSecret
			? (/** @type {Record<string, any>} */ auth) => verifyPortalToken(auth.token, authSecret)
			: undefined);

	const { version } = createPortalServer(io, { ...hubOptions, diceRules, authenticate });
	return { io, version };
}
