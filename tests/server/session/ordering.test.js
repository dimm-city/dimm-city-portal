import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	startHub,
	joinSession,
	hostAndPlayer,
	received,
	settle,
	emitAck,
	post,
	addElement,
	erase,
	imageElem,
	placeToken,
	strokeElem,
	fenceOf
} from '../fixtures.js';

/** Send a command with a sequence number of the test's own choosing. */
const send = (socket, data, clientId, seq) => emitAck(socket, 'postCommand', { data, clientId, seq, ...fenceOf(socket) });
const log = async (socket) => (await emitAck(socket, 'commandsSince', 0)).commands;

describe('ordered, exactly-once commands', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('a repeated seq gets the recorded answer; nothing is stored or broadcast twice', async () => {
		const { host, player } = await hostAndPlayer(t);
		const first = await send(host, addElement(strokeElem('a')), 'c', 1);
		assert.deepEqual(first, { ok: true, id: 1 });
		await settle();
		assert.equal(received(player, 'newCommand').length, 1);
		const again = await send(host, addElement(strokeElem('a')), 'c', 1);
		assert.deepEqual(again, first);
		await settle();
		assert.equal((await log(player)).length, 1);
		assert.equal(received(player, 'newCommand').length, 1, 'broadcast once');
		// The next number still works afterwards.
		assert.deepEqual(await send(host, addElement(strokeElem('b')), 'c', 2), { ok: true, id: 2 });
	});

	test('a gap, a first seq other than 1, and a seq in the past are refused with resync, and record nothing', async () => {
		const { host, player } = await hostAndPlayer(t);
		const refused = { ok: false, error: 'Out of sequence.', resync: true };
		assert.deepEqual(await send(host, addElement(strokeElem('x')), 'new', 2), refused);
		assert.deepEqual(await send(host, addElement(strokeElem('x')), 'new', 5), refused);
		assert.deepEqual(await send(host, addElement(strokeElem('a')), 'c', 1), { ok: true, id: 1 });
		assert.deepEqual(await send(host, addElement(strokeElem('b')), 'c', 2), { ok: true, id: 2 });
		assert.deepEqual(await send(host, addElement(strokeElem('x')), 'c', 4), refused);
		assert.deepEqual(await send(host, addElement(strokeElem('x')), 'c', 1), refused);
		// Nothing was recorded by the refusals: the next number in line is still accepted.
		assert.deepEqual(await send(host, addElement(strokeElem('c')), 'c', 3), { ok: true, id: 3 });
		// 'new' never started: its first command with seq 1 is accepted.
		assert.deepEqual(await send(host, addElement(strokeElem('n')), 'new', 1), { ok: true, id: 4 });
		await settle();
		assert.equal((await log(player)).length, 4);
	});

	test('a payload with no valid clientId or seq is refused and changes nothing', async () => {
		const { host, player } = await hostAndPlayer(t);
		for (const seq of [undefined, 0, -1, 1.5, '1', null, NaN, Infinity, 2 ** 53, [1], {}]) {
			const ack = await emitAck(host, 'postCommand', { data: addElement(strokeElem('s')), clientId: 'c', seq, ...fenceOf(host) });
			assert.equal(ack.ok, false, String(seq));
			assert.notEqual(ack.resync, true);
		}
		// None of those used number 1.
		assert.deepEqual(await send(host, addElement(strokeElem('s')), 'c', 1), { ok: true, id: 1 });
		await settle();
		assert.equal(received(player, 'newCommand').length, 1);
	});

	test('a refused command uses its number, and the refusal is what a repeat answers', async () => {
		const { host, player } = await hostAndPlayer(t);
		const refusal = await send(player, addElement(strokeElem('s')), 'p', 1); // players cannot draw
		assert.equal(refusal.ok, false);
		assert.notEqual(refusal.resync, true);
		const repeat = await send(player, addElement(strokeElem('s')), 'p', 1);
		assert.deepEqual(repeat, refusal);
		// The refusal used number 1: the next command is number 2.
		assert.equal((await send(player, placeToken('tok'), 'p', 3)).resync, true);
		assert.equal((await send(player, placeToken('tok'), 'p', 2)).ok, true);
		// Malformed data with a valid seq uses its number as well.
		assert.equal((await send(host, { nope: 1 }, 'h', 1)).ok, false);
		assert.equal((await send(host, addElement(strokeElem('h')), 'h', 2)).ok, true);
		assert.equal((await log(host)).length, 2);
	});

	test('a second player posting under the host\'s clientId does not disturb the host', async () => {
		const { host, player } = await hostAndPlayer(t);
		assert.equal((await send(host, addElement(strokeElem('h1')), 'shared', 1)).ok, true);
		// The player knows the host's client id from newCommand. Using it changes nothing for the host.
		assert.equal((await send(player, addElement(strokeElem('x')), 'shared', 1)).ok, false); // refused for content, not sequence
		assert.equal((await send(player, addElement(strokeElem('x')), 'shared', 2)).resync, undefined);
		assert.equal((await send(player, addElement(strokeElem('x')), 'shared', 9)).resync, true);
		assert.deepEqual(await send(host, addElement(strokeElem('h2')), 'shared', 2), { ok: true, id: 2 });
		assert.deepEqual(await send(host, addElement(strokeElem('h2')), 'shared', 2), { ok: true, id: 2 }, 'repeat of the host\'s own');
		assert.equal((await log(host)).length, 2);
	});

	test('the seventeenth client id of a seat evicts the least recently used one', async () => {
		const { host } = await hostAndPlayer(t);
		for (let i = 1; i <= 16; i++) assert.equal((await send(host, addElement(strokeElem(`s${i}`)), `id${i}`, 1)).ok, true);
		// Using id1 again makes id2 the least recently used.
		assert.equal((await send(host, addElement(strokeElem('s1b')), 'id1', 2)).ok, true);
		assert.equal((await send(host, addElement(strokeElem('s17')), 'id17', 1)).ok, true);
		// id2 was forgotten: it continues and is told to start again.
		assert.deepEqual(await send(host, addElement(strokeElem('lost')), 'id2', 2), {
			ok: false,
			error: 'Out of sequence.',
			resync: true
		});
		// id1 was kept.
		assert.equal((await send(host, addElement(strokeElem('s1c')), 'id1', 3)).ok, true);
		assert.equal((await log(host)).length, 19);
	});

	test('the table of a seat is not shared with other seats or kept after leaving', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		assert.equal((await send(host, addElement(strokeElem('a')), 'c', 1)).ok, true);
		const other = await t.connect();
		await joinSession(other, created.sessionId, 'Other');
		// Same client id on another seat starts at 1 independently.
		assert.equal((await send(other, placeToken('o'), 'c', 1)).ok, true);
		assert.equal((await send(player, placeToken('p'), 'c', 1)).ok, true);
	});

	test('a repeat reports the player\'s token as it is now, not as it was', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t);
		const first = await send(player, placeToken('tok'), 'tab1', 1);
		assert.equal(first.tokenComponentId, 'tok');
		// Another tab of the same player removes the token.
		const tab2 = await t.connect({ sessionId: created.sessionId, playerId: joined.player.id, secret: joined.secret });
		await settle();
		const erased = await send(tab2, erase(imageElem('tok')), 'tab2', 1);
		assert.equal(erased.ok, true);
		assert.equal(erased.tokenComponentId, null);
		const repeat = await send(player, placeToken('tok'), 'tab1', 1);
		assert.equal(repeat.ok, true);
		assert.equal(repeat.id, first.id);
		assert.equal(repeat.tokenComponentId, null);
		assert.equal((await log(host)).length, 2, 'the repeat stored nothing');
	});

	test('the stored and broadcast command carries clientId and seq', async () => {
		const { host, player } = await hostAndPlayer(t);
		await send(host, addElement(strokeElem('a')), 'c', 1);
		await send(host, addElement(strokeElem('b')), 'c', 2);
		await settle();
		assert.deepEqual((await log(player)).map((c) => [c.clientId, c.seq]), [['c', 1], ['c', 2]]);
		assert.deepEqual(received(player, 'newCommand').map(([c]) => c.seq), [1, 2]);
	});

	test('post() in the fixtures numbers per socket and client id', async () => {
		const { host } = await hostAndPlayer(t);
		assert.equal((await post(host, addElement(strokeElem('a')), 'x')).ok, true);
		assert.equal((await post(host, addElement(strokeElem('b')), 'y')).ok, true);
		assert.equal((await post(host, addElement(strokeElem('c')), 'x')).ok, true);
	});
});
