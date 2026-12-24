import { test, describe, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startHub, createSession, joinSession, received, settle, emitAck, addElement, placeToken, fenceOf } from '../fixtures.js';
import { auth, compact, readLog, rejoin, removeTmpDirs, sender, stroke, tmpDir, until } from '../storeFixtures.js';

after(removeTmpDirs);

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

/** Poll without a timer, for use while timers are mocked. */
async function spin(check, what = 'condition') {
	for (let i = 0; i < 200000; i++) {
		if (await check()) return;
		await new Promise((r) => setImmediate(r));
	}
	throw new Error(`timed out waiting for ${what}`);
}

/** Rejoin until the session has been unloaded and loaded again (its epoch changes); returns that payload. */
async function rejoinAfterUnload(hub, created) {
	return until(async () => {
		await settle(60);
		const { socket, joined } = await rejoin(hub, created);
		socket.disconnect();
		return joined?.epoch !== created.epoch ? joined : null;
	}, 'an unload and a reload');
}

describe('unloading an empty session', () => {
	test('waits until everything the session has is stored: a refused write, asked again, is stored first', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let failed = false;
		const storage = {
			...real,
			appendCommand: async (id, command) => {
				if (command.id === 2 && !failed) {
					failed = true;
					throw new Error('disk hiccup');
				}
				return real.appendCommand(id, command);
			}
		};
		const t = await startHub({ storage, emptySessionTtlMs: 50 });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const host = sender(hostSocket);
		assert.equal((await host.send(addElement(stroke('s1')))).id, 1);
		assert.equal((await host.send(addElement(stroke('s2')))).ok, false, 'the write failed, so the change is refused');
		assert.equal(failed, true);
		assert.equal((await host.send(addElement(stroke('s2', 2)))).id, 2, 'asked again, it is stored and confirmed');
		await t.hub.flush();
		hostSocket.disconnect();

		const back = await rejoinAfterUnload(t, created);
		assert.ok(back);
		const again = await rejoin(t, created);
		assert.deepEqual((await readLog(again.socket)).commands.map((c) => c.id), [1, 2], 'what the host was told was saved is there');
		await t.close();
	});

	test('never lets two writers work on one session id', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const storage = {
			...real,
			appendCommand: async (id, command) => {
				await delay(40);
				return real.appendCommand(id, command);
			}
		};
		const t = await startHub({ storage, emptySessionTtlMs: 30 });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const host = sender(hostSocket);
		for (let i = 1; i <= 8; i++) assert.equal((await host.send(addElement(stroke(`old${i}`)))).ok, true);
		hostSocket.disconnect();

		await rejoinAfterUnload(t, created);
		const back = await rejoin(t, created);
		assert.deepEqual((await readLog(back.socket)).commands.map((c) => c.id), [1, 2, 3, 4, 5, 6, 7, 8]);
		const again = sender(back.socket, 'c2');
		for (let i = 1; i <= 3; i++) assert.equal((await again.send(addElement(stroke(`new${i}`)))).id, 8 + i);
		await t.hub.flush();
		const stored = (await real.load(created.sessionId)).commands;
		assert.deepEqual(stored.map((c) => c.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 'each id once, in order');
		await t.close();
	});

	test('an unloaded session is freed, and so is everything that wrote it', async () => {
		v8.setFlagsFromString('--expose-gc');
		const gc = vm.runInNewContext('gc');
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let ref = null;
		const storage = {
			...real,
			appendCommand: (id, command) => {
				if (command.data?.data?.elemData?.id === 'big') ref = new WeakRef(command);
				return real.appendCommand(id, command);
			}
		};
		const t = await startHub({ storage, emptySessionTtlMs: 50 });
		const hostSocket = await t.connect();
		await createSession(hostSocket);
		const big = { ...stroke('big'), data: [{ style: {}, path: 'M0,0' + 'l1,1'.repeat(100000) }] };
		assert.equal((await emitAck(hostSocket, 'postCommand', { data: addElement(big), clientId: 'c', seq: 1, ...fenceOf(hostSocket) })).ok, true);
		await t.hub.flush();
		assert.ok(ref);
		hostSocket.disconnect();
		await until(() => {
			gc();
			return ref.deref() === undefined;
		}, 'the unloaded session to be freed');
		await t.close();
	});
});

