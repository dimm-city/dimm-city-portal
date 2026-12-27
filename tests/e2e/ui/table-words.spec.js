import { test, expect } from '../helpers/fixtures.js';
import { createSession, drawStroke, joinIn, joinSession, placeToken, state, toasts, chooseEntry, sessionEntry } from '../helpers/portal.js';

// What the table says to the people at it: the words of the UX review's findings, in a table with no rule set.

test('the host is named the host, never by one game’s word', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');

	await chooseEntry(host, 'Players');
	const roster = host.getByRole('dialog', { name: 'Players' });
	await expect(roster.getByRole('listitem').first()).toHaveText(/^Dana \(host\)/);
	await expect(roster).not.toContainText('Dream Master');
});

test('the host’s toolbar has one way to the invite link: no settings button that opens only the link', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(sessionEntry(host, 'Invite')).toHaveCount(1);
	await expect(host.getByRole('button', { name: /^settings$/i })).toHaveCount(0);
});

test('invite says the link was copied, and the link is what was copied', async ({ participant, app }) => {
	const host = await participant('host', { permissions: ['clipboard-read', 'clipboard-write'] });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await chooseEntry(host, 'Invite');
	await expect.poll(async () => (await toasts(host)).at(-1)).toBe('Invite link copied.');
	expect(await host.evaluate(() => navigator.clipboard.readText())).toContain(`session=${id}`);
});

test('an empty table tells the host its name and the first step, until a player joins', async ({ participant, app }) => {
	const host = await participant('host', { permissions: ['clipboard-read', 'clipboard-write'] });
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	await expect(host.getByText('Friday Game: no one else is here yet.')).toBeVisible();
	await host.getByRole('button', { name: 'Copy invite link' }).click();
	await expect.poll(async () => (await toasts(host)).at(-1)).toBe('Invite link copied.');

	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await expect(host.getByText('Friday Game: no one else is here yet.')).toHaveCount(0);
	await expect(ari.getByText('no one else is here yet', { exact: false })).toHaveCount(0);
});

test('an invite link opens a form that asks only for the name: no table id, rule set or switch to opening a table', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await ari.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(ari.getByText('You are invited to this table.')).toBeVisible();
	// The hub names the table before the person joins it.
	await expect(ari.getByRole('heading', { name: 'Join Friday Game' })).toBeVisible();
	await expect(ari.getByLabel('Your name')).toBeVisible();
	await expect(ari.getByLabel('Table ID')).toHaveCount(0);
	await expect(ari.getByLabel('Rule set for a new table')).toHaveCount(0);
	await expect(ari.getByRole('button', { name: 'create a table' })).toHaveCount(0);
	await ari.getByLabel('Your name').fill('Ari');
	await ari.getByRole('button', { name: 'Join', exact: true }).click();
	await expect.poll(async () => (await state(ari)).sessionId).toBe(id);
});

test('a field left empty is told at the field, not in a toast that follows the person to the table', async ({ participant, app }) => {
	const page = await participant('host');
	await page.goto(app.url);
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	const name = page.getByLabel('Your name');
	await expect(name).toHaveAccessibleDescription(/Enter your name\./);
	await expect(name).toBeFocused();
	await expect(page.getByLabel('Table name')).toHaveAccessibleDescription(/Enter a name for the table\./);
	expect(await toasts(page)).toEqual([]);

	await name.fill('Dana');
	await expect(name).not.toHaveAccessibleDescription(/Enter your name/);
	await page.getByLabel('Table name').fill('Friday Game');
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await expect.poll(async () => (await state(page)).inSession).toBe(true);
	expect(await toasts(page)).toEqual([]);
});

