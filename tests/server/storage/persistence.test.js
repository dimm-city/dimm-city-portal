import { test, describe, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { readlinkSync } from 'node:fs';
import path from 'node:path';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import {
	startHub,
	createSession,
	joinSession,
	received,
	settle,
	emitAck,
	addElement,
	erase,
	inverse,
	imageElem,
	transformElement,
	placeToken,
	fenceOf
} from '../fixtures.js';
import { auth, counting, readLog, rejoin, removeTmpDirs, sender, storedMeta, stroke, tmpDir, until } from '../storeFixtures.js';

after(removeTmpDirs);

describe('a session survives a restart', () => {
	test('seats, ownership, log, dice, fog and chat come back through the protocol alone', async () => {
		const dir = await tmpDir();
		const options = () => ({ storage: createFileStorage(dir), ruleSets: [counting], compactAfterCommands: 4 });
		const first = await startHub(options());

		// ---- before the restart ----
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket, 'Friday Game', 'Dana', 'counting');
		const aSocket = await first.connect();
		const a = await joinSession(aSocket, created.sessionId, 'Ari');
		const bSocket = await first.connect();
		const b = await joinSession(bSocket, created.sessionId, 'Bo');
		const host = sender(hostSocket);
		const ari = sender(aSocket);
		const bo = sender(bSocket);

		assert.equal((await bo.send(addElement(imageElem('tX')))).ok, true); // 1
		assert.equal((await bo.send(erase(imageElem('tX')))).ok, true); // 2: erased, its id stays taken
		assert.equal((await ari.send(placeToken('tA'))).ok, true); // 3
		for (const id of ['s1', 's2', 's3']) assert.equal((await host.send(addElement(stroke(id)))).ok, true); // 4 to 6
		assert.equal((await bo.send(placeToken('tB'))).ok, true); // 7

		for (const socket of [aSocket, bSocket, aSocket, bSocket, bSocket]) {
			socket.emit('requestDiceRoll', { expression: '1d6' });
		}
		await until(async () => received(hostSocket, 'diceRollResult').length === 5, 'five rolls');
		hostSocket.emit('fogAdd', { op: 'paint', width: 3, points: [[1, 2], [3, 4]] });
		assert.equal((await emitAck(hostSocket, 'fogAdd', { op: 'cover' })).ok, true);
		aSocket.emit('sendChat', { text: 'hello' });
		bSocket.emit('sendChat', { text: 'hi there' });
		await until(async () => received(hostSocket, 'chatMessage').length === 2, 'two chat messages');

		// Compact: the snapshot covers commands up to 6; command 7 stays in the log.
		const begin = await emitAck(hostSocket, 'snapshotBegin', { uptoId: 6, clientId: 'c1', seq: host.seq, count: 4 });
		assert.equal(begin.ok, true, begin.error);
		const elements = [stroke('s1'), stroke('s2'), stroke('s3'), imageElem('tA')];
		assert.equal((await emitAck(hostSocket, 'snapshotPart', { elements })).ok, true);
		assert.equal((await emitAck(hostSocket, 'snapshotEnd')).ok, true);

		assert.equal((await host.send(addElement(stroke('s4')))).ok, true); // 8
		assert.equal((await ari.send(erase(imageElem('tA')))).ok, true); // 9: needs replaying after the restart

		const before = {
			log: await readLog(hostSocket),
			host: created,
			a,
			b
		};
		assert.equal(before.log.snapshot.uptoId, 6);
		assert.deepEqual(before.log.commands.map((c) => c.id), [7, 8, 9]);
		await first.hub.flush();
		await first.close();

		// ---- the restart: a new hub on the same directory ----
		const second = await startHub(options());
		const back = {
			host: await rejoin(second, created),
			a: await rejoin(second, a),
			b: await rejoin(second, b)
		};
		for (const [who, original] of [['host', created], ['a', a], ['b', b]]) {
			const { joined } = back[who];
			assert.ok(joined, `${who} is let back in`);
			assert.equal(joined.rejoined, true);
			assert.equal(joined.player.id, original.player.id);
			assert.equal(joined.player.host, who === 'host');
			assert.equal(joined.secret, undefined, 'a rejoin carries no secret');
			assert.equal(joined.name, 'Friday Game');
			assert.notEqual(joined.epoch, original.epoch, 'a new epoch after a restart');
		}
		const joined = back.host.joined;
		assert.deepEqual(joined.players.map((p) => [p.id, p.name]), [[a.player.id, 'Ari'], [b.player.id, 'Bo']]);
		assert.equal(back.a.joined.player.tokenComponentId, null);
		assert.equal(back.b.joined.player.tokenComponentId, 'tB');
		assert.deepEqual(
			joined.players.map((p) => p.tokenComponentId),
			[null, 'tB']
		);

		// the log, the snapshot and every dice, fog and chat detail are as they were
		assert.deepEqual(await readLog(back.host.socket), before.log);
		assert.deepEqual(await readLog(back.a.socket), before.log);
		assert.deepEqual(joined.fog, [{ op: 'paint', width: 3, points: [[1, 2], [3, 4]] }, { op: 'cover' }]);
		assert.deepEqual(joined.chat.map((m) => m.text), ['hello', 'hi there']);
		assert.deepEqual(joined.diceRolls, received(hostSocket, 'diceRollResult').map(([r]) => r));
		assert.equal(back.a.joined.player.diceNext, 'pending 2');
		assert.equal(back.b.joined.player.diceNext, 'pending 3');
		assert.equal(back.host.joined.player.diceNext, '');

		// ownership: an erased element's id stays taken, tokens are the owner's alone
		const ariAgain = sender(back.a.socket, 'n1');
		const boAgain = sender(back.b.socket, 'n2');
		const hostAgain = sender(back.host.socket, 'n3');
		assert.equal((await ariAgain.send(addElement(imageElem('tX')))).ok, false, 'tX stays taken by Bo');
		assert.equal((await ariAgain.send(transformElement('tB'))).ok, false, 'Ari cannot move Bo\'s token');
		assert.equal((await boAgain.send(transformElement('tB'))).ok, true, 'Bo moves their own');
		assert.equal((await boAgain.send(transformElement('tA'))).ok, false, 'Bo cannot move Ari\'s');
		assert.equal((await ariAgain.send(transformElement('tA'))).ok, false, 'Ari removed theirs: nothing to move');
		assert.equal((await ariAgain.send(inverse(erase(imageElem('tA'))))).ok, true, 'Ari undoes the removal');
		assert.equal((await ariAgain.send(transformElement('tA'))).ok, true, 'and moves it');
		assert.equal((await boAgain.send(erase(imageElem('tB')))).ok, true);
		assert.equal((await boAgain.send(inverse(erase(imageElem('tB'))))).ok, true, 'Bo undoes removing tB');

		// ids go on above the stored last one; a change reaches everyone; chat ids go on
		const ack = await hostAgain.send(addElement(stroke('s5')));
		assert.equal(ack.id, 15, 'ids continue above everything stored (9, then the six accepted above)');
		await until(() => received(back.a.socket, 'newCommand').some(([c]) => c.id === ack.id), 'the new command');
		back.a.socket.emit('sendChat', { text: 'again' });
		await until(() => received(back.host.socket, 'chatMessage').length, 'a chat message');
		assert.equal(received(back.host.socket, 'chatMessage')[0][0].id, 3);

		await second.hub.flush();
		await second.close();
	});

	test('the stored files hold no secret in the clear', async () => {
		const dir = await tmpDir();
		const t = await startHub({ storage: createFileStorage(dir) });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const joined = await joinSession(await t.connect(), created.sessionId, 'Pip');
		await t.hub.flush();
		const stored = JSON.parse(await fs.readFile(path.join(dir, created.sessionId, 'meta.json'), 'utf8'));
		assert.equal(stored.players.length, 2);
		for (const payload of [created, joined]) {
			const seat = stored.players.find((p) => p.id === payload.player.id);
			assert.equal(seat.secretHash, createHash('sha256').update(payload.secret).digest('hex'));
			assert.equal(seat.secret, undefined);
		}
		const everything = [];
		for (const entry of await fs.readdir(path.join(dir, created.sessionId), { withFileTypes: true })) {
			if (entry.isFile()) everything.push(await fs.readFile(path.join(dir, created.sessionId, entry.name), 'utf8'));
		}
		for (const payload of [created, joined]) {
			assert.ok(!everything.join('\n').includes(payload.secret), 'no secret on disk');
		}
		await t.close();
	});

	test('a rejoin with a wrong secret is refused, with a right one it works, after a restart', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		await first.hub.flush();
		await first.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		const wrong = await second.connect({ ...auth(created), secret: created.secret + 'x' });
		await until(() => received(wrong, 'rejoinFailed').length, 'a refusal');
		assert.equal(received(wrong, 'sessionJoined').length, 0);
		assert.ok((await rejoin(second, created)).joined);
		await second.close();
	});

	test('each load of a stored session has an epoch of its own, so a second restart is seen', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		await first.hub.flush();
		await first.close();
		const epochs = [created.epoch];
		for (let restart = 0; restart < 2; restart++) {
			const next = await startHub({ storage: createFileStorage(dir) });
			epochs.push((await rejoin(next, created)).joined.epoch);
			await next.close();
		}
		assert.equal(new Set(epochs).size, 3, `three different epochs: ${epochs.join(', ')}`);
	});
});

