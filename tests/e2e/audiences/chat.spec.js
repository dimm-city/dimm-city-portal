import { test, expect } from '../helpers/fixtures.js';
import {
	createIn,
	createSession,
	diceButtonChanges,
	inApp,
	joinSession,
	recordDiceButtons,
	state,
	toasts,
	chooseEntry,
	openPanel
} from '../helpers/portal.js';
import { renderAreaSelector } from '../helpers/selectors.js';

const TEXT = "don't <b>x</b> & more";

const chatButton = (page) => page.getByRole('button', { name: /^Chat(, \d+ unread)?$/ });
const textbox = (page) => page.getByRole('textbox', { name: 'Message', exact: true });
const log = (page) => page.getByRole('log', { name: 'Chat messages' });
/** How much came in while the chat was closed, on its button in the bar. */
const unread = (page) => page.locator('.bar').getByRole('button', { name: /^Chat, \d+ unread$/ }).locator('.count');
/** What people said, as a page has it: without the hub's own lines of who joined. */
const said = (page) => inApp(page, ({ m, g }) => g(m.chatMessages).filter((x) => !x.note).map((x) => x.text));

async function openChat(page) {
	await chatButton(page).click();
	await expect(textbox(page)).toBeFocused();
}

async function say(page, text) {
	await textbox(page).fill(text);
	await textbox(page).press('Enter');
}

test('a message shows on every client exactly as typed, as text', { tag: '@smoke' }, async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openChat(host);
	await openChat(ari);

	await say(ari, TEXT);
	for (const page of [host, ari]) {
		// Under the line that Ari joined
		await expect(log(page).getByRole('listitem')).toHaveText([/^Ari joined the table\./, /^Ari\s/]);
		await expect(log(page).locator('p')).toHaveText([TEXT]);
		// Text, not markup: nothing was made out of the tags, and nothing was escaped twice.
		await expect(log(page).locator('b')).toHaveCount(0);
		expect(await said(page)).toEqual([TEXT]);
	}
	// Sending clears the box and the box keeps focus, whether Enter or the Send button was used.
	await expect(textbox(ari)).toHaveValue('');
	await expect(textbox(ari)).toBeFocused();
	await textbox(ari).fill('by button');
	await ari.getByRole('button', { name: 'Send', exact: true }).click();
	await expect(log(host).locator('p')).toHaveText([TEXT, 'by button']);
	await expect(textbox(ari)).toHaveValue('');
	await expect(textbox(ari)).toBeFocused();
});

test('a message the hub refuses stays in the box to send again', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await openChat(host);
	// A seat may send a burst of 10, then one every 2 seconds: send until the hub refuses one. Each is answered before the next:
	// it is in the log, or back in the box.
	let n = 0;
	for (; n < 20; n++) {
		await say(host, `line ${n}`);
		await expect.poll(async () => (await log(host).locator('p').count()) === n + 1 || (await textbox(host).inputValue()) !== '').toBe(true);
		if ((await textbox(host).inputValue()) !== '') break;
	}
	expect(n).toBeLessThan(20);
	await expect(textbox(host)).toHaveValue(`line ${n}`);
	// Why is said under the box, until the message is changed, and nowhere else
	await expect(textbox(host)).toHaveAccessibleDescription(/Too many requests/);
	expect(await toasts(host)).toEqual([]);
	await expect(log(host).locator('p')).not.toContainText([`line ${n}`]);
	await expect(log(host).locator('p')).toHaveCount(n);
});

test('a late joiner and a reloading player see what was said before', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openChat(host);
	await say(host, 'first');
	await say(host, TEXT);
	await expect(log(host).locator('p')).toHaveCount(2);

	const cy = await participant('cy');
	await joinSession(cy, app.url, id, 'Cy');
	await expect(unread(cy)).toHaveCount(0); // history is not news
	await openChat(cy);
	await expect(log(cy).locator('p')).toHaveText(['first', TEXT]);

	await ari.reload();
	await expect(ari.locator('.imageEditorContainer')).toBeVisible();
	await expect.poll(async () => (await state(ari)).inSession).toBe(true);
	await expect.poll(async () => (await said(ari)).length).toBe(2);
	await expect(unread(ari)).toHaveCount(0);
	await openChat(ari);
	await expect(log(ari).locator('p')).toHaveText(['first', TEXT]);
	// What was loaded is not news: only what arrives while the panel is closed is.
	await ari.getByRole('button', { name: 'Close chat' }).click();
	await expect(unread(ari)).toHaveCount(0);
});

