import http from 'node:http';
import { Server } from 'socket.io';
import { handler } from './build/handler.js';
import { createFileStorage, createPortalServer, dimmCityDice } from './src/lib/server/PortalServer.js';
import { portalTokenAuth } from './src/lib/server/token.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

// The Portal's HTTP API (rooms, sittings, seats, items, participations), at /portal-api. Set once the hub exists.
const API_BASE = '/portal-api';
/** @type {((request: Request, options: { base: string }) => Promise<Response>) | undefined} */
let apiHandler;

/** Node's request as a fetch `Request`. */
function toRequest(req) {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, [value].flat().join(', '));
	const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
	return new Request(`http://${req.headers.host ?? 'localhost'}${req.url}`, { method: req.method, headers, body: hasBody ? req : undefined, duplex: 'half' });
}

// /healthz answers before the SvelteKit handler, for the image's HEALTHCHECK.
const server = http.createServer(async (req, res) => {
	if (req.url === '/healthz') {
		res.writeHead(200, { 'content-type': 'text/plain' });
		return res.end('ok');
	}
	if (apiHandler && (req.url === API_BASE || req.url?.startsWith(`${API_BASE}/`) || req.url?.startsWith(`${API_BASE}?`))) {
		try {
			const response = await apiHandler(toRequest(req), { base: API_BASE });
			res.writeHead(response.status, Object.fromEntries(response.headers));
			return res.end(Buffer.from(await response.arrayBuffer()));
		} catch (e) {
			console.error('Portal API request failed', e);
			res.writeHead(500, { 'content-type': 'application/json' });
			return res.end('{"ok":false,"error":"Something went wrong."}');
		}
	}
	handler(req, res);
});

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

// DATA_DIR: where sessions are kept so they survive a restart (30 days after their last change).
// Unset: nothing is kept.
const dataDir = process.env.DATA_DIR?.trim();
const storage = dataDir ? createFileStorage(dataDir) : undefined;
console.log(dataDir ? `Sessions are kept in ${dataDir}` : 'Sessions are not kept: DATA_DIR is not set');

// ADDRESS_HEADER: the request header that carries the client's address behind a proxy, for example
// X-Forwarded-For. The last comma separated value is used, the one the nearest proxy added. Unset, or the
// header absent: the connection's own address. Only set it when a proxy you control always sets the header.
const addressHeader = process.env.ADDRESS_HEADER?.trim().toLowerCase();
const address = (handshake) => {
	const value = addressHeader ? [handshake.headers[addressHeader]].flat().join(',') : '';
	return value.split(',').at(-1).trim() || handshake.address;
};

// PORTAL_AUTH_SECRET: the secret a site's server signs its users' tokens with (createPortalToken, from
// 'dimm-city-portal/token'). A handshake with no `auth.token` is a guest. Any other token is checked: a valid one
// is that user, one that fails (expired, damaged, another secret, not a string) refuses the connection, so a
// person whose token has expired is told so and keeps their seat. Unset, empty or only white space: no hook, nothing is checked.
const authSecret = process.env.PORTAL_AUTH_SECRET;
const authenticate = authSecret?.trim() ? portalTokenAuth(authSecret) : undefined;

// WHO_MAY_OPEN: 'anyone' (the default) or 'sites': only sites and the operator open tables, through the API.
const whoMayOpen = process.env.WHO_MAY_OPEN?.trim() || undefined;

const portalServer = createPortalServer(io, { diceRules: dimmCityDice, allowedOrigins, limits: { address }, storage, authenticate, whoMayOpen });
apiHandler = portalServer.handler;
// The operator key is made on first start and kept in DATA_DIR (admin.json, readable by its owner only); it is never logged.

let stopping = false;
function shutdown() {
	if (stopping) return;
	stopping = true;
	// Fallback so a stuck connection cannot block shutdown.
	setTimeout(() => process.exit(0), 3000).unref();
	// also closes the HTTP server; what is still being written to DATA_DIR goes first
	io.close(() => portalServer.flush().then(() => process.exit(0)));
	server.closeAllConnections?.();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(port, host, () => {
	console.log(`Portal Server v${portalServer.version} listening on http://${host}:${port}`);
});
