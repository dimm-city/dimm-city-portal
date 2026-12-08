import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createFileStorage } from '../../src/lib/server/PortalServer.js';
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
	costOf,
	countNodes
} from './fixtures.js';
import { compact, counting, readLog, rejoin, removeTmpDirs, sender, stroke, tmpDir, until } from './storeFixtures.js';

/** Every hub `table` started, closed when the file is done. */
const started = [];
after(async () => {
	for (const hub of started) await hub.close().catch(() => {});
	await removeTmpDirs();
});

/** A hub on `dir` with a host and some players; `restart()` closes it (after its writes) and starts another on the same directory. */
async function table(dir, options = {}, names = []) {
	const make = () => startHub({ storage: createFileStorage(dir), ...options });
	let hub = await make();
	started.push(hub);
	const hostSocket = await hub.connect();
	const created = await createSession(hostSocket, 'Game', 'Dana');
	const players = [];
	for (const name of names) {
		const socket = await hub.connect();
		const payload = await joinSession(socket, created.sessionId, name);
		players.push({ name, socket, payload, send: sender(socket, `p-${name}`).send, sender: sender(socket, `p-${name}`) });
	}
	const ctx = {
		created,
		hostSocket,
		host: sender(hostSocket),
		players,
		get hub() {
			return hub;
		},
		async restart(next = options) {
			await hub.hub.flush();
			await hub.close().catch(() => {});
			hub = await startHub({ storage: createFileStorage(dir), ...next });
			started.push(hub);
			return hub;
		}
	};
	// each player's `send` numbers its own commands
	for (const p of players) p.send = (data) => p.sender.send(data);
	return ctx;
}

const ok = (ack, what) => {
	assert.equal(ack.ok, true, `${what}: ${ack.error}`);
	return ack;
};

/** What a second socket of an existing seat can do with `id`: add under it, move it. */
async function probe(hub, payload, id, clientId) {
	const socket = await hub.connect({ sessionId: payload.sessionId, playerId: payload.player.id, secret: payload.secret });
	await until(() => received(socket, 'sessionJoined').length, 'a rejoin');
	const s = sender(socket, clientId);
	return { add: (await s.send(addElement(imageElem(id)))).ok, move: (await s.send(transformElement(id))).ok };
}

describe('ownership after a restart is what it was', () => {
	test('a seat that left keeps its token protected: the host erased one, it placed another, then left', async () => {
		const t = await table(await tmpDir(), {}, ['Pat', 'Quinn']);
		const [pat, quinn] = t.players;
		ok(await pat.send(placeToken('T1')), 'Pat places T1');
		ok(await t.host.send(erase(imageElem('T1'))), 'host erases T1');
		ok(await pat.send(placeToken('T2')), 'Pat places T2');
		pat.socket.emit('leaveSession');
		await until(async () => (await emitAck(t.hostSocket, 'commandsSince', 0)).commands.length === 3 && received(t.hostSocket, 'playersUpdated').length, 'the leave');
		await settle(50);

		assert.deepEqual(await probe(t.hub, quinn.payload, 'T2', 'q-before'), { add: false, move: false }, 'before the restart');
		const second = await t.restart();
		await rejoin(second, t.created);
		assert.deepEqual(await probe(second, quinn.payload, 'T2', 'q-after'), { add: false, move: false }, 'after the restart');
	});

	test('the same after a compaction', async () => {
		const t = await table(await tmpDir(), { compactAfterCommands: 1 }, ['Pat', 'Quinn']);
		const [pat, quinn] = t.players;
		ok(await t.host.send(addElement(stroke('s1'))), 's1'); // 1
		ok(await pat.send(placeToken('T1')), 'Pat places T1'); // 2
		await compact(t.hostSocket, t.host, 1, [stroke('s1')]);
		ok(await t.host.send(erase(imageElem('T1'))), 'host erases T1'); // 3
		ok(await pat.send(placeToken('T2')), 'Pat places T2'); // 4
		pat.socket.emit('leaveSession');
		await until(async () => received(t.hostSocket, 'playersUpdated').length, 'the leave');
		await settle(50);

		assert.deepEqual(await probe(t.hub, quinn.payload, 'T2', 'q-before'), { add: false, move: false }, 'before the restart');
		const second = await t.restart();
		await rejoin(second, t.created);
		assert.deepEqual(await probe(second, quinn.payload, 'T2', 'q-after'), { add: false, move: false }, 'after the restart');
	});

	test('a player can undo removing a token that was erased before the compaction, and nobody else can take its id', async () => {
		const t = await table(await tmpDir(), { compactAfterCommands: 1 }, ['Ari', 'Bo']);
		const [ari, bo] = t.players;
		ok(await ari.send(placeToken('tA')), 'Ari places'); // 1
		ok(await ari.send(erase(imageElem('tA'))), 'Ari removes'); // 2
		ok(await t.host.send(addElement(stroke('s1'))), 's1'); // 3
		await compact(t.hostSocket, t.host, 3, [stroke('s1')]);

		const second = await t.restart();
		const back = await rejoin(second, ari.payload);
		assert.equal(back.joined.player.tokenComponentId, null);
		const bobAgain = sender((await rejoin(second, bo.payload)).socket, 'b2');
		assert.equal((await bobAgain.send(addElement(imageElem('tA')))).ok, false, 'tA stays taken');
		const ariAgain = sender(back.socket, 'a2');
		ok(await ariAgain.send(inverse(erase(imageElem('tA')))), 'Ari undoes the removal');
		ok(await ariAgain.send(transformElement('tA')), 'and moves it');
	});
});

