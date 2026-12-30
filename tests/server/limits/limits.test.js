import { test, describe, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
	startHub,
	hostAndPlayer,
	createSession,
	joinSession,
	received,
	settle,
	emitAck,
	once,
	post,
	addElement,
	placeToken,
	transformElement,
	strokeElem,
	imageElem,
	erase,
	countNodes,
	costOf,
	fenceOf,
	removeSeat
} from '../fixtures.js';
import { io as connectClient } from 'socket.io-client';
import { Socket as EngineClient } from 'engine.io-client';
import { DEFAULT_LIMITS } from '../../../src/lib/server/PortalServer.js';
import { takeToken, forgetFull } from '../../../src/lib/server/rateLimit.js';

// Time stands still until a test moves it (`tick`), so nothing here waits on a clock and no refill
// can happen between two of a test's steps. Only `Date` is replaced; timers and sockets run as usual.
mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
after(() => mock.timers.reset());
const tick = (/** @type {number} */ ms) => mock.timers.tick(ms);

/** A bucket rule that never refills within a test. */
const never = (/** @type {number} */ burst) => ({ burst, perSecond: 0.000001 });

/** @type {Awaited<ReturnType<typeof startHub>>[]} */
const hubs = [];
/** @param {Record<string, any>} [limits] @param {Record<string, any>} [options] */
const hubWith = async (limits = {}, options = {}) => {
	const t = await startHub({ limits, ...options });
	hubs.push(t);
	return t;
};
after(async () => {
	for (const t of hubs) await t.close();
});

const stroke = (id) => ({ ...strokeElem(id), zIndex: 1 });
const slow = (/** @type {any} */ ack) => {
	assert.equal(ack.ok, false);
	assert.equal(typeof ack.error, 'string');
	assert.equal(Number.isInteger(ack.retryAfterMs) && ack.retryAfterMs > 0, true, `retryAfterMs ${ack.retryAfterMs}`);
};
/** An event with no ack that is refused: the caller's next `error`. */
const nextError = (/** @type {any} */ socket) => once(socket, 'error');

describe('the limits option', () => {
	test('is checked when the hub is made', async () => {
		for (const limits of [5, 'no', null, [], { chat: 5 }, { chat: null }, { chat: { burst: 0 } }, { chat: { perSecond: 0 } }, { chat: { burst: NaN } }, { chat: { burst: '5' } }, { chat: { burst: true } }, { chat: { perSecond: '2' } }, { sessions: 0 }, { sessions: 'a' }, { sessions: null }, { totalLogBytes: -1 }, { addressShare: 0 }, { addressShare: '1' }, { playerShare: 0 }, { address: 'x' }, { address: null }]) {
			await assert.rejects(startHub({ limits }), TypeError, JSON.stringify(limits));
		}
		for (const limits of [undefined, false, {}, { chat: Infinity }, { chat: { burst: 2 } }, { sessions: Infinity, playerShare: Infinity }, { address: () => 'a' }]) {
			(await startHub({ limits })).close();
		}
	});

	test('a rule may name one of its two numbers; the other keeps its default', async () => {
		const t = await hubWith({ chat: { burst: 1 } });
		const { host } = await hostAndPlayer(t);
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'a' });
		await once(host, 'chatMessage');
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'b' });
		const error = await nextError(host);
		// The default is 30 a minute, so the wait is two seconds, not the 1,000,000 s of "never".
		assert.equal(error.retryAfterMs, 2000);
	});

	test('false switches every limit off; Infinity switches one off', async () => {
		const off = await hubWith(false);
		const a = await hostAndPlayer(off);
		for (let i = 0; i < 40; i++) a.host.emit('sendChat', { op: crypto.randomUUID(), text: `m${i}` });
		await settle(100);
		assert.equal(received(a.host, 'chatMessage').length, 40);
		assert.equal(received(a.host, 'error').length, 0);

		const one = await hubWith({ chat: Infinity, diceRolls: never(1) });
		const b = await hostAndPlayer(one);
		for (let i = 0; i < 40; i++) b.host.emit('sendChat', { op: crypto.randomUUID(), text: `m${i}` });
		b.host.emit('requestDiceRoll', { expression: '1d6' });
		b.host.emit('requestDiceRoll', { expression: '1d6' });
		await nextError(b.host);
		assert.equal(received(b.host, 'chatMessage').length, 40);
		assert.equal(received(b.host, 'error').length, 1, 'only the dice are limited');
	});
});

describe('live sessions in the process', () => {
	test('a session over the cap is refused, and room is made when one ends', async () => {
		const t = await hubWith({ sessions: 2, addressShare: Infinity });
		const a = await t.connect();
		const created = await createSession(a);
		const b = await t.connect();
		await createSession(b);
		const c = await t.connect();
		c.emit('createSession', { name: 'x', player: { name: 'C' } });
		const error = await nextError(c);
		assert.match(error.message, /limit/);
		assert.equal(error.action, 'createSession');
		assert.equal('retryAfterMs' in error, false, 'waiting does not free a cap');
		assert.equal(received(c, 'sessionCreated').length, 0);
		// Joining a live session is not creating one.
		const joined = await t.connect();
		assert.equal((await joinSession(joined, created.sessionId)).rejoined, false);
		a.emit('endSession');
		await once(a, 'sessionEnded');
		c.emit('createSession', { name: 'x', player: { name: 'C' } });
		await once(c, 'sessionCreated');
	});
});

