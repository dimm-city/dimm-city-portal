import { test, expect } from '../helpers/fixtures.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';
import { createIn, inApp, joinSession, state, invited, chooseEntry, tableEntry } from '../helpers/portal.js';

// The standalone page imports the Portal only from the package entry (`src/lib/index.js`), as a
// site that embeds the package does. These tests cover what that page does with `invitedPortalId`
// and `config.mode`.

/** While true, the hub refuses every connection. */
let refuse = false;

test.use({
	hubOptions: {
		ruleSets: [dimmCity],
		authenticate: () => (refuse ? null : { guest: true })
	}
});

test.beforeEach(() => {
	refuse = false;
});

const bare = (page) => new URL(page.url()).pathname + new URL(page.url()).search;

test('a refusal in the middle of a session keeps the invite link in the address, and an end goes back to the bare path', async ({
	participant,
	app
}) => {
	const page = await participant('host');
	await page.goto(app.url);
	await createIn(page, 'Dana', 'Friday Game');
	const id = (await state(page)).sessionId;
	await expect.poll(() => bare(page)).toBe(`/?mode=join&session=${id}`);

	// the hub refuses the next connection: the page is back at the form, and the link stays
	refuse = true;
	await inApp(page, ({ m }) => m.socket.io.engine.close());
	await expect(page.getByText('refused the connection')).toBeVisible();
	await expect.poll(() => invited(page)).toBe(id);
	expect((await state(page)).inSession).toBe(false);
	await page.waitForTimeout(500);
	expect(bare(page)).toBe(`/?mode=join&session=${id}`);

	// connected again, then the session is ended: the bare path
	refuse = false;
	await page.getByRole('button', { name: 'Join table' }).click();
	await expect(tableEntry(page, 'Delete table')).toHaveCount(1);
	await chooseEntry(page, 'Delete table');
	await expect.poll(() => bare(page)).toBe('/');
});

test('?mode=join without a session opens the form in join mode', async ({ participant, app }) => {
	const page = await participant('host');
	await page.goto(`${app.url}/?mode=join`);
	await expect(page.getByLabel('Invite link')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Join table' })).toBeVisible();
	await expect(page.getByLabel('Table name')).toHaveCount(0);

	await page.goto(app.url);
	await expect(page.getByLabel('Table name')).toBeVisible();
	await expect(page.getByLabel('Invite link')).toHaveCount(0);
	await page.goto(`${app.url}/?mode=something`);
	await expect(page.getByLabel('Table name')).toBeVisible();
});

test('a session id opens join mode whatever mode says', async ({ participant, app }) => {
	const page = await participant('host');
	await page.goto(`${app.url}/?mode=create&session=abcdefghijklmnop`);
	// No table has that id: the form says so at once, and is the plain one for joining, with the dead id nowhere.
	await expect(page.getByRole('status').filter({ hasText: 'This invite link no longer works. Ask the host for a new one.' })).toBeVisible();
	await expect(page.getByLabel('Invite link')).toHaveValue('');
	await expect.poll(() => invited(page)).toBe('');
	await expect(page).toHaveURL(`${app.url}/?mode=join`);
	await expect(page.getByLabel('Table name')).toHaveCount(0);
});

test('a player who joins by the invite link has it in the address, and a leave goes back to the bare path', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await createIn(host, 'Dana', 'Friday Game');
	const id = (await state(host)).sessionId;
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(() => bare(ari)).toBe(`/?mode=join&session=${id}`);
	await chooseEntry(ari, 'Leave table');
	await expect(ari.getByLabel('Table name')).toBeVisible();
	await expect.poll(() => bare(ari)).toBe('/');
});