describe('a token placed in the replayed part is still its player\'s after a restart', () => {
	for (const compacted of [false, true]) {
		test(compacted ? 'placed after a compaction (above ownersUptoId)' : 'placed with no compaction', async () => {
			const t = await table(await tmpDir(), compacted ? { compactAfterCommands: 1 } : {}, ['Pat', 'Quinn']);
			const [pat, quinn] = t.players;
			if (compacted) {
				ok(await t.host.send(addElement(stroke('s1'))), 's1'); // 1
				ok(await quinn.send(placeToken('T0')), 'Quinn places T0'); // 2
				await compact(t.hostSocket, t.host, 1, [stroke('s1')]);
			}
			ok(await pat.send(placeToken('T1')), 'Pat places T1');

			const second = await t.restart();
			await rejoin(second, t.created);
			const patBack = await rejoin(second, pat.payload);
			assert.equal(patBack.joined.player.tokenComponentId, 'T1', 'the hub reports T1 as Pat\'s token');
			const move = await sender(patBack.socket, 'p-after').send(transformElement('T1'));
			ok(move, 'Pat moves T1');
			assert.equal(move.tokenComponentId, 'T1');
			const quinnBack = await rejoin(second, quinn.payload);
			assert.equal((await sender(quinnBack.socket, 'q-after').send(transformElement('T1'))).ok, false, 'Quinn cannot move it');
		});
	}
});

describe('what storage holds when the process stops (metadata before snapshot)', () => {
	test('a snapshot is never stored before the metadata of a seat it names', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const gate = { hold: false, release: null, dead: false };
		const calls = [];
		const storage = {};
		for (const name of ['load', 'saveMeta', 'appendCommand', 'saveSnapshot', 'remove']) {
			storage[name] = async (...args) => {
				calls.push(name);
				if (gate.dead) return new Promise(() => {});
				if (name === 'appendCommand' && gate.hold) await new Promise((r) => (gate.release = r));
				const done = await real[name](...args);
				if (name === 'saveSnapshot') gate.dead = true; // the process stops right after the snapshot
				return done;
			};
		}
		const t = await startHub({ storage, compactAfterCommands: 4 });
		started.push(t);
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket, 'Game', 'Dana');
		const host = sender(hostSocket);
		for (let i = 1; i <= 5; i++) ok(await host.send(addElement(stroke(`s${i}`, i))), `s${i}`);
		await t.hub.flush();
		// A write is under way (a slow store) while Bo joins and places a token, and the snapshot is installed.
		gate.hold = true;
		ok(await host.send(addElement(stroke('s6', 6))), 's6');
		await until(() => gate.release, 'the held append');
		const boSocket = await t.connect();
		const bo = await joinSession(boSocket, created.sessionId, 'Bo');
		ok(await sender(boSocket, 'b1').send(placeToken('tB')), 'Bo places tB');
		await compact(hostSocket, host, 6, [1, 2, 3, 4, 5, 6].map((i) => stroke(`s${i}`, i)));
		gate.hold = false;
		gate.release();
		await until(() => gate.dead, 'the snapshot written');
		await settle(100);

		const second = await startHub({ storage: createFileStorage(dir), compactAfterCommands: 4 });
		started.push(second);
		await rejoin(second, created);
		const boBack = await rejoin(second, bo);
		assert.equal(boBack.failed, false, 'Bo, whose token the stored snapshot holds, is a stored seat');
		assert.equal(boBack.joined.player.tokenComponentId, 'tB');
	});
});

