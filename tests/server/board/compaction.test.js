import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	startHub,
	hostAndPlayer,
	joinSession,
	received,
	settle,
	emitAck,
	addElement,
	erase,
	inverse,
	placeToken,
	imageElem,
	strokeElem,
	selectionTransform,
	costOf,
	countNodes,
	fenceOf
} from '../fixtures.js';

/** A host or player socket that numbers its commands as a client does, under the client id `c1`. */
function sender(socket, clientId = 'c1') {
	const me = {
		socket,
		clientId,
		seq: 0,
		send: async (/** @type {any} */ data) => emitAck(socket, 'postCommand', { data, clientId, seq: ++me.seq, ...fenceOf(socket) })
	};
	return me;
}

const stroke = (id, zIndex = 1) => ({ ...strokeElem(id), zIndex });
/** Elements as the host's canvas would serialize them. */
const canvas = (...ids) => ids.map((id, i) => stroke(id, i));
const idsOf = (/** @type {any} */ page) => page.elements.map((/** @type {any} */ e) => e.id);

/** The whole snapshot as a late joiner reads it. */
async function readSnapshot(socket) {
	const elements = [];
	let offset = 0;
	let uptoId = null;
	while (offset !== null) {
		const page = await emitAck(socket, 'snapshotPage', { offset });
		uptoId ??= page.uptoId;
		elements.push(...page.elements);
		offset = page.nextOffset;
	}
	return { uptoId, elements };
}

/**
 * Upload a snapshot the way a client does. `claim` overrides what the client says about itself.
 * @returns {Promise<{ begin: any, parts: any[], end: any }>}
 */
async function upload(host, elements, claim = {}, partSize = 2) {
	const begin = await emitAck(host.socket, 'snapshotBegin', {
		uptoId: host.seq,
		clientId: host.clientId,
		seq: host.seq,
		count: elements.length,
		...claim
	});
	const parts = [];
	if (!begin.ok) return { begin, parts, end: null };
	for (let i = 0; i < elements.length; i += partSize) {
		parts.push(await emitAck(host.socket, 'snapshotPart', { elements: elements.slice(i, i + partSize) }));
		if (!parts.at(-1).ok) return { begin, parts, end: null };
	}
	return { begin, parts, end: await emitAck(host.socket, 'snapshotEnd') };
}

/** A host with `n` retained strokes; ids start at 1 and so do the commands. */
async function hostWith(t, n, extra = () => Promise.resolve()) {
	const ctx = await hostAndPlayer(t);
	const host = sender(ctx.host);
	for (let i = 1; i <= n; i++) assert.equal((await host.send(addElement(stroke(`s${i}`, i)))).ok, true);
	await extra(host, ctx);
	return { ...ctx, hostClient: host };
}

const logOf = async (socket, since = 0) => emitAck(socket, 'commandsSince', since);

