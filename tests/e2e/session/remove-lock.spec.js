import { test, expect } from '../helpers/fixtures.js';
import { createIn, createSession, inApp, joinIn, joinSession, signIn, state, toasts, chooseEntry } from '../helpers/portal.js';

// A guest the host removes can come back by the link unless the table is locked: the Remove question offers the lock, and the
// lock keeps out everyone new until the host unlocks it. A signed-in person's account stays out until let back in, but the same
// person could come back as a guest or with another account, so the question offers the lock for them too.

const LOCKED = 'This table is locked. Ask the host to let you in.';

/** What the embedding site knows: a token stands for a user; anything else is a guest. */
const USERS = { ada: { id: 'user-ada', name: 'Ada' }, bo: { id: 'user-bo', name: 'Bo' } };
test.use({ hubOptions: { authenticate: (h) => USERS[h.auth?.token] ?? { guest: true } } });

test('Remove and lock keeps the guest out by the link; unlocking lets a new guest in', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await chooseEntry(host, 'Players');
	const roster = host.getByRole('dialog', { name: 'Players' });
	const lock = roster.getByRole('switch', { name: 'Lock the table' });
	await expect(lock).not.toBeChecked();
	await roster.getByRole('button', { name: 'Remove Ari' }).click();
	const question = roster.getByRole('group', { name: 'Remove Ari?' });
	await expect(question).toContainText('They can come back with the invite link unless you also lock the table.');
	await expect(question.getByRole('button', { name: /^(Cancel|Remove and lock|Remove)$/ })).toHaveText(['Cancel', 'Remove and lock', 'Remove']);
	await question.getByRole('button', { name: 'Remove and lock' }).click();

	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	await expect(lock).toBeChecked();
	// The keyboard is back in the dialog, the row gone.
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/]);
	await expect(roster).toBeFocused();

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

test('the question stands in the player\u2019s row: Cancel and Escape answer no, leave the dialog open and give the keyboard back', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await joinSession(await participant('ari'), app.url, id, 'Ari');
	await chooseEntry(host, 'Players');
	const roster = host.getByRole('dialog', { name: 'Players' });
	const remove = roster.getByRole('button', { name: 'Remove Ari' });
	const question = roster.getByRole('group', { name: 'Remove Ari?' });
	for (const no of [() => question.getByRole('button', { name: 'Cancel' }).click(), () => host.keyboard.press('Escape')]) {
		await remove.click();
		await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
		await expect(host.locator('dialog[open]')).toHaveCount(1);
		await no();
		await expect(question).toHaveCount(0);
		await expect(remove).toBeFocused();
		await expect(roster).toBeVisible();
	}
	expect((await state(host)).players.map((p) => p.name)).toEqual(['Ari']);
});

test('Remove and lock locks the table only once the Remove is done: a refused Remove leaves it unlocked', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await chooseEntry(host, 'Players');
	const roster = host.getByRole('dialog', { name: 'Players' });
	await roster.getByRole('button', { name: 'Remove Ari' }).click();
	const question = roster.getByRole('group', { name: 'Remove Ari?' });
	await expect(question).toBeVisible();
	// Ari's seat goes as the host presses, before the host's page has heard of it, so the Remove is refused.
	await inApp(host, ({ m, g }) => {
		m.removeSeat(g(m.players)[0].id);
		[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.includes('Remove and lock')).click();
	});

	await expect.poll(async () => (await toasts(host)).at(-1)).toBe('That player has already left.');
	await expect(roster.getByRole('switch', { name: 'Lock the table' })).not.toBeChecked();
	// The hub agrees: someone new still joins by the link.
	const cy = await participant('cy');
	await joinSession(cy, app.url, id, 'Cy');
	expect((await state(cy)).inSession).toBe(true);
});

test('the Players dialog at 375 px with the text doubled: nothing scrolls sideways and every control is 44 px', async ({ participant, app }) => {
	const host = await participant('host', { viewport: { width: 375, height: 740 } });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await joinSession(await participant('ari'), app.url, id, 'Ari Long-Named Player');
	await host.evaluate(() => (document.documentElement.style.fontSize = '200%'));
	// On a phone Players is under More: the dialog is opened as that entry opens it.
	await inApp(host, ({ m }) => m.showPlayerList.set(true));
	const roster = host.getByRole('dialog', { name: 'Players' });
	await expect(roster.getByRole('switch', { name: 'Lock the table' })).toBeVisible();
	const sizes = await roster.evaluate((dialog) => ({
		scrolls: dialog.scrollWidth > dialog.clientWidth || document.documentElement.scrollWidth > document.documentElement.clientWidth,
		small: [...dialog.querySelectorAll('button, label:has([role="switch"])')]
			.map((e) => ({ name: e.textContent?.trim(), r: e.getBoundingClientRect() }))
			.filter(({ r }) => r.width > 0 && (r.height < 44 || r.width < 44))
			.map(({ name, r }) => `${name}: ${Math.round(r.width)}x${Math.round(r.height)}`)
	}));
	expect(sizes).toEqual({ scrolls: false, small: [] });
});

test.describe('a signed-in person', () => {
	test('the question says the account stays out and the link still lets them in, and offers the lock until the table is locked', async ({ participant, app }) => {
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

		await chooseEntry(host, 'Players');
		const roster = host.getByRole('dialog', { name: 'Players' });
		await roster.getByRole('button', { name: 'Remove Bo' }).click();
		const question = roster.getByRole('group', { name: 'Remove Bo?' });
		await expect(question).toContainText('Their account can\u2019t come back until you let it back in. They can still join as a guest unless you also lock the table.');
		await expect(question.getByRole('button', { name: /^(Cancel|Remove and lock|Remove)$/ })).toHaveText(['Cancel', 'Remove and lock', 'Remove']);
		await question.getByRole('button', { name: 'Remove', exact: true }).click();
		await expect(roster.getByRole('button', { name: 'Let Bo back in' })).toBeVisible();
		await expect(roster.getByRole('switch', { name: 'Lock the table' })).not.toBeChecked();

		// Once the table is locked the question says so and offers Remove alone.
		await roster.getByRole('switch', { name: 'Lock the table' }).click();
		await expect(roster.getByRole('switch', { name: 'Lock the table' })).toBeChecked();
		await roster.getByRole('button', { name: 'Remove Gus' }).click();
		const locked = roster.getByRole('group', { name: 'Remove Gus?' });
		await expect(locked).toContainText('The table is locked, so they can\u2019t come back with the invite link.');
		await expect(locked.getByRole('button', { name: /^(Cancel|Remove and lock|Remove)$/ })).toHaveText(['Cancel', 'Remove']);
		await locked.getByRole('button', { name: 'Cancel' }).click();
	});
});