describe('what storage holds when the process stops', () => {
	test('a snapshot written before the commands it reflects: the session loads as it was, ids are not reused, twice over', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let hold = null;
		let crashed = false;
		const never = new Promise(() => {});
		const wrap = (name) => async (...args) => {
			if (crashed) return never; // the process is gone: nothing after this reaches the disk
			if (name === 'saveMeta' && hold) await hold.promise;
			const result = await real[name](...args);
			if (name === 'saveSnapshot') crashed = true;
			return result;
		};
		const storage = Object.fromEntries(['load', 'saveMeta', 'appendCommand', 'saveSnapshot', 'remove'].map((n) => [n, wrap(n)]));
		const first = await startHub({ storage, compactAfterCommands: 1 });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket, 'Game', 'Dana');
		const host = sender(hostSocket);
		const pSocket = await first.connect();
		const pPayload = await joinSession(pSocket, created.sessionId, 'Pat');
		const pat = sender(pSocket, 'p');
		ok(await host.send(addElement(stroke('s1'))), 's1');
		ok(await host.send(addElement(stroke('s2'))), 's2');
		await first.hub.flush();

		// The writer is busy with a slow metadata write while Pat places a token and the snapshot is installed.
		let release;
		hold = { promise: new Promise((r) => (release = r)) };
		hostSocket.emit('sendChat', { text: 'busy' });
		await until(() => received(hostSocket, 'chatMessage').length, 'chat');
		assert.equal(ok(await pat.send(placeToken('T1')), 'Pat places T1').id, 3);
		await compact(hostSocket, host, 2, [stroke('s1'), stroke('s2')]);
		hold = null;
		release();
		await until(() => crashed, 'the snapshot to be written');
		await first.close();

		const second = await startHub({ storage: createFileStorage(dir) });
		const hostBack = await rejoin(second, created);
		const patBack = await rejoin(second, pPayload);
		const log = await readLog(hostBack.socket);
		assert.equal(log.snapshot.uptoId, 2);
		assert.deepEqual(log.commands.map((c) => c.id), [3], 'the command the map reflects is there');
		assert.equal(patBack.joined.player.tokenComponentId, 'T1');
		const pat2 = sender(patBack.socket, 'p2');
		assert.equal((await pat2.send(placeToken('T9'))).ok, false, 'Pat has a token, and it is on the canvas');
		const host2 = sender(hostBack.socket, 'h2');
		const a = ok(await host2.send(addElement(stroke('s3'))), 's3').id;
		const b = ok(await host2.send(addElement(stroke('s4'))), 's4').id;
		assert.deepEqual([a, b], [4, 5]);
		await second.hub.flush();
		await second.close();

		const third = await startHub({ storage: createFileStorage(dir) });
		const again = await rejoin(third, created);
		assert.deepEqual((await readLog(again.socket)).commands.map((c) => c.id), [3, 4, 5], 'and after a second restart');
		await third.close();
	});

	test('a stored log with a gap is not loaded, and is not served as if it were whole', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		const host = sender(hostSocket);
		for (const id of ['s1', 's2', 's3', 's4']) ok(await host.send(addElement(stroke(id))), id);
		await first.hub.flush();
		await first.close();
		// Command 3 is lost from the middle.
		const file = path.join(dir, created.sessionId, 'commands.ndjson');
		const lines = (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean);
		await fs.writeFile(file, lines.filter((l) => JSON.parse(l).id !== 3).map((l) => '\n' + l).join(''));

		const second = await startHub({ storage: createFileStorage(dir) });
		const socket = await second.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		await until(() => received(socket, 'rejoinUnavailable').length, 'a notice');
		assert.equal(received(socket, 'sessionJoined').length, 0);
		await second.close();
	});
});

