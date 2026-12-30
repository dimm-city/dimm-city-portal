import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
	startHub,
	createSession,
	joinSession,
	received,
	settle,
	addElement,
	erase,
	selectionTransform,
	inverse,
	union,
	duplicate,
	placeToken,
	imageElem,
	strokeElem,
	playerSetup,
	hostAndPlayer,
	emitAck,
	post
} from '../fixtures.js';

const withLoadSaveData = (id, loadSaveData) => addElement({ ...imageElem(id), loadSaveData });

describe('loadSaveData is not a carrier for bulk data', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('players: absent, small object ok; large, array or non-object refused (add and erase)', async () => {
		const s = await playerSetup(t);
		const small = { 'player-id': [[null]] };
		const exactly256 = { k: 'x'.repeat(256 - '{"k":""}'.length) };
		assert.equal(JSON.stringify(exactly256).length, 256);
		const bad = {
			'257 chars': { k: 'x'.repeat(257 - '{"k":""}'.length) },
			'960 KB of tiny arrays': { x: Array.from({ length: 160000 }, () => []) },
			array: [1],
			string: 'x',
			null: null
		};
		for (const [why, v] of Object.entries(bad)) {
			await s.refuse(s.player, withLoadSaveData('tok', v), `add: ${why}`);
			await s.refuse(s.player, union(addElement({ ...imageElem('tok'), loadSaveData: v })), `union add: ${why}`);
		}
		const noLsd = imageElem('tok');
		delete noLsd.loadSaveData;
		await s.accept(s.player, addElement(noLsd), 'absent');
		// erase element data is held to the same rule
		for (const [why, v] of Object.entries(bad)) {
			await s.refuse(s.player, erase({ ...imageElem('tok'), loadSaveData: v }), `erase: ${why}`);
		}
		await s.accept(s.player, erase({ ...imageElem('tok'), loadSaveData: exactly256 }), 'erase at 256');
		await s.accept(s.player, withLoadSaveData('tok2', small), 'small object');
	});
});

describe('strict checks on erase element data for players', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('a player with a token cannot erase it with malformed element data', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		const e = imageElem('tok');
		const cases = {
			'no data': { name: 'image-component', id: 'tok' },
			'wrong kind': { ...e, name: 'stroke' },
			'src not an image': { ...e, data: { ...e.data, src: 'http://x/y.png' } },
			'zero width': { ...e, data: { ...e.data, width: 0 } },
			'bad transform': { ...e, data: { ...e.data, transform: [1, 0, 0] } },
			'bad zIndex': { ...e, zIndex: 1e308 },
			'bare id string': 'tok'
		};
		for (const [why, elem] of Object.entries(cases)) await s.refuse(s.player, erase(elem), why);
		await s.refuse(s.player, inverse(erase({ ...e, zIndex: 'x' })), 'inverse of a bad erase');
		await s.accept(s.player, erase(e), 'well-formed erase');
	});
});

