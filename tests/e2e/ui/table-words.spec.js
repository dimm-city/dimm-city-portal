import { test, expect } from '../helpers/fixtures.js';
import { barButton, chooseEntry, chooseTool, createSession, drawStroke, inScenes, joinIn, joinSession, placeToken, state, toasts } from '../helpers/portal.js';

// What the table says to the people at it: the words of the UX review's findings, in a table with no rule set.

test('the host is named the host, never by one game’s word', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await barButton(host, 'Players').click();
	const roster = host.getByRole('region', { name: 'Players' });
	await expect(roster.getByRole('listitem').first()).toHaveText(/^Dana \(host\)/);
	await expect(roster).not.toContainText('Dream Master');
});

test('the invite link is with the players, and on an empty table where the host starts', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(host.locator('.bar').getByRole('button', { name: /invite/i })).toHaveCount(0);
	const start = host.getByRole('button', { name: 'Invite players' });
	await expect(start).toHaveCount(1);
	await barButton(host, 'Players').click();
	await expect(host.getByRole('region', { name: 'Players' }).getByRole('button', { name: 'Invite players' })).toBeVisible();
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	// Once somebody is here it is in the panel alone, and a player has none
	await expect(start).toHaveCount(1);
	await barButton(ari, 'Players').click();
	await expect(ari.getByRole('button', { name: /invite/i })).toHaveCount(0);
});

test('invite says the link was copied, and the link is what was copied', async ({ participant, app }) => {
	const host = await participant('host', { permissions: ['clipboard-read', 'clipboard-write'] });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await host.getByRole('button', { name: 'Invite players' }).click();
	await expect.poll(async () => (await toasts(host)).at(-1)).toBe('Invite link copied.');
	expect(await host.evaluate(() => navigator.clipboard.readText())).toContain(`session=${id}`);
});

test('an empty scene says how to start, to the host alone, and makes way for whoever draws', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const empty = host.getByText('Nothing is on this scene yet.');
	await expect(empty).toBeVisible();
	await expect(host.getByRole('button', { name: 'Add a map' })).toBeVisible();
	await expect(host.getByRole('button', { name: 'Open a scene file' })).toBeVisible();
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect(ari.getByRole('button', { name: 'Add a map' })).toHaveCount(0);

	// With the pen in hand the board is clear: a stroke starts where the button was
	const at = await host.getByRole('button', { name: 'Add a map' }).boundingBox();
	await chooseTool(host, 'Pen');
	await expect(empty).toHaveCount(0);
	await chooseTool(host, 'Select');
	await expect(empty).toBeVisible();
	await drawStroke(host, [[at.x + 20, at.y + at.height / 2], [at.x + 120, at.y - 60]]);
	await chooseTool(host, 'Select');
	await expect(empty).toHaveCount(0);
	await expect(host.getByRole('button', { name: 'Add a map' })).toHaveCount(0);
});

test('an invite link opens a form that asks only for the name: no table id, rule set or switch to opening a table', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await ari.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(ari.getByRole('heading', { name: 'Join a table' })).toBeVisible();
	// The hub names the table before the person joins it.
	await expect(ari.locator('.invited')).toHaveText('Friday Game');
	await expect(ari.getByLabel('Your name')).toBeVisible();
	await expect(ari.getByLabel('Table ID')).toHaveCount(0);
	await expect(ari.getByLabel('Rule set')).toHaveCount(0);
	await expect(ari.getByRole('button', { name: 'Create a table' })).toHaveCount(0);
	await ari.getByLabel('Your name').fill('Ari');
	await ari.getByRole('button', { name: 'Join table' }).click();
	await expect.poll(async () => (await state(ari)).sessionId).toBe(id);
});