test('the name fields say their limit', async ({ participant, app }) => {
	const page = await participant('host');
	await page.goto(app.url);
	await expect(page.getByLabel('Your name')).toHaveAccessibleDescription('Up to 60 characters.');
	await expect(page.getByLabel('Table name')).toHaveAccessibleDescription('Up to 60 characters.');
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
	await chooseEntry(ari, 'Players');
	await expect(ari.getByRole('dialog', { name: 'Players' }).getByRole('listitem')).toHaveText([/^Dana \(host\)/, /^Ari/]);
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

test('a tool menu stands on a solid surface, so its words are read over a map', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await host.locator('.toolbar-internalWidgetId--FogMenu .toolbar-button').click();
	const menu = host.locator('.toolbar-edgemenu', { has: host.locator('.fog-menu') });
	await expect(menu).toBeVisible();
	const background = await menu.evaluate((m) => getComputedStyle(m).backgroundColor);
	// rgba(r, g, b, a), or color(srgb r g b / a)
	const alpha = background.includes('/') ? Number(background.split('/')[1].replace(')', '')) : background.startsWith('rgba') ? Number(background.match(/[\d.]+/g)[3]) : 1;
	// The kit's raised surface (its paper look is 97% opaque)
	expect(alpha, background).toBeGreaterThanOrEqual(0.97);
});

test('Escape closes the Select menu, as it closes the others', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const button = host.locator('.toolbar-button.has-dropdown').filter({ hasText: 'Select' });
	const menu = host.locator('.toolbar-edgemenu');
	// A tool's first press chooses it (js-draw), the next opens its menu
	await button.click();
	await expect(host.locator('.toolbar-internalWidgetId--selection-tool-widget')).toHaveClass(/\bselected\b/);
	await expect(menu).toBeHidden();
	await button.click();
	await expect(menu).toBeVisible();
	await expect(host.locator('.toolbar-edgemenu > button.drag-elem')).toBeFocused();
	await host.keyboard.press('Escape');
	await expect(menu).toBeHidden();
});

test('with a tool menu open, one press on another tool chooses that tool and closes the menu', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const select = host.locator('.toolbar-internalWidgetId--selection-tool-widget');
	const eraser = host.locator('.toolbar-internalWidgetId--eraser-tool-widget');
	await select.locator('.toolbar-button').click();
	await select.locator('.toolbar-button').click();
	await expect(host.locator('.toolbar-edgemenu')).toBeVisible();
	await eraser.locator('.toolbar-button').click({ timeout: 5000 });
	await expect(eraser).toHaveClass(/\bselected\b/);
	await expect(select).not.toHaveClass(/\bselected\b/);
	await expect(host.locator('.toolbar-edgemenu')).toBeHidden();
});

test('a player whose whole board the host covered is told the map is hidden, until fog is undone', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	const hidden = ari.getByRole('status').filter({ hasText: 'The host has hidden the map.' });
	await expect(hidden).toHaveCount(0);
	const fogButton = host.locator('.toolbar-internalWidgetId--FogMenu .toolbar-button');
	await fogButton.click();
	await host.getByRole('button', { name: 'Cover all' }).click();
	await expect(hidden).toBeVisible();
	await expect(host.getByRole('status').filter({ hasText: 'The host has hidden the map.' })).toHaveCount(0);
	await expect(host.locator('.fog-menu')).toBeHidden();
	await fogButton.click();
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
	await host.getByRole('button', { name: /^Chat(, \d+ unread)?$/ }).click();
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

test('a toolbar button’s name shows at once on hover and on keyboard focus, in sentence case', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const fit = host.getByRole('button', { name: 'Fit to window', exact: true });
	const label = fit.locator('label');
	await fit.hover();
	await expect(label).toHaveText('Fit to window');
	expect(await label.evaluate((l) => [getComputedStyle(l).opacity, getComputedStyle(l).animationName])).toEqual(['1', 'none']);
	await host.mouse.move(5, 400);
	await fit.focus();
	await host.keyboard.press('Shift+Tab');
	await host.keyboard.press('Tab');
	await expect(fit).toBeFocused();
	expect(await label.evaluate((l) => getComputedStyle(l).opacity)).toBe('1');
});

test('the rule set field is as wide as the card under it', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	const select = page.getByLabel('Rule set for a new table');
	await expect(select).toBeVisible();
	const field = await select.boundingBox();
	const card = await page.locator('.session-form-container').boundingBox();
	expect(Math.abs(field.x - card.x)).toBeLessThanOrEqual(1);
	expect(Math.abs(field.x + field.width - (card.x + card.width))).toBeLessThanOrEqual(1);
});