describe('ending a session', () => {
	test('from that moment its id is no such session, while the removal is still being written', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const storage = {
			...real,
			appendCommand: async (...a) => {
				await delay(100);
				return real.appendCommand(...a);
			}
		};
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const patSocket = await t.connect();
		const pat = await joinSession(patSocket, created.sessionId, 'Pat');
		await t.hub.flush();
		const host = sender(hostSocket);
		await host.send(addElement(stroke('s1')));
		await host.send(addElement(stroke('s2')));
		hostSocket.emit('endSession');
		await until(() => received(patSocket, 'sessionEnded').length, 'the end');

		assert.equal((await rejoin(t, pat)).failed, true, 'a rejoin is refused');
		const late = await t.connect();
		late.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Late' } });
		await until(() => received(late, 'error').length, 'an answer');
		assert.equal(received(late, 'error')[0][0].message, 'That table has ended.');
		assert.equal(received(late, 'sessionJoined').length, 0);

		await t.hub.flush();
		await until(() => fs.access(path.join(dir, created.sessionId)).then(() => false, () => true), 'the removal');
		await t.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		assert.equal((await rejoin(second, pat)).failed, true, 'and after a restart');
		// A join is still told the table has ended; an id no table had is told that.
		const after = await second.connect();
		after.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Later' } });
		await until(() => received(after, 'error').length, 'an answer after the restart');
		after.emit('joinSession', { sessionId: 'AAAAAAAAAAAAAAAA', player: { name: 'Later' } });
		await until(() => received(after, 'error').length === 2, 'an answer for an unknown id');
		assert.deepEqual(received(after, 'error').map((e) => e[0].message), ['That table has ended.', 'No table has that ID.']);
		await second.close();
	});

	test('a removal that failed is tried again, and the id stays gone meanwhile', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let removes = 0;
		const storage = {
			...real,
			remove: async (id) => {
				if (++removes === 1) throw new Error('busy');
				return real.remove(id);
			}
		};
		const t = await startHub({ storage });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const patSocket = await t.connect();
		const pat = await joinSession(patSocket, created.sessionId, 'Pat');
		await t.hub.flush();
		const exists = () => fs.access(path.join(dir, created.sessionId)).then(() => true, () => false);

		mock.timers.enable({ apis: ['setTimeout'] });
		try {
			hostSocket.emit('endSession');
			await spin(() => removes === 1, 'the first removal');
			await t.hub.flush();
			assert.equal(await exists(), true, 'the removal failed: the files are still there');
			const probe = await t.connect(auth(pat));
			await spin(() => received(probe, 'rejoinFailed').length, 'a refusal');
			assert.equal(received(probe, 'sessionJoined').length, 0, 'but the session is not served');
			mock.timers.tick(60000); // the retry
			await spin(() => removes === 2, 'the second removal');
		} finally {
			mock.timers.reset();
		}
		await t.hub.flush();
		assert.equal(await exists(), false);
		await t.close();
	});
});

describe('a load', () => {
	test('that never settles is answered as failed after a while, and the next request loads again', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		await first.hub.flush();
		await first.close();

		const real = createFileStorage(dir);
		let calls = 0;
		const storage = { ...real, load: (id) => (++calls === 1 ? new Promise(() => {}) : real.load(id)) };
		const second = await startHub({ storage });
		const stuck = await second.connect();
		mock.timers.enable({ apis: ['setTimeout'] });
		try {
			stuck.emit('joinSession', { sessionId: created.sessionId, player: { name: 'A' } });
			await spin(() => calls === 1, 'the load to start');
			mock.timers.tick(10000);
			await spin(() => received(stuck, 'error').length, 'a notice');
		} finally {
			mock.timers.reset();
		}
		assert.match(received(stuck, 'error')[0][0].message, /could not be loaded/);
		
		const next = await second.connect();
		next.emit('joinSession', { sessionId: created.sessionId, player: { name: 'C' } });
		await until(() => received(next, 'sessionJoined').length, 'a join');
		assert.equal(calls, 2, 'the next request loaded again');
		await second.close();
	});

	test('a rejoin whose load fails is told so, and keeps its seat for the next try', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		await first.hub.flush();
		await first.close();

		const real = createFileStorage(dir);
		let down = true;
		const storage = { ...real, load: (id) => (down ? Promise.reject(new Error('down')) : real.load(id)) };
		const second = await startHub({ storage });
		const socket = await second.connect(auth(created));
		await until(() => received(socket, 'rejoinUnavailable').length, 'a notice');
		assert.equal(received(socket, 'rejoinFailed').length, 0);
		down = false;
		assert.ok((await rejoin(second, created)).joined, 'the same credentials get in once storage works');
		await second.close();
	});

	test('a Leave pressed while a rejoin is loading wins: the socket is not bound and the seat is left', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const created = await createSession(await first.connect());
		const pat = await joinSession(await first.connect(), created.sessionId, 'Pat');
		await first.hub.flush();
		await first.close();

		const real = createFileStorage(dir);
		const storage = { ...real, load: async (id) => (await delay(300), real.load(id)) };
		const second = await startHub({ storage });
		const patSocket = await second.connect(auth(pat));
		patSocket.emit('leaveSession');
		const host = await rejoin(second, created);
		assert.equal(received(patSocket, 'sessionJoined').length, 0, 'Pat was not let back in');
		assert.deepEqual(host.joined.players, [], 'the roster has no Pat');
		assert.equal((await rejoin(second, pat)).failed, true, 'the seat is gone');
		await second.close();
	});
});

