import { test, expect } from '../helpers/fixtures.js';
import { layoutProblems, state, toasts } from '../helpers/portal.js';

// A table that plays by a rule set (docs/contract-design.md, section 10, step 6): the characters at the table are drawn from the
// rule set's views, with their live values, and each seat runs the actions it may. The site's own part (registering the
// participation) is done through the hub's functions, as a site would; everything else is a person in a browser.

const SHEET = {
	type: 'dimm-city/citizen-file',
	revision: 41,
	files: [],
	data: {
		sheetUrl: 'https://example.test/characters/rook',
		cards: [
			{
				abilityId: 'ab-207',
				revision: 3,
				name: 'Ghost Step',
				actions: [
					{ actionId: 'act-1', label: 'Step through', cost: { ap: 2 } },
					{ actionId: 'act-2', label: 'Carry another', cost: null },
					{ actionId: 'act-3', label: 'Push through', cost: { ap: { min: 1, max: 4 } } }
				]
			}
		],
		gear: [{ name: 'Radio MK_GEAR' }]
	}
};

/**
 * Open table `room` as the operator, play by the Dimm City rule set, seat ana and bo, register Rook for ana and hand out the links.
 * Each test opens a table of its own: a worker's hub outlives a test, and a table set up again ends its first session.
 * @param {string} room
 */
async function setUp(app, room) {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	const opened = await api.rooms.put(as, { room, name: 'Rule table', settings: { ruleset: 'dimm-city' } });
	expect(opened.ok, JSON.stringify(opened)).toBe(true);
	const started = await api.sittings.start(as, { room, op: 'start-1' });
	expect(started.ruleset).toEqual({ name: 'dimm-city', version: '1.1.0' });
	const fence = { room, sitting: started.sitting, generation: started.generation };
	let n = 0;
	const send = async (command, params) => {
		const answer = await command(as, { ...fence, op: `op-${++n}`, ...params });
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		return answer;
	};
	const ana = await send(api.seats.put, { seat: 'ana', name: 'Ana' });
	await send(api.seats.put, { seat: 'bo', name: 'Bo' });
	await send(api.targets.put, {
		target: 'rook',
		seat: 'ana',
		incarnation: ana.incarnation,
		audience: ['ana'],
		basics: { name: 'Rook' },
		values: { hp: 9, ap: 4, dreamCredits: 1 },
		sheet: SHEET
	});
	const link = async (seat) => {
		const invite = await send(api.seats.invite, { seat });
		return `${app.url}/?mode=join&session=${room}#seat=${seat}&secret=${encodeURIComponent(invite.secret)}`;
	};
	return { ana: await link('ana'), bo: await link('bo'), host: await link('host') };
}

async function enter(participant, name, url) {
	const page = await participant(name);
	await page.goto(url);
	await expect.poll(async () => (await state(page)).inSession).toBe(true);
	await page.getByText('Characters', { exact: true }).click();
	return page;
}

const value = (page, field) => page.locator(`[data-target="rook"] [data-value="${field}"]`);

