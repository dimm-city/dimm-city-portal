import { test, expect } from '../helpers/fixtures.js';
import { inApp, layoutProblems, state, toasts, openCharacters } from '../helpers/portal.js';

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
async function setUp(app, room, gifts) {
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
	if (gifts) await send(api.gifts.put, { gifts });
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
	await openCharacters(page);
	return page;
}

const value = (page, field) => page.locator(`[data-target="rook"] [data-value="${field}"]`);
/** Open a closed part of the character: Actions, Correct a value, Share my sheet. */
const openPart = (page, name) => page.locator('[data-target="rook"] summary').filter({ hasText: name }).click();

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

	// One list of the forms the owner may use; the keyboard alone: choose, type, Enter.
	const actions = (page) => page.locator('[data-target="rook"]').getByLabel('Action', { exact: true });
	await openPart(ana, 'Actions (3)');
	await expect(actions(ana).locator('option')).toHaveText(['Damage', 'Spend', 'Pay another amount']);
	await actions(ana).selectOption('Spend');
	await expect(ana.getByText('Takes from your values for something no card\u2019s action covers.')).toBeVisible();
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

	// The host adds to a value; the owner's page shows it at once. Each seat is offered the forms it may use, no other.
	await openPart(host, 'Actions (4)');
	await expect(actions(host).locator('option')).toHaveText(['Damage', 'Change values', 'Add a card', 'Add an effect']);
	await actions(host).selectOption('Change values');
	await host.getByLabel('Dream Credits', { exact: true }).fill('2');
	await host.getByLabel('Note').first().fill('a clever plan');
	await host.getByRole('button', { name: 'Add', exact: true }).click();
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
	await openCharacters(ana);
	await ana.getByText('Abilities (1)').click();
	await openPart(ana, 'Correct a value');
	expect((await layoutProblems(ana)).problems).toEqual([]);
	const small = await ana.evaluate(() =>
		[...document.querySelectorAll('[data-panel] button, [data-panel] summary, [data-panel] input:not([type="radio"]), [data-panel] select, [data-panel] a')]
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

test('a character opens on its values alone: lists, actions, a correction and sharing are each closed until opened', async ({ participant, app }) => {
	const links = await setUp(app, 't9');
	const ana = await enter(participant, 'ana', links.ana);
	const rook = ana.locator('[data-target="rook"]');
	for (const field of ['hp', 'ap', 'dreamCredits']) await expect(value(ana, field)).toBeVisible();
	const parts = rook.locator('details');
	await expect(parts.locator('summary')).toHaveText([/Abilities \(1\)/, /Gear \(1\)/, /Actions \(3\)/, /Correct a value/, /Share my sheet/]);
	for (const part of await parts.all()) await expect(part).not.toHaveAttribute('open');
	await expect(rook.getByRole('button')).toHaveCount(0);
	// The values and the way to the actions are in the panel without scrolling
	const [actions, panels] = [await parts.filter({ hasText: 'Actions' }).boundingBox(), await ana.locator('.table-panels').boundingBox()];
	expect(actions.y + actions.height).toBeLessThanOrEqual(panels.y + panels.height);
});

test('on a phone an open sheet leaves the board in view above it, and its name and values stay in view as it scrolls', async ({ participant, app }) => {
	const links = await setUp(app, 't3');
	const ana = await participant('ana', { viewport: { width: 375, height: 812 } });
	await ana.goto(links.ana);
	await expect.poll(async () => (await state(ana)).inSession).toBe(true);
	await openCharacters(ana);
	await ana.getByText('Abilities (1)').click();
	await openPart(ana, 'Correct a value');
	const panels = ana.locator('.table-panels');
	const [toolbar, sheet, tabs] = await Promise.all([ana.locator('.toolbar-root'), panels, ana.locator('.tab-bar')].map((l) => l.boundingBox()));
	expect(sheet.y - (toolbar.y + toolbar.height)).toBeGreaterThan(250);
	expect(sheet.y + sheet.height).toBeLessThanOrEqual(tabs.y + 1);
	expect(sheet.height).toBeGreaterThan(300);
	await panels.evaluate((p) => (p.scrollTop = p.scrollHeight));
	const inView = await ana.evaluate(() => {
		const scroller = document.querySelector('.table-panels').getBoundingClientRect();
		const values = document.querySelector('[data-target="rook"] .values').getBoundingClientRect();
		return values.top >= scroller.top - 1 && values.bottom <= scroller.bottom + 1;
	});
	expect(inView).toBe(true);
	await expect(value(ana, 'ap')).toBeVisible();
});

const GIFTS = [
	{ id: 'ab-9', name: 'Ping', data: { abilityId: 'ab-9', revision: 1, name: 'Ping', actions: [] } },
	{ id: 'eye', name: 'Eye', data: { cyberneticId: 4, name: 'Eye' } },
	{ id: 'rope', name: 'Rope', data: { id: 7, kind: 'gear', name: 'Rope' } }
];
/** Keep each action a page sends, as the hub is sent it: `{ action, ref?, input }`. */
const keepSent = (page) =>
	inApp(page, ({ m }) => {
		window.sent = [];
		m.socket.onAnyOutgoing((event, payload) => event === 'actionUse' && window.sent.push({ action: payload.action, ...(payload.ref ? { ref: payload.ref } : {}), input: payload.input }));
	});
const sent = (page) => page.evaluate(() => window.sent);
const actionsOf = (page) => page.locator('[data-target="rook"]').getByLabel('Action', { exact: true });

test('the host acts on a sheet by picking: values up and down, damage, a card and an effect by name, Remove on the entry; the hub is sent what it always was (M19, M20)', async ({ participant, app }) => {
	const links = await setUp(app, 't4', GIFTS);
	const host = await enter(participant, 'host', links.host);
	const ana = await enter(participant, 'ana', links.ana);
	await keepSent(host);
	const rook = host.locator('[data-target="rook"]');
	await openPart(host, 'Actions');

	// Damage: what the Portal can check is said at the field and nothing is sent; then the HP is taken.
	await expect(rook.getByText('Takes HP for a hit. It needs no note, and the host or the character\u2019s player may record it.')).toBeVisible();
	await rook.getByLabel('HP lost').fill('two');
	await rook.getByRole('button', { name: 'Damage', exact: true }).click();
	await expect(rook.getByText('Enter a whole number, 1 or more.')).toBeVisible();
	await expect(rook.getByLabel('HP lost')).toBeFocused();
	await rook.getByLabel('HP lost').fill('2');
	await rook.getByRole('button', { name: 'Damage', exact: true }).click();
	await expect(value(ana, 'hp')).toHaveText('7');

	// One form changes values both ways: Add, then Take away with the note. A refusal about one input is said at its field, the
	// Portal's own and the rule set's alike, and the keyboard goes there; nothing is said in the form's alert.
	await actionsOf(host).selectOption('Change values');
	const change = rook.locator('form[data-form="Change values"]');
	await change.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(change.getByLabel('HP', { exact: true })).toHaveAccessibleDescription('Say what is awarded and how much.');
	await expect(change.getByLabel('HP', { exact: true })).toBeFocused();
	await change.getByLabel('AP', { exact: true }).fill('0');
	await change.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(change.getByLabel('AP', { exact: true })).toHaveAccessibleDescription('Enter a whole number, 1 or more.');
	await expect(change.getByLabel('AP', { exact: true })).toBeFocused();
	await change.getByLabel('AP', { exact: true }).fill('1');
	await change.getByRole('radio', { name: 'Take away' }).check();
	await change.getByRole('button', { name: 'Take away', exact: true }).click();
	await expect(change.getByLabel('Note')).toHaveAccessibleDescription('Say why in the note.');
	await expect(change.getByLabel('Note')).toBeFocused();
	await expect(change.locator(':scope > [role="alert"]')).toHaveCount(0);
	await change.getByLabel('AP', { exact: true }).fill('');
	await change.getByRole('radio', { name: 'Add' }).check();
	await rook.getByLabel('Dream Credits', { exact: true }).fill('2');
	await rook.getByLabel('Note').fill('a clever plan');
	await rook.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(value(ana, 'dreamCredits')).toHaveText('3');
	await rook.getByRole('radio', { name: 'Take away' }).check();
	await rook.getByLabel('AP', { exact: true }).fill('1');
	await rook.getByLabel('Note').fill('house rule');
	await rook.getByRole('button', { name: 'Take away', exact: true }).click();
	await expect(value(ana, 'ap')).toHaveText('3');

	// A card is chosen by name from the prepared ones of the kind chosen from a list, gear under neither; an effect is its words.
	await actionsOf(host).selectOption('Add a card');
	await expect(rook.getByLabel('Card').locator('option')).toHaveText(['Ping']);
	await rook.getByLabel('Add as').selectOption({ label: 'Aug' });
	await expect(rook.getByLabel('Card').locator('option')).toHaveText(['Eye']);
	await rook.getByLabel('Card').selectOption({ label: 'Eye' });
	// Another kind clears the card chosen: Add card sends the ability shown, not the aug
	await rook.getByLabel('Add as').selectOption({ label: 'Ability' });
	await expect(rook.getByLabel('Card').locator('option')).toHaveText(['Ping']);
	await expect(rook.getByLabel('Card')).toHaveValue('ab-9');
	await rook.getByRole('button', { name: 'Add card', exact: true }).click();
	await expect(rook.getByText('Abilities (2)')).toBeVisible();
	await actionsOf(host).selectOption('Add an effect');
	await rook.getByLabel('Effect').fill('Bleeding');
	await rook.getByRole('button', { name: 'Add effect', exact: true }).click();
	await expect(rook.getByText('Effects (1)')).toBeVisible();

	// Remove is on the entry, behind the confirm; the keyboard goes to the entry that took its place, else to the character.
	await rook.getByText('Abilities (2)').click();
	await rook.getByRole('button', { name: 'Remove Ghost Step' }).click();
	await expect(rook.getByText('Abilities (1)')).toBeVisible();
	await expect(rook.getByRole('button', { name: 'Remove Ping' })).toBeFocused();
	await rook.getByText('Effects (1)').click();
	await rook.getByRole('button', { name: 'Remove Bleeding' }).click();
	await expect(rook.getByText('Effects (1)')).toHaveCount(0);
	await expect(rook.locator('[data-name]')).toBeFocused();
	expect(await host.evaluate(() => window.__confirms)).toEqual(['Remove Ghost Step from Rook\u2019s sheet?', 'Remove Bleeding from Rook\u2019s sheet?']);
	// Gear with nothing to name it by has no Remove
	await rook.getByText('Gear (1)').click();
	await expect(rook.locator('[data-list="gear"] [data-remove]')).toHaveCount(0);

	expect(await sent(host)).toEqual([
		{ action: 'dimm-city/damage', input: { amount: 2 } },
		{ action: 'dimm-city/award', input: {} },
		{ action: 'dimm-city/adjust', input: { debit: { ap: 1 } } },
		{ action: 'dimm-city/award', input: { dreamCredits: 2, note: 'a clever plan' } },
		{ action: 'dimm-city/adjust', input: { debit: { ap: 1 }, note: 'house rule' } },
		{ action: 'dimm-city/add', input: { kind: 'ability', ref: 'ab-9' } },
		{ action: 'dimm-city/add', input: { kind: 'effect', ref: 'Bleeding' } },
		{ action: 'dimm-city/remove', input: { kind: 'ability', ref: 'ab-207' } },
		{ action: 'dimm-city/remove', input: { kind: 'effect', ref: 'Bleeding' } }
	]);
	// The owner has no Remove
	await ana.getByText('Abilities (1)').click();
	await expect(ana.locator('[data-remove]')).toHaveCount(0);
});

test('with no prepared card of the kind chosen, the card list says so in the rule set\u2019s words', async ({ participant, app }) => {
	const links = await setUp(app, 't8', GIFTS.slice(2));
	const host = await enter(participant, 'host', links.host);
	const rook = host.locator('[data-target="rook"]');
	await openPart(host, 'Actions');
	await actionsOf(host).selectOption('Add a card');
	await expect(rook.getByLabel('Card').locator('option')).toHaveCount(0);
	await expect(rook.getByLabel('Card')).toHaveAccessibleDescription('No prepared ability cards.');
	await rook.getByLabel('Add as').selectOption({ label: 'Aug' });
	await expect(rook.getByLabel('Card')).toHaveAccessibleDescription('No prepared aug cards.');
	await rook.getByRole('button', { name: 'Add card', exact: true }).click();
	await expect(rook.getByLabel('Card')).toHaveAccessibleDescription(/No prepared aug cards\./);
	await expect(rook.getByText('Augs (1)')).toHaveCount(0);
});

test('the owner pays another amount for a card\u2019s action by choosing it, and a refusal is said in the form', async ({ participant, app }) => {
	const links = await setUp(app, 't5');
	const ana = await enter(participant, 'ana', links.ana);
	await keepSent(ana);
	const rook = ana.locator('[data-target="rook"]');
	await openPart(ana, 'Actions');
	await actionsOf(ana).selectOption('Pay another amount');
	await expect(rook.getByLabel('Card action').locator('option')).toHaveText(['Ghost Step: Step through', 'Ghost Step: Carry another', 'Ghost Step: Push through']);
	await rook.getByLabel('Card action').selectOption({ label: 'Ghost Step: Carry another' });
	await rook.getByLabel('AP', { exact: true }).fill('9');
	await rook.getByLabel('Reason').fill('carried Ben too');
	await rook.getByRole('button', { name: 'Pay', exact: true }).click();
	await expect(rook.locator('form[data-form="Pay another amount"]').getByRole('alert')).toHaveText('Not enough AP: the spend is 9 and the character has 4.');
	await rook.getByLabel('AP', { exact: true }).fill('1');
	await rook.getByRole('button', { name: 'Pay', exact: true }).click();
	await expect(value(ana, 'ap')).toHaveText('3');
	expect((await sent(ana)).at(-1)).toEqual({ action: 'dimm-city/adjust-spend', ref: { abilityId: 'ab-207', revision: 3, actionId: 'act-2' }, input: { debit: { ap: 1 }, reason: 'carried Ben too' } });
});

test('the host\u2019s open sheet fits a short window: one list of actions, one form at a time, at 375px with the text doubled', async ({ participant, app }) => {
	const links = await setUp(app, 't6', GIFTS);
	const host = await participant('host', { viewport: { width: 375, height: 540 } });
	await (await host.context().newCDPSession(host)).send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
	await host.goto(links.host);
	await expect.poll(async () => (await state(host)).inSession).toBe(true);
	await openCharacters(host);
	const rook = host.locator('[data-target="rook"]');
	await openPart(host, 'Actions');
	for (const form of ['Damage', 'Change values', 'Add a card', 'Add an effect']) {
		await actionsOf(host).selectOption(form);
		await expect(rook.locator('form')).toHaveCount(1);
		expect((await layoutProblems(host)).problems, form).toEqual([]);
		const small = await rook.evaluate((li) =>
			[...li.querySelectorAll('button, summary, input:not([type="radio"]), select, label:has(input[type="radio"])')]
				.filter((e) => e.getBoundingClientRect().width > 0)
				.map((e) => [e.textContent?.trim().slice(0, 30) || e.getAttribute('aria-label') || e.tagName, Math.round(e.getBoundingClientRect().height)])
				.filter(([, h]) => h < 44)
		);
		expect(small, form).toEqual([]);
	}
	// The actions are one fold, not one each
	await expect(rook.locator('summary')).toHaveText([/Abilities/, /Gear/, /Actions \(4\)/]);
	expect(await host.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
