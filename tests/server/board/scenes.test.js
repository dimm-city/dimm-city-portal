// The scenes a table keeps: one is on the table for everyone, the others are set aside with their own drawings, tokens and fog.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { MAX_SCENES } from '../../../src/lib/server/scenes.js';
import { addElement, caughtUp, emitAck, fenceOf, hostAndPlayer, imageElem, joinSession, PICTURE, placeToken, received, startHub, strokeElem } from '../fixtures.js';
import { readLog, rejoin, removeTmpDirs, sender, tmpDir } from '../storeFixtures.js';
import { getFile, getRaw, newSite, openTable, opId, png, putFile, sitWith, startApi, ticketFor } from '../apiFixtures.js';

const last = (socket, event) => received(socket, event).at(-1)?.[0];
/** The ids of what is on the board a page reads. */
async function board(socket) {
	const { elements, commands } = await readLog(socket);
	const added = JSON.stringify(commands.map((c) => c.data)).match(/"id":"([a-z-]+)"/g) ?? [];
	return [...elements.map((e) => e.id), ...added.map((id) => id.slice(6, -1))].filter((id, i, all) => all.indexOf(id) === i).sort();
}
const add = (host, name) => emitAck(host, 'sceneAdd', { name });
const show = (host, id) => emitAck(host, 'sceneShow', { id });

describe('scenes', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(async () => {
		await t.close();
		await removeTmpDirs();
	});

	test('a table starts with one scene; a new one is empty and on the table for everyone, and going back finds the first as it was left', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		assert.deepEqual(created.scenes, [{ id: created.sceneId, name: 'Scene 1' }]);
		const hostSends = sender(host, 'h');
		await hostSends.send(addElement(strokeElem('market')));
		await sender(player, 'p').send(placeToken('pip'));
		await emitAck(host, 'fogAdd', { op: 'cover' });

		const added = await add(host, '  The sewers ');
		assert.equal(added.ok, true);
		await caughtUp(player);
		assert.deepEqual(last(host, 'scenesUpdated').scenes, [{ id: created.sceneId, name: 'Scene 1' }, { id: added.sceneId, name: 'The sewers' }]);
		for (const page of [host, player]) {
			const told = last(page, 'sceneChanged');
			assert.equal(told.sceneId, added.sceneId);
			assert.deepEqual(told.fog, []);
			assert.equal(told.tokenComponentId, null);
			assert.deepEqual(await board(page), []);
		}
		assert.equal(last(player, 'sceneChanged').tokenWanted, true, 'the player has no token here yet');

		await hostSends.send(addElement(strokeElem('sewer')));
		assert.deepEqual(await board(player), ['sewer']);
		assert.equal((await show(host, created.sceneId)).ok, true);
		await caughtUp(player);
		const back = last(player, 'sceneChanged');
		assert.deepEqual(back.fog, [{ op: 'cover' }]);
		assert.equal(back.tokenComponentId, 'pip', 'the token they had here');
		assert.deepEqual(await board(player), ['market', 'pip']);
		assert.equal((await show(host, added.sceneId)).ok, true);
		assert.deepEqual(await board(player), ['sewer']);
	});

	test('a player changes no scene and is told no name', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		const { sceneId } = await add(host, 'The traitor');
		for (const [event, payload] of [['sceneAdd', { name: 'x' }], ['sceneShow', { id: created.sceneId }], ['sceneRename', { id: sceneId, name: 'x' }], ['sceneDelete', { id: created.sceneId }]]) {
			assert.deepEqual(await emitAck(player, event, payload), { ok: false, error: 'Only the host can change the scenes.' }, event);
		}
		const late = await t.connect();
		const joined = await joinSession(late, created.sessionId, 'Late');
		assert.equal(joined.sceneId, sceneId);
		assert.equal(joined.scenes, undefined);
		for (const page of [player, late]) assert.doesNotMatch(page.raw.join('\n'), /traitor/);
	});

	test('a change made on the scene before is refused, not put on the one that is there now', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		const before = fenceOf(player);
		await add(host, 'Next');
		await caughtUp(player);
		const command = { data: placeToken('late'), clientId: 'p', seq: 1 };
		const stale = await emitAck(player, 'postCommand', { ...command, ...before });
		assert.equal(stale.ok, false);
		assert.match(stale.error, /another scene/);
		assert.match((await emitAck(player, 'postCommand', { ...command, ...before, sceneId: undefined })).error, /names its sitting, generation and scene/);
		assert.deepEqual(await board(host), []);
		await show(host, created.sceneId);
		assert.deepEqual(await board(host), []);
	});

	test('a scene is renamed, and deleted when it is not on the table; a name and a scene that are none are refused', async () => {
		const { host, created } = await hostAndPlayer(t);
		const { sceneId } = await add(host, 'Two');
		assert.deepEqual(await emitAck(host, 'sceneRename', { id: created.sceneId, name: 'Night market' }), { ok: true });
		assert.deepEqual(last(host, 'scenesUpdated').scenes.map((s) => s.name), ['Night market', 'Two']);
		assert.match((await emitAck(host, 'sceneRename', { id: sceneId, name: ' ' })).error, /needs a name/);
		assert.match((await add(host, '')).error, /needs a name/);
		assert.match((await emitAck(host, 'sceneDelete', { id: sceneId })).error, /on the table/);
		for (const event of ['sceneShow', 'sceneDelete']) assert.match((await emitAck(host, event, { id: 'none' })).error, /not at this table any more/, event);
		assert.deepEqual(await emitAck(host, 'sceneDelete', { id: created.sceneId }), { ok: true });
		assert.deepEqual(last(host, 'scenesUpdated').scenes, [{ id: sceneId, name: 'Two' }]);
	});

	test('a table keeps so many scenes and no more, and changes none while it is paused', async () => {
		const unlimited = await startHub({ limits: false });
		try {
			const { host, created } = await hostAndPlayer(unlimited);
			for (let i = 2; i <= MAX_SCENES; i++) assert.equal((await add(host, `Scene ${i}`)).ok, true, `${i}`);
			assert.match((await add(host, 'One more')).error, /at most 30 scenes/);
			await emitAck(host, 'pauseSitting');
			const refused = await show(host, created.sceneId);
			assert.equal(refused.ok, false);
			assert.match(refused.error, /paused/);
		} finally {
			await unlimited.close();
		}
	});

	test('the scenes set aside hold together what one board may: the one too many is refused and the table stays as it is', async () => {
		const small = await startHub({ maxLogBytes: 40_000 });
		try {
			const { host } = await hostAndPlayer(small);
			const send = sender(host, 'h').send;
			const big = (id) => addElement({ ...strokeElem(id), loadSaveData: { pad: 'x'.repeat(25_000) } });
			assert.equal((await send(big('a'))).ok, true);
			const two = await add(host, 'Two');
			assert.equal(two.ok, true);
			assert.equal((await send(big('b'))).ok, true);
			const refused = await add(host, 'Three');
			assert.equal(refused.ok, false);
			assert.match(refused.error, /size limit/);
			assert.deepEqual(await board(host), ['b']);
			assert.equal(last(host, 'scenesUpdated').scenes.length, 2);
		} finally {
			await small.close();
		}
	});
});