describe('loading', () => {
	/** A storage over a real directory that counts calls and can be made slow or broken. */
	function watched(inner, { delay = 0, fail = false } = {}) {
		const calls = [];
		let inFlight = 0;
		let peak = 0;
		const wrap = (name) => async (...args) => {
			calls.push([name, ...args]);
			inFlight += 1;
			peak = Math.max(peak, inFlight);
			try {
				if (delay) await new Promise((r) => setTimeout(r, delay).unref());
				if (fail) throw new Error(`${name} is down`);
				return await inner[name](...args);
			} finally {
				inFlight -= 1;
			}
		};
		return {
			calls,
			get peak() {
				return peak;
			},
			load: wrap('load'),
			loadMeta: wrap('loadMeta'),
			saveMeta: wrap('saveMeta'),
			appendCommand: wrap('appendCommand'),
			saveSnapshot: wrap('saveSnapshot'),
			remove: wrap('remove')
		};
	}

	test('an id that is not 16 URL-safe characters never reaches storage', async () => {
		const dir = await tmpDir();
		const store = watched(createFileStorage(dir));
		const t = await startHub({ storage: store });
		const client = await t.connect();
		for (const bad of ['../../../etc/passwd', 'a/b', '', 'x'.repeat(15), 'x'.repeat(17), 'abcdefghijklmnop\n', 'abcdefghijklmno.']) {
			client.emit('joinSession', { sessionId: bad, player: { name: 'X' } });
			if (bad === '') continue; // an empty id is no rejoin at all
			const rejoining = await t.connect({ sessionId: bad, playerId: 'p', secret: 's' });
			await until(() => received(rejoining, 'rejoinFailed').length, 'a refusal');
		}
		await until(() => received(client, 'error').length === 7, 'seven errors');
		assert.deepEqual(store.calls, []);
		await t.close();
	});

	test('a well formed id the store does not know is no such session', async () => {
		const t = await startHub({ storage: createFileStorage(await tmpDir()) });
		const client = await t.connect();
		client.emit('joinSession', { sessionId: 'AAAAAAAAAAAAAAAA', player: { name: 'X' } });
		await until(() => received(client, 'error').length, 'an error');
		assert.equal(received(client, 'error')[0][0].message, 'Invalid portal ID');
		await t.close();
	});

	test('two requests for one stored session share one load', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		await first.hub.flush();
		await first.close();

		const store = watched(createFileStorage(dir), { delay: 30 });
		const second = await startHub({ storage: store });
		const one = await second.connect();
		const two = await second.connect();
		one.emit('joinSession', { sessionId: created.sessionId, player: { name: 'One' } });
		two.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Two' } });
		await until(() => received(one, 'sessionJoined').length && received(two, 'sessionJoined').length, 'both joined');
		assert.equal(store.calls.filter(([name]) => name === 'load').length, 1);
		assert.equal(received(one, 'sessionJoined')[0][0].epoch, received(two, 'sessionJoined')[0][0].epoch);
		await second.close();
	});

	test('a socket that leaves while its session loads is not left bound', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		await first.hub.flush();
		await first.close();

		const store = watched(createFileStorage(dir), { delay: 50 });
		const second = await startHub({ storage: store, emptySessionTtlMs: 30 });
		const gone = await second.connect();
		gone.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Gone' } });
		await until(() => store.calls.some(([name]) => name === 'load'), 'the load to start');
		gone.disconnect();
		// Nobody is bound, so the empty timer unloads it again and a later join loads it a second time.
		await settle(120);
		const next = await second.connect();
		next.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Next' } });
		await until(() => received(next, 'sessionJoined').length, 'a join');
		assert.equal(store.calls.filter(([name]) => name === 'load').length, 2);
		await second.close();
	});

	test('an empty session is unloaded after the ttl, not deleted: it comes back from storage', async () => {
		const dir = await tmpDir();
		const store = watched(createFileStorage(dir));
		const t = await startHub({ storage: store, emptySessionTtlMs: 40 });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		hostSocket.emit('sendChat', { text: 'kept' });
		await until(() => received(hostSocket, 'chatMessage').length, 'chat');
		await t.hub.flush();
		hostSocket.disconnect();
		// Once the session has been unloaded, a rejoin loads it again and it has a new epoch.
		const back = await until(async () => {
			await settle(60);
			const { socket, joined } = await rejoin(t, created);
			socket.disconnect();
			return joined.epoch !== created.epoch ? joined : null;
		}, 'an unload and a reload');
		assert.equal(back.chat[0].text, 'kept');
		assert.equal(store.calls.filter(([name]) => name === 'load').length, 1);
		assert.equal(store.calls.some(([name]) => name === 'remove'), false);
		await t.close();
	});

	test('ending the session removes it from storage', async () => {
		const dir = await tmpDir();
		const store = watched(createFileStorage(dir));
		const t = await startHub({ storage: store });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		await t.hub.flush();
		await fs.access(path.join(dir, created.sessionId));
		hostSocket.emit('endSession');
		await t.hub.flush();
		await until(() => store.calls.some(([name]) => name === 'remove'), 'a removal');
		await t.hub.flush();
		await assert.rejects(fs.access(path.join(dir, created.sessionId)));
		const late = await t.connect(auth(created));
		await until(() => received(late, 'rejoinFailed').length, 'a refusal');
		await t.close();
	});
});