test('the image menu’s button says it places the picture on the board', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const image = host.getByRole('button', { name: 'Image', exact: true });
	await image.click();
	if (!(await host.locator('.toolbar-edgemenu').isVisible())) await image.click();
	// A 1x1 PNG: the button shows once a picture is chosen
	const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
	await host.locator('.toolbar-edgemenu input[type="file"]').setInputFiles({ name: 'map.png', mimeType: 'image/png', buffer: png });
	await expect(host.locator('.toolbar-edgemenu').getByRole('button', { name: 'Place on the board' })).toBeVisible();
	await expect(host.locator('.toolbar-edgemenu').getByRole('button', { name: 'Submit' })).toHaveCount(0);
});

test('a file that is not a saved scene is refused in words that name no game', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), chooseEntry(host, 'Load scene')]);
	await chooser.setFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
	await expect.poll(async () => (await toasts(host)).join('\n')).toContain('That file is not a scene saved by Save scene.');
});

test('an error toast does not follow the person off the screen it was shown on', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const [chooser] = await Promise.all([host.waitForEvent('filechooser'), chooseEntry(host, 'Load scene')]);
	await chooser.setFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
	const error = host.locator('.dcg-toast--error', { hasText: 'That file is not a scene saved by Save scene.' });
	await expect(error).toBeVisible();
	await chooseEntry(host, 'End session');
	await expect(host.getByLabel('Table name')).toBeVisible();
	// Gone from the queue at once, not timed out (an error stays 10 s)
	const queued = await host.evaluate(async () => (await import(/* @vite-ignore */ '/src/lib/components/toast.js')).toasts.items.map((t) => t.message));
	expect(queued).not.toContain('That file is not a scene saved by Save scene.');
	await expect(error).toHaveCount(0);
});

test('the page menu says nothing untrue of the table: no Grid box left unticked under a drawn grid, no drawing library’s credits', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const page = host.getByRole('button', { name: 'Page', exact: true });
	await page.click();
	const menu = host.locator('.toolbar-edgemenu');
	if (!(await menu.isVisible())) await page.click();
	await expect(menu.getByLabel('Background color')).toBeVisible();
	await expect(menu.getByLabel('Auto-resize')).toBeVisible();
	await expect(menu.getByLabel('Grid', { exact: true })).toHaveCount(0);
	await expect(menu.getByRole('button', { name: 'About' })).toHaveCount(0);
});

test('the Select menu’s actions say what they do in words, without a hover', async ({ participant, app }) => {
	const host = await participant('host');
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const button = host.locator('.toolbar-button.has-dropdown').filter({ hasText: 'Select' });
	const menu = host.locator('.toolbar-edgemenu');
	await button.click();
	if (!(await menu.isVisible())) await button.click();
	for (const name of ['Delete selection', 'Duplicate selection', 'Resize image to selection']) {
		const label = menu.locator('.toolbar-button-grid button label', { hasText: name });
		await expect(label).toBeVisible();
		await expect.poll(() => label.evaluate((l) => getComputedStyle(l).opacity), name).toBe('1');
	}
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
	await page.getByRole('link', { name: 'Go to the front page' }).click();
	await expect(page.getByLabel('Your name')).toBeVisible();
});