describe('snapshotBegin: what the hub checks against its own records', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	/** @type {Promise<any>} */
	const starting = startHub({ compactAfterCommands: 3 }).then((x) => (t = x));
	after(async () => (await starting, t.close()));

	test('snapshotEnd answers whether or not the client sends a payload with it', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		const elements = canvas('s1', 's2', 's3', 's4');
		await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 4 });
		await emitAck(host, 'snapshotPart', { elements });
		// What the client does: no payload, so the ack is the only argument.
		assert.deepEqual(await host.timeout(2000).emitWithAck('snapshotEnd'), { ok: true, wanted: false });
		assert.deepEqual((await logOf(host, 0)).snapshot, { uptoId: 4 });
		for (let i = 5; i <= 9; i++) await hostClient.send(addElement(stroke(`s${i}`, i)));
		await emitAck(host, 'snapshotBegin', { uptoId: 9, clientId: 'c1', seq: 9, count: 0 });
		assert.deepEqual(await emitAck(host, 'snapshotEnd', {}), { ok: true, wanted: false });
	});

	test('a snapshot that matches the hub is accepted and drops what it covers', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 5);
		const { begin, parts, end } = await upload(hostClient, canvas('s1', 's2', 's3', 's4', 's5'));
		assert.deepEqual(begin, { ok: true });
		assert.deepEqual(parts, [{ ok: true }, { ok: true }, { ok: true }]);
		assert.deepEqual(end, { ok: true, wanted: false });
		assert.deepEqual(await logOf(host, 0), { commands: [], hasMore: false, snapshot: { uptoId: 5 } });
		assert.deepEqual(await logOf(host, 5), { commands: [], hasMore: false });
		assert.deepEqual(idsOf(await readSnapshot(host)), ['s1', 's2', 's3', 's4', 's5']);
	});

	test('nothing is wanted below the threshold: refused, and `wanted` says so', async () => {
		await starting;
		const { hostClient } = await hostWith(t, 3);
		const { begin } = await upload(hostClient, canvas('s1', 's2', 's3'));
		assert.equal(begin.ok, false);
		assert.equal(begin.wanted, false);
		assert.equal(typeof begin.error, 'string');
		// One more command and it is wanted: the same claim is now accepted.
		await hostClient.send(addElement(stroke('s4', 4)));
		assert.deepEqual((await upload(hostClient, canvas('s1', 's2', 's3', 's4'))).end, { ok: true, wanted: false });
	});

	test('only a host may upload; a player is refused at every step', async () => {
		await starting;
		const { player, hostClient } = await hostWith(t, 4);
		const asPlayer = sender(player, 'p1');
		const { begin } = await upload(asPlayer, canvas('s1'), { uptoId: 4, seq: 0 });
		assert.equal(begin.ok, false);
		assert.equal((await emitAck(player, 'snapshotPart', { elements: canvas('s1') })).ok, false);
		assert.equal((await emitAck(player, 'snapshotEnd')).ok, false);
		assert.deepEqual(await logOf(player, 0), { commands: (await logOf(player, 0)).commands, hasMore: false });
		assert.equal((await logOf(player, 0)).commands.length, 4, 'the log is untouched');
		assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4'))).end.ok, true, 'positive control');
	});

	test('uptoId must be an integer between the current snapshot and the last command', async () => {
		await starting;
		const { hostClient } = await hostWith(t, 5);
		const elements = canvas('s1', 's2', 's3', 's4', 's5');
		for (const uptoId of [6, -1, 2.5, '5', null, undefined, NaN, 1e300]) {
			const { begin } = await upload(hostClient, elements, { uptoId });
			assert.equal(begin.ok, false, `uptoId ${String(uptoId)}`);
			assert.equal(begin.wanted, true, 'a snapshot is still wanted');
		}
		// Accept a first compaction at 5, then more commands, then one below the snapshot.
		assert.equal((await upload(hostClient, elements)).end.ok, true);
		for (let i = 6; i <= 9; i++) await hostClient.send(addElement(stroke(`s${i}`, i)));
		const { begin } = await upload(hostClient, elements, { uptoId: 4 });
		assert.equal(begin.ok, false, 'lower than the current snapshot');
		// A client id the hub has never heard of, claiming nothing: only the snapshot's own id is against it.
		const fresh = await upload(hostClient, elements, { uptoId: 4, clientId: 'fresh', seq: 0 });
		assert.equal(fresh.begin.ok, false, 'lower than the current snapshot, with nothing else wrong');
		assert.equal((await upload(hostClient, elements, { uptoId: 5, clientId: 'fresh', seq: 0, count: 5 })).begin.ok, true, 'equal to it is allowed');
		assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9'))).end.ok, true);
	});

	test('the sequence number is the host seat\'s last processed one for that client id, exactly', async () => {
		await starting;
		const { hostClient } = await hostWith(t, 4);
		const elements = canvas('s1', 's2', 's3', 's4');
		for (const seq of [3, 5, 0, -1, 4.5, '4', null]) {
			const { begin } = await upload(hostClient, elements, { seq });
			assert.equal(begin.ok, false, `seq ${String(seq)}`);
			assert.equal(begin.wanted, true);
		}
		// A client id the seat has no record of must claim 0; any other number is refused.
		const strange = await upload(hostClient, elements, { clientId: 'never-seen', seq: 4 });
		assert.equal(strange.begin.ok, false);
		assert.equal((await upload(hostClient, elements, { clientId: 'never-seen', seq: 0, uptoId: 4 })).begin.ok, true);
	});

	test('the last command the hub accepted from that client id must not be newer than uptoId', async () => {
		await starting;
		const { hostClient } = await hostWith(t, 4);
		// The client says it has covered command 3 only, but the hub accepted its command 4.
		const { begin } = await upload(hostClient, canvas('s1', 's2', 's3'), { uptoId: 3 });
		assert.equal(begin.ok, false);
		// A refused command used up a number but is not an accepted one: it does not count.
		const refused = await hostClient.send({ commandType: 'union', data: { applyChunkSize: 0, data: [] } });
		assert.equal(refused.ok, false);
		assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4'), { uptoId: 4, seq: 5 })).end.ok, true);
	});

	test('a command of another client id above uptoId is kept; uptoId may be below the last command', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		const other = sender(host, 'c2');
		assert.equal((await other.send(addElement(stroke('late', 9)))).id, 5);
		// c1 claims it covered 4 commands; c2's command 5 is not covered by the snapshot and stays.
		const { end } = await upload(hostClient, canvas('s1', 's2', 's3', 's4'), { uptoId: 4 });
		assert.equal(end.ok, true);
		const log = await logOf(host, 4);
		assert.deepEqual(log.commands.map((c) => c.id), [5]);
		// ...but c2's claim must cover its own command 5.
		await hostClient.send(addElement(stroke('s6', 6)));
		await hostClient.send(addElement(stroke('s7', 7)));
		await hostClient.send(addElement(stroke('s8', 8)));
		const bad = await upload(hostClient, canvas('x'), { uptoId: 6, clientId: 'c2', seq: 1 });
		assert.equal(bad.begin.ok, true, 'c2 has numbered 1 command and its last accepted id 5 is covered');
		const wrongClaim = await upload(hostClient, canvas('x'), { uptoId: 4, clientId: 'c2', seq: 1 });
		assert.equal(wrongClaim.begin.ok, false, 'uptoId 4 does not cover c2\'s command 5');
	});

	test('one upload at a time: a second socket is refused, the same socket starts over, a disconnect frees it', async () => {
		await starting;
		const { host, created, hostClient } = await hostWith(t, 4);
		const elements = canvas('s1', 's2', 's3', 's4');
		const second = await t.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		await settle(40);
		const tab = sender(second, 'tab2');

		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 4 })).ok, true);
		const refused = await upload(tab, elements, { uptoId: 4, seq: 0 });
		assert.equal(refused.begin.ok, false);
		assert.equal(refused.begin.wanted, true);
		assert.equal((await emitAck(second, 'snapshotPart', { elements })).ok, false, 'a part from the other socket');

		// The first socket sends another begin: its upload starts over, and the old parts are gone.
		assert.equal((await emitAck(host, 'snapshotPart', { elements: elements.slice(0, 2) })).ok, true);
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 4 })).ok, true);
		assert.equal((await emitAck(host, 'snapshotPart', { elements: elements.slice(2) })).ok, true);
		assert.equal((await emitAck(host, 'snapshotEnd')).ok, false, 'two elements of four: incomplete');
		assert.deepEqual((await logOf(host, 0)).commands.length, 4, 'nothing changed');

		// A disconnect discards the upload: the other tab can begin at once.
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 4 })).ok, true);
		host.disconnect();
		await settle(60);
		assert.equal((await upload(tab, elements, { uptoId: 4, seq: 0 })).end.ok, true);
		void hostClient;
	});
});