test('a field left empty is told at the field, not in a toast that follows the person to the table', async ({ participant, app }) => {
	const page = await participant('host');
	await page.goto(app.url);
	await page.getByRole('button', { name: 'Create table' }).click();
	const name = page.getByLabel('Your name');
	await expect(name).toHaveAccessibleDescription(/Enter your name\./);
	await expect(name).toBeFocused();
	await expect(page.getByLabel('Table name')).toHaveAccessibleDescription(/Enter a name for the table\./);
	expect(await toasts(page)).toEqual([]);

	await name.fill('Dana');
	await expect(name).not.toHaveAccessibleDescription(/Enter your name/);
	await page.getByLabel('Table name').fill('Friday Game');
	await page.getByRole('button', { name: 'Create table' }).click();
	await expect.poll(async () => (await state(page)).inSession).toBe(true);
	expect(await toasts(page)).toEqual([]);
});

test('a name field says its limit once it is reached, and not before', async ({ participant, app }) => {
	const page = await participant('host');
	await page.goto(app.url);
	for (const label of ['Your name', 'Table name']) {
		const field = page.getByLabel(label);
		await field.fill('a'.repeat(59));
		await expect(field).toHaveAccessibleDescription('');
		await field.press('End');
		await field.pressSequentially('ab');
		await expect(field).toHaveValue('a'.repeat(60));
		await expect(field).toHaveAccessibleDescription('60 characters is the limit.');
	}
});

test('a stroke drawn across a toast lands on the board: the toast\'s words take no press, its buttons do', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await placeToken(ari);
	await chooseEntry(ari, 'Leave table');
	// A toast with an action stays until it is answered: no race with its timer
	const toast = host.locator('.dcg-toast', { hasText: 'Ari left the table.' });
	await expect(toast).toBeVisible();
	const box = await toast.locator('.dcg-toast__text').boundingBox();
	const y = box.y + box.height / 2;
	await drawStroke(host, [[box.x + 2, y], [box.x + box.width / 2, y + 4], [box.x + box.width - 2, y]]);
	// Its buttons still answer
	await toast.getByRole('button', { name: 'Dismiss' }).click();
	await expect(toast).toHaveCount(0);
});

test('a player can see who is at the table', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await barButton(ari, 'Players').click();
	await expect(ari.getByRole('region', { name: 'Players' }).getByRole('listitem')).toHaveText([/^Dana \(host\)/, /^Ari/]);
});

test('everyone already at the table is told when someone joins', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect.poll(async () => await toasts(host)).toContain('Ari joined.');
	const bo = await participant('bo');
	await joinSession(bo, app.url, id, 'Bo');
	for (const page of [host, ari]) await expect.poll(async () => await toasts(page)).toContain('Bo joined.');
	expect(await toasts(bo)).not.toContain('Bo joined.');
	expect(await toasts(bo)).not.toContain('Ari joined.');
});

test('a tool’s options and a panel stand on a solid surface, so their words are read over a map', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await chooseTool(host, 'Fog of war');
	await barButton(host, 'Chat').click();
	for (const surface of [host.getByRole('group', { name: 'Fog of war' }), host.getByRole('region', { name: 'Chat', exact: true })]) {
		const background = await surface.evaluate((m) => getComputedStyle(m).backgroundColor);
		// rgba(r, g, b, a), or color(srgb r g b / a)
		const alpha = background.includes('/') ? Number(background.split('/')[1].replace(')', '')) : background.startsWith('rgba') ? Number(background.match(/[\d.]+/g)[3]) : 1;
		expect(alpha, background).toBeGreaterThanOrEqual(0.97);
	}
});

test('a player whose whole board the host covered is told the map is hidden, until fog is undone', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const hidden = ari.getByRole('status').filter({ hasText: 'The host has hidden the map.' });
	await expect(hidden).toHaveCount(0);
	await chooseTool(host, 'Fog of war');
	await host.getByRole('button', { name: 'Cover all' }).click();
	await expect(hidden).toBeVisible();
	await expect(host.getByRole('status').filter({ hasText: 'The host has hidden the map.' })).toHaveCount(0);
	await host.getByRole('button', { name: 'Undo fog' }).click();
	await expect(hidden).toHaveCount(0);
});