test('every page but the front page has its title in the middle, one width of column, and a way home', async ({ participant, app }) => {
	const page = await participant('visitor', { viewport: { width: 1440, height: 900 } });
	const widths = [];
	for (const path of ['/about', '/account', '/settings', '/admin', '/tables/none']) {
		await page.goto(app.url + path);
		const title = page.getByRole('main').getByRole('heading', { level: 1 });
		await expect(title).toBeVisible();
		const text = await title.evaluate((h) => {
			const range = document.createRange();
			range.selectNodeContents(h);
			const r = range.getBoundingClientRect();
			return r.x + r.width / 2;
		});
		expect(Math.abs(text - 720), path).toBeLessThanOrEqual(2);
		widths.push((await page.getByRole('main').boundingBox()).width);
		const home = await page.getByRole('link', { name: 'Portal', exact: true }).boundingBox();
		expect(home.width, path).toBeGreaterThanOrEqual(44);
		expect(home.height, path).toBeGreaterThanOrEqual(44);
	}
	expect(new Set(widths).size, String(widths)).toBe(1);
	await page.getByRole('link', { name: 'Portal', exact: true }).click();
	await expect(page).toHaveURL(app.url + '/');
	await expect(page.getByLabel('Your name')).toBeVisible();
	await expect(page.getByRole('navigation', { name: 'Portal' })).toHaveCount(0);
});

test('a link in running text has the library\'s link look, underlined, on every page that has one', async ({ participant, app }) => {
	const page = await participant('visitor');
	const look = (link) => link.evaluate((a) => [getComputedStyle(a).textDecorationLine, getComputedStyle(a).color]);
	const linkColour = () => page.evaluate(() => {
		const probe = document.createElement('span');
		probe.style.color = 'var(--dc-link)';
		document.querySelector('.portal-container').append(probe);
		const colour = getComputedStyle(probe).color;
		probe.remove();
		return colour;
	});
	await page.goto(`${app.url}/about`);
	expect(await look(page.getByRole('link', { name: 'Portal', exact: true }))).toEqual(['underline', await linkColour()]);
	expect(await look(page.getByRole('main').getByRole('link', { name: 'GitHub', exact: true }))).toEqual(['underline', await linkColour()]);
	await page.goto(`${app.url}/no-such-page`);
	expect(await look(page.getByRole('link', { name: 'Go to the front page' }))).toEqual(['underline', await linkColour()]);
});