describe('snapshot parts and end', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	/** @type {Promise<any>} */
	const starting = startHub({ compactAfterCommands: 3 }).then((x) => (t = x));
	after(async () => (await starting, t.close()));

	test('every element is checked; a bad part ends the upload and nothing changes', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		const good = canvas('a', 'b');
		const deep = { ...stroke('deep'), data: Array.from({ length: 70 }).reduce((v) => [v], 0) };
		const cases = {
			'no id': { ...stroke('x'), id: undefined },
			'id too long': { ...stroke('x'), id: 'i'.repeat(129) },
			'empty id': { ...stroke('x'), id: '' },
			'id a number': { ...stroke('x'), id: 7 },
			'name missing': { ...stroke('x'), name: undefined },
			'zIndex missing': { ...stroke('x'), zIndex: undefined },
			'zIndex a string': { ...stroke('x'), zIndex: '1' },
			'zIndex infinite': { ...stroke('x'), zIndex: Infinity },
			'not an object': 'stroke',
			'an array': [stroke('x')],
			'too deep': deep,
			'duplicate of the first': stroke('a')
		};
		for (const [why, bad] of Object.entries(cases)) {
			assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 3 })).ok, true, why);
			assert.equal((await emitAck(host, 'snapshotPart', { elements: good })).ok, true, why);
			const part = await emitAck(host, 'snapshotPart', { elements: [bad] });
			assert.equal(part.ok, false, why);
			assert.equal(part.wanted, true);
			assert.equal((await emitAck(host, 'snapshotEnd')).ok, false, `${why}: the upload is over`);
		}
		assert.equal((await logOf(host, 0)).commands.length, 4, 'nothing changed');
		assert.equal((await readSnapshot(host)).elements.length, 0);
		assert.equal((await upload(hostClient, canvas('a', 'b', 'c', 'd'))).end.ok, true, 'positive control');
	});

	test('more elements than announced, a part with no list, parts with no begin, an end that is early', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		assert.equal((await emitAck(host, 'snapshotPart', { elements: canvas('a') })).ok, false, 'no begin');
		assert.equal((await emitAck(host, 'snapshotEnd')).ok, false, 'no begin');
		await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 2 });
		assert.equal((await emitAck(host, 'snapshotPart', { elements: canvas('a', 'b', 'c') })).ok, false, 'three of two');
		await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 2 });
		assert.equal((await emitAck(host, 'snapshotPart', {})).ok, false, 'no list');
		await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 2 });
		assert.equal((await emitAck(host, 'snapshotPart', { elements: canvas('a') })).ok, true);
		assert.equal((await emitAck(host, 'snapshotEnd')).ok, false, 'one of two');
		assert.equal((await logOf(host, 0)).commands.length, 4);
		assert.equal((await upload(hostClient, canvas('a', 'b', 'c', 'd'))).end.ok, true);
	});

	test('an interrupted upload leaves the log, the ids and the old snapshot as they were', async () => {
		await starting;
		const { host, created, hostClient } = await hostWith(t, 4);
		assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4'))).end.ok, true);
		for (let i = 5; i <= 8; i++) await hostClient.send(addElement(stroke(`s${i}`, i)));
		const before = JSON.stringify(await logOf(host, 4));
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 8, clientId: 'c1', seq: 8, count: 8 })).ok, true);
		await emitAck(host, 'snapshotPart', { elements: canvas('s1', 's2', 's3', 's4') });
		host.disconnect();
		await settle(60);
		const back = await t.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		await settle(40);
		assert.equal(JSON.stringify(await logOf(back, 4)), before);
		assert.deepEqual(idsOf(await readSnapshot(back)), ['s1', 's2', 's3', 's4']);
		// The seat has no upload under way any more: a fresh begin works, and ids go on from 9.
		const again = sender(back, 'c1');
		again.seq = 8;
		assert.equal((await emitAck(back, 'snapshotPart', { elements: canvas('a') })).ok, false, 'no begin yet');
		assert.equal((await again.send(addElement(stroke('s9', 9)))).id, 9);
	});
});