describe('multi-id host effects and string-form erase', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('the host undoing a delete of several things restores the token and marks it live', async () => {
		const s = await playerSetup(t);
		await s.accept(s.host, addElement(strokeElem('h1')), 'host stroke');
		await s.accept(s.player, placeToken('tokA'), 'place');
		const del = erase(strokeElem('h1'), imageElem('tokA'));
		await s.accept(s.host, del, 'box-select delete');
		assert.equal(await s.playerToken(), null);
		await s.accept(s.host, inverse(del), 'ctrl+z');
		assert.equal(await s.playerToken(), 'tokA');
		// The element is live again: the player can move it, and cannot "claim" a second token.
		await s.accept(s.player, selectionTransform('tokA'), 'move');
		await s.refuse(s.player, placeToken('tokB'), 'a second token');
		// And it counts as live for ownership: deleting then re-adding as the player is a claim only after erase.
		await s.refuse(s.player, addElement(imageElem('tokA')), 'cannot re-add a live element');
	});

	test('single-id host undo also restores', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		await s.accept(s.host, erase(imageElem('tok')), 'delete');
		await s.accept(s.host, inverse(erase(imageElem('tok'))), 'undo');
		assert.equal(await s.playerToken(), 'tok');
	});

	test('several players\' tokens in one host undo are each restored', async () => {
		const s = await playerSetup(t);
		const other = await t.connect();
		const j2 = await joinSession(other, s.created.sessionId, 'Two');
		await s.accept(s.player, placeToken('tokA'), 'A');
		await s.accept(other, placeToken('tokB'), 'B');
		const del = erase(imageElem('tokA'), imageElem('tokB'));
		await s.accept(s.host, del, 'delete both');
		await s.accept(s.host, inverse(del), 'undo');
		assert.equal(await s.playerToken(), 'tokA');
		const back = await t.connect({ sessionId: j2.sessionId, playerId: j2.player.id, secret: j2.secret });
		await settle(40);
		assert.equal(received(back, 'sessionJoined')[0][0].player.tokenComponentId, 'tokB');
	});

	test('a host erase with plain id strings is tracked', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		await s.accept(s.host, { commandType: 'erase', data: ['tok'] }, 'string erase');
		assert.equal(await s.playerToken(), null);
		await s.accept(s.player, placeToken('tok2'), 'a new token is allowed');
		await s.accept(s.host, { commandType: 'erase', data: ['tok2', 'unrelated'] }, 'mixed ids');
		assert.equal(await s.playerToken(), null);
		await s.accept(s.host, { commandType: 'erase', data: ['x', strokeElem('y')] }, 'mixed forms');
	});

	test('players may not use the string form of erase', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		await s.refuse(s.player, { commandType: 'erase', data: ['tok'] }, 'string erase by a player');
		assert.equal(await s.playerToken(), 'tok');
	});

	test('a host union skips an unreadable part and still tracks the rest', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		// Unreadable parts first, in the middle and inside an inverse.
		await s.accept(s.host, union(duplicate('a'), erase(imageElem('tok')), { commandType: 'weird' }), 'erase after junk');
		assert.equal(await s.playerToken(), null);
		await s.accept(s.host, union(duplicate('a'), addElement(imageElem('m1')), { commandType: 'weird' }), 'add after junk');
		await s.refuse(s.player, addElement(imageElem('m1')), 'm1 belongs to the host');
		await s.accept(s.host, inverse(union({ commandType: 'weird' }, addElement(imageElem('m2')))), 'inverse with junk');
		await s.accept(s.host, union({ commandType: 'weird' }, addElement(imageElem('m3'))), 'add m3');
		await s.refuse(s.player, addElement(imageElem('m3')), 'm3 belongs to the host');
	});

	test('a player cannot re-add their own id while it is live', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('A'), 'place A');
		await s.accept(s.host, erase(imageElem('A')), 'host deletes A');
		await s.accept(s.player, placeToken('B'), 'place B');
		await s.accept(s.host, inverse(erase(imageElem('A'))), 'host undoes: A live again, owner already has B');
		assert.equal(await s.playerToken(), 'B');
		await s.accept(s.player, erase(imageElem('B')), 'delete B');
		await s.refuse(s.player, addElement(imageElem('A')), 'A is live, so this is a claim of an existing element');
	});
});

describe('selection drags and union chunk sizes', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('a player\'s drag must name exactly one element', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		await s.refuse(s.player, selectionTransform('tok', 'tok'), 'two copies');
		await s.refuse(s.player, selectionTransform(...Array(30000).fill('tok')), '30000 copies');
		await s.refuse(s.player, selectionTransform(), 'none');
		await s.accept(s.player, selectionTransform('tok'), 'one');
		await s.accept(s.host, selectionTransform('a', 'b', 'c'), 'the host may select many');
	});

	test('the host cannot post a union that would loop clients forever', async () => {
		const s = await playerSetup(t);
		const withChunk = (applyChunkSize) => ({
			commandType: 'union',
			data: { applyChunkSize, data: [addElement(strokeElem('s'))] }
		});
		for (const bad of [0, -1, 1.5, '5', null, true, []]) {
			await s.refuse(s.host, withChunk(bad), `host chunk ${JSON.stringify(bad)}`);
		}
		await s.refuse(s.host, inverse(withChunk(0)), 'inside an inverse');
		await s.refuse(s.host, union(withChunk(0)), 'inside a union');
		await s.accept(s.host, withChunk(100), 'positive chunk');
		await s.accept(s.host, { commandType: 'union', data: { data: [] } }, 'no chunk size, empty union (host may)');
	});
});