test('a player who leaves is told which table they left', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await chooseEntry(ari, 'Leave table');
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	await expect(ari.getByRole('status').filter({ hasText: 'You left Friday Game.' })).toBeVisible();
});

test('the table is a page a screen reader can find: a main landmark with the table’s name as its heading', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(host.getByRole('main').getByRole('heading', { level: 1, name: 'Friday Game' })).toHaveCount(1);
	// The tab is named by the table too (Polish 7)
	await expect(host).toHaveTitle('Friday Game · Dimm City Portal');
});

test('the chat log is a list in a log the keyboard can reach, and its Close and Send are 44 px targets', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await barButton(host, 'Chat').click();
	const log = host.getByRole('log', { name: 'Chat messages' });
	await expect(log.getByRole('list').getByRole('listitem')).toHaveCount(1);
	expect(await log.getAttribute('tabindex')).toBe('0');
	for (const name of ['Close chat', 'Send']) {
		const box = await host.getByRole('button', { name, exact: true }).boundingBox();
		expect(box.width, name).toBeGreaterThanOrEqual(44);
		expect(box.height, name).toBeGreaterThanOrEqual(44);
	}
});

test('the front page’s links are 44 px targets', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	for (const link of await page.locator('footer a').all()) {
		const box = await link.boundingBox();
		expect(box.width).toBeGreaterThanOrEqual(44);
		expect(box.height).toBeGreaterThanOrEqual(44);
	}
});

test('the rule set field stands in the form, as wide as the fields beside it, and is there only for a new table', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	const select = page.getByLabel('Rule set');
	await expect(select).toBeVisible();
	const field = await select.boundingBox();
	const name = await page.getByLabel('Your name').boundingBox();
	expect([field.x, field.width]).toEqual([name.x, name.width]);
	await page.getByRole('button', { name: 'Join a table' }).click();
	await expect(select).toHaveCount(0);
});

test('a file that is not a saved scene is refused in words that name no game', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), inScenes(host, 'Open a scene file')]);
	await chooser.setFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
	await expect.poll(async () => (await toasts(host)).join('\n')).toContain('That file is not a saved scene.');
});

test('an error toast does not follow the person off the screen it was shown on', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), inScenes(host, 'Open a scene file')]);
	await chooser.setFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
	const error = host.locator('.dcg-toast--error', { hasText: 'That file is not a saved scene.' });
	await expect(error).toBeVisible();
	await chooseEntry(host, 'End session');
	await expect(host.getByLabel('Table name')).toBeVisible();
	// Gone from the queue at once, not timed out (an error stays 10 s)
	const queued = await host.evaluate(async () => (await import(/* @vite-ignore */ '/src/lib/components/toast.js')).toasts.items.map((t) => t.message));
	expect(queued).not.toContain('That file is not a saved scene.');
	await expect(error).toHaveCount(0);
});

test('the end of a table is said once, on the form, and the table’s dice are not left over the form', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect(host.locator('.dice-container')).toHaveCount(1);
	await chooseEntry(host, 'End session');
	for (const [page, words] of [
		[host, 'The session has ended.'],
		[ari, 'The host ended the session.']
	]) {
		await expect.poll(async () => (await state(page)).inSession).toBe(false);
		await expect(page.getByRole('status').filter({ hasText: words })).toBeVisible();
		expect(await toasts(page)).not.toContain(words);
		await expect(page.locator('.dice-container')).toBeHidden();
	}
});

test('a seat opened in a second tab is not taken silently: the first tab is told', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const told = 'This seat is open in another tab too.';
	expect(await toasts(ari)).not.toContain(told);
	const second = await ari.context().newPage();
	await second.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(second)).inSession).toBe(true);
	await expect.poll(async () => await toasts(ari)).toContain(told);
	expect(await toasts(host)).not.toContain(told);
});