describe('per client address', () => {
	test('sessions created: counted per address, not per socket; refilled with time', async () => {
		const t = await hubWith({ createSession: { burst: 2, perSecond: 1 } });
		// Three sockets, one address.
		for (let i = 0; i < 2; i++) await createSession(await t.connect());
		const third = await t.connect();
		third.emit('createSession', { name: 'x', player: { name: 'C' } });
		const error = await nextError(third);
		assert.equal(error.action, 'createSession');
		assert.equal(typeof error.message, 'string');
		assert.equal(error.retryAfterMs, 1000);
		assert.equal(received(third, 'sessionCreated').length, 0);
		tick(error.retryAfterMs);
		await createSession(third);
	});

	test('joins: counted per address; a refused join changes nothing', async () => {
		const t = await hubWith({ joinSession: { burst: 2, perSecond: 1 } });
		const host = await t.connect();
		const { sessionId } = await createSession(host);
		await joinSession(await t.connect(), sessionId);
		await joinSession(await t.connect(), sessionId);
		const late = await t.connect();
		late.emit('joinSession', { sessionId, player: { name: 'Late' } });
		const error = await nextError(late);
		assert.equal(error.action, 'joinSession');
		assert.equal(error.retryAfterMs, 1000);
		assert.equal(received(late, 'sessionJoined').length, 0);
		await settle(30);
		assert.equal(received(host, 'playersUpdated').at(-1)[0].players.length, 2, 'no seat was made');
		tick(1000);
		assert.equal((await joinSession(late, sessionId)).rejoined, false);
	});

	test('two addresses do not share a count; the address comes from limits.address', async () => {
		const seen = [];
		const t = await hubWith({
			createSession: never(1),
			address: (/** @type {any} */ handshake) => (seen.push(handshake.auth.who), handshake.auth.who)
		});
		await createSession(await t.connect({ who: 'a' }));
		await createSession(await t.connect({ who: 'b' }));
		const again = await t.connect({ who: 'a' });
		again.emit('createSession', { name: 'x', player: { name: 'A' } });
		assert.equal((await nextError(again)).action, 'createSession');
		assert.deepEqual(seen, ['a', 'b', 'a']);
	});

	test('the default address is the connection\'s own; a throwing address function falls back to it', async () => {
		for (const limits of [{ createSession: never(1) }, { createSession: never(1), address: () => { throw new Error('no header'); } }]) {
			const t = await hubWith(limits);
			await createSession(await t.connect());
			const second = await t.connect();
			second.emit('createSession', { name: 'x', player: { name: 'B' } });
			assert.equal((await nextError(second)).action, 'createSession');
		}
	});

	test('two hubs in one process count separately', async () => {
		const one = await hubWith({ createSession: never(1) });
		const two = await hubWith({ createSession: never(1) });
		await createSession(await one.connect());
		await createSession(await two.connect());
	});

	test('a full bucket is forgotten, up to the oldest one that is not full yet', () => {
		const rule = { burst: 2, perSecond: 1 };
		/** @type {Map<string, any>} */
		const buckets = new Map();
		takeToken(buckets, 'b', rule);
		takeToken(buckets, 'b', rule); // b is empty, and the oldest use
		tick(500);
		takeToken(buckets, 'a', rule); // a has one left
		forgetFull(buckets, rule);
		assert.deepEqual([...buckets.keys()], ['b', 'a'], 'nothing has refilled yet');
		tick(1000); // b has 1.5, a is full
		forgetFull(buckets, rule);
		assert.deepEqual([...buckets.keys()], ['b', 'a'], 'the oldest use is not full yet, and stops the sweep');
		tick(500); // b is full too
		forgetFull(buckets, rule);
		assert.equal(buckets.size, 0);
	});

	test('how long to wait is how long until the next token', () => {
		const rule = { burst: 1, perSecond: 4 };
		const buckets = new Map();
		assert.equal(takeToken(buckets, 'a', rule), 0);
		assert.equal(takeToken(buckets, 'a', rule), 250);
		tick(100);
		assert.equal(takeToken(buckets, 'a', rule), 150);
		tick(150);
		assert.equal(takeToken(buckets, 'a', rule), 0);
	});
});

describe('canvas commands', () => {
	test('a host seat: refused through the ack, the number is used, the next command is in sequence', async () => {
		const t = await hubWith({ hostCommands: { burst: 2, perSecond: 1 } });
		const { host, player } = await hostAndPlayer(t);
		assert.equal((await post(host, addElement(stroke('s1')))).ok, true);
		assert.equal((await post(host, addElement(stroke('s2')))).ok, true);
		const refused = await post(host, addElement(stroke('s3')));
		slow(refused);
		assert.equal(refused.retryAfterMs, 1000);
		await settle(30);
		assert.equal(received(player, 'newCommand').length, 2, 'the refused command was not broadcast');
		// A repeat of the refused number gets the same answer and takes no token.
		assert.deepEqual(await emitAck(host, 'postCommand', { data: addElement(stroke('s3')), clientId: 'c1', seq: 3, ...fenceOf(host) }), refused);
		tick(refused.retryAfterMs);
		const next = await post(host, addElement(stroke('s3')));
		assert.deepEqual(next, { ok: true, id: 3 });
		assert.equal(received(player, 'newCommand').length, 3);
	});

	test('a player seat has its own, smaller rule, and learns its token from a refusal', async () => {
		const t = await hubWith({ hostCommands: never(5), playerCommands: never(2) });
		const { host, player } = await hostAndPlayer(t);
		assert.equal((await post(player, placeToken('t1'))).ok, true);
		assert.equal((await post(player, transformElement('t1'))).ok, true);
		const refused = await post(player, transformElement('t1'));
		slow(refused);
		assert.equal(refused.tokenComponentId, 't1');
		for (let i = 0; i < 5; i++) assert.equal((await post(host, addElement(stroke(`h${i}`)))).ok, true);
		slow(await post(host, addElement(stroke('h5'))));
	});

	test('a scene load takes from the host\'s command rule: past it the load is refused and no seat is asked for a token', async () => {
		const t = await hubWith({ hostCommands: never(4) });
		const { host, player } = await hostAndPlayer(t);
		// The rule's bucket is the one the host's other table writes take from too: load until it is empty
		let loaded = 0;
		let answer;
		while ((answer = await emitAck(host, 'sceneLoaded')).ok && loaded < 5) assert.equal(answer.scene, ++loaded);
		slow(answer);
		assert.ok(loaded >= 1 && loaded <= 4);
		await settle(30);
		assert.equal(received(player, 'tokenWanted').length, loaded, 'the refused load asked nobody');
	});

	test('the count belongs to the seat: a new socket does not reset it', async () => {
		const t = await hubWith({ playerCommands: never(2), chat: never(2) });
		const { player, joined } = await hostAndPlayer(t);
		assert.equal((await post(player, placeToken('t1'))).ok, true);
		assert.equal((await post(player, transformElement('t1'))).ok, true);
		player.emit('sendChat', { op: crypto.randomUUID(), text: 'a' });
		player.emit('sendChat', { op: crypto.randomUUID(), text: 'b' });
		await once(player, 'chatMessage');
		player.disconnect();
		await settle(30);
		const back = await t.connect({ sessionId: joined.sessionId, playerId: joined.player.id, secret: joined.secret });
		await settle(40);
		assert.equal(received(back, 'sessionJoined')[0][0].rejoined, true);
		// A new client id starts at seq 1; it is the same seat, so the same bucket.
		slow(await post(back, transformElement('t1'), 'c2'));
		back.emit('sendChat', { op: crypto.randomUUID(), text: 'c' });
		assert.equal((await nextError(back)).action, 'sendChat');
	});
});

