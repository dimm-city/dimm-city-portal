import http from 'node:http';
import { lookup } from 'node:dns/promises';
import { Server } from 'socket.io';
import { handler } from './build/handler.js';
import { createFileStorage, createPortalServer } from './src/lib/server/PortalServer.js';
import { dimmCity } from './packages/ruleset-dimm-city/index.js';
import { mountApi } from './src/lib/server/http.js';
import { authorize, NO_CALLER } from './src/lib/server/callers.js';
import { portalTokenAuth } from './src/lib/server/token.js';
import { createSharing } from './sharing.js';
import { shutdownWith } from './src/lib/server/shutdown.js';

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';
const localAdminPeer = process.env.PORTAL_LOCAL_ADMIN?.trim();
const localAdminAddresses = new Set(localAdminPeer ? (await lookup(localAdminPeer, { all: true })).map(({ address }) => address) : []);

/** @param {http.IncomingMessage} req */
function isLocalAdministrator(req) {
	const { headers, socket } = req;
	const peer = socket.remoteAddress?.replace(/^::ffff:/, '') ?? '';
	return localAdminAddresses.has(peer) &&
		/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(headers.host ?? '') &&
		!sharing?.visitor(headers) &&
		headers.forwarded === undefined &&
		headers['x-forwarded-for'] === undefined;
}

// The Portal's HTTP API (rooms, sittings, seats, items, participations) and the built-in screens' sign-in, at /portal-api.
// Set once the hub exists.
const API_BASE = '/portal-api';
/** @type {((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<boolean>) | undefined} */
let serveApi;
/** False once the hub's storage and keys failed to become ready (an unwritable DATA_DIR, say): the API is off. */
let healthy = true;

// /healthz answers before the SvelteKit handler, for the image's HEALTHCHECK: 503 when the hub's storage or keys failed.
const server = http.createServer(async (req, res) => {
	if (req.url === '/healthz') {
		res.writeHead(healthy ? 200 : 503, { 'content-type': 'text/plain' });
		return res.end(healthy ? 'ok' : 'storage failed');
	}
	if (sharing && req.url?.split('?')[0] === `${API_BASE}/sharing`) {
		const operator = await portalServer.browserAdministrator(req.headers.cookie ?? null, isLocalAdministrator(req)).catch(() => null);
		return sharing.answer(req, res, authorize(operator ? { kind: 'operator' } : NO_CALLER, 'sharing.manage') === null);
	}
	if (serveApi && (await serveApi(req, res))) return;
	// The browser keeps the icons and the dice: one that is first shown while the Portal cannot be reached is there too
	if (/^\/(assets|dice)\//.test(req.url ?? '')) res.setHeader('cache-control', 'public, max-age=86400');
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
	// A ping every 25 s, 60 s to answer: pictures and map commands travel over the socket (up to 10 MB), and on a slow uplink a pong
	// queued behind one can miss Socket.IO's default 20 s and drop the connection mid-upload. A vanished player is gone within 85 s.
	pingTimeout: 60000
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
	const visitor = sharing?.visitor(handshake.headers);
	if (visitor) return visitor;
	const value = addressHeader ? [handshake.headers[addressHeader]].flat().join(',') : '';
	return value.split(',').at(-1).trim() || handshake.address;
};

// PORTAL_AUTH_SECRET: the secret a site's server signs its users' tokens with (createPortalToken, from
// 'dimm-city-portal/token'). A handshake with no `auth.token` is a guest. Any other token is checked: a valid one
// is that user, one that fails (expired, damaged, another secret, not a string) refuses the connection, so a
// person whose token has expired is told so and keeps their seat. Unset, empty or only white space: no hook, nothing is checked.
const authSecret = process.env.PORTAL_AUTH_SECRET;
const authenticate = authSecret?.trim() ? portalTokenAuth(authSecret) : undefined;

const tableCreation = /** @type {import('./src/lib/server/callers.js').TableCreation} */ (process.env.PORTAL_TABLE_CREATION?.trim() || 'invite');
const portalServer = createPortalServer(io, { ruleSets: [dimmCity], allowedOrigins, limits: { address }, storage, authenticate, isLocalAdministrator, tableCreation });
// A tunnel visitor uses their own credentials; the local shortcut applies to the trusted direct connection.
const sharing = process.env.PORTAL_TUNNELS?.trim() === 'on' && dataDir ? await createSharing({ server, dir: dataDir }) : undefined;
serveApi = mountApi(portalServer.handler, API_BASE, isLocalAdministrator);
portalServer.ready.catch(() => (healthy = false));
// The operator key is made on first start and kept in DATA_DIR (admin.json, readable by its owner only); it is never logged.

// io.close also closes the HTTP server; what is still being written to DATA_DIR goes first.
const shutdown = shutdownWith({
	close: (done) => {
		sharing?.stop();
		io.close(done);
		server.closeAllConnections?.();
	},
	flush: () => portalServer.flush(),
	exit: (code) => process.exit(code),
	graceMs: 3000
});
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

server.listen(port, host, () => {
	console.log(`Portal Server v${portalServer.version} listening on http://${host}:${port}`);
});
