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
	plugins: [sveltekit(), webSocketServer]
});
