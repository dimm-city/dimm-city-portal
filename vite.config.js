import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-node';
import { defineConfig } from 'vite';

import { Server } from 'socket.io';
import { createFileStorage, createPortalServer } from './src/lib/server/PortalServer.js';
import { dimmCity } from './packages/ruleset-dimm-city/index.js';
import { mountApi } from './src/lib/server/http.js';
import { isHost } from './sharing.js';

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

		const dataDir = process.env.DATA_DIR?.trim();
		const portalServer = createPortalServer(io, { ruleSets: [dimmCity], storage: dataDir ? createFileStorage(dataDir) : undefined });
		console.log('Started Portal Server v' + portalServer.version);
		// The API and the built-in screens' sign-in, at /portal-api as in production. Whoever develops the Portal is its operator.
		const serveApi = mountApi(portalServer.handler, '/portal-api', isHost);
		server.middlewares.use((req, res, next) => serveApi(req, res).then((handled) => handled || next(), next));

	}
};

export default defineConfig({
	plugins: [sveltekit({ adapter: adapter() }), webSocketServer]
});
