import { test, describe, after } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startHub, createSession, joinSession, received, settle, emitAck, addElement, strokeElem, fenceOf } from '../fixtures.js';
import { removeTmpDirs, rejoin, tmpDir, until } from '../storeFixtures.js';

after(removeTmpDirs);

const stroke = (id, zIndex = 1) => ({ ...strokeElem(id), zIndex });
const cmd = (id) => addElement(stroke(id));
/** A command as the client outbox sends it: the operation id is `clientId` and `seq`. */
const post = (socket, data, seq, extra = {}, clientId = 'c1') => emitAck(socket, 'postCommand', { data, clientId, seq, ...fenceOf(socket), ...extra });

/** A storage whose appends can be held or failed, over real files. */
function gated(dir) {
	const real = createFileStorage(dir);
	const gate = { held: null, release: null, fail: false, appended: [] };
	const storage = {
		...real,
		appendCommand: async (id, command) => {
			if (gate.fail) throw new Error('disk full');
			if (gate.held) await gate.held;
			gate.appended.push(command.id);
			return real.appendCommand(id, command);
		}
	};
	gate.hold = () => (gate.held = new Promise((r) => (gate.release = () => ((gate.held = null), r()))));
	return { storage, gate, real };
}

describe('store before confirm', () => {
	test('a command is neither confirmed nor shown while its write is held, and both once it is stored', async () => {
		const { storage, gate } = gated(await tmpDir());
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const watcher = await t.connect();
		await joinSession(watcher, created.sessionId);
		gate.hold();
		let answer = null;
		post(hostSocket, cmd('a'), 1).then((a) => (answer = a));
		await settle(100);
		assert.equal(answer, null, 'not confirmed');
		assert.equal(received(watcher, 'newCommand').length, 0, 'not shown');
		assert.deepEqual(gate.appended, []);
		gate.release();
		await until(() => answer, 'the answer');
		assert.deepEqual(answer, { ok: true, id: 1 });
		assert.equal(received(watcher, 'newCommand').length, 1);
		assert.deepEqual(gate.appended, [1], 'stored when it was confirmed');
		await t.close();
	});

	test('a write that fails is never confirmed or shown, and the next try takes the same id', async () => {
		const { storage, gate, real } = gated(await tmpDir());
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const watcher = await t.connect();
		await joinSession(watcher, created.sessionId);
		gate.fail = true;
		const refused = await post(hostSocket, cmd('a'), 1);
		assert.equal(refused.ok, false);
		assert.equal(received(watcher, 'newCommand').length, 0);
		gate.fail = false;
		assert.deepEqual(await post(hostSocket, cmd('a'), 2), { ok: true, id: 1 });
		assert.deepEqual((await real.load(created.sessionId)).commands.map((c) => c.id), [1]);
		await t.close();
	});

	test('a confirmed change is there after a restart; one that was held at the crash is not, and its retry is applied', async () => {
		const dir = await tmpDir();
		const { storage, gate } = gated(dir);
		const first = await startHub({ storage });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		assert.deepEqual(await post(hostSocket, cmd('a'), 1), { ok: true, id: 1 });
		gate.hold();
		let lost = null;
		post(hostSocket, cmd('b'), 2).then((a) => (lost = a), () => {}); // the process stops before this is stored
		await settle(60);
		assert.equal(lost, null);
		await first.close();

		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		assert.deepEqual((await emitAck(back.socket, 'commandsSince', 0)).commands.map((c) => c.id), [1], 'only the confirmed change');
		assert.deepEqual(await post(back.socket, cmd('b'), 2), { ok: true, id: 2 }, 'the outbox retries the other one');
		await second.close();
	});

	test('ordering holds with slow storage: ids follow each other and what is written is written in order', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const order = [];
		const storage = {
			...real,
			appendCommand: async (id, command) => {
				await new Promise((r) => setTimeout(r, 10 - (command.id % 5) * 2));
				order.push(command.id);
				return real.appendCommand(id, command);
			}
		};
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const playerSocket = await t.connect();
		await joinSession(playerSocket, created.sessionId);
		const answers = [];
		for (let i = 1; i <= 6; i++) {
			// Sent without waiting for an answer, from two seats.
			post(hostSocket, cmd(`h${i}`), i, {}, 'h').then((a) => answers.push(['h', i, a.id]));
			post(playerSocket, { ...cmd(`p${i}`), data: { elemData: { ...strokeElem(`p${i}`), zIndex: 5 } } }, i, {}, 'p').then(() => {});
		}
		await until(() => answers.length === 6, 'six answers');
		await t.hub.flush();
		assert.deepEqual(order, [...order].sort((a, b) => a - b), 'written in id order');
		assert.deepEqual(order, Array.from({ length: order.length }, (_, i) => i + 1), 'no id skipped');
		const hostIds = answers.filter(([w]) => w === 'h').map(([, , id]) => id);
		assert.deepEqual(hostIds, [...hostIds].sort((a, b) => a - b), "the host's answers follow its own order");
		await t.close();
	});
});

