import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	startHub,
	createSession,
	joinSession,
	hostAndPlayer,
	received,
	settle,
	once,
	emitAck,
	post,
	addElement,
	strokeElem,
	imageElem,
	fenceOf,
	removeSeat,
	until
} from '../fixtures.js';

const noSecretsIn = (value, secrets) => {
	const text = JSON.stringify(value);
	for (const s of secrets) assert.ok(!text.includes(s), 'a secret leaked');
};

describe('identity and payload shapes', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('sessionId is server generated and a client supplied one is ignored', async () => {
		const a = await t.connect();
		const p = once(a, 'sessionCreated');
		a.emit('createSession', { sessionId: 'mine', name: 'N', player: { name: 'A' } });
		const created = await p;
		assert.notEqual(created.sessionId, 'mine');
		assert.match(created.sessionId, /^[A-Za-z0-9_-]{16}$/);
	});

	test('the session state says whether a site runs the table: a table opened here is not managed (M29)', async () => {
		const a = await t.connect();
		assert.equal((await createSession(a)).apiTable, false);
	});

	test('the join payload carries the hub clock, for the age of its rolls', async () => {
		const before = Date.now();
		const created = await createSession(await t.connect(), 'Clock');
		const joined = await joinSession(await t.connect(), created.sessionId, 'B');
		for (const payload of [created, joined]) {
			assert.equal(typeof payload.now, 'number');
			assert.ok(payload.now >= before && payload.now <= Date.now());
		}
	});

	test('the name of a table is told before joining it, and whether it is paused', async () => {
		const host = await t.connect();
		const created = await createSession(host, 'Friday Game');
		const asker = await t.connect();
		assert.deepEqual(await emitAck(asker, 'tableName', { sessionId: created.sessionId }), { ok: true, name: 'Friday Game', paused: false, locked: false, seated: false });
		await emitAck(host, 'pauseSitting');
		assert.equal((await emitAck(asker, 'tableName', { sessionId: created.sessionId })).paused, true);
		assert.deepEqual(await emitAck(asker, 'tableName', { sessionId: 'AAAAAAAAAAAAAAAA' }), { ok: false, error: 'No table has that ID.' });
		host.emit('endSession');
		await once(host, 'sessionEnded');
		assert.deepEqual(await emitAck(asker, 'tableName', { sessionId: created.sessionId }), { ok: false, error: 'That table was deleted.' });
	});

	test('a name someone at the table has is refused at the name field, case and spaces aside; the seat it belongs to is taken back', async () => {
		const host = await t.connect();
		const created = await createSession(host, 'Names', 'Morgan');
		for (const name of ['Morgan', ' morgan ', 'MORGAN']) {
			const twin = await t.connect();
			const refused = once(twin, 'error');
			twin.emit('joinSession', { sessionId: created.sessionId, player: { name } });
			assert.deepEqual(await refused, { message: 'Someone at this table already has that name. Choose another, or ask the host for a new link if it is your seat.', field: 'name' });
		}
		const pat = await joinSession(await t.connect(), created.sessionId, 'Pat');
		assert.equal(pat.player.name, 'Pat');
		const twin = await t.connect();
		const refused = once(twin, 'error');
		twin.emit('joinSession', { sessionId: created.sessionId, player: { name: 'pat' } });
		assert.equal((await refused).field, 'name');
		// Pat's own page takes the seat back by its handshake.
		const back = await t.connect({ sessionId: created.sessionId, playerId: pat.player.id, secret: pat.secret });
		await until(() => received(back, 'sessionJoined').length, 'the seat taken back');
		assert.equal(received(back, 'sessionJoined')[0][0].player.id, pat.player.id);
	});

	test('createSession can never overwrite an existing session', async () => {
		const host = await t.connect();
		const created = await createSession(host, 'Original');
		const { sessionId } = created;
		const post1 = await post(host, addElement(strokeElem('s1')));
		assert.equal(post1.ok, true);

		const attacker = await t.connect();
		const p = once(attacker, 'sessionCreated');
		attacker.emit('createSession', { sessionId, name: 'Hijack', player: { name: 'Evil' } });
		const hijack = await p;
		assert.notEqual(hijack.sessionId, sessionId);

		// The original session is untouched: name, host, log.
		const joiner = await t.connect();
		const joined = await joinSession(joiner, sessionId);
		assert.equal(joined.name, 'Original');
		assert.equal(joined.host.id, created.player.id);
		const { commands } = await emitAck(joiner, 'commandsSince', 0);
		assert.equal(commands.length, 1);
	});

	test('createSession falls back to a default session name', async () => {
		const a = await t.connect();
		const created = await createSession(a, null, 'A');
		assert.equal(created.name, 'Unnamed table');
		const b = await t.connect();
		const p = once(b, 'sessionCreated');
		b.emit('createSession', { name: 42, player: { name: '  Bo  ' } });
		const c = await p;
		assert.equal(c.name, 'Unnamed table');
		assert.equal(c.player.name, 'Bo');
	});

	test('JoinPayload has player, secret, rejoined, limits and no command log', async () => {
		const { created, joined } = await hostAndPlayer(t);
		for (const [payload, isHost] of [
			[created, true],
			[joined, false]
		]) {
			assert.equal(typeof payload.sessionId, 'string');
			assert.equal(typeof payload.name, 'string');
			assert.equal(payload.player.host, isHost);
			assert.equal(typeof payload.player.id, 'string');
			assert.equal(payload.player.tokenComponentId, null);
			assert.equal(typeof payload.secret, 'string');
			assert.ok(payload.secret.length >= 32);
			assert.equal(payload.rejoined, false);
			assert.equal(typeof payload.limits.maxCommandBytes, 'number');
			assert.ok(payload.limits.maxCommandBytes > 0);
			assert.deepEqual(payload.diceRolls, []);
			for (const key of ['commands', 'commandData', 'idCounter', 'tokens']) {
				assert.ok(!(key in payload), `${key} must not be in the payload`);
			}
		}
		// Only the host is told which seats are guests' (the Remove question needs it): a player learns nobody's.
		assert.deepEqual(joined.host, { id: created.player.id, name: 'Host', connected: true, tokenComponentId: null });
		assert.deepEqual(joined.players, [{ id: joined.player.id, name: 'Pip', connected: true, tokenComponentId: null, colour: 0 }]);
		assert.deepEqual(created.players, []);
		assert.equal(created.host.guest, true);
	});

	test('limits.maxCommandBytes follows maxHttpBufferSize minus 16384', async () => {
		const small = await startHub({}, { maxHttpBufferSize: 100000 });
		try {
			const s = await small.connect();
			const created = await createSession(s);
			assert.equal(created.limits.maxCommandBytes, 100000 - 16384);
		} finally {
			await small.close();
		}
	});

	test('no secret ever reaches anyone but its owner', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const p1 = await t.connect();
		const j1 = await joinSession(p1, created.sessionId, 'One');
		const p2 = await t.connect();
		const j2 = await joinSession(p2, created.sessionId, 'Two');
		await settle();

		noSecretsIn(j1, [created.secret, j2.secret]);
		noSecretsIn(j2, [created.secret, j1.secret]);
		const mine = { host: created.secret, one: j1.secret, two: j2.secret };
		assert.equal(new Set(Object.values(mine)).size, 3);

		for (const [sock, own] of [
			[host, mine.host],
			[p1, mine.one],
			[p2, mine.two]
		]) {
			const others = Object.values(mine).filter((s) => s !== own);
			for (const e of received(sock, 'playersUpdated')) noSecretsIn(e, [...others, own]);
		}
		assert.ok(received(host, 'playersUpdated').length >= 2);
		// The stored fields are exactly the public ones, and the host's roster also says which seats are guests'.
		for (const e of received(host, 'playersUpdated')) {
			for (const p of [e[0].host, ...e[0].players]) {
				assert.deepEqual(Object.keys(p).sort(), [...(p === e[0].host ? [] : ['colour']), 'connected', 'guest', 'id', 'name', 'tokenComponentId']);
			}
		}
	});

	test('joining an unknown session gets an error and no state', async () => {
		const s = await t.connect();
		const p = once(s, 'error');
		s.emit('joinSession', { sessionId: 'nope', player: { name: 'X' } });
		const err = await p;
		assert.equal(typeof err.message, 'string');
		const resp = await emitAck(s, 'commandsSince', 0);
		assert.deepEqual(resp, { commands: [], hasMore: false });
	});

	test('client supplied player fields are not stored or echoed', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const s = await t.connect();
		const p = once(s, 'sessionJoined');
		s.emit('joinSession', {
			sessionId: created.sessionId,
			player: { name: 'Zed', id: 'forged', host: true, secret: 'x', token: { src: 'x' } }
		});
		const joined = await p;
		assert.notEqual(joined.player.id, 'forged');
		assert.equal(joined.player.host, false);
		assert.deepEqual(Object.keys(joined.players[0]).sort(), ['colour', 'connected', 'id', 'name', 'tokenComponentId']);
		assert.equal(joined.host.id, created.player.id);
	});

	test('a socket already in a session cannot create or join another', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t);
		const other = await t.connect();
		const other2 = await createSession(other);
		for (const [sock, event, payload] of [
			[host, 'createSession', { name: 'X', player: { name: 'H' } }],
			[player, 'joinSession', { sessionId: other2.sessionId, player: { name: 'P' } }],
			[player, 'createSession', { name: 'X', player: { name: 'P' } }]
		]) {
			const p = once(sock, 'error');
			sock.emit(event, payload);
			await p;
		}
		await settle();
		assert.equal(received(host, 'sessionCreated').length, 1);
		assert.equal(received(player, 'sessionJoined').length, 1);
		// The player is still in the original session and still gets its room events.
		player.emit('requestDiceRoll', { expression: '1d4' });
		const roll = await once(host, 'diceRollResult');
		assert.equal(roll.sessionId, created.sessionId);
		assert.equal(roll.playerId, joined.player.id);
		const stranger = await joinSession(await t.connect(), other2.sessionId);
		assert.equal(stranger.players.length, 1);
	});
});