describe('a player seat\'s share of the retained log', () => {
	test('commands: a quarter of maxCommands; the host is not held to it; a compaction frees it', async () => {
		const t = await hubWith({}, { maxCommands: 8, compactAfterCommands: 3 });
		const { host, player } = await hostAndPlayer(t);
		assert.equal((await post(player, placeToken('t1'))).ok, true);
		assert.equal((await post(player, transformElement('t1'))).ok, true);
		const refused = await post(player, transformElement('t1'));
		assert.equal(refused.ok, false);
		assert.match(refused.error, /share/);
		assert.equal(refused.retryAfterMs, undefined, 'a share is freed by a compaction, not by waiting');
		assert.equal(refused.tokenComponentId, 't1');
		// The host still can: 6 more commands fit under maxCommands.
		for (let i = 0; i < 2; i++) assert.equal((await post(host, addElement(stroke(`h${i}`)))).ok, true);
		// 4 retained commands: a snapshot is wanted. The host sends one that covers all of them.
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 2, count: 0 })).ok, true);
		assert.deepEqual(await host.timeout(2000).emitWithAck('snapshotEnd'), { ok: true, wanted: false });
		assert.equal((await post(player, transformElement('t1'))).ok, true, 'the share is counted again');
		assert.equal((await post(player, transformElement('t1'))).ok, true);
		assert.equal((await post(player, transformElement('t1'))).ok, false);
	});

	test('bytes: a quarter of maxLogBytes', async () => {
		// Room for exactly one placement in a player's quarter, and a lot more for the host.
		const one = costOf(1, 'p'.repeat(36), 'c1', placeToken('t1'));
		const t = await hubWith({}, { maxLogBytes: 4 * one });
		const { host, player } = await hostAndPlayer(t);
		const placed = await post(player, placeToken('t1'));
		assert.equal(placed.ok, true, placed.error);
		const refused = await post(player, transformElement('t1'));
		assert.equal(refused.ok, false);
		assert.match(refused.error, /share/);
		assert.equal((await post(host, addElement(stroke('h1')))).ok, true);
	});

	test('a removed seat takes its count with it, and a new seat starts at zero', async () => {
		const t = await hubWith({}, { maxCommands: 8 });
		const host = await t.connect();
		const created = await createSession(host);
		const first = await t.connect();
		const seated = await joinSession(first, created.sessionId);
		await post(first, placeToken('t1'));
		await post(first, transformElement('t1'));
		assert.equal((await post(first, transformElement('t1'))).ok, false);
		await removeSeat(host, seated.player.id);
		const second = await t.connect();
		await joinSession(second, created.sessionId);
		assert.equal((await post(second, placeToken('t2'))).ok, true);
		assert.equal((await post(second, transformElement('t2'))).ok, true);
	});
});

describe('the total log cost across sessions', () => {
	test('a command over the total is refused like one over maxLogBytes; ending a session makes room', async () => {
		const probe = await hubWith({});
		const { created: pc } = await hostAndPlayer(probe);
		const cost = costOf(1, pc.player.id, 'c1', addElement(stroke('a')));
		const t = await hubWith({ totalLogBytes: Math.floor(cost * 2.5), addressShare: Infinity });
		const one = await t.connect();
		await createSession(one);
		const two = await t.connect();
		await createSession(two);
		assert.equal((await post(one, addElement(stroke('a')))).ok, true);
		assert.equal((await post(two, addElement(stroke('b')))).ok, true);
		const refused = await post(two, addElement(stroke('c')));
		assert.equal(refused.ok, false);
		assert.match(refused.error, /no room/);
		assert.equal(refused.retryAfterMs, undefined);
		one.emit('endSession');
		await once(one, 'sessionEnded');
		assert.equal((await post(two, addElement(stroke('c')))).ok, true);
	});

	test('a snapshot upload counts while it lasts: a part over the total is refused', async () => {
		const t = await hubWith({ totalLogBytes: 3000, addressShare: Infinity }, { compactAfterCommands: 1 });
		const { host } = await hostAndPlayer(t);
		const element = (id) => ({ ...stroke(id), data: [] });
		await post(host, addElement(element('a')));
		await post(host, addElement(element('b')));
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 2, clientId: 'c1', seq: 2, count: 40 })).ok, true);
		let refused = null;
		for (let i = 0; i < 40 && !refused; i++) {
			const ack = await emitAck(host, 'snapshotPart', { elements: [element(`e${i}`)] });
			if (!ack.ok) refused = ack;
		}
		assert.ok(refused, 'the parts reached the total');
		assert.match(refused.error, /no room/);
		assert.equal(refused.wanted, true);
		// The upload is over; the retained commands were not touched.
		assert.equal((await emitAck(host, 'snapshotEnd')).ok, false);
		assert.equal((await emitAck(host, 'commandsSince', 0)).commands.length, 2);
	});
});

describe('reads', () => {
	test('commandsSince and snapshotPage share one bucket per seat; a refusal says when to ask again', async () => {
		const t = await hubWith({ reads: { burst: 2, perSecond: 1 } }, { compactAfterCommands: 1 });
		const { host, player } = await hostAndPlayer(t);
		assert.equal((await emitAck(player, 'commandsSince', 0)).ok, undefined);
		assert.equal((await emitAck(player, 'snapshotPage', { offset: 0 })).ok, undefined);
		const refused = await emitAck(player, 'commandsSince', 0);
		slow(refused);
		assert.equal(refused.commands, undefined, 'not mistaken for the end of the log');
		const refusedPage = await emitAck(player, 'snapshotPage', { offset: 0 });
		slow(refusedPage);
		assert.equal(refusedPage.elements, undefined, 'not mistaken for a compaction');
		// The host's seat has its own bucket.
		assert.deepEqual(await emitAck(host, 'commandsSince', 0), { commands: [], hasMore: false });
		tick(refused.retryAfterMs);
		assert.deepEqual(await emitAck(player, 'commandsSince', 0), { commands: [], hasMore: false });
	});

	test('a socket in no session gets the plain answer, and no bucket is made for it', async () => {
		const t = await hubWith({ reads: never(1) });
		const outsider = await t.connect();
		for (let i = 0; i < 3; i++) {
			assert.deepEqual(await emitAck(outsider, 'commandsSince', 0), { commands: [], hasMore: false });
		}
	});
});