describe('operation ids', () => {
	test('the same id with the same content gets the same answer, once, also after a restart; with other content it is refused', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		const ask = await post(hostSocket, cmd('a'), 1);
		assert.deepEqual(ask, { ok: true, id: 1 });
		assert.deepEqual(await post(hostSocket, cmd('a'), 1), ask, 'again: the same answer');
		const changed = await post(hostSocket, cmd('other'), 1);
		assert.equal(changed.ok, false);
		assert.match(changed.error, /different change/);
		await first.hub.flush();
		await first.close();

		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		assert.deepEqual(await post(back.socket, cmd('a'), 1), ask, 'after the restart: the same answer');
		assert.equal((await post(back.socket, cmd('other'), 1)).ok, false, 'after the restart: other content refused');
		assert.equal((await emitAck(back.socket, 'commandsSince', 0)).commands.length, 1, 'one change');
		await second.close();
	});

	test('the memory of an operation survives a compaction: it is kept with the snapshot', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir), compactAfterCommands: 1 });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		const ask = await post(hostSocket, cmd('a'), 1);
		await post(hostSocket, cmd('b'), 2);
		const begin = await emitAck(hostSocket, 'snapshotBegin', { uptoId: 2, clientId: 'c1', seq: 2, count: 2 });
		assert.equal(begin.ok, true, begin.error);
		await emitAck(hostSocket, 'snapshotPart', { elements: [stroke('a'), stroke('b')] });
		assert.equal((await emitAck(hostSocket, 'snapshotEnd')).ok, true);
		await first.hub.flush();
		await first.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		assert.deepEqual(await post(back.socket, cmd('b'), 2), { ok: true, id: 2 });
		void ask;
		await second.close();
	});

	test('a repeat that arrives while the first is still being stored is answered with the first answer', async () => {
		const { storage, gate } = gated(await tmpDir());
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		await createSession(hostSocket);
		gate.hold();
		const first = post(hostSocket, cmd('a'), 1);
		const again = post(hostSocket, cmd('a'), 1);
		await settle(60);
		gate.release();
		assert.deepEqual(await first, { ok: true, id: 1 });
		assert.deepEqual(await again, { ok: true, id: 1 });
		assert.deepEqual(gate.appended, [1], 'stored once');
		await t.close();
	});
});