describe('isolation', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('commands and dice in session A never reach session B or sockets in no session', async () => {
		const a = await hostAndPlayer(t, 'A-player');
		const b = await hostAndPlayer(t, 'B-player');
		const loner = await t.connect();

		const ack = await post(a.host, addElement(strokeElem('a1')));
		assert.equal(ack.ok, true);
		a.host.emit('requestDiceRoll', { expression: '1d6' });
		await once(a.player, 'diceRollResult');
		// Positive control: the player in A did get the command.
		await settle();
		assert.equal(received(a.player, 'newCommand').length, 1);

		for (const s of [b.host, b.player, loner]) {
			assert.equal(received(s, 'newCommand').length, 0);
			assert.equal(received(s, 'diceRollResult').length, 0);
		}
	});

	test('a socket in no session can neither read nor write', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		await post(host, addElement(strokeElem('s')));

		const outsider = await t.connect();
		const read = await emitAck(outsider, 'commandsSince', 0);
		assert.deepEqual(read, { commands: [], hasMore: false });
		const write = await emitAck(outsider, 'postCommand', {
			sessionId: created.sessionId,
			data: addElement(strokeElem('evil')),
			clientId: 'x',
			seq: 1,
			...fenceOf(host)
		});
		assert.equal(write.ok, false);

		const reader = await t.connect();
		await joinSession(reader, created.sessionId);
		const log = await emitAck(reader, 'commandsSince', 0);
		assert.equal(log.commands.length, 1);
		assert.equal(log.commands[0].data.data.elemData.id, 's');
	});

	test('a payload sessionId cannot redirect a member to another session', async () => {
		const a = await hostAndPlayer(t);
		const b = await hostAndPlayer(t);
		const ack = await emitAck(a.host, 'postCommand', {
			sessionId: b.created.sessionId,
			data: addElement(strokeElem('x')),
			clientId: 'c',
			seq: 1,
			...fenceOf(a.host)
		});
		assert.equal(ack.ok, true);
		assert.equal((await emitAck(b.host, 'commandsSince', 0)).commands.length, 0);
		assert.equal((await emitAck(a.host, 'commandsSince', 0)).commands.length, 1);
		// A host of A cannot end B either.
		a.host.emit('endSession', { sessionId: b.created.sessionId });
		await settle();
		assert.equal(received(b.host, 'sessionEnded').length, 0);
		assert.equal(received(a.host, 'sessionEnded').length, 1);
	});
});

