// The scenes a table keeps: one is on the table for everyone, the others are set aside with their own drawings, tokens and fog.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { MAX_SCENE_NOTES, MAX_SCENES } from '../../../src/lib/server/scenes.js';
import { addElement, caughtUp, emitAck, erase, fenceOf, hostAndPlayer, imageElem, joinSession, PICTURE, placeToken, received, startHub, strokeElem } from '../fixtures.js';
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
const open = (host, id) => emitAck(host, 'sceneOpen', { id });
const show = (host, id) => emitAck(host, 'sceneShow', { id });
/** A new scene, put on the table. */
async function addAndShow(host, name) {
	const added = await add(host, name);
	return added.ok ? show(host, added.sceneId) : added;
}

describe('scenes', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(async () => {
		await t.close();
		await removeTmpDirs();
	});

	test('a table starts with one scene; a new one is empty, once shown it is there for everyone, and going back finds the first as it was left', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		assert.deepEqual(created.scenes, [{ id: created.sceneId, name: 'Scene 1', notes: '' }]);
		const hostSends = sender(host, 'h');
		await hostSends.send(addElement(strokeElem('market')));
		await sender(player, 'p').send(placeToken('pip'));
		await emitAck(host, 'fogAdd', { op: 'cover' });

		const added = await add(host, '  The sewers ');
		assert.equal(added.ok, true);
		assert.equal(last(host, 'scenesUpdated').onTable, created.sceneId);
		assert.equal((await show(host, added.sceneId)).ok, true);
		assert.equal(last(host, 'scenesUpdated').onTable, added.sceneId);
		await caughtUp(player);
		assert.deepEqual(last(host, 'scenesUpdated').scenes, [{ id: created.sceneId, name: 'Scene 1', notes: '' }, { id: added.sceneId, name: 'The sewers', notes: '' }]);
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
		const { sceneId } = await addAndShow(host, 'The traitor');
		for (const [event, payload] of [['sceneAdd', { name: 'x' }], ['sceneOpen', { id: created.sceneId }], ['sceneShow', { id: created.sceneId }], ['sceneRename', { id: sceneId, name: 'x' }], ['sceneNotes', { id: sceneId, notes: 'x' }], ['sceneDelete', { id: created.sceneId }]]) {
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
		await addAndShow(host, 'Next');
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
		const { sceneId } = await addAndShow(host, 'Two');
		assert.deepEqual(await emitAck(host, 'sceneRename', { id: created.sceneId, name: 'Night market' }), { ok: true });
		assert.deepEqual(last(host, 'scenesUpdated').scenes.map((s) => s.name), ['Night market', 'Two']);
		assert.match((await emitAck(host, 'sceneRename', { id: sceneId, name: ' ' })).error, /needs a name/);
		assert.match((await emitAck(host, 'sceneRename', { id: sceneId, name: 'Night market' })).error, /Another scene has that name/);
		assert.deepEqual(await emitAck(host, 'sceneRename', { id: sceneId, name: 'Two' }), { ok: true });
		assert.match((await add(host, '')).error, /needs a name/);
		assert.match((await emitAck(host, 'sceneDelete', { id: sceneId })).error, /on the table/);
		for (const event of ['sceneOpen', 'sceneShow', 'sceneDelete']) assert.match((await emitAck(host, event, { id: 'none' })).error, /not at this table any more/, event);
		assert.deepEqual(await emitAck(host, 'sceneDelete', { id: created.sceneId }), { ok: true });
		assert.deepEqual(last(host, 'scenesUpdated').scenes, [{ id: sceneId, name: 'Two', notes: '' }]);
	});

	test('a table keeps so many scenes and no more, and changes none while it is paused', async () => {
		const unlimited = await startHub({ limits: false });
		try {
			const { host } = await hostAndPlayer(unlimited);
			for (let i = 2; i <= MAX_SCENES; i++) assert.equal((await add(host, `Scene ${i}`)).ok, true, `${i}`);
			assert.match((await add(host, 'One more')).error, /at most 30 scenes/);
			await emitAck(host, 'pauseSitting');
			const { id } = last(host, 'scenesUpdated').scenes.at(-1);
			assert.equal((await open(host, id)).ok, true, 'to look at one changes nothing');
			for (const refused of [await show(host, id), await sender(host, 'h').send(addElement(strokeElem('late'))), await emitAck(host, 'fogAdd', { op: 'cover' })]) {
				assert.equal(refused.ok, false);
				assert.match(refused.error, /paused/);
			}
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
			const two = await addAndShow(host, 'Two');
			assert.equal(two.ok, true);
			assert.equal((await send(big('b'))).ok, true);
			const three = await add(host, 'Three');
			const refused = await show(host, three.sceneId);
			assert.equal(refused.ok, false);
			assert.match(refused.error, /size limit/);
			assert.deepEqual(await board(host), ['b']);
			assert.equal(last(host, 'scenesUpdated').onTable, two.sceneId);
			// Nor does what the host draws on one that is aside take them past it
			assert.equal((await open(host, three.sceneId)).ok, true);
			const more = await sender(host, 'h3').send(big('c'));
			assert.equal(more.ok, false);
			assert.match(more.error, /size limit/);
			assert.deepEqual(await board(host), []);
		} finally {
			await small.close();
		}
	});
});