describe('stored scenes', () => {
	const hubs = [];
	after(async () => {
		for (const hub of hubs) await hub.close().catch(() => {});
		await removeTmpDirs();
	});
	const start = async (storage) => {
		const hub = await startHub({ storage });
		hubs.push(hub);
		return hub;
	};
	/** A table with a stroke, a token and fog on its first scene, and a stroke on its second, which is on the table. */
	async function twoScenes(hub) {
		const { host, player, created, joined } = await hostAndPlayer(hub);
		const send = sender(host, 'h').send;
		await send(addElement(strokeElem('market')));
		await sender(player, 'p').send(placeToken('pip'));
		await emitAck(host, 'fogAdd', { op: 'cover' });
		const { sceneId } = await add(host, 'The sewers');
		await send(addElement(strokeElem('sewer')));
		return { host, player, created, joined, sceneId };
	}

	test('a restart keeps every scene, and which one is on the table', async () => {
		const dir = await tmpDir();
		const first = await start(createFileStorage(dir));
		const { created, joined, sceneId } = await twoScenes(first);
		await first.hub.flush();
		await first.close();
		const second = await start(createFileStorage(dir));
		const host = await rejoin(second, created);
		assert.equal(host.joined.sceneId, sceneId);
		assert.deepEqual(host.joined.scenes.map((s) => s.name), ['Scene 1', 'The sewers']);
		assert.deepEqual(await board(host.socket), ['sewer']);
		assert.equal((await show(host.socket, created.sceneId)).ok, true);
		const player = await rejoin(second, joined);
		assert.equal(player.joined.player.tokenComponentId, 'pip');
		assert.deepEqual(player.joined.fog, [{ op: 'cover' }]);
		assert.deepEqual(await board(player.socket), ['market', 'pip']);
	});

	test('a Portal that stops between the two writes of a switch opens on the scene that was shown, whole', async () => {
		const [dir, copy] = [await tmpDir(), await tmpDir()];
		const storage = createFileStorage(dir);
		let copied = false;
		const first = await start({
			...storage,
			async saveSnapshot(...args) {
				if (copied === null) {
					await fs.cp(dir, copy, { recursive: true });
					copied = true;
				}
				return storage.saveSnapshot(...args);
			}
		});
		const { host, created, joined } = await twoScenes(first);
		copied = null;
		assert.equal((await show(host, created.sceneId)).ok, true);
		assert.equal(copied, true);
		const second = await start(createFileStorage(copy));
		const again = await rejoin(second, created);
		assert.equal(again.joined.sceneId, created.sceneId);
		assert.deepEqual(await board(again.socket), ['market', 'pip']);
		assert.equal((await rejoin(second, joined)).joined.player.tokenComponentId, 'pip');
		assert.deepEqual(again.joined.fog, [{ op: 'cover' }]);
		assert.equal((await sender(again.socket, 'h2').send(addElement(strokeElem('more')))).ok, true);
		assert.equal((await show(again.socket, again.joined.scenes[1].id)).ok, true);
		assert.deepEqual(await board(again.socket), ['sewer']);
	});

	test('a switch that cannot be stored is refused, nobody is moved, and the table goes on', async () => {
		const dir = await tmpDir();
		const storage = createFileStorage(dir);
		let failing = false;
		const hub = await start({ ...storage, saveSnapshot: (...args) => (failing ? Promise.reject(new Error('disk full')) : storage.saveSnapshot(...args)) });
		const { host, player, created, sceneId } = await twoScenes(hub);
		const told = received(player, 'sceneChanged').length;
		failing = true;
		const refused = await show(host, created.sceneId);
		assert.equal(refused.ok, false);
		assert.match(refused.error, /could not be saved/);
		await caughtUp(player);
		assert.equal(received(player, 'sceneChanged').length, told);
		assert.deepEqual(await board(player), ['sewer']);
		failing = false;
		assert.equal((await sender(host, 'h2').send(addElement(strokeElem('more')))).ok, true);
		await hub.hub.flush();
		await hub.close();
		const again = await rejoin(await start(createFileStorage(dir)), created);
		assert.equal(again.joined.sceneId, sceneId);
		assert.deepEqual(await board(again.socket), ['more', 'sewer']);
		assert.equal((await show(again.socket, created.sceneId)).ok, true);
		assert.deepEqual(await board(again.socket), ['market', 'pip']);
	});
});

