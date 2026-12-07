import adapter from '@sveltejs/adapter-node';
import azure from 'svelte-adapter-azure-swa';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

import { attachPortalHub, dimmCityDice } from './src/lib/server/index.js';

// adapter-node by default; the Azure adapter is used when building in GitHub Actions.
const buildAdapter =
	process.env.GITHUB_ACTIONS == 'true'
		? azure({ customStaticWebAppConfig: { platform: { apiRuntime: 'node:22' } } })
		: adapter();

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
	plugins: [sveltekit({ adapter: buildAdapter }), webSocketServer]
});
