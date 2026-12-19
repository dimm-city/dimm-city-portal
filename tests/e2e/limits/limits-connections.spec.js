import { test, expect } from '../helpers/fixtures.js';
import { createIn, createSession, joinSession, state } from '../helpers/portal.js';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';

// Two connections in all; every page here has the same address, so it may hold both.
test.use({ hubOptions: { diceRules: dimmCityDice, limits: { connections: 2, addressShare: 1 } } });

test('a page over the bound says it cannot reach the hub, and gets in on its own once there is room', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	const late = await participant('late');
	await late.goto(app.url);
	const notice = late.getByText('Cannot reach the portal hub. Retrying...');
	await expect(notice).toBeVisible();

	// Nobody presses anything on the late page: the room Ari leaves is taken by its own retry.
	await ari.close();
	await expect(notice).toBeHidden({ timeout: 30000 });
	await createIn(late, 'Cy', 'Late Game');
	expect((await state(late)).isHost).toBe(true);
	// The first two were never touched.
	expect((await state(host)).sessionId).toBe(id);
});
