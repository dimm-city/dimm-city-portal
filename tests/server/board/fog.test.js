import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHub, createSession, joinSession, hostAndPlayer, received, settle, emitAck, rawEmit } from '../fixtures.js';

const stroke = (op = 'paint', points = [[0, 0], [10, 10]], width = 5) => ({ op, width, points });
const add = (socket, op) => emitAck(socket, 'fogAdd', op);
/** The ack of an event that carries no payload. */
const bare = (socket, event) => socket.timeout(2000).emitWithAck(event);
const changes = (socket) => received(socket, 'fogChanged').map((a) => a[0]);

describe('fog', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('the host adds, undoes and clears; the whole room is told, the host included', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		assert.deepEqual(created.fog, []);
		assert.deepEqual(await add(host, { op: 'cover' }), { ok: true });
		assert.deepEqual(await add(host, stroke('erase', [[1, 2]], 3)), { ok: true });
		await settle();
		const expected = [
			{ type: 'add', op: { op: 'cover' } },
			{ type: 'add', op: { op: 'erase', width: 3, points: [[1, 2]] } }
		];
		assert.deepEqual(changes(player), expected);
		assert.deepEqual(changes(host), expected);
		assert.deepEqual(await bare(host, 'fogUndo'), { ok: true });
		assert.deepEqual(await bare(host, 'fogClear'), { ok: true });
		await settle();
		assert.deepEqual(changes(player).slice(2), [{ type: 'undo' }, { type: 'clear' }]);
		assert.deepEqual(changes(host).slice(2), [{ type: 'undo' }, { type: 'clear' }]);
		// Undo with nothing left is refused and says nothing to the room.
		const result = await bare(host, 'fogUndo');
		assert.equal(result.ok, false);
		await settle();
		assert.equal(changes(player).length, 4);
	});

	test('a player is refused, nothing changes and nobody is told', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		await add(host, { op: 'cover' });
		await settle();
		const before = changes(host).length;
		for (const [event, payload] of [['fogAdd', stroke()], ['fogUndo'], ['fogClear']]) {
			const result = await (payload ? emitAck(player, event, payload) : bare(player, event));
			assert.equal(result.ok, false, event);
			assert.match(result.error, /host/i);
		}
		await settle();
		assert.equal(changes(host).length, before);
		const late = await t.connect();
		assert.deepEqual((await joinSession(late, created.sessionId, 'Late')).fog, [{ op: 'cover' }]);
	});

	test('a socket outside a session is refused', async () => {
		const outsider = await t.connect();
		assert.equal((await add(outsider, { op: 'cover' })).ok, false);
		assert.equal((await bare(outsider, 'fogUndo')).ok, false);
		assert.equal((await bare(outsider, 'fogClear')).ok, false);
	});

	test('malformed operations are refused and leave the list as it was', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const bad = [
			undefined,
			null,
			7,
			'cover',
			[],
			{},
			{ op: 'smudge' },
			{ op: 'paint' },
			stroke('paint', [[0, 0]], 0),
			stroke('paint', [[0, 0]], -1),
			stroke('paint', [[0, 0]], '5'),
			stroke('paint', [[0, 0]], null),
			{ op: 'paint', width: 5 },
			{ op: 'paint', width: 5, points: 'x' },
			{ op: 'paint', width: 5, points: { length: 1 } },
			stroke('paint', [[0]]),
			stroke('paint', [[0, 1, 2]]),
			stroke('paint', [['0', '1']]),
			stroke('paint', [[0, null]]),
			stroke('paint', [{ x: 0, y: 0 }]),
			stroke('paint', [0, 1]),
			stroke('paint', Array.from({ length: 2001 }, () => [0, 0]))
		];
		for (const op of bad) {
			const result = await add(host, op).catch((e) => ({ threw: String(e) }));
			assert.equal(result?.ok, false, JSON.stringify(op)?.slice(0, 80));
		}
		// What JSON cannot carry arrives as null: still refused.
		await rawEmit(host, 'fogAdd', '{"op":"paint","width":1e999,"points":[]}');
		await rawEmit(host, 'fogAdd', '{"op":"paint","width":1,"points":[[1e999,0]]}');
		await settle();
		const late = await t.connect();
		assert.deepEqual((await joinSession(late, created.sessionId)).fog, []);
		// Garbage and a missing ack do not break the handler.
		host.emit('fogAdd');
		host.emit('fogUndo', 'not a function');
		assert.equal((await add(host, { op: 'cover' })).ok, true);
	});

	test('2,000 points are accepted; extra fields are dropped', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const points = Array.from({ length: 2000 }, (_, i) => [i, -i - 1]);
		assert.equal((await add(host, { ...stroke('paint', points), junk: 'x', pad: [1] })).ok, true);
		assert.equal((await add(host, { op: 'cover', width: 9, points: [] })).ok, true);
		const late = await t.connect();
		const fog = (await joinSession(late, created.sessionId)).fog;
		assert.deepEqual(fog, [{ op: 'paint', width: 5, points }, { op: 'cover' }]);
	});

	test('at 1,000 operations the next is refused with a message; undo frees a place', async () => {
		const host = await t.connect();
		await createSession(host);
		for (let i = 0; i < 1000; i++) assert.equal((await add(host, stroke('paint', [[i, 0]]))).ok, true);
		const refused = await add(host, stroke());
		assert.equal(refused.ok, false);
		assert.match(refused.error, /clear/i);
		await settle();
		assert.equal(changes(host).length, 1000);
		assert.equal((await bare(host, 'fogUndo')).ok, true);
		assert.equal((await add(host, stroke())).ok, true);
		assert.equal((await add(host, stroke())).ok, false);
		assert.equal((await bare(host, 'fogClear')).ok, true);
		assert.equal((await add(host, stroke())).ok, true);
	});

	test('past 1 MB of JSON the next is refused; clear and undo give the room back', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const big = () => stroke('paint', Array.from({ length: 2000 }, (_, i) => [i + 0.123456789, -i - 0.987654321]));
		const size = JSON.stringify(big()).length;
		const fits = Math.floor(1000000 / (size + 1));
		for (let i = 0; i < fits; i++) assert.equal((await add(host, big())).ok, true, `op ${i}`);
		const refused = await add(host, big());
		assert.equal(refused.ok, false);
		assert.match(refused.error, /clear/i);
		// A small one that still fits is taken, so the cap is on size and not on a count of large ones.
		const small = (await add(host, { op: 'cover' })).ok;
		const late = await t.connect();
		const fog = (await joinSession(late, created.sessionId)).fog;
		assert.equal(fog.length, fits + (small ? 1 : 0));
		assert.ok(JSON.stringify(fog).length <= 1000000);
		// Undo gives back what the last operation took.
		if (small) assert.equal((await bare(host, 'fogUndo')).ok, true);
		assert.equal((await bare(host, 'fogUndo')).ok, true);
		assert.equal((await add(host, big())).ok, true);
		assert.equal((await add(host, big())).ok, false);
		assert.equal((await bare(host, 'fogClear')).ok, true);
		assert.equal((await add(host, big())).ok, true);
	});

	test('the byte cap is exact, and undo gives back exactly what an operation took', async () => {
		const host = await t.connect();
		await createSession(host);
		/** A paint operation whose JSON is exactly `size` bytes. */
		const opOfSize = (size) => {
			const of = (points, width) => ({ op: 'paint', width, points: Array.from({ length: points }, () => [0, 0]) });
			let points = 1;
			while (JSON.stringify(of(points + 1, 1)).length <= size) points++;
			const rest = size - JSON.stringify(of(points, 1)).length; // 0 to 5: made up in the width's digits
			const op = of(points, rest === 0 ? 1 : rest === 1 ? 10 : Number('1.' + '1'.repeat(rest - 1)));
			assert.equal(JSON.stringify(op).length, size);
			return op;
		};
		// Each operation counts its JSON length plus one: 99 of 10,000 take 990,099, leaving 9,901.
		for (let i = 0; i < 99; i++) assert.equal((await add(host, opOfSize(10000))).ok, true);
		assert.equal((await add(host, opOfSize(9901))).ok, false, 'one byte over');
		assert.equal((await add(host, opOfSize(9900))).ok, true, 'exactly fits');
		assert.equal((await add(host, { op: 'cover' })).ok, false, 'now full');
		assert.equal((await bare(host, 'fogUndo')).ok, true);
		assert.equal((await add(host, opOfSize(9901))).ok, false, 'undo gave back no more than it took');
		assert.equal((await add(host, opOfSize(9900))).ok, true, 'undo gave back all it took');
		assert.equal((await add(host, { op: 'cover' })).ok, false);
	});

	test('the change is sent to the room before the host is answered', async () => {
		const { host } = await hostAndPlayer(t);
		const seenAtAck = await new Promise((resolve) => {
			host.emit('fogAdd', { op: 'cover' }, () => resolve(received(host, 'fogChanged').length));
		});
		assert.equal(seenAtAck, 1);
	});

	test('the join payload carries the list for late joiners and a rejoining host, who still controls it', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		await add(host, { op: 'cover' });
		await add(host, stroke('erase', [[5, 5], [9, 9]], 4));
		const player = await t.connect();
		const joined = await joinSession(player, created.sessionId);
		const list = [{ op: 'cover' }, { op: 'erase', width: 4, points: [[5, 5], [9, 9]] }];
		assert.deepEqual(joined.fog, list);

		host.disconnect();
		const again = await t.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		await settle();
		const rejoined = received(again, 'sessionJoined')[0][0];
		assert.equal(rejoined.rejoined, true);
		assert.deepEqual(rejoined.fog, list);
		assert.equal((await bare(again, 'fogUndo')).ok, true);
		await settle();
		assert.deepEqual(changes(player).at(-1), { type: 'undo' });
		// The list in a later payload is the shortened one.
		const late = await t.connect();
		assert.deepEqual((await joinSession(late, created.sessionId)).fog, [list[0]]);
	});

	test('fog is its own session state: nothing reaches the command log', async () => {
		const { host, player } = await hostAndPlayer(t);
		await add(host, { op: 'cover' });
		await settle();
		assert.deepEqual(await emitAck(player, 'commandsSince', 0), { commands: [], hasMore: false });
		assert.equal(received(player, 'newCommand').length, 0);
	});

	test('another session does not see it', async () => {
		const a = await t.connect();
		await createSession(a);
		const b = await t.connect();
		const other = await createSession(b, 'Other');
		await add(a, { op: 'cover' });
		await settle();
		assert.equal(changes(b).length, 0);
		assert.deepEqual(other.fog, []);
	});
});
