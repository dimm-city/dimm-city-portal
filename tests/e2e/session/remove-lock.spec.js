import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, state } from '../helpers/portal.js';

// A guest the host removes can come back by the link unless the table is locked: the Remove question offers the lock, and the
// lock keeps out everyone new until the host unlocks it.

const LOCKED = 'This table is locked. Ask the host to let you in.';

test('Remove and lock keeps the guest out by the link; unlocking lets a new guest in', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await host.getByRole('button', { name: 'Players' }).click();
	const roster = host.getByRole('dialog', { name: 'Players' });
	const lock = roster.getByRole('switch', { name: 'Lock the table' });
	await expect(lock).not.toBeChecked();
	await roster.getByRole('button', { name: 'Remove Ari' }).click();
	const question = host.getByRole('dialog', { name: 'Remove Ari' });
	await expect(question).toContainText('As a guest they can come back by the invite link unless you also lock the table');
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
	await ari.getByRole('button', { name: 'Join', exact: true }).click();
	await expect(ari.getByText(LOCKED)).toBeVisible();
	expect((await state(ari)).inSession).toBe(false);

	await lock.click();
	await expect(lock).not.toBeChecked();
	const cy = await participant('cy');
	await joinSession(cy, app.url, id, 'Cy');
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/, /^Cy/]);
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
