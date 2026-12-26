import { test, expect } from '../helpers/fixtures.js';
import { inApp, state, toasts } from '../helpers/portal.js';

// The managed sitting in a browser (docs/contract-design.md, "Gifts" and "Show"): the host gives a prepared gift from the Gifts
// panel, the player shows the changed sheet a second time and a peer sees it, and the embedding page's `config.onSitting` is called
// at Pause and Resume and not for a dropped connection. The site's part is done through the hub's functions, as a site would.

const SHEET = { type: 'dimm-city/citizen-file', revision: 1, files: [], data: { cards: [], gear: [] } };
const GIFTS = [
	{ id: 'lantern', name: 'Lantern', data: { name: 'Lantern' } },
	{ id: 'rope', name: 'Rope', data: { name: 'Rope' } }
];

test('a gift given from the panel reaches the sheet, a second Show reaches a peer, and onSitting follows Pause and Resume only', async ({ participant, app }) => {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	const room = 'g1';
	expect((await api.rooms.put(as, { room, name: 'Gift table', settings: { ruleset: 'dimm-city' } })).ok).toBe(true);
	const started = await api.sittings.start(as, { room, op: 'start-1' });
	const fence = { room, sitting: started.sitting, generation: started.generation };
	let n = 0;
	const send = async (command, params) => {
		const answer = await command(as, { ...fence, op: `op-${++n}`, ...params });
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		return answer;
	};
	const ana = await send(api.seats.put, { seat: 'ana', name: 'Ana' });
	await send(api.seats.put, { seat: 'bo', name: 'Bo' });
	await send(api.targets.put, { target: 'rook', seat: 'ana', incarnation: ana.incarnation, basics: { name: 'Rook' }, values: { hp: 9, ap: 4, dreamCredits: 1 }, sheet: SHEET });
	await send(api.gifts.put, { gifts: GIFTS });
	const enter = async (seat) => {
		const invite = await send(api.seats.invite, { seat });
		const page = await participant(seat);
		await page.goto(`${app.url}/?mode=join&session=${room}#seat=${seat}&secret=${encodeURIComponent(invite.secret)}`);
		await expect.poll(async () => (await state(page)).inSession).toBe(true);
		return page;
	};
	const host = await enter('host');
	const anaPage = await enter('ana');
	const bo = await enter('bo');
	const gear = (page) => inApp(page, ({ m, g }) => (g(m.targets).find((t) => t.id === 'rook')?.sheet?.data?.gear ?? null)?.map((x) => x.name) ?? null);

	// The host gives the Lantern from the Gifts panel: it is on Ana's sheet; Bo sees the basics only.
	await host.getByText('Gifts (2)', { exact: true }).click();
	const give = async (name) => {
		await host.getByLabel(`Give ${name} to`).selectOption({ label: 'Rook' });
		await host.locator(`[data-gift="${name.toLowerCase()}"]`).getByRole('button', { name: 'Give' }).click();
		// Said at the gift itself, so it is not left over the next one (Minor 25)
		await expect(host.locator(`[data-gift="${name.toLowerCase()}"]`).getByRole('status')).toHaveText('Given to Rook.');
		expect((await toasts(host)).some((t) => t.includes('given to'))).toBe(false);
	};
	await give('Lantern');
	await expect.poll(() => gear(anaPage)).toEqual(['Lantern']);
	expect(await gear(bo)).toBeNull();
	expect(await inApp(bo, ({ m, g }) => g(m.gifts))).toEqual([]);

	// Ana shows her sheet; Bo sees it. A second gift, a second Show: Bo sees the changed sheet.
	await anaPage.getByText('Characters', { exact: true }).click();
	await anaPage.locator('summary').filter({ hasText: 'Share my sheet' }).click();
	const show = anaPage.getByRole('button', { name: 'Show my sheet to the table' });
	await show.click();
	await expect.poll(() => gear(bo)).toEqual(['Lantern']);
	await expect.poll(async () => (await toasts(bo)).includes("Rook's sheet was shown: it is under Characters.")).toBe(true);
	// The owner is told once, on the sheet, for how long and to whom; the receiver what it means
	await expect(anaPage.getByRole('status').filter({ hasText: 'Shown to the table:' })).toBeVisible();
	expect((await toasts(anaPage)).some((t) => /sheet was shown|Shown to the table/.test(t))).toBe(false);
	await bo.getByText('Characters', { exact: true }).click();
	await expect(bo.getByText('Shown to you by its player, as it was then. It stays here until you reload or leave.')).toBeVisible();
	await give('Rope');
	await expect(host.locator('[data-gift="lantern"]').getByRole('status')).toHaveText('Given to Rook.');
	await expect(host.getByText(/given to/i)).toHaveCount(2);
	await expect.poll(() => gear(anaPage)).toEqual(['Lantern', 'Rope']);
	expect(await gear(bo)).toEqual(['Lantern']);
	// Who each gift was given to is the hub's: it is still said after the host's page is loaded again.
	await host.reload();
	await expect.poll(async () => (await state(host)).inSession).toBe(true);
	await host.getByText('Gifts (2)', { exact: true }).click();
	await expect(host.locator('[data-gift="lantern"]').getByRole('status')).toHaveText('Given to Rook.');
	await expect(host.locator('[data-gift="rope"]').getByRole('status')).toHaveText('Given to Rook.');
	await anaPage.getByRole('button', { name: 'Show again' }).click();
	await expect.poll(() => gear(bo)).toEqual(['Lantern', 'Rope']);
	// The mark stands after the owner's reload; Hide takes the sheet from Bo at once, and stays hidden after a reload (M23)
	await anaPage.reload();
	await expect.poll(async () => (await state(anaPage)).inSession).toBe(true);
	await anaPage.getByText('Characters', { exact: true }).click();
	// Said on the closed part too
	await expect(anaPage.locator('summary').filter({ hasText: 'Share my sheet' })).toContainText('Shown to the table');
	await anaPage.locator('summary').filter({ hasText: 'Share my sheet' }).click();
	await expect(anaPage.getByRole('status').filter({ hasText: 'Shown to the table:' })).toBeVisible();
	await anaPage.getByRole('button', { name: 'Hide my sheet' }).click();
	await expect.poll(() => gear(bo)).toBeNull();
	await expect(bo.getByText('Shown to you by its player')).toHaveCount(0);
	await anaPage.reload();
	await expect.poll(async () => (await state(anaPage)).inSession).toBe(true);
	await anaPage.getByText('Characters', { exact: true }).click();
	await anaPage.locator('summary').filter({ hasText: 'Share my sheet' }).click();
	await expect(anaPage.getByRole('button', { name: 'Show my sheet to the table' })).toBeVisible();

	// Bo's page embeds the Portal with onSitting (the same module the page uses, connected again with the callback).
	await inApp(bo, ({ m }, id) => {
		window.sittings = [];
		m.connectPortal({ portalId: id, onSitting: (s) => window.sittings.push(s) });
	}, room);
	await expect.poll(async () => (await state(bo)).inSession).toBe(true);
	const told = () => bo.evaluate(() => window.sittings.map((s) => ({ paused: s.paused, ended: s.ended })));
	await expect.poll(told).toEqual([{ paused: false, ended: false }]);

	// A dropped connection is not a Pause: nothing is told while it is down.
	await bo.context().setOffline(true);
	await expect.poll(async () => (await inApp(bo, ({ m }) => m.socket?.connected ?? false))).toBe(false);
	expect(await told()).toEqual([{ paused: false, ended: false }]);
	await bo.context().setOffline(false);
	await expect.poll(async () => (await state(bo)).inSession).toBe(true);
	expect((await told()).some((s) => s.paused)).toBe(false);

	// Pause and Resume are told.
	const before = (await told()).length;
	const paused = await api.sittings.pause(as, { ...fence, op: 'pause-1' });
	expect(paused.state, JSON.stringify(paused)).toBe('paused');
	await expect.poll(async () => (await told()).slice(before)).toEqual([{ paused: true, ended: false }]);
	const resumed = await api.sittings.resume(as, { ...fence, generation: paused.generation, op: 'resume-1' });
	expect(resumed.ok, JSON.stringify(resumed)).toBe(true);
	await expect.poll(async () => (await told()).slice(before, before + 2)).toEqual([{ paused: true, ended: false }, { paused: false, ended: false }]);
});