describe('dice, chat and fog', () => {
	test('dice rolls: no ack, so an error with the action and the wait', async () => {
		const t = await hubWith({ diceRolls: { burst: 2, perSecond: 1 } });
		const { host, player } = await hostAndPlayer(t);
		player.emit('requestDiceRoll', { expression: '1d6' });
		player.emit('requestDiceRoll', { expression: '1d6' });
		player.emit('requestDiceRoll', { expression: '1d6' });
		const error = await nextError(player);
		assert.deepEqual(Object.keys(error).sort(), ['action', 'message', 'retryAfterMs']);
		assert.equal(error.action, 'requestDiceRoll');
		assert.equal(error.retryAfterMs, 1000);
		await settle(30);
		assert.equal(received(host, 'diceRollResult').length, 2);
		// The host's seat has its own.
		host.emit('requestDiceRoll', { expression: '1d6' });
		await once(host, 'diceRollResult');
		tick(1000);
		player.emit('requestDiceRoll', { expression: '1d6' });
		await once(player, 'diceRollResult');
	});

	test('chat: refused with an error, nothing is stored, and a late joiner does not see it', async () => {
		const t = await hubWith({ chat: { burst: 2, perSecond: 1 } });
		const { host, player, created } = await hostAndPlayer(t);
		for (const text of ['a', 'b', 'c']) player.emit('sendChat', { op: crypto.randomUUID(), text });
		const error = await nextError(player);
		assert.equal(error.action, 'sendChat');
		assert.equal(error.retryAfterMs, 1000);
		await settle(30);
		assert.deepEqual(received(host, 'chatMessage').map((a) => a[0].text), ['a', 'b']);
		const late = await t.connect();
		assert.deepEqual((await joinSession(late, created.sessionId)).chat.map((m) => m.text), ['a', 'b']);
		// With an ack, the refusal is the answer too: the page keeps that text.
		const answer = await player.timeout(2000).emitWithAck('sendChat', { op: crypto.randomUUID(), text: 'd' });
		assert.deepEqual([answer.ok, typeof answer.retryAfterMs], [false, 'number']);
		tick(1000);
		player.emit('sendChat', { op: crypto.randomUUID(), text: 'd' });
		assert.equal((await once(player, 'chatMessage')).text, 'd');
	});

	test('fog: the host seat has its own bucket, answered through the ack; a player is refused for not being host and is not counted', async () => {
		const t = await hubWith({ fog: { burst: 3, perSecond: 1 } });
		const { host, player } = await hostAndPlayer(t);
		for (let i = 0; i < 5; i++) {
			const denied = await emitAck(player, 'fogAdd', { op: 'cover' });
			assert.match(denied.error, /host/);
			assert.equal(denied.retryAfterMs, undefined);
		}
		assert.deepEqual(await emitAck(host, 'fogAdd', { op: 'cover' }), { ok: true });
		assert.deepEqual(await host.timeout(2000).emitWithAck('fogUndo'), { ok: true });
		assert.deepEqual(await host.timeout(2000).emitWithAck('fogClear'), { ok: true });
		const refused = await emitAck(host, 'fogAdd', { op: 'cover' });
		slow(refused);
		assert.equal(refused.retryAfterMs, 1000);
		slow(await host.timeout(2000).emitWithAck('fogUndo'));
		slow(await host.timeout(2000).emitWithAck('fogClear'));
		await settle(30);
		assert.equal(received(player, 'fogChanged').length, 3, 'a refused change is not sent');
		tick(1000);
		assert.deepEqual(await emitAck(host, 'fogAdd', { op: 'cover' }), { ok: true });
	});

	test('a scene load: one fogClear and 1,000 fogAdd at once, then canvas commands, are not refused by the defaults', async () => {
		const t = await hubWith({});
		const { host } = await hostAndPlayer(t);
		const sent = [emitAck(host, 'fogClear', undefined)];
		for (let i = 0; i < 1000; i++) sent.push(emitAck(host, 'fogAdd', { op: 'paint', width: 3, points: [[i, i]] }));
		const answers = await Promise.all(sent);
		assert.equal(answers.filter((a) => a.ok).length, 1001, JSON.stringify(answers.find((a) => !a.ok)));
		// The canvas follows: 500 elements, a command each.
		for (let i = 0; i < 500; i++) {
			const ack = await post(host, addElement(stroke(`e${i}`)));
			assert.equal(ack.ok, true, `${i}: ${ack.error}`);
		}
	});
});

// ---- what the first review found --------------------------------------------------------------

/** Create a session as the first of `who`'s sockets: who an address is comes from the handshake's auth. */
const byWho = { address: (/** @type {any} */ handshake) => handshake.auth.who };
const asHost = async (/** @type {any} */ t, who = 'h') => {
	const host = await t.connect({ who });
	return { host, created: await createSession(host) };
};
const stroke1 = (/** @type {string} */ id) => addElement(stroke(id));

describe('the defaults', () => {
	test('every default is the one in the table of spec 4', () => {
		assert.deepEqual(DEFAULT_LIMITS, {
			connections: 2000,
			sessions: 200,
			totalLogBytes: 1024 * 1024 * 1024,
			unreadBytes: 64 * 1024 * 1024,
			totalUnreadBytes: 1024 * 1024 * 1024,
			addressShare: 0.25,
			playerShare: 0.25,
			createSession: { burst: 10, perSecond: 10 / 3600 },
			joinSession: { burst: 30, perSecond: 0.5 },
			hostCommands: { burst: 600, perSecond: 100 },
			playerCommands: { burst: 60, perSecond: 20 },
			reads: { burst: 100, perSecond: 20 },
			diceRolls: { burst: 10, perSecond: 1 },
			chat: { burst: 10, perSecond: 0.5 },
			fog: { burst: 2002, perSecond: 100 }
		});
	});

	test('the fog allowance refills one scene load in ten seconds', async () => {
		const t = await hubWith({});
		const { host } = await hostAndPlayer(t);
		const load = async () => {
			const sent = [emitAck(host, 'fogClear', undefined)];
			for (let i = 0; i < 1000; i++) sent.push(emitAck(host, 'fogAdd', { op: 'paint', width: 3, points: [[i, i]] }));
			return (await Promise.all(sent)).filter((a) => a.ok).length;
		};
		assert.equal(await load(), 1001);
		assert.equal(await load(), 1001, 'two loads fit the burst');
		tick(10_100);
		assert.equal(await load(), 1001, 'ten seconds later a third does');
	});
});

describe('one address and the caps of the whole process', () => {
	test('live sessions: an address holds at most its share, and another address can still create', async () => {
		const t = await hubWith({ sessions: 8, addressShare: 0.25, ...byWho });
		for (let i = 0; i < 2; i++) await asHost(t, 'a');
		const third = await t.connect({ who: 'a' });
		third.emit('createSession', { name: 'x', player: { name: 'A' } });
		const error = await nextError(third);
		assert.equal(error.action, 'createSession');
		assert.equal('retryAfterMs' in error, false);
		await asHost(t, 'b');
		third.close();
	});

	test('the total log cost: an address holds at most its share, across its sessions', async () => {
		const cost = costOf(1, 'p'.repeat(36), 'c1', stroke1('a'));
		const t = await hubWith({ totalLogBytes: Math.floor(cost * 4.5), addressShare: 0.5, ...byWho });
		const a1 = await asHost(t, 'a');
		const a2 = await asHost(t, 'a');
		assert.equal((await post(a1.host, stroke1('a'))).ok, true);
		assert.equal((await post(a1.host, stroke1('b'))).ok, true);
		const refused = await post(a2.host, stroke1('a'));
		assert.equal(refused.ok, false);
		assert.match(refused.error, /no room/);
		assert.equal('retryAfterMs' in refused, false);
		// Another address has the rest.
		const b = await asHost(t, 'b');
		assert.equal((await post(b.host, stroke1('a'))).ok, true);
		assert.equal((await post(b.host, stroke1('b'))).ok, true);
	});
});