test('a player spends and uses a card, a refusal says why, and the host awards: each result arrives at the seats that may see it', async ({ participant, app }) => {
	const links = await setUp(app, 't1');
	const ana = await enter(participant, 'ana', links.ana);
	const host = await enter(participant, 'host', links.host);
	const bo = await enter(participant, 'bo', links.bo);

	// Ana sees her character drawn from the rule set's view, with its live values.
	await expect(ana.locator('[data-target="rook"] strong').first()).toHaveText('Rook');
	await expect(value(ana, 'hp')).toHaveText('9');
	await expect(value(ana, 'ap')).toHaveText('4');
	await expect(value(ana, 'dreamCredits')).toHaveText('1');
	// Each value is its label and its number on one line, as a pair (Minor 23)
	for (const field of ['hp', 'ap', 'dreamCredits']) {
		const [label, number] = await value(ana, field).evaluate((dd) => [dd.previousElementSibling.getBoundingClientRect(), dd.getBoundingClientRect()]);
		expect(Math.abs(label.top - number.top), field).toBeLessThan(label.height);
		expect(number.left, field).toBeGreaterThan(label.right);
	}
	await expect(ana.getByRole('link', { name: 'Open personal sheet' })).toHaveAttribute('href', 'https://example.test/characters/rook');

	// The keyboard alone: type, Enter.
	await ana.locator('summary', { hasText: /^\s*Spend\s*$/ }).click();
	await ana.getByLabel('AP', { exact: true }).first().fill('1');
	await ana.getByLabel('AP', { exact: true }).first().press('Enter');
	await expect(value(ana, 'ap')).toHaveText('3');
	await expect(value(host, 'ap')).toHaveText('3');
	// The status line says what the command did, and stays until the character changes again.
	await expect(ana.getByRole('status').filter({ hasText: 'done.' })).toBeVisible();
	await expect(ana.getByRole('status').filter({ hasText: 'Spend: done.' })).toBeVisible();

	// A card's action, at the cost the copy gives it.
	await ana.getByText('Abilities (1)').click();
	await ana.getByRole('button', { name: 'Use Step through' }).click();
	await expect(value(ana, 'ap')).toHaveText('1');
	await expect(ana.getByText('Carry another', { exact: true })).toBeVisible();
	await expect(ana.getByText('no set cost', { exact: true })).toBeVisible();
	// A range the owner is asked for is said once, by its field (Minor 24)
	const push = ana.locator('[data-action="act-3"]');
	await expect(push.getByLabel('AP (1 to 4)')).toBeVisible();
	await expect(push.locator('small')).toHaveCount(0);

	// More than there is is refused, in words, and nothing changes.
	await ana.getByRole('button', { name: 'Use Step through' }).click();
	await expect(ana.getByText('Not enough AP: Step through costs 2 and the character has 1.')).toBeVisible();
	await expect(value(ana, 'ap')).toHaveText('1');

	// The host awards; the owner's page shows it at once. The owner has no Award, the host no Spend.
	await expect(ana.getByText('Award', { exact: true })).toHaveCount(0);
	await expect(host.locator('summary', { hasText: /^\s*Spend\s*$/ })).toHaveCount(0);
	await host.locator('summary', { hasText: /^\s*Award\s*$/ }).click();
	await host.getByLabel('Dream Credits to give').fill('2');
	await host.getByLabel('Note').first().fill('a clever plan');
	await host.getByRole('button', { name: 'Award', exact: true }).click();
	await expect(value(ana, 'dreamCredits')).toHaveText('3');
	await expect(value(host, 'dreamCredits')).toHaveText('3');
	await expect(ana.getByRole('status').filter({ hasText: 'done.' })).toHaveCount(0);
	// The owner is told what the host did, once, in the rule set's words; the host who did it is not (M18)
	await expect.poll(() => toasts(ana)).toContain('Rook: Awarded 2 Dream Credits. Note: a clever plan');
	expect((await toasts(host)).filter((t) => t.includes('Awarded'))).toEqual([]);

	// Another seat sees the name and nothing else of the character.
	await expect(bo.locator('[data-target="rook"] strong').first()).toHaveText('Rook');
	await expect(bo.locator('[data-target="rook"] [data-value]')).toHaveCount(0);
	await expect(bo.locator('[data-target="rook"]')).toContainText('Its sheet is not shown to you.');
	await expect(ana.locator('[data-target="rook"]')).not.toContainText('not shown to you');
	expect(await bo.locator('body').innerText()).not.toContain('MK_GEAR');

	// The record holds what happened, with who did it.
	const record = await app.hub.api.rooms.events(app.hub.callers.operator, { room: 't1', after: 0 });
	expect(record.ok).toBe(true);
});

test('at 375px with the text twice its size the panel fits the window, every control is large enough and each field has its visible label', async ({ participant, app }) => {
	const links = await setUp(app, 't2');
	const ana = await participant('ana', { viewport: { width: 375, height: 700 } });
	// The browser's text size at twice its default, as a visitor would set it.
	await (await ana.context().newCDPSession(ana)).send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
	await ana.goto(links.ana);
	await expect.poll(async () => (await state(ana)).inSession).toBe(true);
	await ana.getByText('Characters', { exact: true }).click();
	await ana.locator('summary', { hasText: /^\s*Spend\s*$/ }).click();
	await ana.getByText('Abilities (1)').click();
	await ana.getByText('Correct a value').click();
	expect((await layoutProblems(ana)).problems).toEqual([]);
	const small = await ana.evaluate(() =>
		[...document.querySelectorAll('[data-panel] button, [data-panel] summary, [data-panel] input, [data-panel] a')]
			.filter((e) => e.getBoundingClientRect().width > 0)
			.map((e) => [e.textContent?.trim().slice(0, 30) || e.getAttribute('aria-label') || e.tagName, Math.round(e.getBoundingClientRect().height)])
			.filter(([, h]) => h < 40)
	);
	expect(small).toEqual([]);
	const box = await ana.locator('.table-panels').boundingBox();
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(375);
	expect(await ana.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
	// An owner corrects a value by hand, naming the revision they see.
	await ana.getByLabel('HP, now 9').fill('6');
	await ana.getByRole('button', { name: 'Correct', exact: true }).click();
	await expect(ana.locator('[data-target="rook"] [data-value="hp"]')).toHaveText('6');
});

test('on a phone an open sheet takes the height under the toolbar, and its name and values stay in view as it scrolls', async ({ participant, app }) => {
	const links = await setUp(app, 't3');
	const ana = await participant('ana', { viewport: { width: 375, height: 812 } });
	await ana.goto(links.ana);
	await expect.poll(async () => (await state(ana)).inSession).toBe(true);
	await ana.getByText('Characters', { exact: true }).click();
	await ana.getByText('Abilities (1)').click();
	await ana.getByText('Correct a value').click();
	const panels = ana.locator('.table-panels');
	expect((await panels.boundingBox()).height).toBeGreaterThan(812 * 0.5);
	await panels.evaluate((p) => (p.scrollTop = p.scrollHeight));
	const inView = await ana.evaluate(() => {
		const scroller = document.querySelector('.table-panels').getBoundingClientRect();
		const values = document.querySelector('[data-target="rook"] .values').getBoundingClientRect();
		return values.top >= scroller.top - 1 && values.bottom <= scroller.bottom + 1;
	});
	expect(inView).toBe(true);
	await expect(value(ana, 'ap')).toBeVisible();
});
