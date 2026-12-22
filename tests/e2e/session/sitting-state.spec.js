import { test, expect } from '../helpers/fixtures.js';
import { state, toasts } from '../helpers/portal.js';

// Where a managed table's sitting stands is shown on every seat's table: a Pause while it lasts, and a Resume when it comes.
// The site's part is done through the hub's functions, as a site would.

/** A table a site runs, its sitting started, with a host and a player at it through their invite links. */
async function managedTable(participant, app, room) {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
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

	const paused = await api.sittings.pause(as, { ...fence, op: 'p1-pause' });
	expect(paused.state, JSON.stringify(paused)).toBe('paused');
	for (const page of [host, ana]) await expect(pausedLine(page)).toBeVisible();

	await ana.getByRole('button', { name: /^Chat(, \d+ unread)?$/ }).click();
	const box = ana.getByRole('textbox', { name: 'Message', exact: true });
	await box.fill('are we stopping?');
	await box.press('Enter');
	await expect.poll(async () => (await toasts(ana)).some((t) => t.includes('The sitting is paused.'))).toBe(true);
	await expect(box).toHaveValue('are we stopping?');

	const resumed = await api.sittings.resume(as, { ...fence, generation: paused.generation, op: 'p1-resume' });
	expect(resumed.ok, JSON.stringify(resumed)).toBe(true);
	for (const page of [host, ana]) {
		await expect(pausedLine(page)).toHaveCount(0);
		await expect.poll(async () => (await toasts(page)).includes('The session has resumed.')).toBe(true);
	}
});

test('an End shows on every seat’s table until a new sitting starts', async ({ participant, app }) => {
	const { api, as, fence, host, ana } = await managedTable(participant, app, 'e1');
	const endedLine = (page) => page.getByRole('status').filter({ hasText: 'The session has ended.' });
	for (const page of [host, ana]) await expect(endedLine(page)).toHaveCount(0);

	const ended = await api.sittings.end(as, { ...fence, op: 'e1-end' });
	expect(ended.state, JSON.stringify(ended)).toBe('ended');
	for (const page of [host, ana]) await expect(endedLine(page)).toBeVisible();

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