describe('sittings and generations', () => {
	test('a session starts a sitting and a generation, which the join carries and a restart keeps', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		assert.equal(typeof created.sitting, 'string');
		assert.equal(typeof created.generation, 'string');
		assert.notEqual(created.sitting, created.generation);
		await first.hub.flush();
		await first.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		assert.equal(back.joined.sitting, created.sitting);
		assert.equal(back.joined.generation, created.generation);
		assert.equal((await post(back.socket, cmd('a'), 1, { sitting: created.sitting, generation: created.generation })).ok, true);
		await second.close();
	});

	test('a command for another sitting is refused and changes nothing', async () => {
		const t = await startHub({ storage: createFileStorage(await tmpDir()) });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const refused = await post(hostSocket, cmd('a'), 1, { sitting: 'an-older-sitting', generation: created.generation });
		assert.equal(refused.ok, false);
		assert.match(refused.error, /sitting/);
		assert.deepEqual((await emitAck(hostSocket, 'commandsSince', 0)).commands, []);
		await t.close();
	});

	test('a command queued behind the end of the sitting is refused', async () => {
		const { storage, gate } = gated(await tmpDir());
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		gate.hold();
		const held = post(hostSocket, cmd('a'), 1, { sitting: created.sitting }).catch(() => null);
		const queued = post(hostSocket, cmd('b'), 2, { sitting: created.sitting });
		hostSocket.emit('endSession');
		await settle(60);
		gate.release();
		assert.equal((await queued).ok, false);
		assert.match((await queued).error, /ended/);
		await held;
		await t.close();
	});

	test('pause refuses writes, resume keeps the sitting and makes a new generation, and a write naming the old one is refused', async () => {
		const dir = await tmpDir();
		const t = await startHub({ storage: createFileStorage(dir) });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const watcher = await t.connect();
		const joined = await joinSession(watcher, created.sessionId);
		const named = (generation) => ({ sitting: created.sitting, generation });
		assert.equal((await post(hostSocket, cmd('a'), 1, named(created.generation))).ok, true);

		const paused = await emitAck(hostSocket, 'pauseSitting');
		assert.deepEqual(paused, { ok: true, sitting: created.sitting, generation: created.generation, paused: true }, 'a pause freezes the generation');
		const during = await post(hostSocket, cmd('b'), 2, named(created.generation));
		assert.equal(during.ok, false);
		assert.match(during.error, /paused/);
		hostSocket.emit('sendChat', { text: 'quiet' });
		await until(() => received(hostSocket, 'error').length, 'a refused chat');
		assert.equal(received(watcher, 'chatMessage').length, 0);
		assert.equal((await emitAck(watcher, 'pauseSitting')).ok, false, 'only the host');

		const resumed = await emitAck(hostSocket, 'resumeSitting');
		assert.equal(resumed.ok, true);
		assert.equal(resumed.sitting, created.sitting, 'the sitting keeps its id');
		assert.notEqual(resumed.generation, created.generation, 'the room has a new generation');
		await until(() => received(watcher, 'sittingChanged').length === 2, 'the table told');
		assert.deepEqual(received(watcher, 'sittingChanged').at(-1)[0], { sitting: created.sitting, generation: resumed.generation, paused: false });

		const stale = await post(hostSocket, cmd('c'), 3, named(created.generation));
		assert.equal(stale.ok, false);
		assert.match(stale.error, /generation/);
		assert.equal((await post(hostSocket, cmd('d'), 4, named(resumed.generation))).ok, true);
		assert.deepEqual((await emitAck(hostSocket, 'commandsSince', 0)).commands.length, 2, 'only the two good ones');

		// A pause and the generation survive a restart.
		await emitAck(hostSocket, 'pauseSitting');
		await t.hub.flush();
		await t.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		assert.equal(back.joined.paused, true);
		assert.equal(back.joined.sitting, created.sitting);
		assert.equal(back.joined.generation, resumed.generation);
		assert.equal((await post(back.socket, cmd('e'), 5, named(resumed.generation))).ok, false, 'still paused');
		void joined;
		await second.close();
	});
});

/** A storage whose metadata writes can be held or failed, over real files. */
function gatedMeta(dir) {
	const real = createFileStorage(dir);
	const gate = { held: null, release: null, fail: false };
	const storage = {
		...real,
		saveMeta: async (id, meta) => {
			if (gate.fail) throw new Error('disk full');
			if (gate.held) await gate.held;
			return real.saveMeta(id, meta);
		}
	};
	gate.hold = () => (gate.held = new Promise((r) => (gate.release = () => ((gate.held = null), r()))));
	return { storage, gate, real };
}