test('Given to names a character by its name, else by its seat\'s, and never by an id', async ({ participant, app }) => {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	const room = 'g-names';
	expect((await api.rooms.put(as, { room, name: 'Gift table', settings: { ruleset: 'dimm-city' } })).ok).toBe(true);
	const started = await api.sittings.start(as, { room, op: 'names-start' });
	const fence = { room, sitting: started.sitting, generation: started.generation };
	let n = 0;
	const send = async (command, params) => {
		const answer = await command(as, { ...fence, op: `names-${++n}`, ...params });
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		return answer;
	};
	const ana = await send(api.seats.put, { seat: 'ana', name: 'Ana' });
	// A character the site sent with no name
	await send(api.targets.put, { target: 'nameless', seat: 'ana', incarnation: ana.incarnation, basics: {}, values: { hp: 9, ap: 4, dreamCredits: 1 }, sheet: SHEET });
	await send(api.gifts.put, { gifts: GIFTS });
	const enter = async (seat) => {
		const invite = await send(api.seats.invite, { seat });
		const page = await participant(seat);
		await page.goto(`${app.url}/?mode=join&session=${room}#seat=${seat}&secret=${encodeURIComponent(invite.secret)}`);
		await expect.poll(async () => (await state(page)).inSession).toBe(true);
		return page;
	};
	const host = await enter('host');
	await enter('ana');
	await host.getByText('Gifts (2)', { exact: true }).click();
	await host.getByLabel('Give Lantern to').selectOption({ label: 'Ana' });
	await host.locator('[data-gift="lantern"]').getByRole('button', { name: 'Give' }).click();
	await expect(host.locator('[data-gift="lantern"]').getByRole('status')).toHaveText('Given to Ana.');
});