/** Upload `elements` as a snapshot of everything the host has posted as client c1 (`seq` of them). */
const upload = async (/** @type {any} */ host, /** @type {number} */ seq, /** @type {any[]} */ elements, uptoId = seq) => {
	const begin = await emitAck(host, 'snapshotBegin', { uptoId, clientId: 'c1', seq, count: elements.length });
	if (!begin.ok) return { begin };
	const parts = [];
	for (const element of elements) parts.push(await emitAck(host, 'snapshotPart', { elements: [element] }));
	return { begin, parts, end: parts.every((p) => p.ok) ? await host.timeout(2000).emitWithAck('snapshotEnd') : null };
};
const small = (/** @type {string} */ id) => ({ id, name: 'stroke', zIndex: 1 });

describe('snapshots and the total', () => {
	test('a session at the total can still compact, and then post again', async () => {
		const cost = costOf(1, 'p'.repeat(36), 'c1', stroke1('a'));
		const t = await hubWith({ totalLogBytes: Math.floor(cost * 5.1), addressShare: Infinity }, { compactAfterCommands: 2 });
		const { host } = await asHost(t);
		for (let i = 0; i < 5; i++) assert.equal((await post(host, stroke1('abcde'[i]))).ok, true);
		const full = await post(host, stroke1('f'));
		assert.match(full.error, /no room/);
		const { begin, parts, end } = await upload(host, 6, [small('a'), small('b')], 5);
		assert.deepEqual([begin.ok, parts.map((p) => p.ok), end.ok], [true, [true, true], true], JSON.stringify([begin, parts, end]));
		assert.equal((await post(host, stroke1('g'))).ok, true);
	});

	test('a snapshot bigger than its log counts by the difference: refused at the part, or at the end', async () => {
		const ids = Array.from({ length: 24 }, (_, i) => `e${i}`.padEnd(128, 'x'));
		const elements = ids.map((id) => small(id));
		const one = costOf(1, 'p'.repeat(36), 'c1', stroke1('a'));
		const log = 2 * one;
		const uploadCost = elements.reduce((n, e) => n + JSON.stringify(e).length + 64 * countNodes(e), 0);
		const entries = ids.reduce((n, id) => n + JSON.stringify(id).length + 64, 0) + 2 * (1 + 64);
		// What the parts add above the log is `uploadCost - log`; with the ownership entries, `uploadCost + entries - log`.
		const total = log + (uploadCost - log) + Math.floor(entries / 2);
		const t = await hubWith({ totalLogBytes: total, addressShare: Infinity }, { compactAfterCommands: 1 });
		const { host } = await asHost(t);
		await post(host, stroke1('a'));
		await post(host, stroke1('b'));
		const atEnd = await upload(host, 2, elements);
		assert.deepEqual(atEnd.parts.map((p) => p.ok), elements.map(() => true), 'every part fits');
		assert.equal(atEnd.end.ok, false);
		assert.match(atEnd.end.error, /no room/);
		assert.equal((await emitAck(host, 'commandsSince', 0)).commands.length, 2, 'nothing was dropped');
		// Without the room for the parts either: refused at a part.
		const tight = await hubWith({ totalLogBytes: log + Math.floor((uploadCost - log) / 2), addressShare: Infinity }, { compactAfterCommands: 1 });
		const other = await asHost(tight);
		await post(other.host, stroke1('a'));
		await post(other.host, stroke1('b'));
		const atPart = await upload(other.host, 2, elements);
		assert.equal(atPart.parts.some((p) => p.ok === false), true);
	});
});