describe('compaction', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	/** @type {Promise<any>} */
	const starting = startHub({ compactAfterCommands: 3 }).then((x) => (t = x));
	after(async () => (await starting, t.close()));

	test('the host is told when the count passes the threshold, and again in a join payload while it holds', async () => {
		await starting;
		const ctx = await hostAndPlayer(t);
		const host = sender(ctx.host);
		for (let i = 1; i <= 3; i++) await host.send(addElement(stroke(`s${i}`, i)));
		await settle(40);
		assert.equal(received(ctx.host, 'snapshotWanted').length, 0, 'at the threshold: not yet');
		await host.send(addElement(stroke('s4', 4)));
		await settle(40);
		assert.deepEqual(received(ctx.host, 'snapshotWanted'), [[{ sessionId: ctx.created.sessionId }]]);
		assert.equal(received(ctx.player, 'snapshotWanted').length, 0, 'players are not told');
		await host.send(addElement(stroke('s5', 5)));
		await settle(40);
		assert.equal(received(ctx.host, 'snapshotWanted').length, 1, 'once, when it first passes');

		const auth = { sessionId: ctx.created.sessionId, playerId: ctx.created.player.id, secret: ctx.created.secret };
		const back = await t.connect(auth);
		await settle(40);
		assert.equal(received(back, 'sessionJoined')[0][0].snapshotWanted, true);
		const player = await t.connect({ sessionId: ctx.created.sessionId, playerId: ctx.joined.player.id, secret: ctx.joined.secret });
		await settle(40);
		assert.equal('snapshotWanted' in received(player, 'sessionJoined')[0][0], false, 'not for a player');
		const late = await t.connect();
		assert.equal('snapshotWanted' in (await joinSession(late, ctx.created.sessionId, 'Late')), false);

		assert.equal((await upload(host, canvas('s1', 's2', 's3', 's4', 's5'))).end.ok, true);
		const after = await t.connect(auth);
		await settle(40);
		assert.equal('snapshotWanted' in received(after, 'sessionJoined')[0][0], false, 'no longer wanted');
	});

	test('a session that is still above the threshold after a compaction says so in the answer, and tells the host\'s other tab', async () => {
		await starting;
		const ctx = await hostAndPlayer(t);
		const host = sender(ctx.host);
		const tab = await t.connect({ sessionId: ctx.created.sessionId, playerId: ctx.created.player.id, secret: ctx.created.secret });
		await settle(40);
		for (let i = 1; i <= 4; i++) await host.send(addElement(stroke(`s${i}`, i)));
		await emitAck(ctx.host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 4 });
		// Commands made while the upload is under way keep their ids and stay.
		const other = sender(ctx.host, 'c2');
		for (let i = 5; i <= 9; i++) await other.send(addElement(stroke(`s${i}`, i)));
		await emitAck(ctx.host, 'snapshotPart', { elements: canvas('s1', 's2', 's3', 's4') });
		const before = { uploader: received(ctx.host, 'snapshotWanted').length, tab: received(tab, 'snapshotWanted').length };
		assert.deepEqual(await emitAck(ctx.host, 'snapshotEnd'), { ok: true, wanted: true });
		await settle(40);
		assert.equal(received(ctx.host, 'snapshotWanted').length, before.uploader, 'the uploader learns from the answer');
		assert.equal(received(tab, 'snapshotWanted').length, before.tab + 1, 'the other tab gets the event');
		assert.deepEqual((await logOf(ctx.host, 4)).commands.map((c) => c.id), [5, 6, 7, 8, 9]);
	});

	test('a compaction that leaves the session below the threshold says so, and nobody is told anything', async () => {
		await starting;
		const ctx = await hostAndPlayer(t);
		const host = sender(ctx.host);
		const tab = await t.connect({ sessionId: ctx.created.sessionId, playerId: ctx.created.player.id, secret: ctx.created.secret });
		await settle(40);
		for (let i = 1; i <= 4; i++) await host.send(addElement(stroke(`s${i}`, i)));
		await settle(40);
		const before = { uploader: received(ctx.host, 'snapshotWanted').length, tab: received(tab, 'snapshotWanted').length };
		assert.equal(before.tab, 1, 'positive control: the threshold was passed and the tab was told');
		const { end } = await upload(host, canvas('s1', 's2', 's3', 's4'));
		assert.deepEqual(end, { ok: true, wanted: false });
		await settle(40);
		assert.equal(received(ctx.host, 'snapshotWanted').length, before.uploader);
		assert.equal(received(tab, 'snapshotWanted').length, before.tab);
	});

	test('ids go on counting after a compaction and commandsSince is right on both sides of the boundary', async () => {
		await starting;
		const { host, player, hostClient } = await hostWith(t, 6);
		assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4', 's5'), { uptoId: 5, seq: 6 })).begin.ok, false, 'c1 has command 6');
		assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4', 's5', 's6'), { uptoId: 6, seq: 6 })).end.ok, true);
		const next = await hostClient.send(addElement(stroke('s7', 7)));
		assert.equal(next.id, 7, 'an id is never reused');
		for (let i = 8; i <= 10; i++) await hostClient.send(addElement(stroke(`s${i}`, i)));
		for (const since of [0, 3, 5]) {
			assert.deepEqual(await logOf(host, since), { commands: [], hasMore: false, snapshot: { uptoId: 6 } }, `since ${since}`);
		}
		assert.deepEqual((await logOf(host, 6)).commands.map((c) => c.id), [7, 8, 9, 10]);
		assert.deepEqual((await logOf(player, 7)).commands.map((c) => c.id), [8, 9, 10]);
		assert.deepEqual((await logOf(host, 10)).commands, []);
		assert.deepEqual((await logOf(host, 99)).commands, []);
		assert.equal((await logOf(host, 8)).commands[0].data.data.elemData.id, 's9', 'the command, not just its id');
		// A command broadcast after the compaction carries its id.
		const watcher = received(player, 'newCommand').at(-1)[0];
		assert.equal(watcher.id, 10);
	});

	test('a second compaction replaces the first', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4'))).end.ok, true);
		for (let i = 5; i <= 9; i++) await hostClient.send(addElement(stroke(`s${i}`, i)));
		const second = canvas('s1', 's2', 's3', 's4', 's5', 's6', 's7');
		assert.equal((await upload(hostClient, second, { uptoId: 7 })).begin.ok, false, 'c1 has command 9: not covered');
		const all = [...second, ...canvas('s8', 's9')];
		assert.equal((await upload(hostClient, all, { uptoId: 9 })).end.ok, true);
		assert.deepEqual(idsOf(await readSnapshot(host)).length, 9);
		assert.deepEqual(await logOf(host, 4), { commands: [], hasMore: false, snapshot: { uptoId: 9 } });
		assert.deepEqual(await logOf(host, 9), { commands: [], hasMore: false });
		assert.equal((await hostClient.send(addElement(stroke('s10', 10)))).id, 10);
	});

	test('maxCommands counts the retained commands, so a compaction makes room', async () => {
		const small = await startHub({ compactAfterCommands: 2, maxCommands: 4 });
		try {
			const { hostClient } = await hostWith(small, 4);
			const refused = await hostClient.send(addElement(stroke('s5', 5)));
			assert.equal(refused.ok, false);
			assert.match(refused.error, /command limit/);
			assert.equal((await upload(hostClient, canvas('s1', 's2', 's3', 's4'), { uptoId: 4, seq: 5 })).end.ok, true);
			assert.deepEqual(await hostClient.send(addElement(stroke('s6', 6))), { ok: true, id: 5 });
		} finally {
			await small.close();
		}
	});

	test('snapshotPage: members only, pages of at most 8 MB, the same uptoId on every page', async () => {
		const big = await startHub({ compactAfterCommands: 2 }, { maxHttpBufferSize: 20e6 });
		try {
			const ctx = await hostAndPlayer(big);
			const host = sender(ctx.host);
			for (let i = 1; i <= 3; i++) await host.send(addElement(stroke(`s${i}`, i)));
			const fat = (/** @type {string} */ id) => ({ ...stroke(id), data: [{ pad: 'x'.repeat(3e6) }] });
			const elements = [fat('f1'), fat('f2'), fat('f3'), stroke('small')];
			const { begin, end } = await upload(host, elements, {}, 1);
			assert.deepEqual([begin.ok, end?.ok], [true, true]);

			const first = await emitAck(ctx.player, 'snapshotPage', { offset: 0 });
			assert.equal(first.uptoId, 3);
			assert.deepEqual(idsOf(first), ['f1', 'f2'], 'two 3 MB elements fit in 8 MB, a third does not');
			assert.equal(first.nextOffset, 2);
			const second = await emitAck(host.socket, 'snapshotPage', { offset: first.nextOffset });
			assert.deepEqual([second.uptoId, idsOf(second), second.nextOffset], [3, ['f3', 'small'], null]);

			// Whatever else is asked answers an empty page and throws nothing.
			for (const payload of [undefined, null, 5, 'x', {}, { offset: -1 }, { offset: 1.5 }, { offset: 4 }, { offset: 99 }, { offset: '0' }]) {
				const page = await emitAck(host.socket, 'snapshotPage', payload);
				assert.deepEqual([page.elements, page.nextOffset], [[], null], JSON.stringify(payload));
			}
			const stranger = await big.connect();
			assert.deepEqual(await emitAck(stranger, 'snapshotPage', { offset: 0 }), { uptoId: 0, elements: [], nextOffset: null });
			// The join payload never carries it.
			const late = await big.connect();
			const joined = await joinSession(late, ctx.created.sessionId, 'Late');
			assert.equal(JSON.stringify(joined).includes('"f1"'), false);
			assert.equal('snapshot' in joined, false);
		} finally {
			await big.close();
		}
	});

	test('every handler survives any payload and a missing ack', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		const junk = [undefined, null, 0, 'x', [], {}, { elements: 'x' }, { uptoId: {} }, () => 1];
		for (const payload of junk) {
			for (const event of ['snapshotBegin', 'snapshotPart', 'snapshotEnd', 'snapshotPage']) {
				host.emit(event, payload);
				host.emit(event, payload, 'not a function');
				host.emit(event);
			}
		}
		await settle(80);
		assert.equal(host.connected, true);
		assert.equal((await upload(hostClient, canvas('a', 'b', 'c', 'd'))).end.ok, true, 'the hub is still fine');
	});
});