describe('writing', () => {
	function slow({ delay, fail = false }) {
		const calls = [];
		let inFlight = 0;
		const state = { peak: 0, calls };
		const wrap = (name) => async (...args) => {
			calls.push(name === 'appendCommand' ? [name, args[1].id] : [name]);
			inFlight += 1;
			state.peak = Math.max(state.peak, inFlight);
			await new Promise((r) => setTimeout(r, delay).unref());
			inFlight -= 1;
			if (fail) throw new Error(`${name} failed`);
		};
		return Object.assign(state, {
			load: async () => null,
			loadMeta: async () => null,
			saveMeta: wrap('saveMeta'),
			appendCommand: wrap('appendCommand'),
			saveSnapshot: wrap('saveSnapshot'),
			remove: wrap('remove')
		});
	}

	test('writes go one at a time, in order', async () => {
		const store = slow({ delay: 20 });
		const t = await startHub({ storage: store });
		const hostSocket = await t.connect();
		await createSession(hostSocket);
		const host = sender(hostSocket);
		for (let i = 1; i <= 40; i++) assert.equal((await host.send(addElement(stroke(`s${i}`, i)))).ok, true);
		for (let i = 0; i < 40; i++) hostSocket.emit('sendChat', { text: `m${i}` });
		await until(async () => received(hostSocket, 'chatMessage').length === 40, 'forty messages');
		await t.hub.flush();
		assert.equal(store.peak, 1, 'one call at a time');
		const appended = store.calls.filter(([name]) => name === 'appendCommand').map(([, id]) => id);
		assert.deepEqual(appended, Array.from({ length: 40 }, (_, i) => i + 1));
		await t.close();
	});

	test('an acknowledgement waits for storage: nothing is confirmed or shown before the write completes', async () => {
		const store = slow({ delay: 60_000 });
		store.saveMeta = async () => {};
		const t = await startHub({ storage: store });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const watcher = await t.connect();
		await joinSession(watcher, created.sessionId, 'Pip');
		const answers = [];
		const answered = emitAck(hostSocket, 'postCommand', { data: addElement(stroke('s1')), clientId: 'c1', seq: 1, ...fenceOf(hostSocket) }).then((a) => answers.push(a), () => {});
		await settle(150);
		assert.deepEqual(answers, [], 'no answer while the write is held');
		assert.equal(received(watcher, 'newCommand').length, 0, 'nothing shown to the table');
		await t.close({ crashed: true });
		await answered;
	});

	test('a storage whose every write fails: nothing is confirmed, nothing is shown, and the hub keeps answering', async () => {
		const real = createFileStorage(await tmpDir());
		let down = false;
		const store = {
			...real,
			saveMeta: (...a) => (down ? Promise.reject(new Error('down')) : real.saveMeta(...a)),
			appendCommand: (...a) => (down ? Promise.reject(new Error('down')) : real.appendCommand(...a))
		};
		const t = await startHub({ storage: store });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const playerSocket = await t.connect();
		await joinSession(playerSocket, created.sessionId, 'Pip');
		const host = sender(hostSocket);
		down = true;
		const refused = await host.send(addElement(stroke('s1', 1)));
		assert.equal(refused.ok, false);
		hostSocket.emit('sendChat', { text: 'lost' });
		await until(() => received(hostSocket, 'error').length, 'an error for the chat');
		assert.equal(received(playerSocket, 'newCommand').length, 0);
		assert.equal(received(playerSocket, 'chatMessage').length, 0);
		assert.deepEqual((await readLog(playerSocket)).commands, [], 'reads still work, and the refused change is not in the log');
		down = false;
		assert.equal((await host.send(addElement(stroke('s2', 2)))).id, 1, 'the next change takes the id the refused one did not use');
		await t.close();
	});

	test('a storage that cannot load is told to the client, and the seat is not refused', async () => {
		const store = { ...slow({ delay: 0 }), load: async () => { throw new Error('down'); } };
		const t = await startHub({ storage: store });
		const socket = await t.connect({ sessionId: 'AAAAAAAAAAAAAAAA', playerId: 'p', secret: 's' });
		await until(() => received(socket, 'rejoinUnavailable').length, 'a notice');
		assert.equal(received(socket, 'rejoinFailed').length, 0);
		await t.close();
	});

	test('what failed is refused, and a retry once storage works again leaves no gap', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let down = false;
		const store = {
			...real,
			appendCommand: (...a) => (down ? Promise.reject(new Error('down')) : real.appendCommand(...a))
		};
		const t = await startHub({ storage: store });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const host = sender(hostSocket);
		assert.equal((await host.send(addElement(stroke('s1', 1)))).ok, true);
		down = true;
		for (let i = 2; i <= 3; i++) assert.equal((await host.send(addElement(stroke(`s${i}`, i)))).ok, false);
		down = false;
		assert.equal((await host.send(addElement(stroke('s4', 4)))).ok, true);
		await t.hub.flush();
		const stored = await real.load(created.sessionId);
		assert.deepEqual(stored.commands.map((c) => c.id), [1, 2], 'no command is missing from the middle');
		assert.equal(stored.meta.name, created.name);
		await t.close();
	});

	test('a snapshot reaches storage before the commands after it, and covered commands are not written', async () => {
		const store = slow({ delay: 5 });
		const t = await startHub({ storage: store, compactAfterCommands: 3 });
		const hostSocket = await t.connect();
		await createSession(hostSocket);
		const host = sender(hostSocket);
		for (let i = 1; i <= 4; i++) await host.send(addElement(stroke(`s${i}`, i)));
		const begin = await emitAck(hostSocket, 'snapshotBegin', { uptoId: 4, clientId: 'c1', seq: host.seq, count: 4 });
		assert.equal(begin.ok, true, begin.error);
		await emitAck(hostSocket, 'snapshotPart', { elements: [1, 2, 3, 4].map((i) => stroke(`s${i}`, i)) });
		await emitAck(hostSocket, 'snapshotEnd');
		await host.send(addElement(stroke('s5', 5)));
		await t.hub.flush();
		const names = store.calls.map(([name, id]) => (name === 'appendCommand' ? `append ${id}` : name));
		assert.ok(names.indexOf('saveSnapshot') !== -1);
		assert.ok(names.indexOf('append 5') > names.indexOf('saveSnapshot'));
		const afterSnapshot = store.calls.slice(store.calls.findIndex(([name]) => name === 'saveSnapshot')).filter(([name]) => name === 'appendCommand');
		assert.deepEqual(afterSnapshot.map(([, id]) => id), [5], 'nothing the snapshot covers is written after it');
		await t.close();
	});
});

