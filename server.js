import http from 'node:http';
import { Server } from 'socket.io';
import { handler } from './build/handler.js';
import { createPortalServer, dimmCityDice } from './src/lib/server/PortalServer.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

const server = http.createServer(handler);

const io = new Server(server, {
	path: '/portal-hub',
	// With no CORS_ORIGIN, no CORS headers are sent, so browsers block cross-origin HTTP polling
	// requests. This does not stop WebSocket connections from other origins (browsers do not apply
	// CORS to WebSockets). Set CORS_ORIGIN to allow polling from another origin, e.g. a static client.
	cors: process.env.CORS_ORIGIN
		? { origin: process.env.CORS_ORIGIN, methods: ['GET', 'POST'] }
		: false,
	maxHttpBufferSize: 10e6,
	pingTimeout: 120000
});

// ALLOWED_ORIGINS: comma separated exact origins, e.g. https://dimm.city,https://play.dimm.city.
// Unset, or no entry left after trimming: no origin check. A request with no Origin header (a
// same-origin GET) is always accepted.
const origins = (process.env.ALLOWED_ORIGINS ?? '')
	.split(',')
	.map((o) => o.trim())
	.filter(Boolean);
const allowedOrigins = origins.length ? origins : undefined;

// ADDRESS_HEADER: the request header that carries the client's address behind a proxy, for example
// X-Forwarded-For. The last comma separated value is used, the one the nearest proxy added. Unset, or the
// header absent: the connection's own address. Only set it when a proxy you control always sets the header.
const addressHeader = process.env.ADDRESS_HEADER?.trim().toLowerCase();
const address = (handshake) => {
	const value = addressHeader ? [handshake.headers[addressHeader]].flat().join(',') : '';
	return value.split(',').at(-1).trim() || handshake.address;
};

const portalServer = createPortalServer(io, { diceRules: dimmCityDice, allowedOrigins, limits: { address } });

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