test('a message that arrives while the panel is closed marks the button until it is opened', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect(unread(ari)).toHaveCount(0);

	await openChat(host);
	await say(host, 'hello');
	await expect(unread(ari)).toHaveCount(1);
	await expect(unread(host)).toHaveCount(0);
	await expect(unread(ari)).toHaveText('1');
	// Assistive technology is told too, and only while there is something unread.
	await expect(chatButton(ari)).toHaveAccessibleName('Chat, 1 unread');
	await expect(chatButton(host)).toHaveAccessibleName('Chat');

	await openChat(ari);
	await expect(unread(ari)).toHaveCount(0);
	await expect(chatButton(ari)).toHaveAccessibleName('Chat');
	await expect(log(ari).locator('p')).toHaveText(['hello']);
	// While the panel is open nothing is marked.
	await say(host, 'again');
	await expect(log(ari).locator('p')).toHaveText(['hello', 'again']);
	await expect(unread(ari)).toHaveCount(0);
});

test('messages sent while a player was disconnected mark the button when the seat is back', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openChat(host);
	await say(host, 'before');
	await expect.poll(async () => (await said(ari)).length).toBe(1);
	await expect(unread(ari)).toHaveCount(1);
	await openChat(ari);
	await ari.getByRole('button', { name: 'Close chat' }).click();
	await expect(unread(ari)).toHaveCount(0);

	// An engine that is still upgrading cannot be closed while offline; wait for it to be done.
	await expect.poll(() => inApp(ari, ({ m }) => m.socket.io.engine.transport.name)).toBe('websocket');
	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(async () => (await state(host)).players.find((p) => p.name === 'Ari')?.connected).toBe(false);
	await say(host, 'while you were away');
	await ari.context().setOffline(false);
	await expect(unread(ari)).toHaveCount(1, { timeout: 20_000 });
	await expect(chatButton(ari)).toHaveAccessibleName('Chat, 1 unread');
	await openChat(ari);
	await expect(log(ari).locator('p')).toHaveText(['before', 'while you were away']);
});

test('after a private message, what came while the seat was away is still counted as unread', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const ariId = await inApp(ari, ({ m, g }) => g(m.player).id);
	// The last message Ari has is a private one: its id is an opaque string, not a number.
	await inApp(host, ({ m }, to) => m.socket.emit('sendChat', { op: crypto.randomUUID(), text: 'just you', to: [to] }), ariId);
	await expect.poll(async () => (await said(ari)).length).toBe(1);
	await openChat(ari);
	await ari.getByRole('button', { name: 'Close chat' }).click();
	await expect(unread(ari)).toHaveCount(0);

	await expect.poll(() => inApp(ari, ({ m }) => m.socket.io.engine.transport.name)).toBe('websocket');
	await ari.context().setOffline(true);
	await inApp(ari, ({ m }) => m.socket.io.engine.close());
	await expect.poll(async () => (await state(host)).players.find((p) => p.name === 'Ari')?.connected).toBe(false);
	await openChat(host);
	await say(host, 'while you were away');
	await ari.context().setOffline(false);
	await expect(unread(ari)).toHaveCount(1, { timeout: 20_000 });
	await expect(chatButton(ari)).toHaveAccessibleName('Chat, 1 unread');
});

test('after the session ends, a new one in the same page has an empty chat that works', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openChat(host);
	await openChat(ari);
	await say(host, 'one');
	await expect(log(ari).locator('p')).toHaveText(['one']);

	await chooseEntry(host, 'Delete table');
	await expect(host.getByLabel('Table name')).toBeVisible();
	await expect(ari.getByLabel('Your name')).toBeVisible();
	expect(await inApp(host, ({ m, g }) => g(m.chatMessages))).toEqual([]);

	await createIn(host, 'Dana', 'Second Game');
	const second = (await state(host)).sessionId;
	expect(second).not.toBe(id);
	await chatButton(host).click();
	await expect(log(host)).toContainText('No messages or rolls yet.');
	await joinSession(ari, app.url, second, 'Ari');
	await openChat(ari);
	await say(ari, 'two');
	await expect(log(host).locator('p')).toHaveText(['two']);
	await expect(log(ari).locator('p')).toHaveText(['two']);
});