test('the about page says what the Portal is, in a main landmark and a title of its own; an unknown address says so', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(`${app.url}/about`);
	await expect(page).toHaveTitle('About · Dimm City Portal');
	await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(/Dimm City Portal/);
	await expect(page.getByRole('main')).toContainText('for any tabletop roleplaying game');
	await expect(page.getByText(/innovative|seamless|Check out the demo/i)).toHaveCount(0);

	await page.goto(`${app.url}/no-such-page`);
	await expect(page).toHaveTitle('Page not found · Dimm City Portal');
	await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
	await page.getByRole('link', { name: 'Home' }).click();
	await expect(page.getByLabel('Your name')).toBeVisible();
});

test('every page stands on one column: its way home, its title and what is under it start on one edge', async ({ participant, app }) => {
	const page = await participant('visitor', { viewport: { width: 1440, height: 900 } });
	/** Where the words start, not the box round them. */
	const start = (locator) =>
		locator.evaluate((e) => {
			const range = document.createRange();
			range.selectNodeContents(e);
			return range.getBoundingClientRect().x;
		});
	const columns = new Set();
	for (const path of ['/about', '/account', '/settings', '/admin', '/tables/none', '/no-such-page']) {
		await page.goto(app.url + path);
		const title = page.getByRole('main').getByRole('heading', { level: 1 });
		await expect(title).toBeVisible();
		const home = page.getByRole('link', { name: 'Home', exact: true }).first();
		const target = await home.boundingBox();
		expect(target.width, path).toBeGreaterThanOrEqual(44);
		expect(target.height, path).toBeGreaterThanOrEqual(44);
		const column = await page.getByRole('main').boundingBox();
		columns.add(`${column.x} ${column.width}`);
		// The brush face's letters lean and the arrow has room round it in its box: their ink is on the edge, their box a little before it
		for (const [what, x] of [['title', await start(title)], ['home', await start(home)]]) expect(Math.abs(x - column.x), `${path}: ${what}`).toBeLessThanOrEqual(6);
	}
	expect([...columns]).toHaveLength(1);
	await page.getByRole('link', { name: 'Home', exact: true }).first().click();
	await expect(page).toHaveURL(app.url + '/');
	await expect(page.getByLabel('Your name')).toBeVisible();
	const form = await page.locator('.session-form-container').boundingBox();
	expect(`${form.x} ${form.width}`).toBe([...columns][0]);
	await expect(page.getByRole('navigation', { name: 'Portal' })).toHaveCount(0);
});

test('a link in a sentence is underlined; one that stands alone is underlined under the pointer; both have one colour', async ({ participant, app }) => {
	const page = await participant('visitor');
	const line = (link) => link.evaluate((a) => getComputedStyle(a).textDecorationLine);
	const colour = (link) => link.evaluate((a) => getComputedStyle(a).color);
	await page.goto(`${app.url}/about`);
	const inWords = page.getByRole('main').getByRole('link', { name: 'GitHub', exact: true });
	const alone = page.getByRole('link', { name: 'Home', exact: true });
	expect(await line(inWords)).toBe('underline');
	expect(await line(alone)).toBe('none');
	expect(await colour(alone)).toBe(await colour(inWords));
	await alone.hover();
	expect(await line(alone)).toBe('underline');
	await page.goto(app.url);
	for (const link of await page.locator('footer a').all()) expect(await line(link)).toBe('none');
});