describe('loads that end after another one', () => {
	test('an empty session is not unloaded while a leave\'s metadata is not stored: the old seat does not come back', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		let down = false;
		const storage = { ...real, saveMeta: (...a) => (down ? Promise.reject(new Error('down (test)')) : real.saveMeta(...a)) };
		const t = await startHub({ storage, emptySessionTtlMs: 100 });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const boSocket = await t.connect();
		const bo = await joinSession(boSocket, created.sessionId, 'Bo');
		await t.hub.flush();
		down = true;
		boSocket.emit('leaveSession');
		await settle(150);
		hostSocket.disconnect();
		boSocket.disconnect();
		await settle(600); // the timer comes, finds the metadata unstored, and writes again
		down = false;
		await settle(800);
		const back = await rejoin(t, bo);
		assert.equal(back.failed, true, 'the seat that left stays gone');
		await t.close();
	});
});

describe('a Leave pressed while the session could not be loaded', () => {
	test('is applied when the session is next loaded, to the seat the credentials name', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const created = await createSession(await first.connect());
		const ari = await joinSession(await first.connect(), created.sessionId, 'Ari');
		const bo = await joinSession(await first.connect(), created.sessionId, 'Bo');
		const cy = await joinSession(await first.connect(), created.sessionId, 'Cy');
		await first.hub.flush();
		await first.close();

		let down = true;
		const storage = { ...real, load: async (id) => (down ? (await delay(150), Promise.reject(new Error('down (test)'))) : real.load(id)) };
		const second = await startHub({ storage });
		// Cy presses Leave during a load that fails, Ari after one; Bo's id with a wrong secret does the same.
		const cyAgain = await second.connect(auth(cy));
		cyAgain.emit('leaveSession');
		const ariAgain = await second.connect(auth(ari));
		await until(() => received(ariAgain, 'rejoinUnavailable').length, 'the failed load');
		ariAgain.emit('leaveSession');
		const imposter = await second.connect({ ...auth(bo), secret: 'not-the-secret' });
		await until(() => received(imposter, 'rejoinUnavailable').length, 'the failed load');
		imposter.emit('leaveSession');
		await settle(100);
		down = false;
		const host = await rejoin(second, created);
		assert.deepEqual(host.joined.players.map((p) => p.id), [bo.player.id], 'only Ari and Cy left');
		assert.equal((await rejoin(second, ari)).failed, true, 'Ari left');
		assert.equal((await rejoin(second, cy)).failed, true, 'Cy left');
		await second.close();
	});
});