test('a message to one person reaches them and nobody else, says so on both sides, and is never sent to all when they have gone', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const [ari, bo] = [await participant('ari'), await participant('bo')];
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');
	for (const page of [host, ari, bo]) await openChat(page);
	const to = (page) => page.getByLabel('To', { exact: true });
	await expect(to(ari).locator('option')).toHaveText(['Everyone', 'Dana only', 'Bo only']);

	await to(host).selectOption({ label: 'Ari only' });
	await say(host, 'Your letter is a fake.');
	await expect(log(ari)).toContainText('to you only');
	await expect(log(host)).toContainText('to Ari only');
	await to(ari).selectOption({ label: 'Dana only' });
	await say(ari, 'I knew it.');
	await expect(log(host).locator('p')).toHaveText(['Your letter is a fake.', 'I knew it.']);
	// One for everyone, which comes after them: it is all that Bo has
	await to(host).selectOption({ label: 'Everyone' });
	await say(host, 'Roll for initiative.');
	await expect(log(bo).locator('p')).toHaveText(['Roll for initiative.']);
	expect(await said(bo)).toEqual(['Roll for initiative.']);

	await to(host).selectOption({ label: 'Bo only' });
	await textbox(host).fill('A word with you.');
	await openPanel(host, 'players');
	await host.getByRole('region', { name: 'Players' }).getByRole('button', { name: 'Bo', exact: true }).click();
	await host.getByRole('menuitem', { name: 'Remove' }).click();
	await expect(bo.getByText('The host removed you from the table.')).toBeVisible();
	await openChat(host);
	await expect(to(host).locator('option')).toHaveText(['Everyone', 'Ari only']);
	await textbox(host).press('Enter');
	await expect(host.getByText('They have left the table. Choose who this is for.')).toBeVisible();
	await expect(textbox(host)).toHaveValue('A word with you.');
	await expect(log(ari)).not.toContainText('A word with you.');
});

for (const role of ['host', 'player']) {
	for (const width of [1100, 375]) {
		test(`with the panel open at ${width} px, every button of the ${role}’s bar and the dice still work`, async ({
			participant,
			app
		}) => {
			const host = await participant('host', { manualConfirm: true });
			const id = await createSession(host, app.url, 'Dana', 'Friday Game');
			let page = host;
			if (role === 'player') {
				page = await participant('ari', { viewport: { width, height: 700 } });
				await joinSession(page, app.url, id, 'Ari');
			} else await host.setViewportSize({ width, height: 700 });
			await openChat(page);
			await say(page, 'hello');
			await expect(log(page).locator('p')).toHaveText(['hello']);

			// A trial click stops before pressing, after checking that nothing else is on top of the button.
			const buttons = page.locator('.bar button:enabled, [data-tab]').filter({ visible: true });
			const count = await buttons.count();
			expect(count).toBeGreaterThanOrEqual(4);
			for (let i = 0; i < count; i++) await buttons.nth(i).click({ trial: true });

			// The dice come out beside the panel, on a phone in its place, and can be rolled.
			await openPanel(page, 'dice');
			await recordDiceButtons(page);
			await page.getByRole('button', { name: '1d20', exact: true }).click();
			if (width < 600) {
				// On a phone the tray, which took the chat's place, makes way for the dice; the chat has the roll
				await expect(page.locator('.dice-tray')).toBeHidden();
				await openChat(page);
				await expect(log(page)).toContainText('rolled 1d20', { timeout: 45_000 });
			} else await expect.poll(async () => (await diceButtonChanges(page)).some((c) => c.disabled)).toBe(true);

			if (role === 'host') {
				// A dialog is over the panel.
				await chooseEntry(page, 'Delete table');
				await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
				await expect(page.getByRole('dialog')).toBeHidden();
			}
		});
	}
}

test('keyboard only: open the panel, type, send, close; the canvas shortcuts stay quiet', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const tool = () => inApp(host, ({ ed }) => ed.toolController.getPrimaryTools().map((t) => t.isEnabled()).join());
	// A control: with the canvas focused, a number key switches the tool, so the check below can fail.
	const first = await tool();
	await host.locator(renderAreaSelector).focus();
	await host.keyboard.press('4');
	await expect.poll(tool).not.toBe(first);
	await host.keyboard.press('3');
	await expect.poll(tool).toBe(first);

	await chatButton(host).focus();
	await host.keyboard.press('Enter');
	await expect(textbox(host)).toBeFocused();
	await host.keyboard.type('123 pen');
	await expect(textbox(host)).toHaveValue('123 pen');
	await host.keyboard.press('Enter');
	await expect(log(host).locator('p')).toHaveText(['123 pen']);
	await expect(textbox(host)).toHaveValue('');
	await expect(textbox(host)).toBeFocused();
	expect(await tool()).toBe(first);

	await host.keyboard.press('Escape');
	await expect(textbox(host)).toBeHidden();
	await expect(chatButton(host)).toBeFocused();
});