describe('compacting when full', () => {
	const token = (/** @type {string} */ id, /** @type {number} */ n) => ({ ...imageElem(id), data: { ...imageElem(id).data, label: 'A'.repeat(n) } });
	/** Several seats, one after the other, place and erase a token until the host is asked for a snapshot (or the seats run out). */
	const churn = async (/** @type {any} */ t, /** @type {any} */ host, /** @type {string} */ sessionId) => {
		const griefer = await t.connect({ who: 'g' });
		const asked = received(host, 'snapshotWanted').length;
		let k = 0;
		for (let seat = 1; seat <= 8 && received(host, 'snapshotWanted').length === asked; seat++) {
			await joinSession(griefer, sessionId, `Griefer ${seat}`);
			for (let i = 0; i < 12 && received(host, 'snapshotWanted').length === asked; i++) {
				const id = `tok${k++}`;
				const placed = await post(griefer, addElement(token(id, 1500)), `seat${seat}`);
				if (!placed.ok) break; // this seat's share is used, or the session is full
				await post(griefer, erase(token(id, 4)), `seat${seat}`);
				await settle(5);
			}
			griefer.emit('leaveSession');
			await settle(30);
		}
		await settle(30);
		return received(host, 'snapshotWanted').length - asked;
	};
	/** The host has been sent `snapshotWanted` `times` times. */
	const wasAsked = async (/** @type {any} */ host, /** @type {number} */ times) => {
		await settle(60);
		assert.equal(received(host, 'snapshotWanted').length, times);
	};
	const compact = async (/** @type {any} */ host, /** @type {number} */ seq, elements = /** @type {any[]} */ ([]), since = 0) => {
		const lastId = (await emitAck(host, 'commandsSince', since)).commands.at(-1).id;
		const done = await upload(host, seq, elements, lastId);
		assert.equal(done.begin.ok, true, JSON.stringify(done.begin));
		assert.equal((done.end ?? await host.timeout(2000).emitWithAck('snapshotEnd')).ok, true);
	};

	test('a log filled by several seats asks the host for a snapshot, and after it everyone can post', async () => {
		const t = await hubWith({}, { maxLogBytes: 40_000 });
		const { host, created } = await asHost(t);
		assert.equal(await churn(t, host, created.sessionId), 1, 'the host was asked for a snapshot, with far fewer than 2,000 commands');
		await compact(host, 0);
		assert.equal((await post(host, stroke1('h1'))).ok, true);
		const late = await t.connect({ who: 'l' });
		await joinSession(late, created.sessionId, 'Late');
		assert.equal((await post(late, addElement(token('mine', 1500)))).ok, true);
	});

	test('the same when the session\'s snapshot already costs more than half of maxLogBytes', async () => {
		const t = await hubWith({}, { maxLogBytes: 40_000, compactAfterCommands: 1 });
		const { host, created } = await asHost(t);
		const map = { ...token('map', 25_000), zIndex: 1 };
		assert.equal((await post(host, addElement(map))).ok, true);
		assert.equal((await post(host, stroke1('s'))).ok, true);
		await wasAsked(host, 1);
		await compact(host, 2, [map, { ...strokeElem('s'), zIndex: 1 }]);
		const before = received(host, 'snapshotWanted').length;
		assert.equal(before, 1);
		// Less than half of maxLogBytes is left for retained commands, so the old trigger could never fire.
		assert.equal(await churn(t, host, created.sessionId), 1, 'a refusal asks again');
		await compact(host, 2, [map, { ...strokeElem('s'), zIndex: 1 }], 2);
		assert.equal((await post(host, stroke1('h1'))).ok, true);
	});

	test('a seat at its share asks for a snapshot', async () => {
		const t = await hubWith({}, { maxCommands: 4, compactAfterCommands: 100 });
		const { host, created } = await asHost(t);
		const player = await t.connect({ who: 'p' });
		await joinSession(player, created.sessionId);
		assert.equal((await post(player, placeToken('t1'))).ok, true, 'a quarter of 4 is one command');
		assert.match((await post(player, transformElement('t1'))).error, /share/);
		await wasAsked(host, 1);
	});

	test('a session at maxCommands asks for a snapshot, and after it the host can post', async () => {
		const t = await hubWith({}, { maxCommands: 4, compactAfterCommands: 100 });
		const { host } = await asHost(t);
		for (const id of 'abcd') assert.equal((await post(host, stroke1(id))).ok, true);
		assert.match((await post(host, stroke1('e'))).error, /command limit/);
		await wasAsked(host, 1);
		const done = await upload(host, 5, [{ id: 'a', name: 'stroke', zIndex: 1 }], 4);
		assert.equal(done.end?.ok, true, JSON.stringify(done));
		assert.equal((await post(host, stroke1('f'))).ok, true);
	});

	test('a command refused with retained commands that cost exactly as much as it does asks for a snapshot', async () => {
		const cost = costOf(1, 'p'.repeat(36), 'c1', stroke1('a'));
		const t = await hubWith({}, { maxLogBytes: Math.floor(cost * 1.5), compactAfterCommands: 100 });
		const { host } = await asHost(t);
		assert.equal((await post(host, stroke1('a'))).ok, true);
		assert.match((await post(host, stroke1('b'))).error, /size limit/);
		await wasAsked(host, 1);
	});

	test('the host is told once while a snapshot is wanted, also when the commands then pass compactAfterCommands', async () => {
		const t = await hubWith({}, { maxCommands: 8, compactAfterCommands: 3 });
		const { host, created } = await asHost(t);
		const player = await t.connect({ who: 'p' });
		await joinSession(player, created.sessionId);
		assert.equal((await post(player, placeToken('t1'))).ok, true);
		assert.equal((await post(player, transformElement('t1'))).ok, true);
		assert.match((await post(player, transformElement('t1'))).error, /share/);
		await wasAsked(host, 1);
		// Two more take the log past compactAfterCommands (3): already wanted, so the host is not told again.
		assert.equal((await post(host, stroke1('a'))).ok, true);
		assert.equal((await post(host, stroke1('b'))).ok, true);
		await wasAsked(host, 1);
	});

	test('a command refused with less retained than its own cost wants no snapshot', async () => {
		const t = await hubWith({}, { maxLogBytes: 1000 });
		const { host } = await asHost(t);
		assert.equal((await post(host, { commandType: 'x', pad: 'p'.repeat(50) })).ok, true);
		const refused = await post(host, { commandType: 'x', pad: 'p'.repeat(2000) });
		assert.match(refused.error, /size limit/);
		await settle(60);
		assert.equal(received(host, 'snapshotWanted').length, 0);
		// The same refusal with enough retained does ask.
		for (let i = 0; i < 5; i++) await post(host, { commandType: 'x', pad: 'p'.repeat(100) });
		assert.match((await post(host, { commandType: 'x', pad: 'p'.repeat(700) })).error, /size limit/);
		await wasAsked(host, 1);
	});

	test('an address at its share of the total: its sessions are asked, another address\'s is not, and after the host compacts it can post', async () => {
		const cost = costOf(1, 'p'.repeat(36), 'c1', stroke1('a'));
		const t = await hubWith({ totalLogBytes: Math.floor(cost * 9), addressShare: 0.5, ...byWho });
		const a1 = await asHost(t, 'a');
		const a2 = await asHost(t, 'a');
		const b = await asHost(t, 'b');
		for (const x of [a1, a2]) for (const id of 'ab') assert.equal((await post(x.host, stroke1(id))).ok, true);
		assert.equal((await post(b.host, stroke1('a'))).ok, true);
		assert.match((await post(a2.host, stroke1('c'))).error, /no room/);
		await wasAsked(a1.host, 1);
		await wasAsked(a2.host, 1);
		await settle(60);
		assert.equal(received(b.host, 'snapshotWanted').length, 0);
		const small2 = [{ id: 'a', name: 'stroke', zIndex: 1 }, { id: 'b', name: 'stroke', zIndex: 1 }];
		const up = await upload(a2.host, 3, small2, 2);
		assert.equal(up.end?.ok, true, JSON.stringify(up));
		assert.equal((await post(a2.host, stroke1('c'))).ok, true);
	});

	test('the process-wide total: every session is asked, and after a host compacts it can post', async () => {
		const cost = costOf(1, 'p'.repeat(36), 'c1', stroke1('a'));
		const t = await hubWith({ totalLogBytes: Math.floor(cost * 4.5), addressShare: Infinity, ...byWho });
		const a = await asHost(t, 'a');
		const b = await asHost(t, 'b');
		for (const x of [a, b]) for (const id of 'ab') assert.equal((await post(x.host, stroke1(id))).ok, true);
		assert.match((await post(b.host, stroke1('c'))).error, /no room/);
		await wasAsked(a.host, 1);
		await wasAsked(b.host, 1);
		const small2 = [{ id: 'a', name: 'stroke', zIndex: 1 }, { id: 'b', name: 'stroke', zIndex: 1 }];
		const up = await upload(b.host, 3, small2, 2);
		assert.equal(up.end?.ok, true, JSON.stringify(up));
		assert.equal((await post(b.host, stroke1('c'))).ok, true);
	});
});