describe('a Leave pressed during a load', () => {
	test('is applied when the load ends, whatever the socket did next: stayed, created another session, or went away', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const created = await createSession(await first.connect());
		const pat = await joinSession(await first.connect(), created.sessionId, 'Pat');
		const quinn = await joinSession(await first.connect(), created.sessionId, 'Quinn');
		const rae = await joinSession(await first.connect(), created.sessionId, 'Rae');
		await first.hub.flush();
		await first.close();

		const second = await startHub({ storage: { ...real, load: async (id) => (await delay(400), real.load(id)) } });
		const patAgain = await second.connect(auth(pat));
		patAgain.emit('leaveSession');
		const quinnAgain = await second.connect(auth(quinn));
		quinnAgain.emit('leaveSession');
		quinnAgain.emit('createSession', { name: 'Another', player: { name: 'Quinn' } });
		const raeAgain = await second.connect(auth(rae));
		raeAgain.emit('leaveSession');
		await settle(50);
		raeAgain.disconnect();
		await settle(900);
		const host = await rejoin(second, created);
		assert.deepEqual(host.joined.players, [], 'nobody is left in the session');
		assert.equal(received(patAgain, 'sessionJoined').length, 0, 'Pat is told nothing');
		assert.equal(received(quinnAgain, 'sessionCreated').length, 1, 'Quinn has the new portal');
		await second.close();
	});
});

describe('kept leaves', () => {
	test('there is one for every seat a session can have', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const created = await createSession(await first.connect());
		const players = [];
		for (let i = 1; i <= 22; i++) players.push(await joinSession(await first.connect(), created.sessionId, `P${i}`));
		await first.hub.flush();
		await first.close();

		let down = true;
		const second = await startHub({ storage: { ...real, load: (id) => (down ? Promise.reject(new Error('down (test)')) : real.load(id)) } });
		for (const player of players) {
			const again = await second.connect(auth(player));
			await until(() => received(again, 'rejoinUnavailable').length, 'a failed load');
			again.emit('leaveSession');
		}
		await settle(100);
		down = false;
		assert.deepEqual((await rejoin(second, created)).joined.players, []);
		await second.close();
	});
});

describe('kept leaves, other cases', () => {
	/** A stored session, and a hub on it whose loads fail while `ctl.down`. */
	async function stored(options = {}, names = ['Pat']) {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real, ...options });
		const created = await createSession(await first.connect(options.authenticate ? { token: 'ada' } : undefined));
		const players = [];
		for (const name of names) players.push(await joinSession(await first.connect(options.authenticate ? { token: name.toLowerCase() } : undefined), created.sessionId, name));
		await first.hub.flush();
		await first.close();
		const ctl = { down: true };
		const second = await startHub({ storage: { ...real, load: (id) => (ctl.down ? Promise.reject(new Error('down (test)')) : real.load(id)) }, ...options });
		return { dir, created, players, second, ctl };
	}
	const failed = async (hub, authFields) => {
		const socket = await hub.connect(authFields);
		await until(() => received(socket, 'rejoinUnavailable').length, 'a failed load');
		return socket;
	};

	test('a leave for a session that is live by then is applied at once', async () => {
		const { created, players, second, ctl } = await stored();
		const pat = await failed(second, auth(players[0]));
		ctl.down = false;
		const host = await rejoin(second, created);
		assert.deepEqual(host.joined.players.map((p) => p.name), ['Pat']);
		pat.emit('leaveSession');
		await settle(150);
		assert.deepEqual((await rejoin(second, created)).joined.players, [], 'Pat is gone');
		await second.close();
	});

	test('the host\'s kept leave ends the session when it loads: the files go and a player\'s rejoin is refused', async () => {
		const { dir, created, players, second, ctl } = await stored();
		const host = await failed(second, auth(created));
		host.emit('leaveSession');
		await settle(100);
		ctl.down = false;
		assert.equal((await rejoin(second, players[0])).failed, true, 'the session ended');
		await second.hub.flush();
		await assert.rejects(fs.access(path.join(dir, created.sessionId)), 'the stored files are gone');
		await second.close();
	});

	describe('with a site sign-in', () => {
		const USERS = { ada: { id: 'u-ada', name: 'Ada' }, pat: { id: 'u-pat', name: 'Pat' }, cy: { id: 'u-cy', name: 'Cy' } };
		const authenticate = (h) => USERS[h.auth?.token];

		test('a user\'s kept leave is matched by the user, and the seat stays', async () => {
			const { created, second, ctl } = await stored({ authenticate });
			const pat = await failed(second, { token: 'pat', sessionId: created.sessionId });
			pat.emit('leaveSession');
			await settle(100);
			ctl.down = false;
			const back = await second.connect({ token: 'pat', sessionId: created.sessionId });
			await until(() => received(back, 'sessionJoined').length || received(back, 'rejoinFailed').length, 'an answer');
			assert.equal(received(back, 'sessionJoined').length, 1, 'with a hook the seat stays');
			await second.close();
		});

		const answered = async (hub, fields) => {
			const socket = await hub.connect(fields);
			await until(() => received(socket, 'sessionJoined').length || received(socket, 'rejoinFailed').length, 'an answer');
			return received(socket, 'sessionJoined').length ? 'sessionJoined' : 'rejoinFailed';
		};

		test('the host user\'s kept leave, carrying no seat id or secret, ends the session', async () => {
			const { created, second, ctl } = await stored({ authenticate });
			const ada = await failed(second, { token: 'ada', sessionId: created.sessionId });
			ada.emit('leaveSession');
			await settle(100);
			ctl.down = false;
			assert.equal(await answered(second, { token: 'pat', sessionId: created.sessionId }), 'rejoinFailed');
			await second.close();
		});

		test('another user\'s kept leave, even with the host\'s seat id and secret, does not', async () => {
			const { created, second, ctl } = await stored({ authenticate });
			const cy = await failed(second, { token: 'cy', sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
			cy.emit('leaveSession');
			await settle(100);
			ctl.down = false;
			assert.equal(await answered(second, { token: 'pat', sessionId: created.sessionId }), 'sessionJoined');
			await second.close();
		});
	});
});