describe('a scene set aside', () => {
	test('its pictures are the host\u2019s alone until it is shown, and stay while it names them; an export takes every scene along', async () => {
		const api = await startApi();
		const site = await newSite(api);
		const table = await openTable(api, site, 'c12');
		await table.seat('ana');
		await putFile(api, table, PICTURE, png(1));
		const host = (await sitWith(api, ticketFor(table, 'host', 1, 'p-host'))).socket;
		assert.equal((await sender(host, 'h').send(addElement(imageElem('map')))).ok, true);
		const asPlayer = () => getFile(api, ticketFor(table, 'ana', 1, 'p-ana'), 'c12', PICTURE).then((r) => r.status);
		assert.equal(await asPlayer(), 200, 'on the board');
		const first = received(host, 'sessionJoined')[0][0].sceneId;
		const { sceneId } = await add(host, 'Two');
		assert.equal(await asPlayer(), 404, 'set aside');
		assert.equal((await table.send('DELETE', `/files/${PICTURE}`)).status, 409, 'the scene names it');

		assert.equal((await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' })).status, 200);
		const exported = await getRaw(api, site.key, `/rooms/c12/export?sitting=${table.sitting}`);
		const other = await startApi();
		const there = await newSite(other);
		const put = await other.hub.handler(
			new Request('http://portal.test/api/rooms/c12/export', { method: 'PUT', headers: { authorization: `Bearer ${there.key}`, 'content-type': 'application/json' }, body: exported.bytes }),
			{ base: '/api' }
		);
		assert.equal(put.status, 200, JSON.stringify(await put.clone().json()));
		const resumed = await other.call(there.key, 'PATCH', `/rooms/c12/sittings/${table.sitting}`, { op: opId(), generation: table.generation, state: 'active' });
		assert.equal(resumed.status, 200);
		const moved = (await sitWith(other, ticketFor({ ...table, site: there, generation: resumed.body.generation }, 'host', 1, 'p-host'))).socket;
		const joined = received(moved, 'sessionJoined')[0][0];
		assert.equal(joined.sceneId, sceneId);
		assert.deepEqual(joined.scenes.map((s) => s.name), ['Scene 1', 'Two']);
		assert.equal((await show(moved, first)).ok, true);
		assert.deepEqual(await board(moved), ['map']);
		await other.close();
		await api.close();
	});
});
