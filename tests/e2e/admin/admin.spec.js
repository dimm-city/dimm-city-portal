import { test, expect } from '../helpers/fixtures.js';
import { createSession, inApp, joinSession, state, toasts, chooseEntry, sessionEntry } from '../helpers/portal.js';

// The built-in screens: the operator's page, a table's page, the host's page. Each is a user of the API (docs/contract-design.md,
// section 10, step 5): nothing here is seeded through the hub's own functions but the credentials a person would be handed.

const dialog = (page) => page.locator('dialog[open]');
const answer = (page, label) => dialog(page).getByRole('button', { name: label, exact: true }).click();

/** Sign in to /admin as the operator. */
async function operatorSignsIn(page, app, key, path = '/admin') {
	await app.hub.ready;
	key ??= app.hub.operatorKey;
	await page.goto(app.url + path);
	await page.getByLabel('Operator key').fill(key);
	await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Create a table from /admin; the page goes to its screen. */
async function openTable(page, id, name) {
	await page.getByLabel('Table ID', { exact: true }).fill(id);
	await page.getByLabel('Table name', { exact: true }).fill(name);
	await page.getByRole('button', { name: 'Create a table' }).click();
	await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

/** The table's state, in words, under the page's title. */
const stateOf = (page) => page.locator('main > header .title p');

test.describe('the operator signs in with the key the Portal made', () => {
	test('a wrong key is refused and nothing of the page opens; the right one opens it and survives a reload', { tag: '@smoke' }, async ({ participant, app }) => {
		await app.hub.ready;
		const page = await participant('operator');
		await operatorSignsIn(page, app, 'dco_not-the-key');
		await expect(page.getByText('That operator key doesn’t work.')).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Tables' })).toHaveCount(0);
		await page.getByLabel('Operator key').fill(app.hub.operatorKey);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
		// The key is neither in the address, in storage nor in a cookie the page can read.
		const where = await page.evaluate(() => JSON.stringify([location.href, { ...localStorage }, { ...sessionStorage }, document.cookie]));
		expect(where).not.toContain(app.hub.operatorKey.slice(4));
		const cookies = await page.context().cookies();
		const session = cookies.find((c) => c.name === 'portal_session');
		expect(session).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/portal-api' });
		expect(session.value).not.toContain(app.hub.operatorKey.slice(4));
		await page.reload();
		await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
		await page.getByRole('button', { name: 'Sign out' }).click();
		await expect(page.getByLabel('Operator key')).toBeVisible();
		await page.reload();
		await expect(page.getByLabel('Operator key')).toBeVisible();
	});

	test('the keyboard alone signs in', async ({ participant, app }) => {
		await app.hub.ready;
		const page = await participant('operator');
		await page.goto(app.url + '/admin');
		await page.getByLabel('Operator key').focus();
		await page.keyboard.type(app.hub.operatorKey);
		await page.keyboard.press('Enter');
		await expect(page.getByRole('heading', { name: 'Tables', exact: true })).toBeVisible();
	});

	test('a host cannot reach the operator\u2019s screens or commands', async ({ participant, app }) => {
		const operator = await participant('operator');
		await operatorSignsIn(operator, app);
		await openTable(operator, 'hostside', 'Host side');
		await operator.getByRole('button', { name: 'Start a session' }).click();
		await expect(stateOf(operator)).toHaveText('Running');
		await operator.getByRole('button', { name: /^New host links/ }).click();
		const hostLink = await operator.getByLabel('Host link').inputValue();
		const host = await participant('host');
		await host.goto(hostLink);
		await expect(host.getByRole('heading', { name: 'Host side', exact: true })).toBeVisible();
		await expect(host).toHaveURL(`${app.url}/tables/hostside`);
		// Everything the operator's page offers is missing, and the API refuses it as well.
		for (const title of ['Settings', 'Close or delete', 'Record of the session']) await expect(host.getByRole('heading', { name: title })).toHaveCount(0);
		expect((await host.request.get(`${app.url}/portal-api/rooms`)).status()).toBe(403);
		expect((await host.request.get(`${app.url}/portal-api/sites`)).status()).toBe(403);
		await host.goto(app.url + '/admin');
		await expect(host.getByLabel('Operator key')).toBeVisible();
		await expect(host.getByRole('heading', { name: 'Tables', exact: true })).toHaveCount(0);
		await host.goto(app.url + '/admin/tables/hostside');
		await expect(host.getByLabel('Operator key')).toBeVisible();
		// A host link for another table is no way into this one.
		await host.goto(app.url + '/tables/other#host:abc');
		await expect(host.getByText('This host link doesn’t work for this table.')).toBeVisible();
	});
});

test.describe('a table, from open to delete', () => {
	test('open, start, seat, link, pause, resume, end, read the record, export, acknowledge, import, close, delete', async ({ participant, app }, testInfo) => {
		const page = await participant('operator', { manualConfirm: true });
		await operatorSignsIn(page, app);
		await openTable(page, 'friday', 'Friday Game');
		await expect(stateOf(page)).toHaveText('Not started');
		await expect(page.getByText('Start a session to add or change seats.')).toBeVisible();

		await page.getByRole('button', { name: 'Start a session' }).click();
		await expect(stateOf(page)).toHaveText('Running');
		await page.getByLabel('Seat name').fill('Ana');
		await page.getByRole('button', { name: 'Add seat' }).click();
		await expect(page.locator('[data-seat="ana"]')).toContainText('Ana');

		// A player's link takes them to their seat, in the table, and is out of the address afterwards.
		// The visible words are short; the seat's name is in the accessible name
		await expect(page.getByRole('button', { name: 'New link for Ana' })).toHaveText('New link');
		await expect(page.getByRole('button', { name: 'Remove Ana' })).toHaveText('Remove');
		// A new seat's link is shown at once; a new link asks first, as it ends the one the seat has (Minor 20)
		const first = await page.getByLabel('Invite link for Ana').inputValue();
		expect(first).toMatch(/#seat=ana&secret=/);
		await page.getByRole('button', { name: 'New link for Ana' }).click();
		await expect(dialog(page)).toContainText('The link Ana has now stops working at once');
		await answer(page, 'Make a new link');
		await expect(page.getByLabel('Invite link for Ana')).not.toHaveValue(first);
		const link = await page.getByLabel('Invite link for Ana').inputValue();
		expect(link).toMatch(/\/\?mode=join&session=friday#seat=ana&secret=/);
		const ana = await participant('ana');
		await ana.goto(link);
		await expect.poll(async () => (await state(ana)).inSession).toBe(true);
		expect((await state(ana)).player.name).toBe('Ana');
		expect(ana.url()).not.toContain('secret');

		// The log is the events feed: what Ana says at the table, as the operator may see it.
		await inApp(ana, ({ m }) => m.sendChat('Hello from Ana'));
		await page.getByRole('button', { name: 'Show newer' }).click();
		await expect(page.getByRole('list', { name: 'Log, newest first' })).toContainText('Hello from Ana');

		// What is typed in the settings stays while another command reads the table again
		await page.getByLabel('Table name', { exact: true }).fill('Friday Night');
		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		await expect(stateOf(page)).toHaveText('Paused');
		await page.getByRole('button', { name: 'Resume', exact: true }).click();
		await expect(stateOf(page)).toHaveText('Running');
		await expect(page.getByLabel('Table name', { exact: true })).toHaveValue('Friday Night');
		await page.getByLabel('End a session after days without play').fill('7');
		await page.getByRole('button', { name: 'Save settings' }).click();
		await expect(page.getByRole('status').filter({ hasText: 'The settings are saved.' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Friday Night', exact: true })).toBeVisible();

		await page.getByRole('button', { name: 'Pause', exact: true }).click();
		await expect(stateOf(page)).toHaveText('Paused');
		await page.getByRole('button', { name: 'Resume', exact: true }).click();
		await expect(stateOf(page)).toHaveText('Running');

		// Ending is asked first: the dialog says which table, and Cancel leaves the sitting alone.
		await page.getByRole('button', { name: 'End session' }).click();
		await expect(dialog(page)).toContainText('Friday Night');
		await answer(page, 'Cancel');
		await expect(stateOf(page)).toHaveText('Running');
		await page.getByRole('button', { name: 'End session' }).click();
		await answer(page, 'End session');
		await expect(stateOf(page)).toHaveText('Ended');

		// What stands in the record is closed until asked for
		await expect(page.locator('[data-record="ended"]')).toBeVisible();
		await expect(page.getByText('Digest')).toHaveCount(0);
		await page.getByRole('button', { name: 'Details' }).click();
		await expect(page.getByText('Digest')).toBeVisible();
		await page.getByRole('button', { name: 'Show the operations' }).click();
		await expect(page.getByRole('list', { name: 'Operations' }).getByRole('listitem').first()).toBeVisible();
		await expect(page.getByRole('list', { name: 'Operations' })).toContainText('seat.put');

		// Everything is shown, so nothing offers more
		await expect(page.getByRole('button', { name: /operations$/ })).toHaveCount(0);

		const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download the session' }).click()]);
		const exported = testInfo.outputPath('friday.json');
		await download.saveAs(exported);
		await page.getByRole('button', { name: 'Mark as read' }).click();
		await expect(page.locator('[data-record="acknowledged"]')).toBeVisible();

		// The export opens a table again, here, under a new id.
		await page.getByRole('link', { name: 'All tables' }).click();
		await expect(page.getByRole('list', { name: 'Tables' })).toContainText('Friday Night');
		await page.getByRole('button', { name: 'Import a file' }).click();
		await page.getByLabel('Table ID for the import').fill('friday-again');
		await page.getByLabel('Exported table file').setInputFiles(exported);
		await page.getByRole('button', { name: 'Import the table' }).click();
		await expect(page.getByRole('heading', { name: 'friday-again', exact: true })).toBeVisible();
		await expect(page.locator('[data-seat="ana"]')).toContainText('Ana');

		// Close and delete are named, and a refused one changes nothing.
		await page.getByRole('button', { name: 'Close table friday-again', exact: true }).click();
		await expect(dialog(page)).toContainText('an unfinished session is lost');
		await answer(page, 'Close table');
		await expect(stateOf(page)).toHaveText('Closed');
		// A closed table is drawn from its receipt alone: no seats, log or settings.
		await expect(page.locator('[data-receipt="friday-again"]')).toContainText('Closed on');
		await expect(page.getByRole('button', { name: 'Save settings' })).toHaveCount(0);
		await page.getByRole('button', { name: 'Delete table friday-again' }).click();
		await expect(dialog(page)).toContainText('friday-again');
		await answer(page, 'Cancel');
		await expect(stateOf(page)).toHaveText('Closed');
		await page.getByRole('button', { name: 'Delete table friday-again' }).click();
		await answer(page, 'Delete table');
		await expect(page.getByRole('heading', { name: 'Portal admin' })).toBeVisible();
		await expect(page.getByRole('list', { name: 'Tables' })).not.toContainText('friday-again');
		expect((await page.request.get(`${app.url}/portal-api/rooms/friday-again`)).status()).toBe(410);
	});

	test('an id in use is refused at its field and its table keeps its name', async ({ participant, app }) => {
		const page = await participant('operator');
		await operatorSignsIn(page, app);
		await openTable(page, 'in-use', 'First come');
		await page.getByRole('link', { name: 'All tables' }).click();
		await page.getByLabel('Table ID', { exact: true }).fill('in-use');
		await page.getByLabel('Table name', { exact: true }).fill('Second');
		await page.getByRole('button', { name: 'Create a table' }).click();
		await expect(page.getByLabel('Table ID', { exact: true })).toHaveAccessibleDescription(/“First come” already has this ID/);
		await expect(page).toHaveURL(/\/admin$/);
		await page.reload();
		await expect(page.getByRole('list', { name: 'Tables' })).toContainText('First come');
		await expect(page.getByRole('list', { name: 'Tables' })).not.toContainText('Second');
	});

	test('a new seat’s link stands at its seat, in view, with what it is and a button that copies it', async ({ participant, app }) => {
		const page = await participant('operator', { viewport: { width: 1280, height: 720 }, permissions: ['clipboard-read', 'clipboard-write'] });
		await operatorSignsIn(page, app);
		await openTable(page, 'many-seats', 'Many seats');
		await page.getByRole('button', { name: 'Start a session' }).click();
		for (const name of ['Ana', 'Bo', 'Cy', 'Di']) {
			await page.getByLabel('Seat name').fill(name);
			await page.getByRole('button', { name: 'Add seat' }).click();
			const seat = page.locator('[data-seat]').filter({ has: page.getByText(name, { exact: true }) });
			await expect(seat.getByRole('status').filter({ hasText: `Copy ${name}’s link now. You can’t see it again.` })).toBeInViewport();
			await expect(seat.getByLabel(`Invite link for ${name}`)).toBeInViewport();
			await seat.getByRole('button', { name: 'Copy invite link' }).click();
			await expect(seat.getByText('Copied.')).toBeVisible();
			expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await seat.getByLabel(`Invite link for ${name}`).inputValue());
		}
		// The first seat's new link stands at the first seat
		await page.getByRole('button', { name: 'New link for Ana' }).click();
		await expect(page.locator('[data-seat="ana"]').getByLabel('Invite link for Ana')).toBeInViewport();
	});

	test('a page that is still scrolling when a new link arrives stops at the link', async ({ participant, app }) => {
		const page = await participant('operator', { viewport: { width: 1280, height: 720 } });
		await operatorSignsIn(page, app);
		await openTable(page, 'scrolling', 'Scrolling');
		await page.getByRole('button', { name: 'Start a session' }).click();
		await page.getByLabel('Seat name').fill('Ana');
		// As the link appears, in view, a scroll to the end of the page has just begun
		await page.evaluate(() =>
			new MutationObserver((_, seen) => {
				const link = document.querySelector('[data-links]');
				if (!link) return;
				seen.disconnect();
				link.scrollIntoView({ block: 'center', behavior: 'instant' });
				scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
			}).observe(document.body, { childList: true, subtree: true })
		);
		await page.getByRole('button', { name: 'Add seat' }).click();
		const link = page.getByLabel('Invite link for Ana');
		await expect(link).toBeVisible();
		// Longer than a scroll takes
		await page.waitForTimeout(1500);
		await expect(link).toBeInViewport();
	});

	test('a seat is one row, its actions at the card’s right edge; on a phone they stand under its name', async ({ participant, app }) => {
		const page = await participant('operator', { viewport: { width: 1280, height: 720 } });
		await operatorSignsIn(page, app);
		await openTable(page, 'rows', 'Rows');
		await page.getByRole('button', { name: 'Start a session' }).click();
		await page.getByLabel('Seat name').fill('Ana');
		await page.getByRole('button', { name: 'Add seat' }).click();
		await page.reload();
		const row = page.locator('[data-seat="ana"]');
		const actions = ['New link for Ana', 'Rename Ana', 'Remove Ana'].map((name) => row.getByRole('button', { name, exact: true }));
		const tops = async () => new Set(await Promise.all(actions.map(async (a) => Math.round((await a.boundingBox()).y))));
		expect((await tops()).size).toBe(1);
		expect((await row.boundingBox()).height).toBeLessThan(70);
		const [name, first, last, seats, add] = await Promise.all([row.getByText('Ana', { exact: true }), actions[0], actions[2], page.locator('[data-seat="ana"]').locator('..'), page.getByLabel('Seat name')].map((l) => l.boundingBox()));
		expect(name.x + name.width).toBeLessThan(first.x);
		expect(Math.abs(last.x + last.width - (seats.x + seats.width))).toBeLessThan(8);
		// The list fills its card, but for the card's padding and edge
		expect((await page.locator('.manager').boundingBox()).width - seats.width).toBeLessThan(60);
		expect(add.width).toBeLessThanOrEqual(seats.width);

		// Rename opens under the row, and its button says so
		await expect(actions[1]).toHaveAttribute('aria-expanded', 'false');
		await actions[1].click();
		await expect(actions[1]).toHaveAttribute('aria-expanded', 'true');
		expect((await row.getByLabel('New name for Ana').boundingBox()).y).toBeGreaterThan(last.y + last.height);
		await actions[1].click();
		await expect(row.getByLabel('New name for Ana')).toHaveCount(0);

		await page.setViewportSize({ width: 375, height: 700 });
		expect((await actions[0].boundingBox()).y).toBeGreaterThan((await row.getByText('Ana', { exact: true }).boundingBox()).y);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
	});

	test('an id that is not an id opens no table', async ({ participant, app }) => {
		const page = await participant('operator');
		await operatorSignsIn(page, app);
		await openTable(page, 'taken', 'Taken');
		await page.getByRole('link', { name: 'All tables' }).click();
		await page.getByLabel('Table ID', { exact: true }).fill('has space');
		await page.getByLabel('Table name', { exact: true }).fill('Nope');
		await page.getByRole('button', { name: 'Create a table' }).click();
		await expect(page).toHaveURL(/\/admin$/);
		await expect(page.getByRole('list', { name: 'Tables' })).not.toContainText('Nope');
	});
});

test.describe('sites', () => {
	test('a key is issued once and revoked by name', async ({ participant, app }) => {
		const page = await participant('operator', { manualConfirm: true });
		await operatorSignsIn(page, app);
		await page.getByRole('button', { name: 'Add a site' }).click();
		await page.getByLabel('Site name').fill('Dimm City');
		await page.getByRole('button', { name: 'Make a site key' }).click();
		const key = await page.getByLabel('Key for Dimm City').inputValue();
		expect(key).toMatch(/^dcs_/);
		// The key works as a site's, and is not shown again.
		const reach = await page.request.get(`${app.url}/portal-api/rooms`, { headers: { authorization: `Bearer ${key}` } });
		expect(reach.status()).toBe(200);
		await page.reload();
		await expect(page.getByText(key)).toHaveCount(0);
		await expect(page.getByRole('list', { name: 'Sites' })).toContainText('Dimm City');
		await page.getByRole('button', { name: 'Revoke Dimm City' }).click();
		await expect(dialog(page)).toContainText('The key of Dimm City and its players’ links stop working at once');
		await answer(page, 'Revoke');
		await expect(page.getByRole('list', { name: 'Sites' })).toContainText('Revoked');
		const after = await page.request.get(`${app.url}/portal-api/rooms`, { headers: { authorization: `Bearer ${key}` } });
		expect(after.status()).toBe(401);
	});
});

test.describe('issuing a site key', () => {
	test('a second press while the first is on its way issues no second key; the key stands by its button and is copied', async ({ participant, app }) => {
		const page = await participant('operator', { viewport: { width: 1280, height: 720 }, permissions: ['clipboard-read', 'clipboard-write'] });
		await operatorSignsIn(page, app);
		await page.route('**/portal-api/sites', async (route) => {
			if (route.request().method() === 'POST') await new Promise((resolve) => setTimeout(resolve, 400));
			await route.continue();
		});
		await page.getByRole('button', { name: 'Add a site' }).click();
		await page.getByLabel('Site name').fill('Pressed twice');
		await page.getByRole('button', { name: 'Make a site key' }).dblclick();
		await expect(page.getByText('Copy the key for Pressed twice now. You can’t see it again.')).toBeInViewport();
		await expect(page.getByLabel('Key for Pressed twice')).toBeInViewport();
		await page.getByRole('button', { name: 'Copy key' }).click();
		await expect(page.getByText('Copied.')).toBeVisible();
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.getByLabel('Key for Pressed twice').inputValue());
		await page.reload();
		await expect(page.getByRole('list', { name: 'Sites' }).getByText('Pressed twice', { exact: true })).toHaveCount(1);
	});
});

test.describe('on a phone', () => {
	test('the operator\u2019s page and a table\u2019s page fit 375px, with the text doubled too', async ({ participant, app }) => {
		const page = await participant('operator', { viewport: { width: 375, height: 700 } });
		await operatorSignsIn(page, app);
		await openTable(page, 'phone-table-with-a-rather-long-id', 'A table with a rather long name to wrap');
		await page.getByRole('button', { name: 'Start a session' }).click();
		await expect(stateOf(page)).toHaveText('Running');
		const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
		expect(await fits()).toBe(true);
		await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
		expect(await fits()).toBe(true);
		await page.evaluate(() => (document.documentElement.style.fontSize = ''));
		await page.getByRole('link', { name: 'All tables' }).click();
		await expect(page.getByRole('heading', { name: 'Sites', exact: true })).toBeVisible();
		expect(await fits()).toBe(true);
	});
});

test.describe('a host is handed a link before the first Start', () => {
	test('the operator opens a table and makes the host link with no sitting; the host starts the first one', async ({ participant, app }) => {
		const operator = await participant('operator');
		await operatorSignsIn(operator, app);
		await openTable(operator, 'early', 'Early Table');
		await expect(stateOf(operator)).toHaveText('Not started');
		// The table's play is a session, in the card's title and its words
		await expect(operator.getByRole('heading', { name: 'Session', exact: true })).toBeVisible();
		await operator.getByRole('button', { name: 'New host links' }).click();
		const hostLink = await operator.getByLabel('Host link').inputValue();
		const host = await participant('host');
		await host.goto(hostLink);
		await expect(host.getByRole('heading', { name: 'Early Table', exact: true })).toBeVisible();
		await host.getByRole('button', { name: 'Start a session' }).click();
		await expect(stateOf(host)).toHaveText('Running');
	});
});

test.describe('your tables, for a visitor with no key', () => {
	test('a table opened on the front page is listed, comes back, and ends by name', async ({ participant, app }) => {
		const visitor = await participant('visitor', { manualConfirm: true });
		const id = await createSession(visitor, app.url, 'Vi', 'Thursday Table');
		await visitor.goto(app.url + '/');
		const row = visitor.locator(`[data-table="${id}"]`);
		await expect(row).toContainText('Thursday Table');
		await expect(row).toContainText('Running');
		await expect(row.getByRole('link', { name: 'Open Thursday Table' })).toHaveText('Open');
		await expect(row.getByRole('button', { name: 'End session at Thursday Table' })).toHaveText('End session');
		await expect(visitor.getByRole('heading', { name: 'Create a table' })).toBeVisible();
		// Another browser holds no seat here: it has no list.
		const stranger = await participant('stranger');
		await stranger.goto(app.url);
		await expect(stranger.getByRole('heading', { name: 'Create a table' })).toBeVisible();
		await expect(stranger.getByRole('heading', { name: 'Your tables' })).toHaveCount(0);

		await row.getByRole('link', { name: 'Open Thursday Table' }).click();
		await expect.poll(async () => (await state(visitor)).sessionId).toBe(id);
		await visitor.goto(app.url);
		await visitor.getByRole('button', { name: 'End session at Thursday Table' }).click();
		await expect(dialog(visitor)).toContainText('Thursday Table');
		await answer(visitor, 'Cancel');
		await expect(row).toBeVisible();
		await visitor.getByRole('button', { name: 'End session at Thursday Table' }).click();
		await answer(visitor, 'End session');
		await expect(visitor.getByRole('status').filter({ hasText: 'The session at Thursday Table has ended.' })).toBeVisible();
		await expect(row).toHaveCount(0);
	});

	test('the list stands beside the form, above it in a narrow window, and the form alone is centred; the old address leads here', async ({ participant, app }) => {
		const visitor = await participant('visitor', { viewport: { width: 1280, height: 800 } });
		const box = (name) => visitor.locator(name).boundingBox();
		const centre = (b) => b.x + b.width / 2;
		await visitor.goto(app.url);
		await expect(visitor.getByLabel('Table name')).toBeVisible();
		expect(Math.abs(centre(await box('.session-form-container')) - 640)).toBeLessThanOrEqual(1);
		await createSession(visitor, app.url, 'Vi', 'Thursday Table');
		await visitor.goto(app.url + '/tables');
		await expect(visitor).toHaveURL(app.url + '/');
		await expect(visitor.getByRole('heading', { name: 'Your tables' })).toBeVisible();
		let [list, right] = [await box('.your-tables'), await box('.session-form-container')];
		expect(list.x + list.width).toBeLessThan(right.x);
		expect(Math.abs(list.y - right.y)).toBeLessThanOrEqual(1);
		await visitor.setViewportSize({ width: 700, height: 800 });
		[list, right] = [await box('.your-tables'), await box('.session-form-container')];
		expect(list.y + list.height).toBeLessThan(right.y);
		expect([list.x, list.width]).toEqual([right.x, right.width]);
	});

	test('each table the browser hosts has a way to its host panel', async ({ participant, app }) => {
		const visitor = await participant('visitor');
		const id = await createSession(visitor, app.url, 'Vi', 'Thursday Table');
		await visitor.goto(app.url);
		await visitor.locator(`[data-table="${id}"]`).getByRole('link', { name: 'Manage Thursday Table' }).click();
		await expect(visitor).toHaveURL(new RegExp(`/tables/${id}`));
		await expect(visitor.getByRole('heading', { name: 'Seats' })).toBeVisible();
	});

	test('the host\'s toolbar opens the table\'s host page in a new tab; a player\'s has no such button (M7)', async ({ participant, app }) => {
		const host = await participant('host');
		const id = await createSession(host, app.url, 'Vi', 'Thursday Table');
		const ari = await participant('ari');
		await joinSession(ari, app.url, id, 'Ari');
		const [tab] = await Promise.all([host.context().waitForEvent('page'), chooseEntry(host, 'Manage table (new tab)')]);
		await expect(tab).toHaveURL(new RegExp(`/tables/${id}$`));
		await expect(tab.getByRole('heading', { name: 'Seats' })).toBeVisible();
		await expect(sessionEntry(host, 'End session')).toHaveCount(1);
		await expect(sessionEntry(ari, 'Leave table')).toHaveCount(1);
		await expect(sessionEntry(ari, 'Manage table (new tab)')).toHaveCount(0);
	});

	test('removing a player says that the table’s invite link still lets them join', async ({ participant, app }) => {
		const visitor = await participant('visitor', { manualConfirm: true });
		const id = await createSession(visitor, app.url, 'Vi', 'Thursday Table');
		await joinSession(await participant('ari'), app.url, id, 'Ari');
		await visitor.goto(app.url);
		await visitor.getByRole('link', { name: 'Manage Thursday Table' }).click();
		await visitor.getByRole('button', { name: 'Remove Ari' }).click();
		await expect(dialog(visitor)).toContainText('They can rejoin with the table’s invite link.');
		await answer(visitor, 'Remove');
		await expect(visitor.getByRole('button', { name: 'Remove Ari' })).toHaveCount(0);
	});

	test('the link shown for a seat goes when the seat is removed', async ({ participant, app }) => {
		const visitor = await participant('visitor');
		await createSession(visitor, app.url, 'Vi', 'Thursday Table');
		await visitor.goto(app.url);
		await visitor.getByRole('link', { name: 'Manage Thursday Table' }).click();
		await visitor.getByLabel('Seat name').fill('Bo');
		await visitor.getByRole('button', { name: 'Add seat' }).click();
		await expect(visitor.getByLabel('Invite link for Bo')).toBeVisible();
		await visitor.getByRole('button', { name: 'Remove Bo' }).click();
		await expect(visitor.getByRole('button', { name: 'Remove Bo' })).toHaveCount(0);
		await expect(visitor.getByLabel('Invite link for Bo')).toHaveCount(0);
	});

	test('the host panel tells an empty seat name at its field, and asks for no seat id: it is made from the name', async ({ participant, app }) => {
		const visitor = await participant('visitor');
		await createSession(visitor, app.url, 'Vi', 'Thursday Table');
		await visitor.goto(app.url);
		await visitor.getByRole('link', { name: 'Manage Thursday Table' }).click();
		await expect(visitor.getByLabel('Seat ID')).toHaveCount(0);
		await visitor.getByRole('button', { name: 'Add seat' }).click();
		await expect(visitor.getByLabel('Seat name')).toHaveAccessibleDescription(/Enter the seat’s name\./);
		for (const name of ['Ana Lúcia', 'Ana Lucia']) {
			await visitor.getByLabel('Seat name').fill(name);
			await visitor.getByRole('button', { name: 'Add seat' }).click();
			await expect(visitor.getByRole('button', { name: `Remove ${name}` })).toBeVisible();
		}
		// Rename says its limit once it is reached, and an empty new name is told at its field too
		await visitor.getByRole('button', { name: 'Rename Ana Lucia', exact: true }).click();
		const renamed = visitor.getByLabel('New name for Ana Lucia');
		const save = visitor.getByRole('button', { name: 'Save the new name of Ana Lucia' });
		await expect(renamed).toHaveAccessibleDescription('');
		await renamed.fill('x'.repeat(60));
		await expect(renamed).toHaveAccessibleDescription('60 characters is the limit.');
		await renamed.fill('');
		await save.click();
		await expect(renamed).toHaveAccessibleDescription(/Enter the new name\./);
		// The page's word, not the browser's bubble
		expect(await renamed.evaluate((i) => !!i.closest('form[novalidate]'))).toBe(true);
		await expect(visitor.locator('[data-seat="ana-lucia"]')).toContainText('Ana Lúcia');
		await expect(visitor.locator('[data-seat="ana-lucia-2"]')).toContainText('Ana Lucia');
		await renamed.fill('Robin');
		await save.click();
		await expect(visitor.getByRole('status').filter({ hasText: 'Ana Lucia is now called Robin.' })).toBeVisible();
		await expect(visitor.locator('[data-seat="ana-lucia-2"]')).toContainText('Robin');
		await expect(visitor.getByLabel(/^New name/)).toHaveCount(0);
	});

	test('the host panel shows no ids: the table by its name and state in words, a seat by its name, a roll as the table tells it', async ({ participant, app }) => {
		const visitor = await participant('visitor');
		const id = await createSession(visitor, app.url, 'Vi', 'Thursday Table', 'dimm-city');
		const ari = await participant('ari');
		await joinSession(ari, app.url, id, 'Ari');
		await ari.getByRole('button', { name: 'Roll dice', exact: true }).click();
		await ari.getByRole('button', { name: '2d20', exact: true }).click();
		await expect.poll(async () => (await toasts(ari)).filter((t) => /rolled/.test(t)).length, { timeout: 45_000 }).toBe(1);
		const told = (await toasts(ari)).find((t) => /rolled/.test(t));
		await visitor.goto(app.url);
		await visitor.getByRole('link', { name: 'Manage Thursday Table' }).click();
		await expect(stateOf(visitor)).toHaveText('Running');
		const panel = visitor.locator('.manager');
		await expect(panel.locator('code')).toHaveCount(0);
		await expect(panel).not.toContainText(id);
		const seatId = (await state(ari)).player.id;
		await expect(panel.locator('.rows')).not.toContainText(seatId);
		await expect(visitor.getByRole('list', { name: 'Log, newest first' }).getByRole('listitem').filter({ hasText: 'rolled' })).toContainText(told);
		// Two button looks, the main action and the rest, and a way back to the table (Minor 22)
		await expect(panel.locator('.dc-button--secondary')).toHaveCount(0);
		await visitor.getByRole('link', { name: 'Open the table' }).click();
		await expect.poll(async () => (await state(visitor)).sessionId).toBe(id);
		expect((await state(visitor)).isHost).toBe(true);
	});

	test('the operator page says no rule set as the front page does', async ({ participant, app }) => {
		const op = await participant('operator');
		await operatorSignsIn(op, app);
		await openTable(op, 'rules', 'Rules Table');
		await expect(op.getByLabel('Rule set').locator('option').first()).toHaveText('No rule set (plain dice)');
		await expect(op.getByLabel('Rule set').locator('option[value="dimm-city"]')).toHaveText('Dimm City'); // by its title (Minor 3)
		// A setting that only a site's messages use is not on a table with no site
		await expect(op.getByRole('switch', { name: 'Let people join by invite link' })).toBeVisible();
		await expect(op.getByRole('switch', { name: 'Private messages for guests' })).toHaveCount(0);
	});

	test('the host panel says that ending a table opened in the browser deletes it, and says so after', async ({ participant, app }) => {
		const visitor = await participant('visitor', { manualConfirm: true });
		await createSession(visitor, app.url, 'Vi', 'Thursday Table');
		await visitor.goto(app.url);
		await visitor.getByRole('link', { name: 'Manage Thursday Table' }).click();
		await visitor.getByRole('button', { name: 'End session', exact: true }).click();
		await expect(dialog(visitor)).toContainText('Play at “Thursday Table” stops for everyone, and the table is deleted.');
		await answer(visitor, 'End session');
		await expect(visitor.getByRole('status').filter({ hasText: 'The session has ended and the table is deleted.' })).toBeVisible();
		await expect(visitor.getByText('You were signed out')).toHaveCount(0);
	});

	test('the list fits 375px with the text doubled, and works from the keyboard', async ({ participant, app }) => {
		const visitor = await participant('visitor', { viewport: { width: 375, height: 700 } });
		await createSession(visitor, app.url, 'Vi', 'A table whose name is long enough to wrap twice');
		await visitor.goto(app.url);
		await expect(visitor.getByRole('button', { name: /^End session at A table whose/ })).toBeVisible();
		await visitor.evaluate(() => (document.documentElement.style.fontSize = '32px'));
		expect(await visitor.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
		await visitor.getByRole('link', { name: /^Open A table whose/ }).focus();
		await visitor.keyboard.press('Enter');
		await expect(visitor.locator('.toolbar-root')).toBeVisible();
		await expect.poll(async () => (await state(visitor)).inSession).toBe(true);
	});
});

test.describe('a table a site runs', () => {
	test('neither the operator\u2019s page nor the host\u2019s offers Start or Resume: the site starts and resumes the session, and Pause is still offered', async ({ participant, app }) => {
		await app.hub.ready;
		const { api, callers } = app.hub;
		const site = await api.sites.create(callers.operator, { name: 'A site' });
		const asSite = callers.site(site.site);
		expect((await api.rooms.put(asSite, { room: 'sited', name: 'Sited Table' })).ok).toBe(true);
		const operator = await participant('operator');
		await operatorSignsIn(operator, app, undefined, '/admin/tables/sited');
		await expect(operator.getByRole('heading', { name: 'Sited Table', exact: true })).toBeVisible();
		await expect(operator.getByTestId('site-starts')).toContainText('The site that runs this table starts its next session');
		await expect(operator.getByRole('button', { name: 'Start a session' })).toHaveCount(0);
		await expect(operator.getByRole('switch', { name: 'Private messages for guests' })).toHaveAccessibleDescription(/your site send private messages/);
		await operator.getByRole('button', { name: 'New host links' }).click();
		const hostLink = await operator.getByLabel('Host link').inputValue();
		const host = await participant('host');
		await host.goto(hostLink);
		await expect(host.getByRole('heading', { name: 'Sited Table', exact: true })).toBeVisible();
		await expect(host.getByTestId('site-starts')).toBeVisible();
		await expect(host.getByRole('button', { name: 'Start a session' })).toHaveCount(0);
		// The site starts it; the host then pauses it.
		const started = await api.sittings.start(asSite, { room: 'sited', op: 'site-start-1' });
		expect(started.ok).toBe(true);
		await host.reload();
		await expect(stateOf(host)).toHaveText('Running');
		await expect(host.getByRole('button', { name: 'Pause' })).toBeVisible();
		// Paused, it is the site that resumes it: neither page offers Resume.
		await host.getByRole('button', { name: 'Pause' }).click();
		await expect(stateOf(host)).toHaveText('Paused');
		await expect(host.getByTestId('site-resumes')).toContainText('The site that runs this table resumes the session');
		await expect(host.getByRole('button', { name: 'Resume' })).toHaveCount(0);
		await operator.reload();
		await expect(operator.getByTestId('site-resumes')).toBeVisible();
		await expect(operator.getByRole('button', { name: 'Resume' })).toHaveCount(0);
		await expect(operator.getByRole('button', { name: 'End session' })).toBeVisible();
	});
});
