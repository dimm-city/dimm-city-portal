import { test, expect } from '../helpers/fixtures.js';
import { barButton, chooseEntry, chooseTool, createSession, drag, elements, inApp, joinSession, layoutProblems, openPanel, state, tableEntry, toasts } from '../helpers/portal.js';

// Where a managed table's sitting stands is shown on every seat's table: a Pause while it lasts, and a Resume when it comes.
// The site's part is done through the hub's functions, as a site would.

/** A table a site runs, its sitting started, with a host and a player at it through their invite links. */
async function managedTable(participant, app, room) {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.site((await api.sites.create(callers.operator, { name: `The site of ${room}` })).site);
	expect((await api.rooms.put(as, { room, name: 'Managed table' })).ok).toBe(true);
	const started = await api.sittings.start(as, { room, op: `${room}-start` });
	const fence = { room, sitting: started.sitting, generation: started.generation };
	let n = 0;
	const send = async (command, params) => {
		const answer = await command(as, { ...fence, op: `${room}-op-${++n}`, ...params });
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		return answer;
	};
	await send(api.seats.put, { seat: 'ana', name: 'Ana' });
	const enter = async (seat) => {
		const invite = await send(api.seats.invite, { seat });
		const page = await participant(seat);
		await page.goto(`${app.url}/?mode=join&session=${room}#seat=${seat}&secret=${encodeURIComponent(invite.secret)}`);
		await expect.poll(async () => (await state(page)).inSession).toBe(true);
		return page;
	};
	return { api, as, fence, host: await enter('host'), ana: await enter('ana') };
}

const pausedLine = (page) => page.getByRole('status').filter({ hasText: 'The session is paused.' });

test('a Pause shows on every seat’s table while it lasts, a message typed meanwhile is kept, and the Resume is told', async ({ participant, app }) => {
	const { api, as, fence, host, ana } = await managedTable(participant, app, 'p1');
	for (const page of [host, ana]) await expect(pausedLine(page)).toHaveCount(0);

	await ana.getByRole('button', { name: /^Chat(, \d+ unread)?$/ }).click();
	const box = ana.getByRole('textbox', { name: 'Message', exact: true });
	await box.fill('are we stopping?');

	const paused = await api.sittings.pause(as, { ...fence, op: 'p1-pause' });
	expect(paused.state, JSON.stringify(paused)).toBe('paused');
	for (const page of [host, ana]) await expect(pausedLine(page)).toBeVisible();
	await expect(box).toBeDisabled();
	await expect(box).toHaveValue('are we stopping?');
	await expect(ana.getByText('Messages wait until the session is resumed.')).toBeVisible();

	const resumed = await api.sittings.resume(as, { ...fence, generation: paused.generation, op: 'p1-resume' });
	expect(resumed.ok, JSON.stringify(resumed)).toBe(true);
	for (const page of [host, ana]) {
		await expect(pausedLine(page)).toHaveCount(0);
		await expect.poll(async () => (await toasts(page)).includes('The session has resumed.')).toBe(true);
	}
	await box.press('Enter');
	await expect(host.getByRole('button', { name: 'Chat, 1 unread' })).toBeVisible();
});

test('while the session is paused what the hub would refuse is switched off, and what it allows is not', async ({ participant, app }) => {
	const { api, as, fence, host, ana } = await managedTable(participant, app, 'p3');
	await openPanel(host, 'items');
	await host.getByRole('button', { name: 'New handout' }).click();
	await host.getByLabel('Title', { exact: true }).fill('Clue');
	await host.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(host.getByRole('button', { name: 'Who sees it: Clue' })).toBeEnabled();
	await chooseTool(host, 'Pan');
	const refused = ['Select', 'Pen', 'Eraser', 'Text', 'Fog of war', 'Add a picture', 'Dice'];
	const allowed = ['Pan', 'Players', 'Handouts', 'Chat'];
	for (const name of [...refused, ...allowed]) await expect(barButton(host, name), name).toBeEnabled();

	const paused = await api.sittings.pause(as, { ...fence, op: 'p3-pause' });
	expect(paused.state, JSON.stringify(paused)).toBe('paused');
	await expect(pausedLine(host)).toBeInViewport();
	for (const name of refused) await expect(barButton(host, name), name).toBeDisabled();
	for (const name of allowed) await expect(barButton(host, name), name).toBeEnabled();
	for (const name of ['Manage table', 'End session']) await expect(tableEntry(host, name), name).toBeEnabled();
	for (const name of ['Player token', 'Dice']) await expect(barButton(ana, name), name).toBeDisabled();
	// The scene on the table can be kept in a file, and none put in its place
	await barButton(host, /^Scenes: /).click();
	const scenes = host.getByRole('region', { name: 'Scenes' });
	await expect(scenes.getByRole('button', { name: 'Save this scene to a file' })).toBeEnabled();
	for (const name of ['New scene', 'Open a scene file']) await expect(scenes.getByRole('button', { name })).toHaveCount(0);
	await host.keyboard.press('Escape');
	await expect(host.getByRole('button', { name: 'Who sees it: Clue' })).toBeDisabled();
	// A press on the board draws nothing and is told off by nobody
	await drag(host, [
		[450, 300],
		[550, 340]
	]);
	expect(await elements(host)).toEqual([]);
	expect(await toasts(host)).toEqual([]);

	// The site that runs the table paused it, and the site resumes it: the host is told so
	await expect(pausedLine(host)).toContainText('The site that runs this table resumes it.');
	await expect(host.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);

	expect((await api.sittings.resume(as, { ...fence, generation: paused.generation, op: 'p3-resume' })).ok).toBe(true);
	for (const name of refused) await expect(barButton(host, name), name).toBeEnabled();
	await expect(host.getByRole('button', { name: 'Who sees it: Clue' })).toBeEnabled();
});