describe('ownership across a compaction', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	/** @type {Promise<any>} */
	const starting = startHub({ compactAfterCommands: 3 }).then((x) => (t = x));
	after(async () => (await starting, t.close()));

	const roster = (/** @type {any} */ socket) => received(socket, 'playersUpdated').at(-1)[0].players;
	const token = (/** @type {string} */ id, z = 500) => ({ ...imageElem(id), zIndex: z });

	/** A host with a player whose token is `tok`, and enough strokes to want a snapshot. */
	async function table(/** @type {string} */ tok = 'tok') {
		const ctx = await hostAndPlayer(t);
		const host = sender(ctx.host);
		const player = sender(ctx.player, 'p1');
		assert.equal((await player.send(placeToken(tok))).ok, true);
		for (let i = 1; i <= 3; i++) await host.send(addElement(stroke(`s${i}`, i)));
		await settle(40);
		return { ...ctx, host, player, cur: [stroke('s1'), stroke('s2'), stroke('s3'), token(tok)] };
	}

	test('a player still moves and removes their own token, cannot touch others, and can undo the removal', async () => {
		await starting;
		const { player, host, cur } = await table();
		const { end } = await upload(host, cur, { uptoId: 4 });
		assert.equal(end.ok, true);
		assert.equal((await player.send(selectionTransform('tok'))).ok, true, 'move');
		assert.equal((await player.send(selectionTransform('s1'))).ok, false, 'someone else\'s element');
		assert.equal((await player.send(erase(token('s1')))).ok, false, 'someone else\'s element');
		assert.equal((await player.send(erase(imageElem('tok')))).ok, true, 'remove');
		assert.equal((await player.send(placeToken('s2'))).ok, false, 'an id of the snapshot');
		assert.equal((await player.send(inverse(erase(imageElem('tok'))))).ok, true, 'undo of the removal');
		await settle(40);
		assert.equal(roster(host.socket).find((p) => p.name === 'Pip').tokenComponentId, 'tok');
	});

	test('no player can place a token under an id of the snapshot, known to the hub before or not', async () => {
		await starting;
		const { host, player, cur } = await table();
		// `unseen` is on the host's canvas but the hub never saw a command for it.
		const { end } = await upload(host, [...cur, stroke('unseen', 9)], { uptoId: 4 });
		assert.equal(end.ok, true);
		const other = sender(player.socket, 'p2');
		for (const id of ['unseen', 's1']) {
			const who = id === 'unseen' ? other : player;
			assert.equal((await who.send(erase(imageElem('tok')))).ok, true);
			const refused = await who.send(placeToken(id));
			assert.equal(refused.ok, false, id);
			assert.equal(refused.tokenComponentId, null);
			assert.equal((await who.send(selectionTransform(id))).ok, false);
			await settle(10);
			assert.equal((await who.send(placeToken('tok'))).ok, true, 'their own id again');
		}
		// Each of those ids is the host's now: the host may erase and restore it.
		assert.equal((await host.send(erase(stroke('unseen')))).ok, true);
		assert.equal((await host.send(inverse(erase(stroke('unseen'))))).ok, true);
	});

	test('a token placed while the upload is under way is still there afterwards and can be moved', async () => {
		await starting;
		const { host, player, cur, created, joined } = await table();
		const second = await t.connect();
		const late = await joinSession(second, created.sessionId, 'Quin');
		const quin = sender(second, 'q1');
		await settle(40);
		const begin = await emitAck(host.socket, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: host.seq, count: 4 });
		assert.equal(begin.ok, true);
		// Quin places a token while the upload is under way: its command id (5) is above uptoId.
		const placed = await quin.send(placeToken('quin-tok'));
		assert.deepEqual([placed.ok, placed.id], [true, 5]);
		await emitAck(host.socket, 'snapshotPart', { elements: cur });
		assert.equal((await emitAck(host.socket, 'snapshotEnd')).ok, true);
		await settle(40);
		assert.equal(roster(host.socket).find((p) => p.name === 'Quin').tokenComponentId, 'quin-tok');
		const back = await t.connect({ sessionId: created.sessionId, playerId: late.player.id, secret: late.secret });
		await settle(40);
		assert.equal(received(back, 'sessionJoined')[0][0].player.tokenComponentId, 'quin-tok');
		assert.equal((await quin.send(selectionTransform('quin-tok'))).ok, true, 'moves it');
		assert.equal((await player.send(selectionTransform('quin-tok'))).ok, false, 'Pip cannot');
		assert.equal((await player.send(placeToken('quin-tok'))).ok, false);
		assert.deepEqual((await logOf(host.socket, 4)).commands.map((c) => c.id), [5, 6]);
		void joined;
	});

	test('an id the host erased before the compaction stays taken; the host\'s undo of the erase is still accepted', async () => {
		await starting;
		const { host, player } = await table();
		assert.equal((await host.send(erase(stroke('s2')))).ok, true);
		// The canvas no longer has s2.
		const { end } = await upload(host, [stroke('s1'), stroke('s3'), token('tok')], { uptoId: 5 });
		assert.equal(end.ok, true);
		assert.equal((await player.send(erase(imageElem('tok')))).ok, true);
		const refused = await player.send(placeToken('s2'));
		assert.equal(refused.ok, false, 'a player cannot take the id of the erased stroke');
		assert.equal(refused.tokenComponentId, null);
		assert.equal((await host.send(inverse(erase(stroke('s2'))))).ok, true, 'the undo is accepted');
		assert.equal((await player.send(placeToken('s2'))).ok, false, 'and it is live again, still not theirs');
	});

	test('the token of a player who left is nobody else\'s after a compaction, on the canvas or erased', async () => {
		await starting;
		const { host, player, cur, created } = await table();
		const other = await t.connect();
		await joinSession(other, created.sessionId, 'Quin');
		const quin = sender(other, 'q1');
		player.socket.emit('leaveSession');
		await settle(60);
		// The host takes the leaver's token off the board, as the prompt offers, and the canvas no longer has it.
		assert.equal((await host.send(erase(token('tok')))).ok, true);
		const { end } = await upload(host, cur.filter((e) => e.id !== 'tok'), { uptoId: 5 });
		assert.equal(end.ok, true);
		assert.equal((await quin.send(placeToken('tok'))).ok, false, 'add under its id: the hub still knows it');
		assert.equal((await quin.send(selectionTransform('tok'))).ok, false, 'move');
		assert.equal((await quin.send(erase(imageElem('tok')))).ok, false, 'remove');
		assert.equal((await host.send(inverse(erase(token('tok'))))).ok, true, 'the host can still restore it');
		assert.equal((await quin.send(placeToken('tok'))).ok, false, 'and then it is on the board and still not theirs');
		assert.equal((await quin.send(selectionTransform('tok'))).ok, false);
	});
});

