import { test, expect } from './helpers/fixtures.js';
import { createSession, joinSession } from './helpers/portal.js';

test('at 375 px wide a player still has a visible Roll Dice button', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { viewport: { width: 375, height: 700 } });
	await joinSession(ari, app.url, id, 'Ari');
	await expect(ari.getByRole('button', { name: 'Roll Dice', exact: true })).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Leave Session' })).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Player Token' })).toBeVisible();
});