describe('a scene the host prepares', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('is drawn on, fogged and read by the host alone; shown, it is there for everyone as the host left it', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		const live = sender(host, 'h');
		await live.send(addElement(strokeElem('market')));
		const { sceneId } = await add(host, 'The sewers');
		assert.equal((await open(host, sceneId)).ok, true);
		const mine = last(host, 'sceneChanged');
		assert.deepEqual([mine.sceneId, mine.fog, mine.tokenWanted, mine.snapshotWanted], [sceneId, [], false, false]);
		assert.deepEqual(await board(host), []);
		const send = sender(host, 'h2').send;
		assert.equal((await send(addElement(strokeElem('ambush')))).ok, true);
		assert.equal((await send(addElement(strokeElem('trap')))).ok, true);
		assert.equal((await send(erase(strokeElem('trap')))).ok, true);
		assert.equal((await emitAck(host, 'fogAdd', { op: 'cover' })).ok, true);
		assert.deepEqual(last(host, 'fogChanged'), { type: 'add', op: { op: 'cover' } });
		assert.equal((await emitAck(host, 'fogAdd', { op: 'cover' })).ok, true);
		assert.equal((await emitAck(host, 'fogUndo')).ok, true);

		// Another page of the host's reads it as it stands, and hears what this one does
		const other = await rejoin(t, created);
		assert.equal(other.joined.sceneId, created.sceneId, 'what is on the table');
		assert.equal((await open(other.socket, sceneId)).ok, true);
		assert.deepEqual(last(other.socket, 'sceneChanged').fog, [{ op: 'cover' }]);
		assert.equal((await readLog(other.socket)).commands.length, 3);
		await send(addElement(strokeElem('rats')));
		await caughtUp(other.socket);
		assert.equal(last(other.socket, 'newCommand').data.data.elemData.id, 'rats');

		await caughtUp(player);
		assert.equal(received(player, 'sceneChanged').length, 0);
		assert.equal(received(player, 'fogChanged').length, 0);
		assert.deepEqual(await board(player), ['market']);
		for (const secret of [/ambush/, /rats/, /sewers/, /cover/]) assert.doesNotMatch(player.raw.join('\n'), secret);

		assert.equal((await show(host, sceneId)).ok, true);
		await caughtUp(player);
		await caughtUp(other.socket);
		for (const page of [host, other.socket, player]) {
			assert.equal(last(page, 'sceneChanged').sceneId, sceneId);
			assert.deepEqual(last(page, 'sceneChanged').fog, [{ op: 'cover' }]);
			assert.deepEqual(await board(page), ['ambush', 'rats', 'trap'], 'and the erase of the trap');
		}
		assert.equal(last(player, 'sceneChanged').tokenWanted, true);
		assert.equal((await sender(player, 'p').send(placeToken('pip'))).ok, true);
		await caughtUp(host);
		assert.equal(last(host, 'newCommand').playerId, received(player, 'sessionJoined')[0][0].player.id);

		// Off the table again, the host's page is told which of its elements are players' tokens
		assert.equal((await show(host, created.sceneId)).ok, true);
		assert.equal('playerTokens' in last(host, 'sceneChanged'), false);
		assert.equal((await open(host, sceneId)).ok, true);
		assert.deepEqual(last(host, 'sceneChanged').playerTokens, ['pip']);
	});

	test('while the host prepares one, the table goes on without that page, and what it draws late still goes where it was drawn', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		const live = sender(host, 'h');
		await live.send(addElement(strokeElem('market')));
		const here = fenceOf(host);
		const { sceneId } = await add(host, 'Two');
		await open(host, sceneId);
		const heard = received(host, 'newCommand').length;
		assert.equal((await sender(player, 'p').send(placeToken('pip'))).ok, true);
		await caughtUp(host);
		assert.equal(received(host, 'newCommand').length, heard);
		// A stroke made at the table before the page went over
		assert.equal((await emitAck(host, 'postCommand', { data: addElement(strokeElem('late')), clientId: 'h', seq: 2, ...here })).ok, true);
		assert.deepEqual(await board(player), ['late', 'market', 'pip']);
		assert.deepEqual(await board(host), []);
		// Its canvas is not the table's
		assert.match((await emitAck(host, 'snapshotBegin', { uptoId: 3, clientId: 'h', seq: 2, count: 0 })).error, /No snapshot is wanted/);
		assert.equal((await emitAck(host, 'sceneLoaded')).ok, true);
		await caughtUp(player);
		assert.equal(received(player, 'tokenWanted').length, 0);

		assert.equal((await open(host, created.sceneId)).ok, true);
		assert.deepEqual(await board(host), ['late', 'market', 'pip']);
		assert.deepEqual(await sender(player, 'p2').send(erase(imageElem('pip'))).then(({ ok, error }) => ({ ok, error })), { ok: true, error: undefined });
		await caughtUp(host);
		assert.equal(last(host, 'newCommand').data.commandType, 'erase');
	});

	test('a page stays with the scene it prepares while another shows a third, and is back at the table when its scene is deleted', async () => {
		const { host, created } = await hostAndPlayer(t);
		const [two, three] = [await add(host, 'Two'), await add(host, 'Three')];
		const other = (await rejoin(t, created)).socket;
		await open(other, two.sceneId);
		await show(host, three.sceneId);
		await caughtUp(other);
		assert.equal(last(other, 'sceneChanged').sceneId, two.sceneId);
		assert.equal(last(other, 'scenesUpdated').onTable, three.sceneId);
		assert.equal((await emitAck(host, 'sceneDelete', { id: two.sceneId })).ok, true);
		await caughtUp(other);
		assert.equal(last(other, 'sceneChanged').sceneId, three.sceneId);
		const gone = await emitAck(host, 'postCommand', { data: addElement(strokeElem('x')), clientId: 'z', seq: 1, ...fenceOf(host), sceneId: two.sceneId });
		assert.match(gone.error, /not at this table any more/);
	});

	test('gets a name no other scene has', async () => {
		const { host } = await hostAndPlayer(t);
		for (const name of ['Scene 1', 'Market', 'Market', 'Market', 'Scene 1']) assert.equal((await add(host, name)).ok, true);
		assert.deepEqual(last(host, 'scenesUpdated').scenes.map((s) => s.name), ['Scene 1', 'Scene 2', 'Market', 'Market 2', 'Market 3', 'Scene 3']);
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
		const { sceneId } = await addAndShow(host, 'The sewers');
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

	test('a restart keeps what the host prepared, and one that could not be stored is refused', async () => {
		const dir = await tmpDir();
		const storage = createFileStorage(dir);
		let failing = false;
		const first = await start({ ...storage, saveMeta: (...args) => (failing ? Promise.reject(new Error('disk full')) : storage.saveMeta(...args)) });
		const { host, created } = await hostAndPlayer(first);
		const { sceneId } = await add(host, 'Two');
		await open(host, sceneId);
		assert.equal((await sender(host, 'h').send(addElement(strokeElem('ambush')))).ok, true);
		assert.equal((await emitAck(host, 'fogAdd', { op: 'cover' })).ok, true);
		failing = true;
		assert.match((await sender(host, 'h2').send(addElement(strokeElem('lost')))).error, /could not be saved/);
		assert.match((await emitAck(host, 'fogClear')).error, /could not be saved/);
		failing = false;
		assert.deepEqual(await board(host), ['ambush']);
		assert.equal((await sender(host, 'h3').send(addElement(strokeElem('trap')))).ok, true);
		await first.hub.flush();
		await first.close();
		const again = await rejoin(await start(createFileStorage(dir)), created);
		assert.equal(again.joined.sceneId, created.sceneId);
		assert.equal((await open(again.socket, sceneId)).ok, true);
		assert.deepEqual(last(again.socket, 'sceneChanged').fog, [{ op: 'cover' }]);
		assert.deepEqual(await board(again.socket), ['ambush', 'trap']);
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

describe('a scene\u2019s notes', () => {
	const notes = (host) => last(host, 'scenesUpdated').scenes.map((s) => s.notes);
	const exportOf = (api, site, room, sitting) => getRaw(api, site.key, `/rooms/${room}/export?sitting=${sitting}`);
	const putExport = (api, site, room, body) =>
		api.hub.handler(new Request(`http://portal.test/api/rooms/${room}/export`, { method: 'PUT', headers: { authorization: `Bearer ${site.key}`, 'content-type': 'application/json' }, body }), { base: '/api' });

	test('only the host is told them; they survive add, rename and show, are bounded, and a player never reads them', async () => {
		const t = await startHub();
		try {
			const { host, player, created } = await hostAndPlayer(t);
			assert.deepEqual(await emitAck(host, 'sceneNotes', { id: created.sceneId, notes: 'The vault code is 4417.' }), { ok: true });
			assert.deepEqual(notes(host), ['The vault code is 4417.']);
			const { sceneId } = await add(host, 'Two');
			assert.deepEqual(notes(host), ['The vault code is 4417.', '']);
			assert.deepEqual(await emitAck(host, 'sceneRename', { id: created.sceneId, name: 'Vault' }), { ok: true });
			assert.equal((await show(host, sceneId)).ok, true);
			assert.deepEqual(notes(host), ['The vault code is 4417.', '']);
			assert.equal((await emitAck(player, 'sceneNotes', { id: sceneId, notes: 'x' })).ok, false);
			assert.match((await emitAck(host, 'sceneNotes', { id: sceneId, notes: 'x'.repeat(MAX_SCENE_NOTES + 1) })).error, /at most 20000/);
			assert.match((await emitAck(host, 'sceneNotes', { id: sceneId, notes: 7 })).error, /at most 20000/);
			assert.match((await emitAck(host, 'sceneNotes', { id: 'none', notes: 'x' })).error, /not at this table any more/);
			assert.equal((await emitAck(host, 'sceneNotes', { id: sceneId, notes: 'x'.repeat(MAX_SCENE_NOTES) })).ok, true);
			await caughtUp(player);
			const late = await t.connect();
			const joined = await joinSession(late, created.sessionId, 'Late');
			assert.equal(joined.scenes, undefined);
			for (const page of [player, late]) assert.doesNotMatch(page.raw.join('\n'), /4417|xxxxxxxx/);
			await emitAck(host, 'pauseSitting');
			assert.match((await emitAck(host, 'sceneNotes', { id: sceneId, notes: 'late' })).error, /paused/);
		} finally {
			await t.close();
		}
	});

	test('a restart keeps them, and an export carries them to another Portal', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const { host, created } = await hostAndPlayer(first);
		await emitAck(host, 'sceneNotes', { id: created.sceneId, notes: 'Door is trapped.' });
		await first.hub.flush();
		await first.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		try {
			assert.deepEqual((await rejoin(second, created)).joined.scenes.map((s) => s.notes), ['Door is trapped.']);
		} finally {
			await second.close();
		}

		const api = await startApi();
		const site = await newSite(api);
		const table = await openTable(api, site, 'c13');
		const hostSocket = (await sitWith(api, ticketFor(table, 'host', 1, 'p-host'))).socket;
		const id = received(hostSocket, 'sessionJoined')[0][0].sceneId;
		await emitAck(hostSocket, 'sceneNotes', { id, notes: 'Hidden\u2028 lever.' });
		assert.equal((await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' })).status, 200);
		const exported = await exportOf(api, site, 'c13', table.sitting);
		const doc = JSON.parse(exported.bytes);
		assert.equal(doc.scenes[0].notes, 'Hidden\u2028 lever.');
		const other = await startApi();
		const there = await newSite(other);
		try {
			assert.equal((await putExport(other, there, 'c13', exported.bytes)).status, 200);
			const back = await getRaw(other, there.key, '/rooms/c13/export');
			assert.equal(JSON.parse(back.bytes).scenes[0].notes, 'Hidden\u2028 lever.');
		} finally {
			await other.close();
			await api.close();
		}
	});
});

describe('a scene\u2019s notes in an export are optional', () => {
	test('a scene without notes imports with none; notes that are not a string, or too long, are refused', async () => {
		const api = await startApi();
		const site = await newSite(api);
		const table = await openTable(api, site, 'c14');
		assert.equal((await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' })).status, 200);
		const doc = JSON.parse((await getRaw(api, site.key, `/rooms/c14/export?sitting=${table.sitting}`)).bytes);
		const { notes: _gone, ...bare } = doc.scenes[0];
		const put = (room, scene) =>
			api.hub.handler(new Request(`http://portal.test/api/rooms/${room}/export`, { method: 'PUT', headers: { authorization: `Bearer ${site.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ ...doc, scenes: [scene] }) }), { base: '/api' });
		try {
			assert.equal((await put('c15', bare)).status, 200);
			assert.equal(JSON.parse((await getRaw(api, site.key, `/rooms/c15/export?sitting=${doc.sitting}`)).bytes).scenes[0].notes, '');
			assert.equal((await put('c16', { ...bare, notes: 'x'.repeat(MAX_SCENE_NOTES + 1) })).status, 400);
			assert.equal((await put('c17', { ...bare, notes: 5 })).status, 400);
		} finally {
			await api.close();
		}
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
		const { sceneId } = await addAndShow(host, 'Two');
		assert.equal(await asPlayer(), 404, 'set aside');
		const asHost = () => getFile(api, ticketFor(table, 'host', 1, 'p-host'), 'c12', PICTURE).then((r) => r.status);
		assert.equal(await asHost(), 200, 'the host looks at it there');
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