describe('the size budget', () => {
	test('a snapshot over the budget is refused while it arrives and the log is untouched', async () => {
		const t = await startHub({ compactAfterCommands: 2, maxLogBytes: 20000 });
		try {
			const { host, hostClient } = await hostWith(t, 3);
			const before = JSON.stringify(await logOf(host, 0));
			const fat = (/** @type {string} */ id) => ({ ...stroke(id), data: [{ pad: 'x'.repeat(8000) }] });
			const begin = await emitAck(host, 'snapshotBegin', { uptoId: 3, clientId: 'c1', seq: 3, count: 3 });
			assert.equal(begin.ok, true);
			assert.equal((await emitAck(host, 'snapshotPart', { elements: [fat('a')] })).ok, true);
			const over = await emitAck(host, 'snapshotPart', { elements: [fat('b'), fat('c')] });
			assert.equal(over.ok, false, 'refused as soon as it passes maxLogBytes, before the end');
			assert.equal(over.wanted, true);
			assert.equal(JSON.stringify(await logOf(host, 0)), before);
			assert.deepEqual(await readSnapshot(host), { uptoId: 0, elements: [] });
			assert.equal((await hostClient.send(addElement(stroke('s4', 4)))).id, 4, 'ids go on');
		} finally {
			await t.close();
		}
	});

	test('the session\'s cost after a compaction is the snapshot, the retained commands and every ownership entry', async () => {
		// Work out the cost of what the hub will hold, from what it charges.
		// The hub does not replay commands: the snapshot may hold things no retained command made, and a
		// large one keeps the cost after the compaction above what the log cost before.
		const elements = [...canvas('s1', 's2', 's3'), { ...stroke('big'), data: [{ pad: 'x'.repeat(6000) }] }];
		const snapshotCost = elements.reduce((n, e) => n + JSON.stringify(e).length + 64 * countNodes(e), 0);
		/** @param {number} budget */
		async function run(budget) {
			const t = await startHub({ compactAfterCommands: 2, maxLogBytes: budget });
			try {
				const ctx = await hostAndPlayer(t);
				const host = sender(ctx.host);
				const cmds = [1, 2, 3].map((i) => addElement(stroke(`s${i}`, i)));
				for (const c of cmds) assert.equal((await host.send(c)).ok, true);
				const after = addElement(stroke('s4', 4));
				const entries = ['s1', 's2', 's3', 's4', 'big'].reduce((n, id) => n + JSON.stringify(id).length + 64, 0);
				// s4 is posted while the upload is under way: it is retained, and it is an entry the snapshot does not add.
				const begin = await emitAck(ctx.host, 'snapshotBegin', { uptoId: 3, clientId: 'c1', seq: 3, count: 4 });
				assert.equal(begin.ok, true);
				assert.equal((await sender(ctx.host, 'c2').send(after)).ok, true);
				await emitAck(ctx.host, 'snapshotPart', { elements });
				const end = await emitAck(ctx.host, 'snapshotEnd');
				const expected = snapshotCost + costOf(4, ctx.created.player.id, 'c2', after, 1) + entries;
				return { end, expected };
			} finally {
				await t.close();
			}
		}
		const probe = await run(1e9);
		assert.equal(probe.end.ok, true);
		const exact = await run(probe.expected);
		assert.equal(exact.end.ok, true, 'a budget equal to the cost the contract names is enough');
		const short = await run(probe.expected - 1);
		assert.equal(short.end.ok, false, 'one less is refused');
		assert.equal(short.end.wanted, true);
	});

	test('ownership entries are charged: a host that adds and erases new elements while compacting ends up refused', async () => {
		const t = await startHub({ compactAfterCommands: 1, maxLogBytes: 6000 });
		try {
			const ctx = await hostAndPlayer(t);
			const host = sender(ctx.host);
			let refused = null;
			let compactions = 0;
			for (let i = 0; i < 400 && !refused; i++) {
				const id = `e-${i}-${'x'.repeat(40)}`;
				const added = await host.send(addElement(stroke(id, i)));
				if (!added.ok) {
					refused = added;
					break;
				}
				const gone = await host.send(erase(stroke(id, i)));
				if (!gone.ok) {
					refused = gone;
					break;
				}
				// The canvas is empty: the snapshot has no elements, only the hub's entries remain.
				const { end } = await upload(host, []);
				if (end?.ok) compactions++;
			}
			assert.ok(compactions > 3, 'compactions worked for a while');
			assert.ok(refused, 'and then the session is full');
			assert.match(refused.error, /size limit/);
		} finally {
			await t.close();
		}
	});
});