test('offline the box is disabled and says so; back online it works', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await openChat(host);
	await host.context().setOffline(true);
	// Playwright's offline mode does not close an open websocket; drop the transport as a network would.
	await inApp(host, ({ m }) => m.socket.io.engine.close());
	await expect(textbox(host)).toBeDisabled();
	// Said once, by the table's own notice
	await expect(host.getByText('You are offline. Reconnecting…')).toBeVisible();
	await expect(host.getByText(/offline/i)).toHaveCount(1);
	await host.context().setOffline(false);
	await expect(textbox(host)).toBeEnabled();
	await say(host, 'back');
	await expect(log(host).locator('p')).toHaveText(['back']);
});

test('in the light scheme the chat\'s time and its empty note have the muted colour, not the text colour', async ({
	participant,
	app
}) => {
	const host = await participant('host', { colorScheme: 'light' });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await chatButton(host).click();
	const colour = (selector) => host.locator(selector).first().evaluate((e) => getComputedStyle(e).color);
	// Light look (the core's paper): --dc-text-body is #1e1d1c, --dc-text-muted is #534940.
	await expect(log(host).locator('.empty')).toHaveText('No messages or rolls yet.');
	expect(await colour('.side-panel:visible .empty')).toBe('rgb(83, 73, 64)');
	await say(host, 'hello');
	await expect(log(host).locator('time')).toHaveCount(1);
	expect(await colour('.side-panel:visible time')).toBe('rgb(83, 73, 64)');
	expect(await colour('.side-panel:visible p')).toBe('rgb(30, 29, 28)');
});

test('in the dark scheme the muted text of the chat is the core neon muted text, #a0a0a0', async ({ participant, app }) => {
	const host = await participant('host', { colorScheme: 'dark' });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await chatButton(host).click();
	expect(await host.locator('.side-panel:visible .empty').evaluate((e) => getComputedStyle(e).color)).toBe('rgb(160, 160, 160)');
	await say(host, 'hello');
	await expect(log(host).locator('time')).toHaveCount(1);
	expect(await log(host).locator('time').evaluate((e) => getComputedStyle(e).color)).toBe('rgb(160, 160, 160)');
});

test('a message while the panel is closed is announced, as text, and only then', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const live = (page) => page.locator('.editor-container > [aria-live="polite"]');
	await expect(live(ari)).toHaveCount(1);
	await expect(live(ari)).toHaveText('');

	// It is not seen and takes no room: a one-pixel clipped box that is out of the layout.
	const shape = await live(ari).evaluate((e) => {
		const s = getComputedStyle(e);
		const r = e.getBoundingClientRect();
		return { position: s.position, clip: s.clipPath, width: r.width, height: r.height };
	});
	expect(shape).toEqual({ position: 'absolute', clip: 'inset(50%)', width: 1, height: 1 });

	await openChat(host);
	await say(host, 'hello');
	await expect(live(ari)).toHaveText('New chat message from Dana. 1 unread.');
	await expect(chatButton(ari)).toHaveAccessibleName('Chat, 1 unread');
	await say(host, 'again');
	await expect(live(ari)).toHaveText('New chat message from Dana. 2 unread.');
	await expect(chatButton(ari)).toHaveAccessibleName('Chat, 2 unread');

	// Opening the panel empties it, and a message while it is open adds nothing.
	await openChat(ari);
	await expect(live(ari)).toHaveText('');
	await say(host, 'third');
	await expect(log(ari).locator('p')).toHaveText(['hello', 'again', 'third']);
	await expect(live(ari)).toHaveText('');

	// The page's own message, sent while the panel is closed, is not announced.
	await ari.getByRole('button', { name: 'Close chat' }).click();
	const before = (await said(ari)).length;
	await inApp(ari, ({ m }) => m.sendChat('mine'));
	await expect.poll(async () => (await said(ari)).length).toBe(before + 1);
	await expect(live(ari)).toHaveText('');
});