describe('what each rule of the order of checks says', () => {
	test('a retry wait is rounded up to a whole millisecond, so an answer never says "allowed"', () => {
		const rule = { burst: 1, perSecond: 3 };
		const buckets = new Map();
		assert.equal(takeToken(buckets, 'a', rule), 0);
		tick(1);
		assert.equal(takeToken(buckets, 'a', rule), 333, 'a third of a second less a millisecond: 332.33 up');
	});

	test('the host is not held to a player\'s share', async () => {
		const t = await hubWith({}, { maxCommands: 8 });
		const { host } = await hostAndPlayer(t);
		for (let i = 0; i < 5; i++) assert.equal((await post(host, stroke1(`h${i}`))).ok, true, `command ${i}`);
	});

	test('a dice roll is counted before its expression is looked at', async () => {
		const t = await hubWith({ diceRolls: never(2) });
		const { host } = await hostAndPlayer(t);
		for (let i = 0; i < 3; i++) host.emit('requestDiceRoll', { expression: 'nonsense' });
		await settle(60);
		const errors = received(host, 'error').map((a) => a[0]);
		assert.deepEqual(errors.map((e) => 'retryAfterMs' in e), [false, false, true]);
	});

	test('a command is counted before its content is looked at', async () => {
		const t = await hubWith({ hostCommands: never(2) });
		const { host } = await hostAndPlayer(t);
		assert.equal('retryAfterMs' in (await post(host, 'nonsense')), false);
		assert.equal('retryAfterMs' in (await post(host, 'nonsense')), false);
		slow(await post(host, 'nonsense'));
	});

	test('a create refused for the session cap does not use the address\'s allowance', async () => {
		const t = await hubWith({ sessions: 1, addressShare: Infinity, createSession: never(2) });
		const a = await t.connect();
		await createSession(a);
		const b = await t.connect();
		b.emit('createSession', { name: 'x', player: { name: 'B' } });
		assert.match((await nextError(b)).message, /limit/);
		a.emit('endSession');
		await once(a, 'sessionEnded');
		await createSession(await t.connect());
	});

	test('a create refused for the address\'s share of the live sessions does not use its allowance either', async () => {
		const t = await hubWith({ sessions: 8, addressShare: 0.25, createSession: never(3), ...byWho });
		const first = await asHost(t, 'a');
		await asHost(t, 'a');
		const third = await t.connect({ who: 'a' });
		third.emit('createSession', { name: 'x', player: { name: 'A' } });
		assert.match((await nextError(third)).message, /limit/);
		first.host.emit('endSession');
		await once(first.host, 'sessionEnded');
		await createSession(third);
	});

	test('a create refused because the user may not create does not use the address\'s allowance', async () => {
		const t = await hubWith(
			{ createSession: never(1), address: () => 'same' },
			{ authenticate: (/** @type {any} */ h) => ({ id: `u-${h.auth.can}`, name: 'User', canCreate: h.auth.can === 'yes' }) }
		);
		const no = await t.connect({ can: 'no' });
		no.emit('createSession', { name: 'x' });
		assert.match((await nextError(no)).message, /not allowed/);
		await createSession(await t.connect({ can: 'yes' }));
	});

	test('a join is counted before its session is looked up, so guessing session ids is limited', async () => {
		const t = await hubWith({ joinSession: never(1) });
		const guess = await t.connect();
		guess.emit('joinSession', { sessionId: 'nope', player: { name: 'G' } });
		assert.equal((await nextError(guess)).message, 'No table has that ID.');
		guess.emit('joinSession', { sessionId: 'nope', player: { name: 'G' } });
		const second = await nextError(guess);
		assert.equal(second.action, 'joinSession');
		assert.equal(typeof second.retryAfterMs, 'number');
	});

	test('a rejoin at connection is not a join', async () => {
		const t = await hubWith({ joinSession: never(2) });
		const { joined, created } = await hostAndPlayer(t);
		for (let i = 0; i < 3; i++) {
			const back = await t.connect({ sessionId: joined.sessionId, playerId: joined.player.id, secret: joined.secret });
			await settle(40);
			assert.equal(received(back, 'sessionJoined')[0][0].rejoined, true);
		}
		await joinSession(await t.connect(), created.sessionId, 'Next');
	});

	test('an address function that throws is the connection\'s own address', async () => {
		const t = await hubWith({
			createSession: never(1),
			address: (/** @type {any} */ h) => {
				if (h.auth.throws) throw new Error('no header');
				return h.address;
			}
		});
		await createSession(await t.connect());
		const second = await t.connect({ throws: true });
		second.emit('createSession', { name: 'x', player: { name: 'B' } });
		assert.equal((await nextError(second)).action, 'createSession');
	});

	test('Infinity switches a rule off whichever of its two numbers it is', async () => {
		for (const chat of [{ burst: Infinity }, { perSecond: Infinity }, Infinity]) {
			const t = await hubWith({ chat });
			const { host } = await hostAndPlayer(t);
			for (let i = 0; i < 40; i++) host.emit('sendChat', { op: crypto.randomUUID(), text: `m${i}` });
			await settle(100);
			assert.equal(received(host, 'chatMessage').length, 40, JSON.stringify(chat));
		}
	});

	test('a bucket that has refilled is forgotten by the hub, not only by the helper', async () => {
		/** @type {Set<Map<string, any>>} */
		const maps = new Set();
		const set = Map.prototype.set;
		Map.prototype.set = function (key, value) {
			if (key === 'forgotten-1' && value && typeof value === 'object' && 'tokens' in value) maps.add(this);
			return set.call(this, key, value);
		};
		const t = await hubWith({ createSession: { burst: 2, perSecond: 1 }, ...byWho });
		try {
			await asHost(t, 'forgotten-1');
		} finally {
			Map.prototype.set = set;
		}
		const [buckets] = [...maps];
		assert.equal(buckets.has('forgotten-1'), true);
		tick(5000);
		await asHost(t, 'someone-else');
		assert.equal(buckets.has('forgotten-1'), false);
	});

	test('with authenticate a seat that leaves and joins again keeps its buckets and its share', async () => {
		const t = await hubWith(
			{ chat: never(2), playerCommands: never(100) },
			{ maxCommands: 8, authenticate: (/** @type {any} */ h) => ({ id: `user-${h.auth.who}`, name: h.auth.who }) }
		);
		const host = await t.connect({ who: 'host' });
		const created = await createSession(host);
		const bo = await t.connect({ who: 'bo' });
		await joinSession(bo, created.sessionId);
		for (const text of ['a', 'b']) {
			bo.emit('sendChat', { op: crypto.randomUUID(), text });
			await once(bo, 'chatMessage');
		}
		assert.equal((await post(bo, placeToken('t1'))).ok, true);
		assert.equal((await post(bo, transformElement('t1'))).ok, true);
		bo.emit('leaveSession');
		await settle(40);
		assert.equal((await joinSession(bo, created.sessionId)).rejoined, true);
		bo.emit('sendChat', { op: crypto.randomUUID(), text: 'c' });
		assert.equal((await nextError(bo)).action, 'sendChat');
		assert.match((await post(bo, transformElement('t1'))).error, /share/);
	});
});