describe('what a late joiner downloads', () => {
	/** Everything a joiner reads, as the JSON it would receive. */
	async function transfer(socket) {
		let bytes = 0;
		const log = [];
		let since = 0;
		for (let rounds = 0; rounds < 200; rounds++) {
			const page = await emitAck(socket, 'commandsSince', since);
			bytes += JSON.stringify(page).length;
			log.push(...page.commands);
			if (page.snapshot) {
				let offset = 0;
				while (offset !== null) {
					const part = await emitAck(socket, 'snapshotPage', { offset });
					bytes += JSON.stringify(part).length;
					offset = part.nextOffset;
				}
				since = page.snapshot.uptoId;
			} else if (page.hasMore) since = page.commands.at(-1).id;
			else return { bytes, retained: log.length };
		}
		throw new Error('the joiner never reached the end of the log');
	}

	test('a compacted session sends far less than the same session uncompacted', async (t) => {
		const sizes = {};
		for (const [label, compactAfterCommands] of [['uncompacted', 100000], ['compacted', 100]]) {
			const hub = await startHub({ compactAfterCommands });
			try {
				const { created, hostClient } = await hostWith(hub, 0);
				// 100 strokes, 60 of them erased again, then 400 moves of what is left: a long editing session
				for (let i = 1; i <= 100; i++) await hostClient.send(addElement(stroke(`s${i}`, i)));
				for (let i = 1; i <= 60; i++) await hostClient.send(erase(stroke(`s${i}`, i)));
				for (let i = 0; i < 400; i++) await hostClient.send(selectionTransform(`s${61 + (i % 40)}`));
				if (compactAfterCommands === 100) {
					const left = Array.from({ length: 40 }, (_, i) => stroke(`s${61 + i}`, 61 + i));
					assert.equal((await upload(hostClient, left, { uptoId: 560 }, 10)).end.ok, true);
				}
				const joiner = await hub.connect();
				await joinSession(joiner, created.sessionId);
				sizes[label] = await transfer(joiner);
			} finally {
				await hub.close();
			}
		}
		t.diagnostic(`joining downloads ${sizes.uncompacted.bytes} bytes uncompacted (${sizes.uncompacted.retained} commands) and ${sizes.compacted.bytes} bytes compacted (${sizes.compacted.retained} commands)`);
		assert.ok(sizes.compacted.bytes * 3 < sizes.uncompacted.bytes, JSON.stringify(sizes));
	});
});

