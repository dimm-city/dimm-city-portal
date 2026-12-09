import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createServer } from 'vite';

// The library is loaded the way an embedding site's server loads it: through Vite's server-side
// module loader, with Svelte compiled for the server and no `window`.
/** @type {import('vite').ViteDevServer} */
let vite;

before(async () => {
	vite = await createServer({
		configFile: false,
		root: process.cwd(),
		plugins: [svelte()],
		appType: 'custom',
		server: { middlewareMode: true, watch: null },
		optimizeDeps: { noDiscovery: true },
		logLevel: 'error'
	});
});

after(async () => {
	await vite?.close();
});

// `svelte/server` comes from the same loader as the component, or it would be a second copy of Svelte.
const renderPortal = async (props) => {
	const { render } = await vite.ssrLoadModule('svelte/server');
	const { Portal } = await vite.ssrLoadModule('/src/lib/index.js');
	return render(Portal, { props }).body;
};

test('the package entry imports and Portal renders a placeholder on the server', async () => {
	assert.equal(typeof window, 'undefined', 'this test must run without a window');
	const entry = await vite.ssrLoadModule('/src/lib/index.js');
	assert.equal(typeof entry.Portal, 'function');
	assert.ok(entry.player && typeof entry.requestDiceRoll === 'function');
	assert.equal('diceRoller' in entry, false, 'diceRoller is not exported any more');

	const body = await renderPortal({ config: {} });
	assert.match(body, /portal-container/);
	assert.match(body, /class="portal-loading[^"]*" role="status">Loading the portal\.\.\./);
	assert.doesNotMatch(body, /Create/, 'the session form is client-side only');
});

test('the package entry exports sessionId and invitedPortalId, which a site can read and not set', async () => {
	const entry = await vite.ssrLoadModule('/src/lib/index.js');
	for (const name of ['sessionId', 'invitedPortalId']) {
		const store = entry[name];
		assert.equal(typeof store.subscribe, 'function', name);
		assert.equal('set' in store || 'update' in store, false, `${name} is read-only`);
	}
	let seen;
	entry.invitedPortalId.subscribe((v) => (seen = v))();
	assert.equal(seen, '');
});

test('Portal brings its own toast container, aimed at its own target', async () => {
	const body = await renderPortal({});
	assert.match(body, /_toastContainer/);
	const { TOAST_TARGET, toast } = await vite.ssrLoadModule('/src/lib/components/toast.js');
	const store = await vite.ssrLoadModule('@zerodevx/svelte-toast');
	let shown;
	const unsubscribe = store.toast.subscribe((items) => (shown = items));
	toast.push('hello', { classes: ['warning'] });
	unsubscribe();
	assert.equal(shown[0].target, TOAST_TARGET);
	assert.notEqual(TOAST_TARGET, 'default');
	assert.ok(shown[0].classes.includes('warning'));
	store.toast.pop(0);
});