describe('connections', () => {
	/** @type {{ close: () => void }[]} */
	const opened = [];
	after(() => opened.forEach((c) => c.close()));
	/**
	 * Open one connection and say whether the hub let it in. `kind`: a Socket.IO client, or a bare Engine.IO one that
	 * never sends Socket.IO's connect. `who` is the address, as `byQuery` reads it.
	 * @param {{ url: string }} t
	 * @param {string} who
	 * @param {{ transports?: string[], kind?: 'socket' | 'engine' }} [how]
	 * @returns {Promise<{ ok: boolean, client: any }>}
	 */
	const open = (t, who, { transports = ['websocket'], kind = 'socket' } = {}) =>
		new Promise((resolve) => {
			const options = { path: '/portal-hub', transports, query: { who } };
			if (kind === 'engine') {
				const client = new EngineClient(t.url, options);
				opened.push({ close: () => client.close() });
				client.once('open', () => resolve({ ok: true, client }));
				client.once('error', () => resolve({ ok: false, client }));
			} else {
				const client = connectClient(t.url, { ...options, forceNew: true, reconnection: false });
				opened.push({ close: () => client.disconnect() });
				client.once('connect', () => resolve({ ok: true, client }));
				client.once('connect_error', () => resolve({ ok: false, client }));
			}
		});
	const byQuery = { address: (/** @type {any} */ handshake) => handshake.query.who };
	const bounded = { connections: 4, addressShare: 0.5, ...byQuery };
	/** Wait until the hub's engine has this many open connections. */
	const engineHolds = async (/** @type {any} */ t, /** @type {number} */ n) => {
		for (let i = 0; i < 200 && t.io.engine.clientsCount !== n; i++) await settle(10);
		assert.equal(t.io.engine.clientsCount, n);
	};

	test('the default is 2000, the address share of it 500', () => {
		assert.equal(DEFAULT_LIMITS.connections, 2000);
	});

	test('is checked when the hub is made', async () => {
		for (const limits of [{ connections: 0 }, { connections: -1 }, { connections: 'a' }, { connections: null }, { connections: NaN }]) {
			await assert.rejects(startHub({ limits }), TypeError, JSON.stringify(limits));
		}
	});

	for (const transport of ['websocket', 'polling']) {
		test(`${transport} only: an address holds its share, another address still gets in, the process holds its bound`, async () => {
			const t = await hubWith(bounded);
			const how = { transports: [transport] };
			assert.equal((await open(t, 'a', how)).ok, true);
			assert.equal((await open(t, 'a', how)).ok, true);
			assert.equal((await open(t, 'a', how)).ok, false, 'the third of one address');
			assert.equal((await open(t, 'b', how)).ok, true, 'another address');
			assert.equal((await open(t, 'b', how)).ok, true);
			assert.equal((await open(t, 'c', how)).ok, false, 'the fifth overall');
			await engineHolds(t, 4); // a refused attempt holds nothing
		});
	}

	test('a connection that never joins a namespace counts, and so does one that is only Engine.IO', async () => {
		const t = await hubWith(bounded);
		assert.equal((await open(t, 'a', { kind: 'engine' })).ok, true);
		assert.equal((await open(t, 'a', { kind: 'engine', transports: ['polling'] })).ok, true);
		assert.equal((await open(t, 'a')).ok, false, 'a Socket.IO client of the same address');
		assert.equal((await open(t, 'b', { kind: 'engine' })).ok, true);
		assert.equal((await open(t, 'b', { kind: 'engine' })).ok, true);
		assert.equal((await open(t, 'c', { kind: 'engine' })).ok, false);
		assert.equal(t.io.sockets.sockets.size, 0, 'no Socket.IO socket was ever made');
		await engineHolds(t, 4);
	});

	test('a polling connection that upgrades to WebSocket is still one', async () => {
		const t = await hubWith({ connections: 2, addressShare: Infinity, ...byQuery });
		const first = await open(t, 'a', { transports: ['polling', 'websocket'] });
		for (let i = 0; i < 200 && first.client.io.engine.transport.name !== 'websocket'; i++) await settle(10);
		assert.equal(first.client.io.engine.transport.name, 'websocket', 'it upgraded');
		assert.equal((await open(t, 'a')).ok, true);
		assert.equal((await open(t, 'a')).ok, false, 'two connections, not three');
		await engineHolds(t, 2);
	});

	test('the count goes back to zero however a connection closes, also after refused attempts', async () => {
		const t = await hubWith(bounded);
		const closeBy = {
			client: (/** @type {any} */ c) => (c.disconnect ? c.disconnect() : c.close()),
			server: (/** @type {any} */ _c, /** @type {any} */ engineSockets) => engineSockets.forEach((/** @type {any} */ s) => s.close(true)),
			// The page goes away without a goodbye.
			dropped: (/** @type {any} */ c) => c.io.engine.transport.ws._socket.destroy()
		};
		for (const how of /** @type {const} */ (['client', 'server', 'dropped'])) {
			const clients = [];
			for (const who of ['a', 'a', 'b', 'b']) {
				const { ok, client } = await open(t, who, { kind: how === 'server' ? 'engine' : 'socket' });
				assert.equal(ok, true, `${how}: ${who} gets in`);
				clients.push(client);
			}
			assert.equal((await open(t, 'a')).ok, false, `${how}: full`);
			assert.equal((await open(t, 'c')).ok, false, `${how}: full for another address too`);
			const held = Object.values(t.io.engine.clients);
			for (const c of clients) closeBy[how](c, held);
			await engineHolds(t, 0);
		}
		// Twelve opens and closes later nothing is left: each address gets its two again, the process its four.
		for (const who of ['a', 'a', 'b', 'b']) assert.equal((await open(t, who)).ok, true, `${who} after the rounds`);
		assert.equal((await open(t, 'a')).ok, false);
	});

	test('limits: false and connections: Infinity set no bound', async () => {
		for (const limits of [false, { connections: Infinity }]) {
			const t = await hubWith(limits);
			for (let i = 0; i < 12; i++) assert.equal((await open(t, 'a')).ok, true, JSON.stringify(limits));
			assert.equal(t.io.engine.middlewares.length, 0, 'nothing is hooked');
		}
	});

	test('the address function gets the headers, address and query of the handshake request; a throw falls back to the connection\'s own address', async () => {
		const seen = [];
		const t = await hubWith({ connections: 2, addressShare: 0.5, address: (/** @type {any} */ h) => (seen.push(h), h.query.who) });
		assert.equal((await open(t, 'a')).ok, true);
		assert.deepEqual(Object.keys(seen[0]).sort(), ['address', 'headers', 'query']);
		assert.equal(seen[0].address, '127.0.0.1');
		assert.equal(typeof seen[0].headers.host, 'string');
		assert.equal(seen[0].query.who, 'a');
		assert.equal(seen.length, 1, 'once per connection');
		assert.equal((await open(t, 'a')).ok, false, 'the share of 2 is 1');
		const thrown = await hubWith({ connections: 2, addressShare: 0.5, address: () => { throw new Error('no header'); } });
		assert.equal((await open(thrown, 'a')).ok, true);
		assert.equal((await open(thrown, 'b')).ok, false, 'both are 127.0.0.1');
	});
});