test('the host of their own table pauses and resumes it from the board', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await chooseEntry(host, 'Pause session');
	await expect(pausedLine(ari)).toBeVisible();
	await host.getByRole('button', { name: 'Resume', exact: true }).click();
	for (const page of [host, ari]) await expect(pausedLine(page)).toHaveCount(0);

	// And from its page
	await chooseEntry(host, 'Manage table');
	await host.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(pausedLine(ari)).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Resume', exact: true })).toHaveCount(0);

	await host.getByRole('link', { name: 'Go to the table' }).click();
	await expect(pausedLine(host)).toBeVisible();
	await host.getByRole('button', { name: 'Resume', exact: true }).click();
	for (const page of [host, ari]) await expect(pausedLine(page)).toHaveCount(0);
	await expect(barButton(host, 'Pen')).toBeEnabled();
});

test('on a phone the paused notice stands under the bar, inside the window', async ({ participant, app }) => {
	const { api, as, fence, ana } = await managedTable(participant, app, 'p4');
	await ana.setViewportSize({ width: 375, height: 700 });
	expect((await api.sittings.pause(as, { ...fence, op: 'p4-pause' })).state).toBe('paused');
	await expect(pausedLine(ana)).toBeInViewport({ ratio: 1 });
	const bar = await ana.locator('.bar').boundingBox();
	const notice = await pausedLine(ana).boundingBox();
	expect(notice.y).toBeGreaterThanOrEqual(bar.y + bar.height);
	expect(notice.y).toBeLessThan(bar.y + bar.height + 24);
	// A toast stands under the notice, not over it
	await ana.evaluate(async () => (await import(/* @vite-ignore */ '/src/lib/components/toast.js')).toast.push('A toast', {}));
	const toast = await ana.locator('.dcg-toast', { hasText: 'A toast' }).boundingBox();
	expect(toast.y).toBeGreaterThanOrEqual(notice.y + notice.height);
	expect((await layoutProblems(ana)).problems).toEqual([]);
});

test('an End shows on every seat’s table until a new sitting starts', async ({ participant, app }) => {
	const { api, as, fence, host, ana } = await managedTable(participant, app, 'e1');
	const endedLine = (page) => page.getByRole('status').filter({ hasText: 'The session has ended.' });
	for (const page of [host, ana]) await expect(endedLine(page)).toHaveCount(0);

	// A Resume just before the End: what was said of it goes with it
	const paused = await api.sittings.pause(as, { ...fence, op: 'e1-pause' });
	const resumed = await api.sittings.resume(as, { ...fence, generation: paused.generation, op: 'e1-resume' });
	for (const page of [host, ana]) await expect(page.getByText('The session has resumed.')).toBeVisible();
	const ended = await api.sittings.end(as, { ...fence, generation: resumed.generation, op: 'e1-end' });
	expect(ended.state, JSON.stringify(ended)).toBe('ended');
	for (const page of [host, ana]) {
		await expect(endedLine(page)).toBeVisible();
		// Long before a toast goes by itself
		await expect(page.getByText('The session has resumed.')).toHaveCount(0, { timeout: 1_000 });
	}

	// The site starts the next sitting at the same table: the line goes.
	const next = await api.sittings.start(as, { room: fence.room, op: 'e1-start-2' });
	expect(next.ok, JSON.stringify(next)).not.toBe(false);
	for (const page of [host, ana]) await expect(endedLine(page)).toHaveCount(0);
});

test('a table whose first sitting has not started yet shows no ended line', async ({ participant, app }) => {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	expect((await api.rooms.put(as, { room: 'n1', name: 'Not started' })).ok).toBe(true);
	const invite = await api.seats.invite(as, { room: 'n1', op: 'n1-invite', seat: 'host' });
	expect(invite.ok, JSON.stringify(invite)).toBe(true);
	const host = await participant('host');
	await host.goto(`${app.url}/?mode=join&session=n1#seat=host&secret=${encodeURIComponent(invite.secret)}`);
	await expect.poll(async () => (await state(host)).inSession).toBe(true);
	await expect(host.getByRole('status').filter({ hasText: 'The session has ended.' })).toHaveCount(0);
});

test('two messages sent at once and both refused are both kept in the box', async ({ participant, app }) => {
	const { api, as, fence, ana } = await managedTable(participant, app, 'p2');
	expect((await api.sittings.pause(as, { ...fence, op: 'p2-pause' })).state).toBe('paused');
	await expect(pausedLine(ana)).toBeVisible();
	await ana.getByRole('button', { name: /^Chat(, \d+ unread)?$/ }).click();
	const box = ana.getByRole('textbox', { name: 'Message', exact: true });
	// The Pause is on its way to this page while they are sent: the box is still open here
	await inApp(ana, ({ m }) => m.sittingPaused.set(false));
	await expect(box).toBeEnabled();
	// Both are sent before the hub answers the first.
	await box.evaluate((el) => {
		const input = /** @type {HTMLInputElement} */ (el);
		for (const text of ['first one', 'second one']) {
			input.value = text;
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.form?.requestSubmit();
		}
	});
	await expect(box).toHaveValue('first one second one');
});
