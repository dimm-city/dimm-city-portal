import { test, expect } from '../helpers/fixtures.js';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';
import { createIn, joinIn, signIn, state } from '../helpers/portal.js';

/** What the embedding site knows: a token stands for a user; anything else is a guest. */
const USERS = { ada: { id: 'google-sub-ada-1001', name: 'Ada' } };

test.use({
	hubOptions: { diceRules: dimmCityDice, authenticate: (h) => USERS[h.auth?.token] ?? { guest: true } }
});

test('a signed-in page and a guest page share a session; only the guest is asked for a name', async ({
	participant,
	app
}) => {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await expect(host.getByLabel('Portal Name')).toBeVisible();
	await expect(host.getByLabel('Your Name')).toHaveCount(0);
	await createIn(host, null, 'Friday Game');
	const id = (await state(host)).sessionId;
	expect((await state(host)).host.name).toBe('Ada');

	// a page with no sign-in is a guest: the form asks for a name and the hub uses it
	const guest = await participant('guest');
	await guest.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(guest.getByLabel('Your Name')).toBeVisible();
	await joinIn(guest, 'Gus');
	await expect.poll(async () => (await state(guest)).player.name).toBe('Gus');

	// both see both
	await expect.poll(async () => (await state(host)).players.map((p) => p.name)).toEqual(['Gus']);
	await expect.poll(async () => (await state(guest)).host.name).toBe('Ada');

	// a guest's reload returns to the seat
	const seat = (await state(guest)).player.id;
	await guest.reload();
	await expect.poll(async () => (await state(guest)).player?.id).toBe(seat);
});
