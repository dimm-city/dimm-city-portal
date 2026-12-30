import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHub, hostAndPlayer, createSession, joinSession, received, said, settle, once, written, until, emitAck } from '../fixtures.js';

describe('chat', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	const say = async (from, text, listener = from) => {
		const p = once(listener, 'chatMessage');
		from.emit('sendChat', { op: crypto.randomUUID(), text });
		return /** @type {Promise<any>} */ (p);
	};

	test('the whole room, sender included, gets the message; the name is the seat\'s', async () => {
		const { host, player, joined } = await hostAndPlayer(t, 'Pip');
		const a = once(host, 'chatMessage');
		const b = once(player, 'chatMessage');
		player.emit('sendChat', { op: crypto.randomUUID(), text: "  don't <b>x</b> & more  ", playerName: 'Mallory', playerId: 'x', id: 99 });
		const [ra, rb] = await Promise.all([a, b]);
		assert.deepEqual(ra, rb);
		assert.equal(ra.text, "don't <b>x</b> & more", 'trimmed, not escaped');
		assert.equal(ra.playerName, 'Pip');
		assert.equal(ra.playerId, joined.player.id);
		assert.equal(ra.id, 2, 'after the line that tells of the joining');
		assert.equal(typeof ra.at, 'number');
		assert.deepEqual(Object.keys(ra).sort(), ['at', 'id', 'playerId', 'playerName', 'text']);
	});

	test('ids count up per session', async () => {
		const one = await hostAndPlayer(t);
		const two = await hostAndPlayer(t);
		assert.equal((await say(one.host, 'a')).id, 2);
		assert.equal((await say(one.host, 'b')).id, 3);
		assert.equal((await say(two.host, 'c')).id, 2);
	});

	test('type and length are checked: anything else is an error and is not kept', async () => {
		const { host, player } = await hostAndPlayer(t);
		const bad = [undefined, null, 5, 'text', [], {}, { text: 5 }, { text: null }, { text: ['a'] }, { text: '' }, { text: ' \n\t ' }, { text: 'x'.repeat(501) }, { text: ' ' + 'x'.repeat(501) }];
		for (const payload of bad) {
			const before = received(player, 'error').length;
			player.emit('sendChat', payload);
			await once(player, 'error');
			assert.equal(received(player, 'error').length, before + 1, JSON.stringify(payload));
		}
		// a missing ack or an ack function changes nothing
		const ack = once(host, 'chatMessage');
		player.emit('sendChat', { op: crypto.randomUUID(), text: 'ok' }, 'not a function');
		assert.equal((await ack).text, 'ok');
		const ok = await say(player, 'x'.repeat(500), host);
		assert.equal(ok.text.length, 500);
		const edge = await say(player, ` ${'y'.repeat(500)} `, host);
		assert.equal(edge.text.length, 500);
		assert.equal(said(host).length, 3, 'only the valid messages were broadcast');
	});

	test('a message with an ack is answered: ok once stored, the refusal when it is refused, so the page keeps that text', async () => {
		const { host, player } = await hostAndPlayer(t);
		assert.deepEqual(await emitAck(player, 'sendChat', { op: crypto.randomUUID(), text: 'kept' }), { ok: true });
		assert.equal(received(host, 'chatMessage').at(-1)?.[0].text, 'kept', 'stored and shown before the answer');
		const bad = await emitAck(player, 'sendChat', { op: crypto.randomUUID(), text: '' });
		assert.equal(bad.ok, false);
		assert.match(bad.error, /1 to 500/);
	});

	test('a message sent again with its operation id is one message, and the id is sent to nobody', async () => {
		const { host, player } = await hostAndPlayer(t);
		const message = { op: crypto.randomUUID(), text: 'once' };
		assert.deepEqual(await emitAck(player, 'sendChat', message), { ok: true });
		assert.deepEqual(await emitAck(player, 'sendChat', message), { ok: true });
		const shown = received(host, 'chatMessage').map(([m]) => m).filter((m) => m.text === 'once');
		assert.equal(shown.length, 1, 'one message for the two sends');
		assert.ok(!('op' in shown[0]), 'the id is not shown');
		const refused = await emitAck(player, 'sendChat', { text: 'no id' });
		assert.deepEqual([refused.ok, refused.error], [false, 'Invalid operation id.']);
		// Another seat's message with the same id is its own.
		const before = received(player, 'chatMessage').length;
		assert.deepEqual(await emitAck(host, 'sendChat', message), { ok: true });
		await until(() => received(player, 'chatMessage').length > before, 'the host’s message');
		assert.equal(received(player, 'chatMessage').at(-1)?.[0].text, 'once');
	});

	test('a socket in no session is refused', async () => {
		const loose = await t.connect();
		const p = once(loose, 'error');
		loose.emit('sendChat', { op: crypto.randomUUID(), text: 'hello' });
		assert.match((await p).message, /not at a table/i);
		const { host } = await hostAndPlayer(t);
		await settle();
		assert.equal(said(host).length, 0);
	});

	test('the join payload carries the history, capped at 100; a rejoin gets it too', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		assert.deepEqual(created.chat, []);
		for (let i = 1; i <= 105; i++) player.emit('sendChat', { op: crypto.randomUUID(), text: `m${i}` });
		await expect105(host);
		const late = await t.connect();
		const joined = await joinSession(late, created.sessionId, 'Late');
		assert.equal(joined.chat.length, 100);
		assert.deepEqual([joined.chat[0].text, joined.chat[0].id], ['m7', 8], 'two joinings are lines too');
		assert.deepEqual(joined.chat.slice(-2).map((m) => [m.text, m.id]), [['m105', 106], ['joined the table.', 107]]);
		// a seat taken back through the handshake gets it as well
		const again = await t.connect({ sessionId: created.sessionId, playerId: joined.player.id, secret: joined.secret });
		await settle();
		const [[rejoined]] = received(again, 'sessionJoined');
		assert.equal(rejoined.rejoined, true);
		assert.deepEqual(rejoined.chat, joined.chat);
	});

	test('its writer takes a message away for everyone, the host any they were sent; what the hub noted stays', async () => {
		const { host, player, created } = await hostAndPlayer(t, 'Pip');
		const mine = await say(player, 'oops');
		const theirs = await say(host, 'welcome');
		const remove = (from, id) => emitAck(from, 'chatDelete', { id });
		assert.match((await remove(player, theirs.id)).error, /Only the host or its writer/);
		assert.match((await remove(host, received(host, 'chatMessage')[0][0].id)).error, /Only the host or its writer/, 'the joining');
		assert.deepEqual([await remove(player, mine.id), await remove(player, mine.id)], [{ ok: true }, { ok: true }], 'gone is gone');
		player.emit('sendChat', { op: crypto.randomUUID(), text: 'psst', to: [created.player.id] });
		const secret = await once(player, 'chatMessage');
		const third = await t.connect();
		const late = await joinSession(third, created.sessionId, 'Late');
		assert.deepEqual(written(late.chat).map((m) => m.text), ['welcome']);
		assert.deepEqual(await remove(third, secret.id), { ok: true }, 'one that was not sent to them is as good as none');
		assert.deepEqual(await remove(host, secret.id), { ok: true });
		await until(() => received(player, 'chatDeleted').length === 2, 'the deletions');
		assert.deepEqual(received(player, 'chatDeleted').map(([m]) => m.id), [mine.id, secret.id]);
		assert.deepEqual(received(third, 'chatDeleted'), []);
	});

	test('a new session starts with no history', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		await say(host, 'one');
		host.emit('endSession');
		await once(host, 'sessionEnded');
		const next = await createSession(host);
		assert.deepEqual(next.chat, []);
		assert.equal((await say(host, 'two')).id, 1);
		assert.notEqual(next.sessionId, created.sessionId);
	});

	async function expect105(listener) {
		await until(() => said(listener).length >= 105, '105 chat messages');
	}
});