test('the name in an announcement is text: markup in a name is not made into elements', async ({ participant, app }) => {
	const name = 'Cy<b>x</b>&amp;<img src=x onerror="window.__ran=1">';
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const cy = await participant('cy');
	await joinSession(cy, app.url, id, name);
	await openChat(cy);
	await say(cy, 'hi');
	const live = host.locator('.editor-container > [aria-live="polite"]');
	await expect(live).toHaveText(`New chat message from ${name}. 1 unread.`);
	await expect(live.locator('*')).toHaveCount(0);
	expect(await host.evaluate(() => window.__ran ?? null)).toBeNull();
});

test('on a phone the chat opened over an open Characters panel can be typed in and closed', async ({ participant, app }) => {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	const room = 'phone-chat';
	expect((await api.rooms.put(as, { room, name: 'Phone table', settings: { ruleset: 'dimm-city' } })).ok).toBe(true);
	const started = await api.sittings.start(as, { room, op: 'pc-start' });
	const fence = { room, sitting: started.sitting, generation: started.generation };
	let n = 0;
	const send = async (command, params) => {
		const answer = await command(as, { ...fence, op: `pc-${++n}`, ...params });
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		return answer;
	};
	const ana = await send(api.seats.put, { seat: 'ana', name: 'Ana' });
	const sheet = { type: 'dimm-city/citizen-file', revision: 1, files: [], data: { cards: [], gear: [] } };
	await send(api.targets.put, { target: 'rook', seat: 'ana', incarnation: ana.incarnation, basics: { name: 'Rook' }, values: { hp: 9, ap: 4, dreamCredits: 1 }, sheet });
	const invite = await send(api.seats.invite, { seat: 'ana' });
	const page = await participant('ana');
	await page.setViewportSize({ width: 375, height: 812 });
	await page.goto(`${app.url}/?mode=join&session=${room}#seat=ana&secret=${encodeURIComponent(invite.secret)}`);
	await expect.poll(async () => (await state(page)).inSession).toBe(true);

	await openPanel(page, 'characters');
	await openChat(page);
	// Nothing stands over the chat: the box takes a click and the text, and Close chat closes it.
	await textbox(page).click({ timeout: 5000 });
	await say(page, 'hello from a phone');
	await expect(log(page).locator('p')).toHaveText(['hello from a phone']);
	await page.getByRole('button', { name: 'Close chat' }).click({ timeout: 5000 });
	await expect(textbox(page)).toBeHidden();
	await expect(page.locator('.tab-bar').getByRole('button', { name: 'Characters' })).toBeVisible();
});

test('an address is a link, a message can be taken back, and its writer sees when it gets long', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openChat(host);
	await openChat(ari);
	await say(host, 'Read https://example.test/map?x=1, then (http://example.test/b).');
	const links = log(ari).getByRole('link');
	await expect(links).toHaveText(['https://example.test/map?x=1', 'http://example.test/b']);
	await expect(links.first()).toHaveAttribute('target', '_blank');
	await expect(links.first()).toHaveAttribute('rel', 'noopener noreferrer');
	await say(ari, 'javascript:alert(1)');
	await expect(log(ari).locator('p')).toHaveCount(2);
	await expect(links).toHaveCount(2);

	// Its writer or the host, for everyone; not what the hub noted, and a player not what others wrote
	await expect(log(ari).getByRole('button')).toHaveCount(1);
	await expect(log(host).getByRole('button')).toHaveCount(2);
	await log(ari).getByRole('button', { name: 'Delete message from Ari' }).click();
	for (const page of [host, ari]) await expect(log(page).locator('p')).toHaveCount(1);
	await log(host).getByRole('button', { name: 'Delete message from Dana' }).click();
	for (const page of [host, ari]) await expect(log(page).getByRole('listitem')).toHaveText([/^Ari joined the table\./]);

	// Nothing can be typed until the question has faded out
	await expect(ari.getByRole('dialog')).toBeHidden();
	await textbox(ari).fill('x'.repeat(399));
	await expect(textbox(ari)).not.toHaveAccessibleDescription(/left/);
	await textbox(ari).fill('x'.repeat(499));
	await expect(textbox(ari)).toHaveAccessibleDescription('1 character left.');
});

test('a roll someone else makes is news in the chat; one’s own is not', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await inApp(ari, ({ m }) => m.socket.emit('requestDiceRoll', { expression: '1d6' }));
	await expect(unread(host)).toHaveText('1', { timeout: 45_000 });
	await expect.poll(() => inApp(ari, ({ m, g }) => g(m.diceRolls).length), { timeout: 45_000 }).toBe(1);
	await expect(unread(ari)).toHaveCount(0);
});