test('the session form says Create for making a table, in sentence case', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	await expect(page.getByRole('heading', { name: 'Create a table', exact: true })).toBeVisible();
	await expect(page.getByLabel('Your name', { exact: true })).toBeVisible();
	await expect(page.getByLabel('Table name', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
	await page.getByRole('button', { name: 'join a table', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Join a table', exact: true })).toBeVisible();
	await expect(page.getByLabel('Table ID', { exact: true })).toBeVisible();
	await expect(page.getByRole('button', { name: 'create a table', exact: true })).toBeVisible();
});

test('the footer’s links say where they go in words, each the same size, on one line', async ({ participant, app }) => {
	const page = await participant('visitor');
	await page.goto(app.url);
	const links = page.locator('footer a');
	await expect(links).toHaveText(['Source code', 'About', 'Dimm City']);
	const boxes = await links.evaluateAll((all) => all.map((a) => [a.getBoundingClientRect().top, getComputedStyle(a).fontSize]));
	expect(new Set(boxes.map(([top]) => Math.round(top))).size).toBe(1);
	expect(new Set(boxes.map(([, size]) => size)).size).toBe(1);
});

test('the line above the front page’s title is the library\'s lead role, larger than the body text', async ({ participant, app }) => {
	const page = await participant('visitor', { viewport: { width: 375, height: 812 } });
	await page.goto(app.url);
	await expect(page.locator('h1 > small')).toHaveText(/Welcome to the/i);
	const [line, lead, body] = await page.evaluate(() => {
		const probe = document.createElement('p');
		probe.style.font = 'var(--dc-type-lead)';
		document.body.append(probe);
		const font = (el) => { const cs = getComputedStyle(el); return [parseFloat(cs.fontSize), cs.fontFamily, cs.fontWeight, cs.lineHeight]; };
		const answer = [font(document.querySelector('h1 > small')), font(probe), font(document.body)];
		probe.remove();
		return answer;
	});
	expect(line).toEqual(lead);
	expect(line[0]).toBeGreaterThan(body[0]);
});

test('the text tool’s icon, drawn in the text’s colour, has the pens’ outline in the toolbar’s text colour, so it shows on a dark toolbar', async ({ participant, app }) => {
	const host = await participant('host', { colorScheme: 'dark' });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	const filterOf = (widget) => host.locator(`.toolbar-internalWidgetId--${widget} > .toolbar-button > svg.toolbar-icon`).first().evaluate((i) => getComputedStyle(i).filter);
	const pen = await filterOf('pen');
	expect(pen).toContain('drop-shadow');
	expect(await filterOf('text-tool-widget')).toBe(pen);
});

test('a name someone at the table already has is refused at the name field, and another name joins', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Morgan', 'Friday Game');
	const twin = await participant('twin');
	await twin.goto(`${app.url}/?mode=join&session=${id}`);
	const name = twin.getByLabel('Your name');
	await name.fill(' morgan ');
	await twin.getByRole('button', { name: 'Join', exact: true }).click();
	await expect(twin.getByRole('alert').filter({ hasText: 'Someone at this table already has that name. Choose another.' })).toBeVisible();
	await expect(name).toHaveAttribute('aria-invalid', 'true');
	await expect(name).toBeFocused();
	// The invite form stays the invite form: no Table ID field.
	await expect(twin.getByLabel('Table ID')).toHaveCount(0);
	await joinIn(twin, 'Morgan 2');
	expect((await state(twin)).sessionId).toBe(id);
});

test('the host removes a player from the Players dialog, after a yes, and the player is told why on the form', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	// A player has no Remove
	await chooseEntry(ari, 'Players');
	await expect(ari.getByRole('dialog', { name: 'Players' }).getByRole('button', { name: /^Remove/ })).toHaveCount(0);
	await chooseEntry(host, 'Players');
	const roster = host.getByRole('dialog', { name: 'Players' });
	await expect(roster.getByRole('button', { name: /^Remove/ })).toHaveCount(1); // none for the host's own line
	await roster.getByRole('button', { name: 'Remove Ari' }).click();
	expect(await host.evaluate(() => window.__confirms)).toEqual(['Remove Ari from the table? They leave it at once. As a guest they can come back by the invite link unless you lock the table. While it is locked, nobody new can join.']);
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/]);
	await expect.poll(async () => (await state(ari)).inSession).toBe(false);
	await expect(ari.getByText('The host removed you from the table.')).toBeVisible();
	await expect(ari.getByText(/no longer valid/)).toHaveCount(0);
});

test('after a Remove the keyboard goes to the next row\'s Remove, else the dialog', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	for (const name of ['Ari', 'Bo']) await joinSession(await participant(name.toLowerCase()), app.url, id, name);
	await chooseEntry(host, 'Players');
	const roster = host.getByRole('dialog', { name: 'Players' });
	await roster.getByRole('button', { name: 'Remove Ari' }).click();
	await expect(roster.getByRole('button', { name: 'Remove Ari' })).toHaveCount(0);
	await expect(roster.getByRole('button', { name: 'Remove Bo' })).toBeFocused();
	await host.keyboard.press('Enter');
	await expect(roster.getByRole('listitem')).toHaveText([/^Dana \(host\)/]);
	await expect(roster).toBeFocused();
});

test('ending a browser table says it is deleted and offers Save and end, which downloads the board and then ends (M29)', async ({ participant, app }) => {
	const host = await participant('host', { manualConfirm: true });
	await createSession(host, app.url, 'Dana', 'Friday Game');
	await chooseEntry(host, 'End session');
	const dialog = host.locator('dialog[open]');
	await expect(dialog).toContainText('the table is deleted with its board, chat and rolls');
	await expect(dialog.getByRole('button')).toContainText(['Save and end']);
	await expect(dialog.getByRole('button', { name: 'End without saving', exact: true })).toBeVisible();
	await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
	const download = host.waitForEvent('download');
	await dialog.getByRole('button', { name: 'Save and end' }).click();
	expect((await download).suggestedFilename()).toBe('Friday-Game.dcscene.json');
	await expect.poll(async () => (await state(host)).inSession).toBe(false);
	await expect(host.getByRole('status').filter({ hasText: 'The session has ended.' })).toBeVisible();
});