describe('review: what waits for storage is bounded and ordered', () => {
	test('a seat that floods commands while storage is slow is refused at once beyond a small bound', async () => {
		const { storage, gate } = gated(await tmpDir());
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		gate.hold();
		const answers = [];
		const fence = { sitting: created.sitting, generation: created.generation };
		for (let i = 1; i <= 60; i++) post(hostSocket, cmd(`h${i}`), i, fence, 'h').then((a) => answers.push(a), () => {});
		await settle(150);
		assert.ok(answers.length >= 40, `only ${answers.length} of 60 were answered while storage was held`);
		assert.ok(answers.every((a) => a.ok === false));
		gate.release();
		await until(() => answers.length === 60, 'every answer');
		await t.close();
	});

	test('a command that names no sitting or generation is refused and changes nothing', async () => {
		const t = await startHub({ storage: createFileStorage(await tmpDir()) });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		for (const extra of [{}, { sitting: created.sitting }, { generation: created.generation }]) {
			const answer = await emitAck(hostSocket, 'postCommand', { data: cmd('a'), clientId: JSON.stringify(extra), seq: 1, ...extra });
			assert.equal(answer.ok, false, JSON.stringify(extra));
		}
		assert.deepEqual((await emitAck(hostSocket, 'commandsSince', 0)).commands, []);
		await t.close();
	});

	test('one user joining from two tabs while the seat is being stored gets one seat', async () => {
		const { storage, gate } = gatedMeta(await tmpDir());
		const USERS = { host: { id: 'u-host', name: 'Host' }, ada: { id: 'u-ada', name: 'Ada' } };
		const t = await startHub({ storage, authenticate: (h) => USERS[h.auth?.token] });
		const hostSocket = await t.connect({ token: 'host' });
		const created = await createSession(hostSocket);
		const a = await t.connect({ token: 'ada' });
		const b = await t.connect({ token: 'ada' });
		gate.hold();
		a.emit('joinSession', { sessionId: created.sessionId, player: { name: 'x' } });
		b.emit('joinSession', { sessionId: created.sessionId, player: { name: 'x' } });
		await settle(80);
		gate.release();
		await until(() => received(a, 'sessionJoined').length && received(b, 'sessionJoined').length, 'both joined');
		assert.equal(received(a, 'sessionJoined')[0][0].player.id, received(b, 'sessionJoined')[0][0].player.id);
		assert.equal(received(b, 'sessionJoined')[0][0].players.length, 1, 'one seat');
		await t.close();
	});

	test("the host's leave is acknowledged once the end is stored", async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const gate = { held: null, release: null };
		const storage = { ...real, remove: async (id) => (await gate.held, real.remove(id)) };
		gate.held = new Promise((r) => (gate.release = r));
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		await createSession(hostSocket);
		let acked = false;
		hostSocket.emit('leaveSession', () => (acked = true));
		await settle(80);
		assert.equal(acked, false);
		gate.release();
		await until(() => acked, 'the ack');
		await t.close();
	});
});

describe('review: a write that failed after it reached the disk', () => {
	test('the change confirmed under the same id is the one a restart keeps', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let lie = true;
		const storage = {
			...real,
			appendCommand: async (id, command) => {
				await real.appendCommand(id, command);
				if (lie) {
					lie = false;
					throw new Error('timed out'); // written, but reported as failed
				}
			}
		};
		const first = await startHub({ storage });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		assert.equal((await post(hostSocket, cmd('refused'), 1)).ok, false);
		assert.deepEqual(await post(hostSocket, cmd('confirmed'), 2), { ok: true, id: 1 });
		await first.hub.flush();
		await first.close();

		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		const ids = (await emitAck(back.socket, 'commandsSince', 0)).commands.map((c) => c.data.data.elemData.id);
		assert.deepEqual(ids, ['confirmed']);
		await second.close();
	});
});

describe('data stored before sittings', () => {
	test('loads, gets a sitting and a generation that it keeps, and still answers a repeat from its log', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		assert.deepEqual(await post(hostSocket, cmd('a'), 1), { ok: true, id: 1 });
		await first.hub.flush();
		await first.close();
		const file = path.join(dir, created.sessionId, 'meta.json');
		const { sittingId, generation, paused, ...old } = JSON.parse(await fs.readFile(file, 'utf8'));
		assert.equal(typeof sittingId, 'string');
		void generation, paused;
		await fs.writeFile(file, JSON.stringify(old));

		const second = await startHub({ storage: createFileStorage(dir) });
		const back = await rejoin(second, created);
		assert.equal(typeof back.joined.sitting, 'string');
		assert.equal(typeof back.joined.generation, 'string');
		assert.equal(back.joined.paused, false);
		assert.deepEqual(await post(back.socket, cmd('a'), 1), { ok: true, id: 1 }, 'a repeat');
		await second.hub.flush();
		await second.close();

		const third = await startHub({ storage: createFileStorage(dir) });
		const again = await rejoin(third, created);
		assert.equal(again.joined.sitting, back.joined.sitting, 'the sitting it was given is kept');
		assert.equal(again.joined.generation, back.joined.generation);
		await third.close();
	});
});