describe('stand-ins for seats that left', () => {
	test('their tokens are theirs while the log is replayed: what the next snapshot stores is what play had', async () => {
		const dir = await tmpDir();
		const t = await table(dir, { compactAfterCommands: 2 }, ['Pat', 'Quinn']);
		const [pat, quinn] = t.players;
		ok(await pat.send(placeToken('T1')), 'Pat places T1'); // 1
		ok(await quinn.send(placeToken('Q1')), 'Quinn places Q1'); // 2
		ok(await t.host.send(addElement(stroke('s1'))), 's1'); // 3
		await compact(t.hostSocket, t.host, 3, [imageElem('T1'), imageElem('Q1'), stroke('s1')]); // no command of either seat is kept
		ok(await t.host.send(erase(imageElem('T1'))), 'the host erases T1'); // 4
		ok(await pat.send(placeToken('T2')), 'Pat places T2'); // 5
		ok(await quinn.send(erase(imageElem('Q1'))), 'Quinn erases Q1'); // 6
		ok(await quinn.send(placeToken('Q2')), 'Quinn places Q2'); // 7
		const told = received(t.hostSocket, 'playersUpdated').length;
		pat.socket.emit('leaveSession');
		quinn.socket.emit('leaveSession');
		await until(() => received(t.hostSocket, 'playersUpdated').length >= told + 2, 'both leaves');

		const second = await t.restart();
		const host = await rejoin(second, t.created);
		await compact(host.socket, { seq: 0 }, 7, [stroke('s1'), imageElem('T2'), imageElem('Q2')]);
		await second.hub.flush();
		const stored = JSON.parse(await fs.readFile(path.join(dir, t.created.sessionId, 'snapshot.json'), 'utf8'));
		const owners = Object.fromEntries(stored.owners.map(([id, owner, live]) => [id, [owner === pat.payload.player.id ? 'Pat' : owner === quinn.payload.player.id ? 'Quinn' : 'host', live]]));
		assert.deepEqual(owners, { s1: ['host', true], T1: ['Pat', false], Q1: ['Quinn', false], T2: ['Pat', true], Q2: ['Quinn', true] });
	});
});

describe('what a restart does not bring back', () => {
	test('a seat that left before the restart is not in the roster after it', async () => {
		const t = await table(await tmpDir(), {}, ['Pat']);
		ok(await t.players[0].send(placeToken('tP')), 'Pat places tP');
		const told = received(t.hostSocket, 'playersUpdated').length;
		t.players[0].socket.emit('leaveSession');
		await until(() => received(t.hostSocket, 'playersUpdated').length > told, 'the leave');
		const second = await t.restart();
		const back = await rejoin(second, t.created);
		assert.deepEqual(back.joined.players, [], 'the roster');
		assert.equal((await rejoin(second, t.players[0].payload)).failed, true);
	});
});

describe('derived numbers are the ones play computes', () => {
	test('the hub refuses at the same byte of maxLogBytes before and after a restart, with a snapshot and ownership entries', async () => {
		const strokes = [stroke('s1', 1), stroke('s2', 2), stroke('s3', 3)];
		const next = (n) => addElement(stroke(`s${n}`, n));
		// Lengths only matter here: a seat id is a UUID, 36 characters.
		const someone = 'x'.repeat(36);
		const snapshotCost = strokes.reduce((n, e) => n + JSON.stringify(e).length + 64 * countNodes(e), 0);
		const entries = strokes.reduce((n, e) => n + e.id.length + 64, 0);
		// After the snapshot: its cost, a charge per ownership entry as of then, and the commands since.
		const logBytes = snapshotCost + entries + costOf(4, someone, 'c1', next(4), 4);
		const limit = logBytes + costOf(5, someone, 'z', next(5), 1);

		const dir = await tmpDir();
		const t = await table(dir, { compactAfterCommands: 2, maxLogBytes: limit - 1 });
		for (let i = 1; i <= 3; i++) ok(await t.host.send(next(i)), `s${i}`);
		await compact(t.hostSocket, t.host, 3, strokes);
		ok(await t.host.send(next(4)), 's4');
		const tryFifth = async (hub) => {
			const socket = (await rejoin(hub, t.created)).socket;
			return emitAck(socket, 'postCommand', { data: next(5), clientId: 'z', seq: 1 });
		};
		const before = await tryFifth(t.hub);
		assert.equal(before.ok, false, 'one byte short is refused before the restart');
		assert.match(before.error, /size limit/);
		for (const [maxLogBytes, accepted] of [[limit - 1, false], [limit, true]]) {
			const hub = await t.restart({ compactAfterCommands: 2, maxLogBytes });
			const ack = await tryFifth(hub);
			assert.equal(ack.ok, accepted, `limit ${maxLogBytes}: ${ack.error}`);
		}
	});

	test('the fog is capped at the same byte after a restart', async () => {
		const cap = 1000000;
		/** A paint operation whose JSON is exactly `size` characters (41 to 12035). */
		const op = (size) => {
			const n = Math.floor((size - 35) / 6);
			const points = Array.from({ length: n }, () => [0, 0]);
			points[0][0] = 10 ** ((size - 35) % 6);
			const o = { op: 'paint', width: 1, points };
			assert.equal(JSON.stringify(o).length, size);
			return o;
		};
		const t = await table(await tmpDir());
		let room = cap;
		while (room - 1 > 12035) {
			assert.equal((await emitAck(t.hostSocket, 'fogAdd', op(12000))).ok, true);
			room -= 12001;
		}
		const last = room - 1; // the largest operation that still fits: the list holds its length and a comma for each
		assert.ok(last >= 41 && last <= 12035, `the last operation is ${last} long`);
		assert.equal((await emitAck(t.hostSocket, 'fogAdd', op(last + 1))).ok, false, 'one byte over is refused');
		const second = await t.restart();
		const hostBack = (await rejoin(second, t.created)).socket;
		assert.equal((await emitAck(hostBack, 'fogAdd', op(last + 1))).ok, false, 'one byte over is refused after the restart');
		assert.equal((await emitAck(hostBack, 'fogAdd', op(last))).ok, true, 'exactly the cap fits after the restart');
	});
});

