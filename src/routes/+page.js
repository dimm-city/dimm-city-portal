import { env } from '$env/dynamic/public';
import { hostPage } from './manage/api.js';


export const load = async () => {

	/** @type {import('../lib/types.js').Player} */
	const player = { name: '' };

	/** @type {import("../lib/types.js").PortalConfig} */
	const portalConfig = {
		hubUrl: env.PUBLIC_PORTAL_HUB_URL || '', // Empty means the same origin as the page.
		backgroundImageUrl: '',
		hostPage // this app serves the host's page of a table
		// No rule set and no dice of the page's own: a table opened here plays by none (plain dice) unless the person opening it picks
		// one the hub has installed (+page.svelte), and then has that rule set's dice.
	};

	return {
		portalConfig,
		player
	};
};

export const ssr = false;
export const csr = true;
export const prerender = false;