describe('unloading, more', () => {
	/** A storage whose named calls can be held (`hold`), or made to fail (`fail`). */
	function gated(real) {
		const gate = { hold: {}, fail: {}, release: [], loads: 0 };
		const storage = {};
		for (const name of ['load', 'loadMeta', 'saveMeta', 'appendCommand', 'saveSnapshot', 'remove']) {
			storage[name] = async (...args) => {
				if (name === 'load') gate.loads += 1;
				if (gate.fail[name]) throw new Error(`${name} fails (test)`);
				if (gate.hold[name]) await new Promise((r) => gate.release.push(r));
				return real[name](...args);
			};
		}
		return { gate, storage };
	}

	test('a session is not unloaded while a write is still under way', async () => {
		const { gate, storage } = gated(createFileStorage(await tmpDir()));
		const t = await startHub({ storage, emptySessionTtlMs: 50 });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		await t.hub.flush();
		gate.hold.saveMeta = true;
		hostSocket.emit('sendChat', { op: crypto.randomUUID(), text: 'hello' });
		await until(() => gate.release.length, 'the held write');
		hostSocket.disconnect();
		await settle(300); // the timer comes and goes while the write is held
		const back = await rejoin(t, created);
		assert.equal(back.joined.epoch, created.epoch, 'still the same session in memory');
		gate.hold.saveMeta = false;
		gate.release.splice(0).forEach((r) => r());
		await t.close();
	});

	test('a session whose snapshot could not be stored is not unloaded', async () => {
		const { gate, storage } = gated(createFileStorage(await tmpDir()));
		const t = await startHub({ storage, emptySessionTtlMs: 50, compactAfterCommands: 1 });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		const host = sender(hostSocket);
		assert.equal((await host.send(addElement(stroke('s1')))).ok, true);
		assert.equal((await host.send(addElement(stroke('s2', 2)))).ok, true);
		await t.hub.flush();
		gate.fail.saveSnapshot = true;
		await compact(hostSocket, host, 2, [stroke('s1'), stroke('s2', 2)]);
		await t.hub.flush();
		hostSocket.disconnect();
		await settle(400); // the timer comes several times, and finds the snapshot still pending
		const back = await rejoin(t, created);
		assert.equal(back.joined.epoch, created.epoch, 'still in memory, with its snapshot');
		await t.close();
	});

	test('a session that waited for a write is unloaded after it, with nobody doing anything', async () => {
		const { gate, storage } = gated(createFileStorage(await tmpDir()));
		const t = await startHub({ storage, emptySessionTtlMs: 50 });
		const hostSocket = await t.connect();
		const created = await createSession(hostSocket);
		await t.hub.flush();
		gate.fail.saveMeta = true;
		hostSocket.emit('sendChat', { op: crypto.randomUUID(), text: 'hello' });
		await settle(100);
		hostSocket.disconnect();
		await settle(200); // the timer finds the write failed, writes again (fails), and waits again
		gate.fail.saveMeta = false;
		await settle(400); // nothing happens but the timer
		const before = gate.loads;
		const back = await rejoin(t, created);
		assert.equal(gate.loads, before + 1, 'it was unloaded, and loaded again');
		assert.notEqual(back.joined.epoch, created.epoch);
		await t.close();
	});
});