describe('the file store', () => {
	const id = 'AAAAAAAAAAAAAAAA';
	const meta = storedMeta();
	const cmd = (n) => ({ id: n, playerId: 'p', clientId: 'c', seq: n, data: { n } });

	test('a stored snapshot together with commands it covers: the covered ones are ignored by the hub', async () => {
		const dir = await tmpDir();
		const store = createFileStorage(dir);
		await store.saveMeta(id, meta);
		for (let n = 1; n <= 5; n++) await store.appendCommand(id, cmd(n));
		// What a crash between the two steps of a compaction leaves: the snapshot, and the commands it covers.
		await fs.writeFile(
			path.join(dir, id, 'snapshot.json'),
			JSON.stringify({ uptoId: 3, elements: [stroke('s1')], owners: [['s1', 'h', true]], ownersUptoId: 3, tokens: {} })
		);
		assert.deepEqual((await store.load(id)).commands.map((c) => c.id), [1, 2, 3, 4, 5]);

		const t = await startHub({ storage: store });
		const joiner = await t.connect();
		joiner.emit('joinSession', { sessionId: id, player: { name: 'J' } });
		await until(() => received(joiner, 'sessionJoined').length, 'a join');
		const log = await readLog(joiner);
		assert.equal(log.snapshot.uptoId, 3);
		assert.deepEqual(log.commands.map((c) => c.id), [4, 5]);
		await t.close();
	});

	test('saving a snapshot drops the commands it covers', async () => {
		const dir = await tmpDir();
		const store = createFileStorage(dir);
		await store.saveMeta(id, meta);
		for (let n = 1; n <= 5; n++) await store.appendCommand(id, cmd(n));
		await store.saveSnapshot(id, { uptoId: 3, elements: [], owners: [], ownersUptoId: 3, tokens: {} });
		const loaded = await store.load(id);
		assert.deepEqual(loaded.commands.map((c) => c.id), [4, 5]);
		assert.equal(loaded.snapshot.uptoId, 3);
		assert.deepEqual((await fs.readdir(path.join(dir, id))).filter((n) => !/^[a-zA-Z]+\.1\.json$/.test(n)).sort(), ['commands.ndjson', 'meta.json', 'snapshot.json']);
	});

	test('what is confirmed is synced to the disk: each part, meta.json before its rename and the folder after, an appended line', async () => {
		const dir = await tmpDir();
		const store = createFileStorage(dir);
		const probe = await fs.open(path.join(dir, 'probe'), 'w');
		const proto = Object.getPrototypeOf(probe);
		await probe.close();
		/** @type {string[]} */
		const synced = [];
		const original = proto.sync;
		const sync = mock.method(proto, 'sync', async function () {
			synced.push(path.relative(dir, readlinkSync(`/proc/self/fd/${this.fd}`)) || '.');
			return original.call(this);
		});
		try {
			await store.saveMeta(id, meta);
			await store.appendCommand(id, cmd(1));
			await store.appendRecord(id, 'sitting-1', ['{"n":1}']);
		} finally {
			sync.mock.restore();
		}
		const folder = id;
		assert.ok(synced.includes(path.join(folder, 'chat.1.json')), 'a part file');
		assert.ok(synced.indexOf(path.join(folder, 'meta.json.tmp')) >= 0, 'meta.json before its rename');
		assert.ok(synced.lastIndexOf(folder) > synced.indexOf(path.join(folder, 'meta.json.tmp')), 'the folder after the rename');
		assert.ok(synced.includes('.'), 'the new table folder in the data folder');
		assert.ok(synced.includes(path.join(folder, 'commands.ndjson')), 'an appended command');
		assert.ok(synced.includes(path.join(folder, 'records', 'sitting-1.ndjson')), 'an appended record line');
	});

	test('a part file left by a crash goes with that part’s next write, and one that cannot be removed does not fail the write', async () => {
		const dir = await tmpDir();
		const store = createFileStorage(dir);
		await store.saveMeta(id, meta);
		await fs.writeFile(path.join(dir, id, 'chat.9.json'), '[]'); // written before a crash, never named by meta.json
		await fs.mkdir(path.join(dir, id, 'diceRolls.4.json')); // cannot be removed as a file
		await store.saveMeta(id, { ...meta, chat: [{ id: 1, text: 'hi' }] });
		const names = (await fs.readdir(path.join(dir, id))).sort();
		assert.deepEqual(names.filter((n) => n.startsWith('chat.')), ['chat.2.json']);
		assert.deepEqual(names.filter((n) => n.startsWith('diceRolls.')), ['diceRolls.2.json', 'diceRolls.4.json']);
		assert.deepEqual((await store.load(id)).meta.chat, [{ id: 1, text: 'hi' }]);
	});

	test('a cut-off last line is ignored, and the next command is not lost to it', async () => {
		const dir = await tmpDir();
		const store = createFileStorage(dir);
		await store.saveMeta(id, meta);
		await store.appendCommand(id, cmd(1));
		await store.appendCommand(id, cmd(2));
		await fs.appendFile(path.join(dir, id, 'commands.ndjson'), '\n{"id":3,"playerId":"p","cli');
		assert.deepEqual((await store.load(id)).commands.map((c) => c.id), [1, 2]);
		await store.appendCommand(id, cmd(3));
		assert.deepEqual((await store.load(id)).commands.map((c) => c.id), [1, 2, 3]);
	});

	test('a session with no metadata is not a session', async () => {
		const store = createFileStorage(await tmpDir());
		assert.equal(await store.load(id), null);
		await store.appendCommand(id, cmd(1));
		assert.equal(await store.load(id), null);
	});

	test('an id with path characters never reaches the file system', async () => {
		const dir = await tmpDir();
		const inner = path.join(dir, 'sessions');
		const store = createFileStorage(inner);
		for (const bad of ['../escape', '../../../escape', 'a/b', '..', '.', '', 'AAAAAAAAAAAAAAA/', 'AAAAAAAAAAAAAA..', '/etc/passwd']) {
			await assert.rejects(store.saveMeta(bad, meta), /Invalid session id/);
			await assert.rejects(store.appendCommand(bad, cmd(1)), /Invalid session id/);
			await assert.rejects(store.saveSnapshot(bad, { uptoId: 0 }), /Invalid session id/);
			await assert.rejects(store.load(bad), /Invalid session id/);
			await assert.rejects(store.remove(bad), /Invalid session id/);
		}
		assert.deepEqual((await fs.readdir(dir)).sort(), ['sessions']);
		assert.deepEqual(await fs.readdir(inner), []);
	});

	test('creating the store sweeps once, and a session whose only recent change is a command is kept', async () => {
		const dir = await tmpDir();
		const writer = createFileStorage(dir);
		const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
		const age = async (sessionId, files) => {
			for (const file of files) await fs.utimes(path.join(dir, sessionId, file), longAgo, longAgo);
		};
		const oldId = 'OLDOLDOLDOLDOLD0';
		const busyId = 'BUSYBUSYBUSYBUS1';
		for (const sessionId of [oldId, busyId]) {
			await writer.saveMeta(sessionId, meta);
			await writer.saveSnapshot(sessionId, { uptoId: 0, elements: [], owners: [], ownersUptoId: 0, tokens: {}, commands: [] });
			await writer.appendCommand(sessionId, cmd(1));
		}
		await age(oldId, ['meta.json', 'snapshot.json', 'commands.ndjson', '']);
		await age(busyId, ['meta.json', 'snapshot.json', '']); // its log was written to just now

		createFileStorage(dir); // nothing else is called: the store sweeps by itself when it is made
		await until(() => fs.access(path.join(dir, oldId)).then(() => false, () => true), 'the old session to go');
		await settle(100);
		assert.deepEqual(await fs.readdir(dir), [busyId]);
	});

	test('the sweep deletes sessions idle for longer than the retention and keeps the others', async () => {
		const dir = await tmpDir();
		const writer = createFileStorage(dir);
		const oldId = 'OLDOLDOLDOLDOLD0';
		const newId = 'NEWNEWNEWNEWNEW1';
		for (const sessionId of [oldId, newId]) {
			await writer.saveMeta(sessionId, meta);
			await writer.appendCommand(sessionId, cmd(1));
		}
		const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
		for (const file of ['meta.json', 'commands.ndjson', '']) await fs.utimes(path.join(dir, oldId, file), longAgo, longAgo);
		await fs.mkdir(path.join(dir, 'not-a-session'));

		const store = createFileStorage(dir); // sweeps at startup, 30 days by default
		await store.sweep();
		assert.deepEqual((await fs.readdir(dir)).sort(), [newId, 'not-a-session']);

		const strict = createFileStorage(dir, { retentionMs: 1 });
		await settle(10);
		await strict.sweep();
		assert.deepEqual((await fs.readdir(dir)).sort(), ['not-a-session']);
	});
});

