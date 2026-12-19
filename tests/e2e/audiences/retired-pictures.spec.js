import { test, expect } from '../helpers/fixtures.js';
import { inApp, state } from '../helpers/portal.js';
import { testRuleSet } from '../../server/testRuleSet.js';

// A fresh Start retires the files only the ended sitting's participations named, so the next sitting may put a file under the same
// id (a site that names a character's portrait by the character does). A page that stayed at the table from one sitting into the
// next must not show what it read under that id before: it reads the file again.

test.use({ hubOptions: { ruleSets: [testRuleSet] } });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
// The same picture with bytes after its end: another file, told apart by its size.
const LATER = Buffer.concat([PNG, Buffer.alloc(40)]);

/** Ana's page reads her character's portrait, the sitting ends and a fresh one starts with another picture under the same id. */
async function portraitAcrossStart(participant, app, { away }) {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	const room = 'rp1';
	expect((await api.rooms.put(as, { room, name: 'Portraits', settings: { ruleset: 'test' } })).ok).toBe(true);
	let fence = { room };
	let n = 0;
	const send = async (command, params) => {
		const answer = await command(as, { ...fence, op: `op-${++n}`, ...params });
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		return answer;
	};
	const start = async () => {
		const started = await api.sittings.start(as, { room, op: `start-${++n}` });
		expect(started.ok, JSON.stringify(started)).toBe(true);
		fence = { room, sitting: started.sitting, generation: started.generation };
	};
	const putFace = async (bytes) => {
		const query = new URLSearchParams({ op: `file-${++n}`, sitting: fence.sitting, generation: String(fence.generation) });
		const put = await app.hub.handler(
			new Request(`http://portal.test/api/rooms/${room}/files/face-rook?${query}`, { method: 'PUT', headers: { authorization: `Bearer ${app.hub.operatorKey}`, 'content-type': 'image/png' }, body: bytes }),
			{ base: '/api' }
		);
		expect(put.status, await put.clone().text()).toBe(200);
	};
	const register = (seat, target) =>
		send(api.targets.put, { target, seat: 'ana', incarnation: seat.incarnation, audience: ['ana'], basics: { name: 'Rook' }, sheet: { type: 'test/sheet', revision: 1, files: ['face-rook'], data: {} } });
	/** The size of what the page shows for the file. */
	const shown = (page) => inApp(page, async ({ m }) => (await (await fetch(await m.pictureUrl('face-rook'))).blob()).size);

	await start();
	const seat = await send(api.seats.put, { seat: 'ana', name: 'Ana' });
	await putFace(PNG);
	await register(seat, 'rook-1');
	// An invitation's seat is not a ticket's: the page stays connected across the End and the next Start.
	const invite = await send(api.seats.invite, { seat: 'ana' });
	const ana = await participant('ana');
	await ana.goto(`${app.url}/?mode=join&session=${room}#seat=ana&secret=${encodeURIComponent(invite.secret)}`);
	await expect.poll(async () => (await state(ana)).inSession).toBe(true);
	expect(await shown(ana)).toBe(PNG.length);

	if (away) {
		await ana.context().setOffline(true);
		await inApp(ana, ({ m }) => m.socket.io.engine.close());
		await expect.poll(() => inApp(ana, ({ m, g }) => g(m.connectionStatus))).toBe('offline');
	}
	expect((await api.sittings.end(as, { ...fence, op: `end-${++n}` })).state).toBe('ended');
	await start();
	await putFace(LATER);
	await register(seat, 'rook-2');
	if (away) {
		await ana.context().setOffline(false);
		await expect.poll(() => inApp(ana, ({ m, g }) => g(m.connectionStatus)), { timeout: 20000 }).toBe('connected');
	}
	expect((await state(ana)).inSession).toBe(true);
	await expect.poll(() => shown(ana)).toBe(LATER.length);
}

test('a page that stays from one sitting into the next reads a file put again under a retired id anew', async ({ participant, app }) => {
	await portraitAcrossStart(participant, app, { away: false });
});

test('so does a page that was offline over the End and the Start and came back', async ({ participant, app }) => {
	await portraitAcrossStart(participant, app, { away: true });
});