describe('a load, and what the page is sent', () => {
	test('a socket that pressed Leave during a load that then fails is sent nothing', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const created = await createSession(await first.connect());
		const pat = await joinSession(await first.connect(), created.sessionId, 'Pat');
		await first.hub.flush();
		await first.close();

		const second = await startHub({ storage: { ...real, load: async () => (await delay(400), Promise.reject(new Error('down (test)'))) } });
		const socket = await second.connect(auth(pat));
		await settle(100);
		socket.emit('leaveSession');
		await settle(800);
		const events = ['sessionJoined', 'rejoinFailed', 'rejoinUnavailable', 'error'].filter((e) => received(socket, e).length);
		assert.deepEqual(events, []);
		await second.close();
	});

	test('a loaded session counts for no address: its creator can create as many sessions as a new address', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const made = [];
		for (let i = 1; i <= 3; i++) made.push(await createSession(await first.connect(), `S${i}`));
		await first.hub.flush();
		await first.close();

		// Eight sessions in all, a quarter of them (two) for one address; every client here has the same address.
		const second = await startHub({ storage: real, limits: { sessions: 8, addressShare: 0.25, createSession: Infinity } });
		for (const created of made) assert.ok((await rejoin(second, created)).joined, 'loaded');
		const answers = [];
		for (let i = 0; i < 3; i++) {
			const socket = await second.connect();
			socket.emit('createSession', { name: `N${i}`, player: { name: 'Hal' } });
			await until(() => received(socket, 'sessionCreated').length || received(socket, 'error').length, 'an answer');
			answers.push(received(socket, 'sessionCreated').length ? 'created' : received(socket, 'error')[0][0].message);
		}
		// Only the two the address may hold: the three loaded ones are not its own.
		assert.deepEqual(answers.slice(0, 2), ['created', 'created']);
		await second.close();
	});

	test('a loaded session does not want a snapshot', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const created = await createSession(await first.connect());
		assert.equal((await sender(await first.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret })).send(addElement(stroke('s1')))).ok, true);
		await first.hub.flush();
		await first.close();

		const second = await startHub({ storage: real });
		assert.notEqual((await rejoin(second, created)).joined.snapshotWanted, true);
		await second.close();
	});
});

describe('a load that ends late', () => {
	test('a load that timed out does not replace the session a later load installed', async () => {
		const dir = await tmpDir();
		const real = createFileStorage(dir);
		const first = await startHub({ storage: real });
		const hostSocket = await first.connect();
		const created = await createSession(hostSocket);
		assert.equal((await sender(hostSocket).send(addElement(stroke('s1')))).ok, true);
		await first.hub.flush();
		await first.close();

		let calls = 0;
		let releaseFirst = null;
		const storage = {
			...real,
			load: async (id) => {
				calls += 1;
				const result = await real.load(id);
				if (calls === 1) await new Promise((r) => (releaseFirst = r));
				return result;
			}
		};
		const second = await startHub({ storage });
		const [a, b, c] = [await second.connect(), await second.connect(), await second.connect()];
		const join = (socket, name) => socket.emit('joinSession', { sessionId: created.sessionId, player: { name } });
		mock.timers.enable({ apis: ['setTimeout'] });
		try {
			join(a, 'A');
			await spin(() => releaseFirst, 'the first load');
			mock.timers.tick(10_000); // the first load is answered as failed
			await spin(() => received(a, 'error').length, 'the answer');
			join(b, 'B');
			await spin(() => received(b, 'sessionJoined').length, 'the second load');
			const bPayload = received(b, 'sessionJoined')[0][0];
			assert.equal((await emitAck(b, 'postCommand', { data: placeToken('tB'), clientId: 'c2', seq: 1, ...fenceOf(b) })).ok, true);
			releaseFirst(); // the first load's data arrives late
			for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
			assert.ok(bPayload);
		} finally {
			mock.timers.reset();
		}
		join(c, 'C');
		await until(() => received(c, 'sessionJoined').length, 'a join');
		const log = await emitAck(c, 'commandsSince', 0);
		assert.deepEqual(log.commands.map((x) => x.id), [1, 2]);
		await second.close();
	});
});
