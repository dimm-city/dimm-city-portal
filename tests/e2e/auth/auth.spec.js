import { test, expect } from '../helpers/fixtures.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';
import {
	chooseEntry,
	createIn,
	drawStroke,
	editorReady,
	expectSameCanvas,
	inApp,
	invited,
	joinIn,
	placeToken,
	signIn,
	state,
	toasts,
	tokenInfo,
	withoutToken
} from '../helpers/portal.js';

const STROKE = [
	[450, 250],
	[550, 300]
];

/** What the embedding site knows: a token in the handshake stands for a user. */
const USERS = {
	ada: { id: 'google-sub-ada-1001', name: 'Ada' },
	bo: { id: 'google-sub-bo-2002', name: 'Bo' },
	cy: { id: 'google-sub-cy-3003', name: 'Cy' },
	nocreate: { id: 'google-sub-nc-4004', name: 'Visitor', canCreate: false }
};

test.use({
	hubOptions: { ruleSets: [dimmCity], authenticate: (h) => USERS[h.auth?.token] }
});

test('a page with no sign-in is told the hub refused it; an unreachable hub is still "can’t reach"', async ({
	participant,
	app
}) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	await expect(page.getByText('The Portal refused the connection: Authentication failed.')).toBeVisible();
	await expect(page.getByText('Can’t reach the Portal.')).toHaveCount(0);

	// A hub that does not answer is retried, and the form says so.
	await inApp(page, ({ m }) => m.connectPortal({ hubUrl: 'http://127.0.0.1:1' }));
	await expect(page.getByText('Can’t reach the Portal. Trying again…')).toBeVisible();
	await expect(page.getByText('refused the connection')).toHaveCount(0);
});

test('the same token in two browsers is one seat, another token is another player, and no name is asked', { tag: '@smoke' }, async ({
	participant,
	app
}) => {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await expect(host.getByLabel('Table name')).toBeVisible();
	await expect(host.getByLabel('Your name')).toHaveCount(0);
	await createIn(host, null, 'Friday Game');
	const { sessionId: id, host: hostPlayer } = await state(host);
	expect(hostPlayer.name).toBe('Ada');

	const join = async (name, token, seated = false) => {
		const page = await participant(name);
		await withoutToken(page);
		await page.goto(`${app.url}/?mode=join&session=${id}`);
		await signIn(page, token, id);
		// Whoever has a seat there is at the table at once
		if (seated) await editorReady(page);
		else {
			await expect.poll(() => invited(page)).toBe(id);
			await expect(page.getByLabel('Your name')).toHaveCount(0);
			await joinIn(page, null);
		}
		return page;
	};
	const bo1 = await join('bo-laptop', 'bo');
	const bo2 = await join('bo-phone', 'bo', true);
	const cy = await join('cy', 'cy');

	const seat = async (page) => (await state(page)).player;
	expect((await seat(bo1)).id).toBe((await seat(bo2)).id);
	expect((await seat(cy)).id).not.toBe((await seat(bo1)).id);
	expect((await seat(bo1)).name).toBe('Bo');
	expect((await seat(cy)).name).toBe('Cy');
	for (const page of [host, bo1, bo2, cy]) {
		await expect
			.poll(async () => (await state(page)).players.map((p) => p.name).sort())
			.toEqual(['Bo', 'Cy']);
	}

	// everyone is really in the session: what the host draws, every browser shows
	await drawStroke(host, STROKE);
	await expectSameCanvas([host, bo1, bo2, cy], 1);
});

test('a user who leaves and comes back has the same seat and the same token', async ({
	participant,
	app
}) => {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await createIn(host, null, 'Friday Game');
	const id = (await state(host)).sessionId;

	const open = async (name, seated = false) => {
		const page = await participant(name);
		await page.goto(`${app.url}/?mode=join&session=${id}`);
		await signIn(page, 'bo', id);
		if (seated) await editorReady(page);
		else await joinIn(page, null);
		return page;
	};
	const bo = await open('bo-laptop');
	const phone = await open('bo-phone', true);
	await placeToken(bo);
	const before = { id: (await state(bo)).player.id, token: (await tokenInfo(bo)).tokenComponentId };
	expect(before.token).toBeTruthy();

	await chooseEntry(bo, 'Leave table');
	await expect(bo.getByLabel('Table name')).toBeVisible();
	// the other browser of the same user stays at the table until it leaves too
	expect((await state(phone)).inSession).toBe(true);
	await chooseEntry(phone, 'Leave table');
	await expect(phone.getByLabel('Table name')).toBeVisible();
	// the seat is still on the roster, not connected
	await expect
		.poll(async () => (await state(host)).players)
		.toEqual([{ id: before.id, name: 'Bo', connected: false, tokenComponentId: before.token, guest: false }]);

	await bo.getByRole('button', { name: 'join a table' }).click();
	await bo.getByLabel('Invite link').fill(id);
	await joinIn(bo, null);
	expect((await state(bo)).player.id).toBe(before.id);
	await expect.poll(async () => (await tokenInfo(bo)).tokenComponentId).toBe(before.token);
	await expect
		.poll(async () => (await state(host)).players)
		.toEqual([{ id: before.id, name: 'Bo', connected: true, tokenComponentId: before.token, guest: false }]);
	await expect.poll(async () => (await tokenInfo(host)).images.map((i) => i.id)).toContain(before.token);
});

test('a user who may not create sessions is refused and told, and can still join', async ({
	participant,
	app
}) => {
	const host = await participant('ada');
	await host.goto(app.url);
	await signIn(host, 'ada');
	await createIn(host, null, 'Friday Game');
	const id = (await state(host)).sessionId;

	const visitor = await participant('visitor');
	await visitor.goto(app.url);
	await signIn(visitor, 'nocreate');
	await visitor.getByLabel('Table name').fill('My Own');
	await visitor.getByRole('button', { name: 'Create table' }).click();
	await expect
		.poll(async () => (await toasts(visitor)).some((t) => /not allowed to create a table/.test(t)))
		.toBe(true);
	expect((await state(visitor)).inSession).toBe(false);

	await visitor.getByRole('button', { name: 'join a table' }).click();
	await visitor.getByLabel('Invite link').fill(id);
	await joinIn(visitor, null);
	expect((await state(visitor)).player.name).toBe('Visitor');
});