describe('the retention sweep and the sessions the hub holds', () => {
	const ID = (/** @type {string} */ c) => c.repeat(16);
	const exists = (/** @type {string} */ dir, /** @type {string} */ id) => fs.stat(path.join(dir, id)).then(() => true, () => false);
	const backdate = async (/** @type {string} */ dir, /** @type {string} */ id) => {
		const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
		for (const f of ['', 'meta.json', 'snapshot.json', 'commands.ndjson']) await fs.utimes(path.join(dir, id, f), old, old).catch(() => {});
	};

	test('sweep() skips the ids setHeld says are held and deletes the others', async () => {
		const dir = await tmpDir();
		const kept = ID('a');
		const store = createFileStorage(dir, { retentionMs: 1 });
		for (const id of [kept, ID('b'), ID('c')]) await store.saveMeta(id, { id });
		store.setHeld((id) => id === kept);
		await settle(20);
		await store.sweep();
		assert.deepEqual([await exists(dir, kept), await exists(dir, ID('b')), await exists(dir, ID('c'))], [true, false, false]);
	});

	test('before setHeld is called nothing is held', async () => {
		const dir = await tmpDir();
		const store = createFileStorage(dir, { retentionMs: 1 });
		await store.saveMeta(ID('a'), {});
		await settle(20);
		await store.sweep();
		assert.equal(await exists(dir, ID('a')), false);
	});

	test('a live session whose files are older than the retention survives sweep(), takes a command, and loads in a new hub with every command', async () => {
		const dir = await tmpDir();
		const store = createFileStorage(dir, { retentionMs: 1 });
		const first = await startHub({ storage: store });
		const socket = await first.connect();
		const created = await createSession(socket);
		const host = sender(socket);
		assert.equal((await host.send(addElement(stroke('s1')))).ok, true);
		await first.hub.flush();
		await settle(20);
		await store.sweep();
		assert.equal(await exists(dir, created.sessionId), true, 'the live session is still stored');
		assert.equal((await host.send(addElement(stroke('s2')))).ok, true);
		await first.hub.flush();
		await first.close();

		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		assert.equal(back.failed, false);
		assert.deepEqual((await readLog(back.socket)).commands.map((c) => c.id), [1, 2]);
		await second.close();
	});

	test('a session that is being loaded is not swept', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const socket = await first.connect();
		const created = await createSession(socket);
		assert.equal((await sender(socket).send(addElement(stroke('s1')))).ok, true);
		await first.hub.flush();
		await first.close();

		const real = createFileStorage(dir);
		/** @type {() => void} */
		let release = () => {};
		const gate = new Promise((resolve) => (release = () => resolve(undefined)));
		let loading = false;
		const second = await startHub({
			storage: {
				...real,
				load: async (/** @type {string} */ id) => {
					loading = true;
					await gate;
					return real.load(id);
				}
			}
		});
		await settle(40); // the sweep made with the storage is over
		await backdate(dir, created.sessionId);
		const rejoining = rejoin(second, created);
		await until(() => loading, 'the load to start');
		await real.sweep();
		assert.equal(await exists(dir, created.sessionId), true, 'not deleted while it loads');
		release();
		const back = await rejoining;
		assert.equal(back.failed, false);
		assert.deepEqual((await readLog(back.socket)).commands.map((c) => c.id), [1]);
		await second.close();
	});

	test('a storage without setHeld is accepted', async () => {
		const dir = await tmpDir();
		const { load, loadMeta, saveMeta, appendCommand, saveSnapshot, remove } = createFileStorage(dir);
		const t = await startHub({ storage: { load, loadMeta, saveMeta, appendCommand, saveSnapshot, remove } });
		const socket = await t.connect();
		const created = await createSession(socket);
		await t.hub.flush();
		assert.equal(await exists(dir, created.sessionId), true);
		await t.close();
	});
});
