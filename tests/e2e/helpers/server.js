import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Server } from 'socket.io';
import { createServer as createVite } from 'vite';
import { createPortalServer, dimmCityDice } from '../../../src/lib/server/PortalServer.js';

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
 * @param {Record<string, any>} [hubOptions] Options for createPortalServer.
 * @param {string} [warmCacheDir]
 * @returns {Promise<{ url: string, hub: ReturnType<typeof createPortalServer>, close: () => Promise<void> }>}
 */
export async function startApp(hubOptions = { diceRules: dimmCityDice }, warmCacheDir) {
	let cacheDir = warmCacheDir;
	if (!cacheDir) {
		cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-vite-'));
		await fs.cp(SHARED_CACHE, cacheDir, { recursive: true }).catch(() => {});
	}
	/** @type {import('vite').ViteDevServer} */
	let vite;
	const server = http.createServer((req, res) => {
		vite.middlewares(req, res, () => {
			res.statusCode = 404;
			res.end('Not found');
		});
	});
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
	const io = new Server(server, {
		path: '/portal-hub',
		cors: { origin: '*', methods: ['GET', 'POST'] },
		maxHttpBufferSize: 10e6,
		pingTimeout: 120000
	});
	const hub = createPortalServer(io, hubOptions);
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
	return {
		url: `http://127.0.0.1:${port}`,
		hub,
		async close() {
			server.closeAllConnections();
			await new Promise((resolve) => io.close(resolve));
			await vite.close();
			if (!warmCacheDir) await fs.rm(cacheDir, { recursive: true, force: true });
		}
	};
}
