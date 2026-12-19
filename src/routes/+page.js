import { env } from '$env/dynamic/public';


export const load = async () => {

	/***
	 * NOTE: The player data could be loaded from a database based 
	 * the logged in user and their profile.
	 */
	/** @type {import('../lib/types.js').Player} */
	let player = {
		name: '',
		diceId: [-1],
		diceTheme: 'default',
		diceThemeConfig: {
			name: 'pink',
			foreground: 'yellow',
			background: '#ef1ebf',
			texture: 'glass',
			description: 'Default pink dice',
			material: 'glass'
		},
		diceThemes: [
			{
				name: 'pink',
				foreground: 'yellow',
				background: '#ef1ebf',
				texture: 'glass',
				description: 'Default pink dice',
				material: 'glass'
			}
		],
		characters: [
			{
				name: 'character name',
				id: -1,
				src: 'bi bi-person'
			}
		],
		token: {
			type: 'icon',
			name: 'character name',
			id: -1,
			src: 'bi bi-person'
		},
		host: false
	};

	/** @type {import("./types.js").PortalConfig} */
	const portalConfig = {
		hubUrl: env.PUBLIC_PORTAL_HUB_URL || '', // Empty means the same origin as the page.
		allowHubSwitching: false, //If true, the user can switch between hubs in session manager component.
		backgroundImageUrl: '',
		ruleSet: 'dimm-city', // the hub's rule set for the tables opened here: the Dimm City dice
		diceOptions: [
			{
				label: '1d20',
				value: '1d20{success}'
			},
			{
				label: '2d20',
				value: '2d20'
			},
			{
				label: 'Lucid',
				value: '2d20{success}{l}'
			},
			{
				label: 'Surreal',
				value: '2d20{success}{s}'
			}
		],
		diceThemes: [...player.diceThemes] //Note: This allows for custom dice themes to be added from the players profile.
	};

	return {
		portalConfig,
		player
	};
};

export const ssr = false;
export const csr = true;
export const prerender = false;
