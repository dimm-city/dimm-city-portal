import http from 'node:http';
import { handler } from './build/handler.js';
import { attachPortalHub, dimmCityDice } from './src/lib/server/index.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

const server = http.createServer(handler);

const portalServer = attachPortalHub(server, {
	// With no CORS_ORIGIN, no CORS headers are sent, so browsers block cross-origin HTTP polling
	// requests. This does not stop WebSocket connections from other origins (browsers do not apply
	// CORS to WebSockets). Set CORS_ORIGIN to allow polling from another origin, e.g. a static client.
	corsOrigin: process.env.CORS_ORIGIN,
	diceRules: dimmCityDice,
	// With no PORTAL_AUTH_SECRET everyone is a guest. Set it to the secret a site signs its users'
	// tokens with (createPortalToken), and a signed-in user gets their seat back on any device.
	authSecret: process.env.PORTAL_AUTH_SECRET
});
const { io } = portalServer;

let stopping = false;
function shutdown() {
	if (stopping) return;
	stopping = true;
	// Fallback so a stuck connection cannot block shutdown.
	setTimeout(() => process.exit(0), 3000).unref();
	io.close(() => process.exit(0)); // also closes the HTTP server
	server.closeAllConnections?.();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(port, host, () => {
	console.log(`Portal Server v${portalServer.version} listening on http://${host}:${port}`);
});