describe('presence, rejoin and cleanup', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	const creds = (payload) => ({
		sessionId: payload.sessionId,
		playerId: payload.player.id,
		secret: payload.secret
	});

	test('the host removes a player: the player is told why and is let go, and only the host may', async () => {
		const { host, player, joined } = await hostAndPlayer(t);
		const other = await t.connect();
		await joinSession(other, joined.sessionId, 'Quinn');
		const seat = joined.player.id;
		const refused = await emitAck(other, 'seatDelete', { op: 'r-1', ...fenceOf(other), seat });
		assert.equal(refused.ok, false, 'a player removes nobody');
		const done = await emitAck(host, 'seatDelete', { op: 'r-2', ...fenceOf(host), seat });
		assert.equal(done.ok, true, JSON.stringify(done));
		await until(() => !player.connected, 'the player let go');
		assert.deepEqual(received(player, 'seatRemoved').map(([d]) => d.reason), ['The host removed you from the table.']);
		await until(() => received(host, 'playersUpdated').some(([d]) => !d.players.some((/** @type {any} */ p) => p.id === seat)), 'the seat gone from the list');
	});

	test('disconnect marks the player connected:false and the record survives', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t, 'Ghost');
		await settle();
		const before = received(host, 'playersUpdated').length;
		player.disconnect();
		const update = await once(host, 'playersUpdated');
		assert.equal(received(host, 'playersUpdated').length, before + 1);
		assert.equal(update.sessionId, created.sessionId);
		assert.deepEqual(update.players, [{ id: joined.player.id, name: 'Ghost', connected: false, tokenComponentId: null, colour: 0, guest: true }]);
		assert.equal(update.host.connected, true);

		// Someone joining later still sees the record, marked disconnected.
		const late = await joinSession(await t.connect(), created.sessionId, 'Late');
		const ghost = late.players.find((p) => p.id === joined.player.id);
		assert.equal(ghost.connected, false);
	});

	test('host rejoins via handshake auth as host and can end the session', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		host.disconnect();
		await once(player, 'playersUpdated');

		const back = await t.connect(creds(created));
		await settle();
		const joined = received(back, 'sessionJoined')[0][0];
		assert.equal(joined.rejoined, true);
		assert.equal(joined.player.host, true);
		assert.equal(joined.player.id, created.player.id);
		assert.equal(joined.secret, undefined, 'the hub keeps only a hash, so a rejoin carries no secret');
		assert.equal(joined.host.connected, true);

		const ended = once(player, 'sessionEnded');
		back.emit('endSession');
		assert.equal((await ended).sessionId, created.sessionId);
	});

	test('a rejoined socket receives room events again', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t);
		player.disconnect();
		await once(host, 'playersUpdated');
		const back = await t.connect(creds(joined));
		await settle();
		assert.equal(received(back, 'sessionJoined')[0][0].rejoined, true);
		const roll = once(back, 'diceRollResult');
		host.emit('requestDiceRoll', { expression: '1d20' });
		assert.equal((await roll).sessionId, created.sessionId);
		const cmd = once(back, 'newCommand');
		await post(host, addElement(strokeElem('z')));
		assert.equal((await cmd).data.data.elemData.id, 'z');
	});

	test('rejoin tells the others about it', async () => {
		const { host, player, joined } = await hostAndPlayer(t);
		player.disconnect();
		await once(host, 'playersUpdated');
		const update = once(host, 'playersUpdated');
		await t.connect(creds(joined));
		const u = await update;
		assert.equal(u.players[0].connected, true);
	});

	test('rejoinFailed says gone: true when there is no such session, and not when only the seat is wrong', async () => {
		const { host, created, joined } = await hostAndPlayer(t);
		const none = await t.connect({ ...creds(joined), sessionId: 'unknown-session-id' });
		await settle(40);
		assert.deepEqual(received(none, 'rejoinFailed'), [[{ sessionId: 'unknown-session-id', gone: true }]]);
		const wrong = await t.connect({ ...creds(joined), secret: 'wrong' });
		await settle(40);
		assert.deepEqual(received(wrong, 'rejoinFailed'), [[{ sessionId: created.sessionId }]]);
		assert.equal('gone' in received(wrong, 'rejoinFailed')[0][0], false);
		// A session that has ended is no such session either.
		host.emit('endSession');
		await settle(100);
		const late = await t.connect({ ...creds(joined) });
		await settle(60);
		assert.deepEqual(received(late, 'rejoinFailed'), [[{ sessionId: created.sessionId, gone: true }]]);
	});

	test('wrong secret, wrong player id and unknown session get rejoinFailed', async () => {
		const { created, joined } = await hostAndPlayer(t);
		const cases = [
			{ ...creds(joined), secret: 'wrong' },
			{ ...creds(joined), secret: created.secret },
			{ ...creds(joined), playerId: 'not-a-player' },
			{ ...creds(joined), playerId: created.player.id },
			{ ...creds(joined), sessionId: 'unknown-session-id' },
			{ ...creds(joined), secret: undefined },
			{ sessionId: created.sessionId }
		];
		for (const auth of cases) {
			const s = await t.connect(auth);
			await settle(40);
			assert.equal(received(s, 'rejoinFailed').length, 1, JSON.stringify(auth));
			// `gone` says there is no such session; a seat that is wrong in a session that exists does not carry it.
			assert.deepEqual(
				received(s, 'rejoinFailed')[0][0],
				auth.sessionId === 'unknown-session-id' ? { sessionId: auth.sessionId, gone: true } : { sessionId: auth.sessionId }
			);
			assert.equal(received(s, 'sessionJoined').length, 0);
			const read = await emitAck(s, 'commandsSince', 0);
			assert.deepEqual(read, { commands: [], hasMore: false });
		}
		// No sessionId in auth means no rejoin attempt at all.
		const quiet = await t.connect({ secret: 'x' });
		await settle(40);
		assert.equal(received(quiet, 'rejoinFailed').length, 0);
		// None of the failed attempts changed presence.
		const check = await joinSession(await t.connect(), created.sessionId);
		assert.equal(check.players.find((p) => p.id === joined.player.id).connected, true);
	});

	test('postCommand sent right after connecting with valid auth is accepted', async () => {
		const { host, created } = await hostAndPlayer(t);
		const raw = (await import('socket.io-client')).io(t.url, {
			path: '/portal-hub',
			forceNew: true,
			transports: ['websocket'],
			auth: creds(created)
		});
		try {
			// Emitted before 'connect' fires: socket.io-client buffers and flushes it.
			const ack = await raw.timeout(2000).emitWithAck('postCommand', {
				data: addElement(strokeElem('early')),
				clientId: 'early',
				seq: 1,
				sitting: created.sitting,
				generation: created.generation,
				sceneId: created.sceneId
			});
			assert.equal(ack.ok, true);
			assert.equal(ack.id, 1);
		} finally {
			raw.disconnect();
		}
		assert.equal((await emitAck(host, 'commandsSince', 0)).commands[0].playerId, created.player.id);
	});

	test('two sockets for one player: presence drops only when both are gone', async () => {
		const { host, joined } = await hostAndPlayer(t);
		const second = await t.connect(creds(joined));
		await settle();
		assert.equal(received(second, 'sessionJoined')[0][0].rejoined, true);

		// Disconnect the second tab: no presence change.
		const before = received(host, 'playersUpdated').length;
		second.disconnect();
		await settle(150);
		const updates = received(host, 'playersUpdated').slice(before);
		assert.ok(updates.every((u) => u[0].players[0].connected === true));
		const probe = await joinSession(await t.connect(), joined.sessionId);
		assert.equal(probe.players.find((p) => p.id === joined.player.id).connected, true);
	});

	test('both tabs gone marks the player disconnected', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const tab1 = await t.connect();
		const joined = await joinSession(tab1, created.sessionId, 'Twin');
		const tab2 = await t.connect(creds(joined));
		await settle();
		tab1.disconnect();
		await settle(100);
		assert.ok(received(host, 'playersUpdated').every((u) => u[0].players[0].connected === true));
		const gone = once(host, 'playersUpdated');
		tab2.disconnect();
		assert.equal((await gone).players[0].connected, false);
	});

	test('leaveSession by a player gets them up and keeps their seat for them', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t);
		const update = once(host, 'playersUpdated');
		player.emit('leaveSession');
		assert.deepEqual((await update).players.map((p) => [p.id, p.connected]), [[joined.player.id, false]]);
		await settle();
		// The leaver's socket is no longer in the room.
		assert.deepEqual(await emitAck(player, 'commandsSince', 0), { commands: [], hasMore: false });
		assert.equal((await post(player, addElement(strokeElem('x')))).ok, false);
		host.emit('requestDiceRoll', { expression: '1d4' });
		await once(host, 'diceRollResult');
		assert.equal(received(player, 'diceRollResult').length, 0);
		// Their id and secret take the seat back, and someone else gets another.
		const back = await t.connect(creds(joined));
		await until(() => received(back, 'sessionJoined').length, 'the seat taken back');
		assert.equal(received(back, 'sessionJoined')[0][0].player.id, joined.player.id);
		const next = await joinSession(await t.connect(), created.sessionId, 'Someone else');
		assert.equal(next.players.length, 2);
	});

	test('leaveSession in one tab leaves the player\'s other tab at the table', async () => {
		const { host, player, joined } = await hostAndPlayer(t);
		const tab2 = await t.connect(creds(joined));
		await settle();
		const told = received(host, 'playersUpdated').length;
		player.emit('leaveSession');
		await settle();
		assert.equal(received(host, 'playersUpdated').length, told, 'they are still there');
		const got = once(tab2, 'diceRollResult');
		host.emit('requestDiceRoll', { expression: '1d4' });
		await got;
		assert.equal(received(player, 'diceRollResult').length, 0);
		assert.equal((await post(tab2, addElement(imageElem('tok')))).ok, true);
	});

	test('an expired-by-leaving session: the last connected member leaving starts the TTL', async () => {
		const t2 = await startHub({ emptySessionTtlMs: 150 });
		try {
			const host = await t2.connect();
			const created = await createSession(host);
			const player = await t2.connect();
			await joinSession(player, created.sessionId);
			host.disconnect();
			await settle(300); // the session is not empty: the player is still here
			player.emit('leaveSession');
			await settle(500);
			const s = await t2.connect({
				sessionId: created.sessionId,
				playerId: created.player.id,
				secret: created.secret
			});
			await settle(60);
			assert.equal(received(s, 'rejoinFailed').length, 1);
		} finally {
			await t2.close();
		}
	});

	test('names: 60 characters are fine, 61 are not; trimmed first', async () => {
		const ok = 'n'.repeat(60);
		const tooLong = 'n'.repeat(61);
		const a = await t.connect();
		const p = once(a, 'sessionCreated');
		a.emit('createSession', { name: `  ${ok}  `, player: { name: ok } });
		const created = await p;
		assert.equal(created.name, ok);
		assert.equal(created.player.name, ok);

		const b = await t.connect();
		const err = once(b, 'error');
		b.emit('createSession', { name: 'x', player: { name: tooLong } });
		await err;
		assert.equal(received(b, 'sessionCreated').length, 0);

		const c = await t.connect();
		const pc = once(c, 'sessionCreated');
		c.emit('createSession', { name: tooLong, player: { name: 'C' } });
		assert.equal((await pc).name, 'Unnamed table');

		const d = await t.connect();
		const errJoin = once(d, 'error');
		d.emit('joinSession', { sessionId: created.sessionId, player: { name: tooLong } });
		await errJoin;
		const e = await t.connect();
		const pj = once(e, 'sessionJoined');
		const other = 'm'.repeat(60); // the host has `ok`
		e.emit('joinSession', { sessionId: created.sessionId, player: { name: `  ${other}  ` } });
		assert.equal((await pj).player.name, other);
	});

	test('a session holds at most 64 players; removing one frees a seat', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const seated = [];
		for (let i = 0; i < 64; i++) {
			const s = await t.connect();
			seated.push((await joinSession(s, created.sessionId, `P${i}`)).player.id);
		}
		const extra = await t.connect();
		const err = once(extra, 'error');
		extra.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Late' } });
		await err;
		assert.equal(received(extra, 'sessionJoined').length, 0);
		await removeSeat(host, seated[0]);
		await settle();
		assert.ok(await joinSession(extra, created.sessionId, 'Late'));
	});

	test('leaveSession by the host leaves the table to the players, and the host comes back to it', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		const update = once(player, 'playersUpdated');
		host.emit('leaveSession');
		assert.equal((await update).host.connected, false);
		await settle();
		assert.equal(received(player, 'sessionEnded').length, 0);
		const back = await t.connect(creds(created));
		await until(() => received(back, 'sessionJoined').length, 'the host back');
		assert.equal(received(back, 'sessionJoined')[0][0].player.host, true);
	});

	test('endSession: host only; everyone including host is told; sockets are freed', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		player.emit('endSession');
		await settle();
		assert.equal(received(host, 'sessionEnded').length, 0);
		assert.equal((await post(host, addElement(strokeElem('still')))).ok, true);

		const ended = once(player, 'sessionEnded');
		host.emit('endSession');
		await ended;
		await settle();
		assert.equal(received(host, 'sessionEnded').length, 1);
		assert.equal(received(player, 'sessionEnded').length, 1);
		// socket.data was cleared, so both can now start fresh sessions.
		const again = await createSession(player, 'Second');
		assert.notEqual(again.sessionId, created.sessionId);
		assert.equal((await post(host, addElement(strokeElem('x')))).ok, false);
	});

	test('a host\'s endSession ends its own session and ignores a session named in the payload', async () => {
		const a = await hostAndPlayer(t);
		const b = await hostAndPlayer(t);
		const bEnded = once(b.player, 'sessionEnded');
		b.host.emit('endSession', { sessionId: a.created.sessionId });
		await bEnded;
		await settle();
		assert.equal(received(a.host, 'sessionEnded').length, 0);
		assert.equal(received(a.player, 'sessionEnded').length, 0);
		assert.equal(received(b.host, 'sessionEnded').length, 1);
		assert.equal((await post(a.host, addElement(strokeElem('alive')))).ok, true);
	});

	test('endSession reaches every tab of the host and of the players', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t);
		const hostTab2 = await t.connect({
			sessionId: created.sessionId,
			playerId: created.player.id,
			secret: created.secret
		});
		const playerTab2 = await t.connect({
			sessionId: joined.sessionId,
			playerId: joined.player.id,
			secret: joined.secret
		});
		await settle();
		host.emit('endSession');
		await settle();
		for (const s of [host, hostTab2, player, playerTab2]) {
			assert.equal(received(s, 'sessionEnded').length, 1);
		}
		// All four are free again.
		assert.ok(await createSession(hostTab2));
		assert.ok(await createSession(playerTab2));
	});
});

