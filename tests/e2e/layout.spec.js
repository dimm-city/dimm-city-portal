import { test, expect } from './helpers/fixtures.js';
import { createSession, joinIn, joinSession, layoutProblems } from './helpers/portal.js';

test('at 375 px wide a player still has a visible Roll Dice button', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { viewport: { width: 375, height: 700 } });
	await joinSession(ari, app.url, id, 'Ari');
	await expect(ari.getByRole('button', { name: 'Roll Dice', exact: true })).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Leave Session' })).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Player Token' })).toBeVisible();
});

/** The form is on the page, and nothing runs past the window. */
async function expectFormFits(page, heading) {
	await expect(page.getByRole('heading', { name: heading })).toBeVisible();
	expect((await layoutProblems(page)).problems).toEqual([]);
}

/** In a session: nothing runs past the window, and every toolbar button is in it and uncovered. */
async function expectFits(page) {
	const { problems, buttons } = await layoutProblems(page);
	expect(problems).toEqual([]);
	expect(buttons).toBeGreaterThanOrEqual(4);
}

for (const width of [375, 700, 1100, 1280]) {
	test(`at ${width} px nothing runs past the window, on the form and in a session, host and player`, async ({
		participant,
		app
	}) => {
		const viewport = { width, height: 700 };
		const host = await participant('host', { viewport });
		await host.goto(app.url);
		await expectFormFits(host, 'Portal Creation');
		const id = await createSession(host, app.url, 'Dana', 'Friday Game');
		await expectFits(host);

		const ari = await participant('ari', { viewport });
		await ari.goto(`${app.url}/?mode=join&session=${id}`);
		await expectFormFits(ari, 'Portal Connection');
		await joinIn(ari, 'Ari');
		await expectFits(ari);
	});
}