test('the session form says Create for making a table, in sentence case', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	await expect(page.getByRole('heading', { name: 'Create a table', exact: true })).toBeVisible();
	await expect(page.getByLabel('Your name', { exact: true })).toBeVisible();
	await expect(page.getByLabel('Table name', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Create table' })).toBeVisible();
	await page.getByRole('button', { name: 'Join a table', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Join a table', exact: true })).toBeVisible();
	await expect(page.getByLabel('Table ID', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Join a table', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('button', { name: 'Create a table', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('the footer’s links say where they go in words, each the same size, on one line', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	const links = page.locator('footer a');
	await expect(links).toHaveText(['About', 'Source code', 'Dimm City']);
	const boxes = await links.evaluateAll((all) => all.map((a) => [a.getBoundingClientRect().top, getComputedStyle(a).fontSize]));
	expect(new Set(boxes.map(([top]) => Math.round(top))).size).toBe(1);
	expect(new Set(boxes.map(([, size]) => size)).size).toBe(1);
});

test('a name someone at the table already has is refused at the name field, and another name joins', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Morgan', 'Friday Game');
	const twin = await participant('twin');
	await twin.goto(`${app.url}/?mode=join&session=${id}`);
	const name = twin.getByLabel('Your name');
	await name.fill(' morgan ');
	await twin.getByRole('button', { name: 'Join table' }).click();
	await expect(twin.getByRole('alert').filter({ hasText: 'Someone at this table already has that name. Choose another.' })).toBeVisible();
	await expect(name).toHaveAttribute('aria-invalid', 'true');
	await expect(name).toBeFocused();
	// The invite form stays the invite form: no Table ID field.
	await expect(twin.getByLabel('Table ID')).toHaveCount(0);
	await joinIn(twin, 'Morgan 2');
	expect((await state(twin)).sessionId).toBe(id);
});

test('the host removes a player from the Players panel, after a yes, and the player is told why on the form', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	// A player has no Remove
	await barButton(ari, 'Players').click();
	await expect(ari.getByRole('region', { name: 'Players' }).getByRole('button', { name: /^Remove/ })).toHaveCount(0);
	await barButton(host, 'Players').click();
	const roster = host.getByRole('region', { name: 'Players' });
	await expect(roster.getByRole('button', { name: /^Remove/ })).toHaveCount(1); // none for the host's own line
	await roster.getByRole('button', { name: 'Remove Ari' }).click();
	const asked = roster.getByRole('group', { name: 'Remove Ari?' });
	await expect(asked).toHaveAccessibleDescription('They can come back with the invite link unless you lock the table.');
	await asked.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/]);
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	await expect(ari.getByText('The host removed you from the table.')).toBeVisible();
	await expect(ari.getByText(/no longer valid/)).toHaveCount(0);
});

test('after a Remove the keyboard goes to the next row\'s Remove, else the panel', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	for (const name of ['Ari', 'Bo']) await joinSession(await participant(name.toLowerCase()), app.url, id, name);
	await barButton(host, 'Players').click();
	const roster = host.getByRole('region', { name: 'Players' });
	const yes = roster.getByRole('group', { name: /^Remove/ }).getByRole('button', { name: 'Remove', exact: true });
	await roster.getByRole('button', { name: 'Remove Ari' }).click();
	await yes.click();
	await expect(roster.getByText('Ari')).toHaveCount(0);
	await expect(roster.getByRole('button', { name: 'Remove Bo' })).toBeFocused();
	await host.keyboard.press('Enter');
	await yes.press('Enter');
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/]);
	await expect(roster).toBeFocused();
});

test('ending a browser table says it is deleted and offers Save and end, which downloads the scene and then ends (M29)', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await chooseEntry(host, 'End session');
	const dialog = host.locator('dialog[open]');
	await expect(dialog).toContainText('Play stops for everyone, and the table is deleted. You can save the scene first.');
	await expect(dialog.getByRole('button')).toContainText(['Save and end']);
	await expect(dialog.getByRole('button', { name: 'End session', exact: true })).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
	const download = host.waitForEvent('download');
	await dialog.getByRole('button', { name: 'Save and end' }).click();
	expect((await download).suggestedFilename()).toBe('Scene-1.dcscene.json');
	await expect.poll(async () => (await state(host)).inSession).toBe(false);
	await expect(host.getByRole('status').filter({ hasText: 'The session has ended.' })).toBeVisible();
});