describe('empty session TTL', () => {
	test('a session with no sockets is deleted after the TTL', async () => {
		const t = await startHub({ emptySessionTtlMs: 150 });
		try {
			const host = await t.connect();
			const created = await createSession(host);
			host.disconnect();
			await settle(500);
			const s = await t.connect({
				sessionId: created.sessionId,
				playerId: created.player.id,
				secret: created.secret
			});
			await settle(60);
			assert.equal(received(s, 'rejoinFailed').length, 1);
			const j = await t.connect();
			const err = once(j, 'error');
			j.emit('joinSession', { sessionId: created.sessionId, player: { name: 'x' } });
			await err;
		} finally {
			await t.close();
		}
	});

	test('a rejoin before expiry cancels the timer, and the timer restarts when empty again', async () => {
		const t = await startHub({ emptySessionTtlMs: 400 });
		try {
			const host = await t.connect();
			const created = await createSession(host);
			const auth = {
				sessionId: created.sessionId,
				playerId: created.player.id,
				secret: created.secret
			};
			host.disconnect();
			await settle(150);
			const back = await t.connect(auth);
			await settle(600); // well past the original deadline
			assert.equal(received(back, 'sessionJoined')[0][0].rejoined, true);
			assert.equal((await emitAck(back, 'commandsSince', 0)).commands.length, 0);
			assert.equal((await post(back, addElement(strokeElem('alive')))).ok, true);

			back.disconnect();
			await settle(800);
			const gone = await t.connect(auth);
			await settle(60);
			assert.equal(received(gone, 'rejoinFailed').length, 1);
		} finally {
			await t.close();
		}
	});

	test('a session with a connected player is not expired', async () => {
		const t = await startHub({ emptySessionTtlMs: 100 });
		try {
			const host = await t.connect();
			const created = await createSession(host);
			const player = await t.connect();
			await joinSession(player, created.sessionId);
			host.disconnect();
			await settle(400);
			const j = await t.connect();
			assert.equal((await joinSession(j, created.sessionId)).host.connected, false);
		} finally {
			await t.close();
		}
	});
});

test('two hubs in one process are independent', async () => {
	const one = await startHub();
	const two = await startHub();
	try {
		const a = await one.connect();
		const created = await createSession(a);
		const b = await two.connect();
		const err = once(b, 'error');
		b.emit('joinSession', { sessionId: created.sessionId, player: { name: 'x' } });
		await err;
	} finally {
		await one.close();
		await two.close();
	}
});