describe('what the hub keeps straight across refusals, ends and uploads', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	/** @type {Promise<any>} */
	const starting = startHub({ compactAfterCommands: 3 }).then((x) => (t = x));
	after(async () => (await starting, t.close()));

	const token = (/** @type {string} */ id, z = 500) => ({ ...imageElem(id), zIndex: z });

	test('a refused command does not make the hub forget the last command it accepted from that editor', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		const refused = await hostClient.send({ commandType: 'union', data: { data: [], applyChunkSize: 0 } });
		assert.equal(refused.ok, false, 'positive control: the command is refused and still uses its number');
		const claim = { clientId: 'c1', seq: hostClient.seq, count: 0 };
		assert.equal((await emitAck(host, 'snapshotBegin', { ...claim, uptoId: 3 })).ok, false, 'command 4 is not covered');
		assert.equal((await emitAck(host, 'snapshotBegin', { ...claim, uptoId: 4 })).ok, true, 'positive control');
	});

	test('an element a later command removed is not live again after a snapshot that has it', async () => {
		await starting;
		const { host, player, hostClient, joined } = await hostWith(t, 2);
		const pip = sender(player, 'p1');
		assert.equal((await pip.send(placeToken('tok'))).ok, true);
		// Another editor of the host removes the token after the point the snapshot covers.
		assert.equal((await sender(host, 'c2').send(erase(imageElem('tok')))).ok, true);
		const { end } = await upload(hostClient, [...canvas('s1', 's2'), token('tok')], { uptoId: 3 });
		assert.equal(end.ok, true);
		assert.equal((await logOf(host, 3)).commands.length, 1, 'the removal is retained');
		assert.equal((await pip.send(placeToken('tok'))).ok, true, 'it is the player\'s own, and not live: they may place it again');
		void joined;
	});

	test('after two compactions the costs still line up with the commands', async () => {
		// Command 3 is large and gone after the second compaction; if the costs were not dropped along with the
		// commands, the second compaction would still be charged for it.
		const fat = addElement({ ...stroke('s3', 3), data: [{ pad: 'x'.repeat(4000) }] });
		const small = [addElement(stroke('s1', 1)), addElement(stroke('s2', 2)), fat, addElement(stroke('s4', 4)), addElement(stroke('s5', 5))];
		// A large element of the second snapshot keeps the budget above what the log cost before.
		const second = [...canvas('s1', 's2', 's3'), { ...stroke('big'), data: [{ pad: 'x'.repeat(8000) }] }];
		const snapshotCost = second.reduce((n, e) => n + JSON.stringify(e).length + 64 * countNodes(e), 0);
		/** @param {number} budget */
		async function run(budget) {
			const hub = await startHub({ compactAfterCommands: 2, maxLogBytes: budget });
			try {
				const ctx = await hostAndPlayer(hub);
				const c1 = sender(ctx.host, 'c1');
				const c2 = sender(ctx.host, 'c2');
				const c3 = sender(ctx.host, 'c3');
				await c1.send(small[0]);
				await c1.send(small[1]);
				await c2.send(small[2]);
				await c3.send(small[3]);
				await c3.send(small[4]);
				assert.equal((await upload(c1, canvas('s1', 's2'), { uptoId: 2 })).end.ok, true);
				const end = (await upload(c2, second, { uptoId: 3 })).end;
				const retained = costOf(4, ctx.created.player.id, 'c3', small[3], 1) + costOf(5, ctx.created.player.id, 'c3', small[4], 2);
				const entries = ['s1', 's2', 's3', 's4', 's5', 'big'].reduce((n, id) => n + JSON.stringify(id).length + 64, 0);
				return { end, expected: snapshotCost + retained + entries };
			} finally {
				await hub.close();
			}
		}
		const probe = await run(1e9);
		assert.equal(probe.end.ok, true);
		assert.equal((await run(probe.expected)).end.ok, true, 'exactly the cost of what the hub holds is enough');
		assert.equal((await run(probe.expected - 1)).end.ok, false);
	});

	test('a bad part ends the upload: a good part after it, and an end, are refused', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 2 });
		assert.equal((await emitAck(host, 'snapshotPart', { elements: canvas('a') })).ok, true);
		assert.equal((await emitAck(host, 'snapshotPart', { elements: [{ ...stroke('b'), id: '' }] })).ok, false);
		assert.equal((await emitAck(host, 'snapshotPart', { elements: canvas('c') })).ok, false, 'there is no upload any more');
		assert.equal((await emitAck(host, 'snapshotEnd')).ok, false);
		assert.equal((await logOf(host, 0)).commands.length, 4);
		assert.equal((await upload(hostClient, canvas('a', 'b', 'c', 'd'))).end.ok, true, 'positive control');
	});

	test('a refused begin ends the upload the same socket had under way', async () => {
		await starting;
		const { host, hostClient } = await hostWith(t, 4);
		await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 1 });
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 99, clientId: 'c1', seq: 4, count: 1 })).ok, false);
		assert.equal((await emitAck(host, 'snapshotPart', { elements: canvas('a') })).ok, false, 'the first upload is gone');
		assert.equal((await emitAck(host, 'snapshotEnd')).ok, false);
		assert.equal((await upload(hostClient, canvas('a', 'b', 'c', 'd'))).end.ok, true, 'positive control');
	});

	test('the element count must be a non-negative integer', async () => {
		await starting;
		const { host } = await hostWith(t, 4);
		for (const count of [-1, 1.5, '2', null, undefined, NaN, Infinity]) {
			const begin = await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count });
			assert.equal(begin.ok, false, `count ${String(count)}`);
		}
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 0 })).ok, true, 'positive control');
	});

	test('only the socket that began an upload can end it', async () => {
		await starting;
		const { host, created, hostClient } = await hostWith(t, 4);
		const tab = await t.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		await settle(40);
		const elements = canvas('s1', 's2', 's3', 's4');
		assert.equal((await emitAck(host, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: 4, count: 4 })).ok, true);
		assert.equal((await emitAck(host, 'snapshotPart', { elements })).ok, true);
		assert.equal((await emitAck(tab, 'snapshotEnd')).ok, false, 'the other tab cannot end it');
		assert.deepEqual((await logOf(host, 0)).commands.length, 4, 'nothing changed');
		assert.equal((await emitAck(host, 'snapshotEnd')).ok, true, 'the uploader still can');
		void hostClient;
	});
});