describe('leaving with several tabs, presence, limits', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('a player\'s other tab stays at the table when one leaves', async () => {
		const { host, player, joined } = await hostAndPlayer(t);
		const tab2 = await t.connect({ sessionId: joined.sessionId, playerId: joined.player.id, secret: joined.secret });
		await settle();
		player.emit('leaveSession');
		await settle();
		assert.equal((await emitAck(tab2, 'commandsSince', 0)).hasMore, false);
		assert.equal((await post(tab2, placeToken('still-there'))).ok, true);
		for (const s of [host, player, tab2]) assert.equal(received(s, 'rejoinFailed').length, 0);
	});

	test('one tab closing while another stays announces nothing', async () => {
		const { host, joined } = await hostAndPlayer(t);
		const tab2 = await t.connect({ sessionId: joined.sessionId, playerId: joined.player.id, secret: joined.secret });
		await settle();
		const before = received(host, 'playersUpdated').length;
		tab2.disconnect();
		await settle(150);
		assert.equal(received(host, 'playersUpdated').length, before);
	});

	test('limits.maxCommandBytes: the host gets the transport limit, players at most 1,000,000', async () => {
		const big = await startHub({}, { maxHttpBufferSize: 10e6 });
		try {
			const host = await big.connect();
			const created = await createSession(host);
			const player = await big.connect();
			const joined = await joinSession(player, created.sessionId);
			assert.equal(created.limits.maxCommandBytes, 10e6 - 16384);
			assert.equal(joined.limits.maxCommandBytes, 1000000);
			// A rejoin is told the same.
			const back = await big.connect({ sessionId: joined.sessionId, playerId: joined.player.id, secret: joined.secret });
			await settle(40);
			assert.equal(received(back, 'sessionJoined')[0][0].limits.maxCommandBytes, 1000000);
		} finally {
			await big.close();
		}
		const small = await startHub({}, { maxHttpBufferSize: 500000 });
		try {
			const host = await small.connect();
			const created = await createSession(host);
			const joined = await joinSession(await small.connect(), created.sessionId);
			assert.equal(created.limits.maxCommandBytes, 500000 - 16384);
			assert.equal(joined.limits.maxCommandBytes, 500000 - 16384);
		} finally {
			await small.close();
		}
	});

	test('limits.maxCommandBytes never goes below 0', async () => {
		const tiny = await startHub({}, { maxHttpBufferSize: 1000 });
		try {
			const host = await tiny.connect();
			const created = await createSession(host);
			const joined = await joinSession(await tiny.connect(), created.sessionId);
			assert.equal(created.limits.maxCommandBytes, 0);
			assert.equal(joined.limits.maxCommandBytes, 0);
		} finally {
			await tiny.close();
		}
	});
});

test('the empty-session timer does not keep the process alive', () => {
	const script = `
		import http from 'node:http';
		import { Server } from 'socket.io';
		import { io as connect } from 'socket.io-client';
		import { createPortalServer } from ${JSON.stringify(new URL('../../../src/lib/server/PortalServer.js', import.meta.url).href)};
		const srv = http.createServer();
		const io = new Server(srv, { path: '/portal-hub' });
		createPortalServer(io, { emptySessionTtlMs: 600000 });
		await new Promise((r) => srv.listen(0, '127.0.0.1', r));
		const c = connect('http://127.0.0.1:' + srv.address().port, { path: '/portal-hub', transports: ['websocket'] });
		await new Promise((r) => c.once('connect', r));
		await new Promise((r) => { c.once('sessionCreated', r); c.emit('createSession', { name: 'x', player: { name: 'h' } }); });
		const [mine] = io.sockets.sockets.values();
		const gone = new Promise((r) => mine.once('disconnect', r));
		c.disconnect();
		await gone;
		await io.close();
	`;
	const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
		cwd: process.cwd(),
		timeout: 8000,
		encoding: 'utf8'
	});
	assert.equal(result.error, undefined, 'the process did not exit by itself');
	assert.equal(result.status, 0, result.stderr);
});