describe('every kind of metadata change reaches storage by itself', () => {
	test('a roll, as the last change', async () => {
		const t = await table(await tmpDir(), { diceRules: counting }, ['Pat']);
		await t.hub.hub.flush(); // what the join queued is written: only the roll is left
		t.players[0].socket.emit('requestDiceRoll', { expression: '1d6' });
		await until(() => received(t.hostSocket, 'diceRollResult').length, 'the roll');
		const second = await t.restart();
		const back = await rejoin(second, t.players[0].payload);
		assert.equal(back.joined.diceRolls.length, 1);
		assert.equal(back.joined.player.diceNext, 'pending 1');
		await second.close();
	});

	test('a fog operation, as the last change', async () => {
		const t = await table(await tmpDir());
		assert.equal((await emitAck(t.hostSocket, 'fogAdd', { op: 'cover' })).ok, true);
		const second = await t.restart();
		assert.deepEqual((await rejoin(second, t.created)).joined.fog, [{ op: 'cover' }]);
		await second.close();
	});

	test('a leave, as the last change', async () => {
		const t = await table(await tmpDir(), {}, ['Pat']);
		await t.hub.hub.flush();
		const told = received(t.hostSocket, 'playersUpdated').length;
		t.players[0].socket.emit('leaveSession');
		await until(() => received(t.hostSocket, 'playersUpdated').length > told, 'the leave');
		const second = await t.restart();
		assert.deepEqual((await rejoin(second, t.created)).joined.players, []);
		assert.equal((await rejoin(second, t.players[0].payload)).failed, true, 'the seat is gone for good');
		await second.close();
	});
});

describe('with a site sign-in', () => {
	test('a user gets the same seat by user id, with the name it was renamed to, after a restart', async () => {
		const names = { ada: 'Ada', bo: 'Bo' };
		const authenticate = ({ auth }) => (names[auth?.token] ? { id: `u-${auth.token}`, name: names[auth.token] } : null);
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir), authenticate });
		const hostSocket = await first.connect({ token: 'ada' });
		const created = await createSession(hostSocket);
		const boSocket = await first.connect({ token: 'bo' });
		const bo = await joinSession(boSocket, created.sessionId);
		// The site renames Bo; the seat follows when Bo's next socket is bound, and that is the last change.
		names.bo = 'Bo Two';
		await first.hub.flush();
		boSocket.disconnect();
		const boAgain = await first.connect({ sessionId: created.sessionId, token: 'bo' });
		await until(() => received(boAgain, 'sessionJoined').length, 'a rejoin');
		await first.hub.flush();
		await first.close();

		const second = await startHub({ storage: createFileStorage(dir), authenticate });
		const hostBack = await second.connect({ sessionId: created.sessionId, token: 'ada' });
		await until(() => received(hostBack, 'sessionJoined').length, 'the host back');
		assert.deepEqual(received(hostBack, 'sessionJoined')[0][0].players.map((p) => [p.id, p.name]), [[bo.player.id, 'Bo Two']]);
		const boBack = await second.connect({ sessionId: created.sessionId, token: 'bo' });
		await until(() => received(boBack, 'sessionJoined').length, 'Bo back');
		assert.equal(received(boBack, 'sessionJoined')[0][0].player.id, bo.player.id);
		await second.close();
	});
});

describe('the retention clock', () => {
	test('a rejoin that is refused does not write anything', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		await first.hub.flush();
		await first.close();
		const meta = path.join(dir, created.sessionId, 'meta.json');
		const old = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000);
		await fs.utimes(meta, old, old);

		const second = await startHub({ storage: createFileStorage(dir) });
		const stranger = await second.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: 'wrong' });
		await until(() => received(stranger, 'rejoinFailed').length, 'a refusal');
		await second.hub.flush();
		assert.equal(Math.round((await fs.stat(meta)).mtimeMs), Math.round(old.getTime()));
		await second.close();
	});
});
