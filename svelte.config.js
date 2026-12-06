import adapter from '@sveltejs/adapter-node';
import azure from 'svelte-adapter-azure-swa';

let buildAdapter = adapter;

if (process.env.GITHUB_ACTIONS == 'true') {
  buildAdapter = azure;
}

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		// adapter-node by default; the Azure adapter is used when building in GitHub Actions.
		adapter: buildAdapter()
	}
};

export default config;
