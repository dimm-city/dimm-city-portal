import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Server } from 'socket.io';
import { createServer as createVite } from 'vite';
import { createPortalServer } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';
import { mountApi } from '../../../src/lib/server/http.js';

/** In `allowedOrigins`: the app's own origin. */
export const APP_ORIGIN = '<the app>';

/** Vite's default dependency cache. */
export const SHARED_CACHE = path.resolve('node_modules/.vite');

/**
 * Start the app for a test: an HTTP server on a free port, a Vite dev server in middleware mode
 * on it, and the hub at /portal-hub. The Vite config's own hub plugin attaches a hub only when
 * Vite owns the HTTP server, which it does not in middleware mode, so this hub is the only one.
 * Vite's hot-reload WebSocket is attached to this HTTP server too. Left alone, middleware mode
 * opens it on the fixed port 24678, which instances would fight over, and the page would keep
 * trying to reach it. The file watcher is off (a plugin below), so no file change (another instance rewriting
 * `.svelte-kit/generated`, say) can make a page reload in the middle of a test.
 * Each instance gets its own copy of Vite's dependency cache. Instances that share one rewrite it
 * under each other (a page then fails to load a module), and a cold cache makes Vite optimise and
 * reload pages mid-test. `warmCacheDir` is the shared cache itself, used only to warm it.
 * @param {Record<string, any>} [hubOptions] Options for createPortalServer. An `allowedOrigins`
 *   entry equal to `APP_ORIGIN` stands for the app's own origin, whose port is known only once it listens.
 * @param {string} [warmCacheDir]
 * @param {boolean} [publicHubUrl] Give the page `hubUrl` = the app's own 127.0.0.1 origin
 *   (PUBLIC_PORTAL_HUB_URL), so a page opened under another host name reaches the hub cross-origin.
 * @returns {Promise<{ url: string, operatorUrl: string, hub: ReturnType<typeof createPortalServer>, restartHub: () => Promise<void>, close: () => Promise<void> }>}
 *   `restartHub()` stands for a server restart: what the old hub still has to write is written, every
 *   socket is dropped, and a new hub with the same options (so the same `storage`) takes its place as `hub`.
 */
export async function startApp(hubOptions = { ruleSets: [dimmCity] }, warmCacheDir, publicHubUrl = false) {
	let cacheDir = warmCacheDir;
	if (!cacheDir) {
		cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-vite-'));
		await fs.cp(SHARED_CACHE, cacheDir, { recursive: true }).catch(() => {});
	}
	/** @type {import('vite').ViteDevServer} */
	let vite;
	// The API and the built-in screens' sign-in at /portal-api, as `server.js` serves them, on whichever hub is current.
	// Its operator is whoever opens it as `localhost` (`operatorUrl`); under its own address everyone is a visitor.
	const serveApi = mountApi((request, options) => app.hub.handler(request, options), '/portal-api', (headers) => !!headers.host?.startsWith('localhost'));
	const server = http.createServer(async (req, res) => {
		if (await serveApi(req, res)) return;
		vite.middlewares(req, res, () => {
			res.statusCode = 404;
			res.end('Not found');
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
	const url = `http://127.0.0.1:${port}`;
	const operatorUrl = `http://localhost:${port}`;
	// SvelteKit reads PUBLIC_* from the process environment when Vite starts. Put it back after.
	const priorHubUrl = process.env.PUBLIC_PORTAL_HUB_URL;
	if (publicHubUrl) process.env.PUBLIC_PORTAL_HUB_URL = url;
	vite = await createVite({
		cacheDir,
		server: { middlewareMode: true, hmr: { server } },
		plugins: [
			{
				// `server.watch: null` does not survive SvelteKit's own `server.watch`, which wins the config
				// merge, so switch the watcher off once the config is resolved.
				name: 'e2e-no-watcher',
				configResolved(config) {
					config.server.watch = null;
				}
			}
		],
		appType: 'custom',
		logLevel: 'error'
	});
	if (priorHubUrl === undefined) delete process.env.PUBLIC_PORTAL_HUB_URL;
	else process.env.PUBLIC_PORTAL_HUB_URL = priorHubUrl;
	const io = new Server(server, {
		path: '/portal-hub',
		cors: { origin: '*', methods: ['GET', 'POST'] },
		maxHttpBufferSize: 10e6,
		pingTimeout: 60000 // as server.js: a pong queued behind a large upload on a slow uplink is still in time
	});
	// Every test of a worker uses this hub from one address, and the suite creates far more than 10 sessions an
	// hour that way (`createSession`), and an empty session stays live for 2 hours, so one address would hold more
	// than its 50 live sessions (`sessions`). Every participant of every test joins from that address too, each
	// join by an invite link counted twice (its table's name, then the join), so a file of quick tests joins faster
	// than one address's 0.5 a second after its 30 (`joinSession`): a join is refused and the test waits for a table
	// that never opens. Those three limits are off here (the hub's limits tests hold them). Every other limit is the
	// default unless a spec sets it.
	const limits = hubOptions.limits === false ? false : { createSession: Infinity, sessions: Infinity, joinSession: Infinity, ...hubOptions.limits };
	// What Socket.IO itself put on the Engine.IO server: a hub adds its own `connection` listeners and `use` functions to it.
	const engineListeners = io.engine.listeners('connection');
	const engineMiddlewares = io.engine.middlewares.length;
	const makeHub = () =>
		createPortalServer(io, {
			...hubOptions,
			limits,
			...(hubOptions.allowedOrigins && {
				allowedOrigins: hubOptions.allowedOrigins.map((o) => (o === APP_ORIGIN ? url : o))
			})
		});
	const app = {
		url,
		operatorUrl,
		hub: makeHub(),
		async restartHub() {
			await app.hub.flush();
			io.removeAllListeners('connection');
			io.of('/')._fns.length = 0; // a new process has none of the old hub's middleware
			for (const f of io.engine.listeners('connection')) if (!engineListeners.includes(f)) io.engine.off('connection', f); // nor its hooks on the engine
			io.engine.middlewares.length = engineMiddlewares;
			app.hub = makeHub();
			io.disconnectSockets(true);
		},
		async close() {
			server.closeAllConnections();
			await new Promise((resolve) => io.close(resolve));
			await vite.close();
			if (!warmCacheDir) await fs.rm(cacheDir, { recursive: true, force: true });
		}
	};
	return app;
}
