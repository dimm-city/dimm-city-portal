import { test, expect } from '../helpers/fixtures.js';
import { barButton, createIn, createSession, inApp, joinIn, joinSession, openPanel, signIn, state, toasts } from '../helpers/portal.js';

// A guest the host removes can come back by the link unless the table is locked, which the Remove question says: the lock, in the
// same panel, keeps out everyone new until the host unlocks it. A signed-in person's account stays out until let back in, but the
// same person could come back as a guest or with another account.

/** The host opens the question before a player is removed, from the player's menu. */
async function askRemove(host, name) {
	await host.getByRole('region', { name: 'Players' }).getByRole('button', { name, exact: true }).click();
	await host.getByRole('menuitem', { name: 'Remove' }).click();
	return host.getByRole('dialog', { name: `Remove ${name}?` });
}

const LOCKED = 'This table is locked. Ask the host to let you in.';

/** What the embedding site knows: a token stands for a user; anything else is a guest. */
const USERS = { ada: { id: 'user-ada', name: 'Ada' }, bo: { id: 'user-bo', name: 'Bo' } };
test.use({ hubOptions: { authenticate: (h) => USERS[h.auth?.token] ?? { guest: true } } });

test('Remove and a locked table keep the guest out by the link; unlocking lets a new guest in', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await barButton(host, 'Players').click();
	const roster = host.getByRole('region', { name: 'Players' });
	const lock = roster.getByRole('switch', { name: 'Lock the table' });
	await expect(lock).not.toBeChecked();
	const question = await askRemove(host, 'Ari');
	await expect(question).toContainText('They can come back with the invite link unless you lock the table.');
	await question.getByRole('button', { name: 'Remove', exact: true }).click();

	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	// The keyboard is in the panel, the row gone.
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/]);
	await expect(roster).toBeFocused();
	await lock.click();
	await expect(lock).toBeChecked();

	// The guest's second try by the link is refused with the reason.
	await ari.goto(`${app.url}/?mode=join&session=${id}`);
	await ari.getByLabel('Your name').fill('Ari');
	await ari.getByRole('button', { name: 'Join table' }).click();
	await expect(ari.getByText(LOCKED)).toBeVisible();
	expect((await state(ari)).inSession).toBe(false);

	await lock.click();
	await expect(lock).not.toBeChecked();
	const cy = await participant('cy');
	await joinSession(cy, app.url, id, 'Cy');
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/, /^Cy/]);
});

test('Cancel and Escape answer no, leave the panel open and give the keyboard back', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await joinSession(await participant('ari'), app.url, id, 'Ari');
	await barButton(host, 'Players').click();
	const roster = host.getByRole('region', { name: 'Players' });
	const cancel = host.getByRole('dialog').getByRole('button', { name: 'Cancel' });
	for (const no of [() => cancel.click(), () => host.keyboard.press('Escape')]) {
		const question = await askRemove(host, 'Ari');
		await expect(cancel).toBeFocused();
		await no();
		await expect(question).toHaveCount(0);
		await expect(roster.getByRole('button', { name: 'Ari', exact: true })).toBeFocused();
		await expect(roster).toBeVisible();
	}
	expect((await state(host)).players.map((p) => p.name)).toEqual(['Ari']);
});

test('a refused Remove is told, and the question goes', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await barButton(host, 'Players').click();
	const question = await askRemove(host, 'Ari');
	await expect(question).toBeVisible();
	// Ari's seat goes as the host presses, before the host's page has heard of it, so the Remove is refused.
	await inApp(host, ({ m, g }) => {
		m.removeSeat(g(m.players)[0].id);
		[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Remove').click();
	});

	await expect.poll(async () => (await toasts(host)).at(-1)).toBe('That player has already left.');
	await expect(question).toHaveCount(0);
});

test('the Players panel at 375 px with the text doubled: nothing scrolls sideways and every control is 44 px', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 375, height: 740 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await joinSession(await participant('ari'), app.url, id, 'Ari Long-Named Player');
	await host.evaluate(() => (document.documentElement.style.fontSize = '200%'));
	await openPanel(host, 'players');
	const roster = host.getByRole('region', { name: 'Players' });
	await expect(roster.getByRole('switch', { name: 'Lock the table' })).toBeVisible();
	const sizes = await roster.evaluate((panel) => ({
		scrolls: panel.scrollWidth > panel.clientWidth || document.documentElement.scrollWidth > document.documentElement.clientWidth,
		small: [...panel.querySelectorAll('button, label:has([role="switch"])')]
			.map((e) => ({ name: e.textContent?.trim(), r: e.getBoundingClientRect() }))
			.filter(({ r }) => r.width > 0 && (r.height < 44 || r.width < 44))
			.map(({ name, r }) => `${name}: ${Math.round(r.width)}x${Math.round(r.height)}`)
	}));
	expect(sizes).toEqual({ scrolls: false, small: [] });
});

test.describe('a signed-in person', () => {
	test('the question says the account stays out and the link still lets them in, until the table is locked', async ({ participant, app }) => {
		const host = await participant('ada', { manualConfirm: true });
		await host.goto(app.url);
		await signIn(host, 'ada');
		await createIn(host, null, 'Friday Game');
		const id = (await state(host)).sessionId;
		const bo = await participant('bo');
		await bo.goto(`${app.url}/?mode=join&session=${id}`);
		await signIn(bo, 'bo', id);
		await expect(bo.getByLabel('Your name')).toHaveCount(0);
		await joinIn(bo, null);
		await joinSession(await participant('gus'), app.url, id, 'Gus');

		await barButton(host, 'Players').click();
		const roster = host.getByRole('region', { name: 'Players' });
		const question = await askRemove(host, 'Bo');
		await expect(question).toContainText('Their account can\u2019t come back until you let it back in. They can still join as a guest unless you lock the table.');
		await question.getByRole('button', { name: 'Remove', exact: true }).click();
		await expect(roster.getByRole('button', { name: 'Let Bo back in' })).toBeVisible();
		await expect(roster.getByRole('switch', { name: 'Lock the table' })).not.toBeChecked();

		// Once the table is locked the question says so.
		await roster.getByRole('switch', { name: 'Lock the table' }).click();
		await expect(roster.getByRole('switch', { name: 'Lock the table' })).toBeChecked();
		const locked = await askRemove(host, 'Gus');
		await expect(locked).toContainText('The table is locked, so they can\u2019t come back with the invite link.');
		await locked.getByRole('button', { name: 'Cancel' }).click();
	});
});
