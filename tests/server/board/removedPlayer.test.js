// The token of a player who was removed: it leaves every scene with them, and nothing brings it back.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { addElement, caughtUp, emitAck, erase, fenceOf, hostAndPlayer, imageElem, inverse, joinSession, PICTURE, placeToken, received, removeSeat, startHub, strokeElem } from '../fixtures.js';
import { compact, readLog, rejoin, removeTmpDirs, sender, tmpDir } from '../storeFixtures.js';
import { newSite, openTable, png, putFile, sitWith, startApi, ticketFor } from '../apiFixtures.js';

const last = (socket, event) => received(socket, event).at(-1)?.[0];
const open = (host, id) => emitAck(host, 'sceneOpen', { id });
const show = (host, id) => emitAck(host, 'sceneShow', { id });
const undo = (...elems) => inverse(erase(...elems));

/** What stands on the board a page reads once every command is carried out, by id. */
async function stands(socket) {
	const { elements, commands } = await readLog(socket);
	const ids = new Set(elements.map((e) => e.id));
	const run = ({ commandType, data }, back = false) => {
		if (commandType === 'inverse') run(data, !back);
		else if (commandType === 'union') (back ? data.data.toReversed() : data.data).forEach((one) => run(one, back));
		else if (commandType === 'add-element') ids[back ? 'delete' : 'add'](data.elemData.id);
		else if (commandType === 'erase') data.forEach((elem) => ids[back ? 'add' : 'delete'](elem.id ?? elem));
	};
	commands.forEach((c) => run(c.data));
	return [...ids].sort();
}

/** Pip has a token on two scenes, and the third, which has one the host erased, is on the table. */
async function threeScenes(t) {
	const { host, player, created, joined } = await hostAndPlayer(t);
	const [h, p] = [sender(host, 'c1'), sender(player, 'p')];
	const scenes = [created.sceneId];
	await h.send(addElement(strokeElem('market')));
	await p.send(placeToken('pip-1'));
	for (const n of [2, 3]) {
		const { sceneId } = await emitAck(host, 'sceneAdd', { name: `Scene ${n}` });
		assert.equal((await show(host, sceneId)).ok, true);
		await caughtUp(player);
		await p.send(placeToken(`pip-${n}`));
		scenes.push(sceneId);
	}
	await h.send(erase(imageElem('pip-3'), strokeElem('door')));
	return { host, created, joined, h, scenes };
}

describe('the token of a player who was removed', () => {
	/** @type {(() => Promise<void>)[]} */
	const closing = [];
	after(async () => {
		for (const close of closing) await close();
		await removeTmpDirs();
	});
	async function start(options = {}) {
		const t = await startHub(options);
		closing.push(t.close);
		return t;
	}

	test('leaves every scene, on the pages that show it at once; who comes back stands beside no ghost', async () => {
		const t = await start();
		const { host, created, joined, scenes } = await threeScenes(t);
		await show(host, scenes[0]);
		// The host's page prepares another scene, a second one shows the table's
		await open(host, scenes[1]);
		const { socket: table } = await rejoin(t, created);
		assert.deepEqual([await stands(table), await stands(host)], [['market', 'pip-1'], ['pip-2']]);
		await removeSeat(host, joined.player.id);
		assert.deepEqual(last(table, 'newCommand').data, { commandType: 'erase', data: ['pip-1'] });
		assert.deepEqual(last(host, 'newCommand').data, { commandType: 'erase', data: ['pip-2'] });
		assert.deepEqual([await stands(table), await stands(host)], [['market'], []]);

		const again = await t.connect();
		const back = await joinSession(again, created.sessionId, 'Pip');
		assert.equal(back.player.tokenComponentId, null);
		assert.equal(back.tokenWanted, true);
		for (const id of scenes) {
			await show(host, id);
			assert.deepEqual(await stands(again), id === scenes[0] ? ['market'] : []);
		}
	});

	test('no undo of the host brings it back, on the table or on a scene set aside; what else was in that step comes', async () => {
		const t = await start();
		const { host, created, joined, h, scenes } = await threeScenes(t);
		await removeSeat(host, joined.player.id);
		// Erased before the player went, and by hand
		assert.equal((await h.send(undo(imageElem('pip-3'), strokeElem('door')))).ok, true);
		assert.deepEqual(await stands(host), ['door']);
		await open(host, scenes[1]);
		const { socket: table } = await rejoin(t, created);
		assert.equal((await h.send(undo(imageElem('pip-2'), strokeElem('chest')))).ok, true);
		await caughtUp(host);
		assert.deepEqual(last(host, 'newCommand').data, { commandType: 'erase', data: ['pip-2'] }, 'the page that undid it is told too');
		assert.deepEqual(await stands(host), ['chest']);
		assert.deepEqual(await stands(table), ['door']);
		const late = await t.connect();
		await joinSession(late, created.sessionId, 'Late');
		const refused = await sender(late, 'l').send(undo(imageElem('pip-3')));
		assert.equal(refused.ok, false);
		assert.equal(refused.tokenComponentId, null);
	});

	test('all of it holds after a restart, and after the log was compacted', async () => {
		for (const compacted of [false, true]) {
			const dir = await tmpDir();
			const options = () => ({ storage: createFileStorage(dir), compactAfterCommands: 3 });
			const first = await start(options());
			const { host, created, joined, h, scenes } = await threeScenes(first);
			await h.send(undo(imageElem('pip-3'), strokeElem('door')));
			assert.deepEqual(await stands(host), ['door', 'pip-3']);
			await removeSeat(host, joined.player.id);
			assert.equal(last(host, 'snapshotWanted')?.sessionId, created.sessionId, 'the removal is a command of the board as any');
			if (compacted) await compact(host, h, last(host, 'newCommand').id, [strokeElem('door')]);
			await first.hub.flush();
			await first.close();

			const { socket, joined: back } = await rejoin(await start(options()), created);
			assert.deepEqual(back.players, []);
			const again = sender(socket, 'later');
			for (const id of [scenes[2], scenes[1], scenes[0]]) {
				await open(socket, id);
				const stood = await stands(socket);
				assert.deepEqual(stood, { [scenes[0]]: ['market'], [scenes[2]]: ['door'] }[id] ?? []);
				assert.equal((await again.send(undo(imageElem(`pip-${scenes.indexOf(id) + 1}`)))).ok, true);
				assert.deepEqual(await stands(socket), stood);
			}
		}
	});

	test('a removal that cannot be stored changes nothing on any scene', async () => {
		const storage = createFileStorage(await tmpDir());
		let failing = '';
		const fail = (name) => (...args) => (failing === name ? Promise.reject(new Error('disk full')) : storage[name](...args));
		const t = await start({ storage: { ...storage, saveMeta: fail('saveMeta'), appendCommand: fail('appendCommand') } });
		const { host, joined, h, scenes } = await threeScenes(t);
		await h.send(undo(imageElem('pip-3')));
		for (failing of ['appendCommand', 'saveMeta']) await assert.rejects(removeSeat(host, joined.player.id), /could not be/);
		failing = '';
		assert.deepEqual(await stands(host), ['pip-3']);
		assert.equal((await h.send(addElement(strokeElem('window')))).ok, true);
		await open(host, scenes[1]);
		assert.deepEqual(await stands(host), ['pip-2']);
		await open(host, scenes[2]);
		assert.deepEqual(await stands(host), ['pip-3', 'window']);
		await removeSeat(host, joined.player.id);
		assert.deepEqual(await stands(host), ['window']);
	});

	test('a site that seats somebody under the same id again gives them nothing of the one before, also after a restart', async () => {
		const dir = await tmpDir();
		let api = await startApi({ storage: createFileStorage(dir) });
		const site = await newSite(api);
		const table = await openTable(api, site, 'c12');
		await table.seat('ana');
		await putFile(api, table, PICTURE, png(1));
		const seated = async (seat, inc, person) => (await sitWith(api, ticketFor(table, seat, inc, person))).socket;
		let host = await seated('host', 1, 'p-host');
		assert.equal((await sender(host, 'h0').send(addElement(imageElem('map')))).ok, true, 'a player\u2019s token has a picture the board shows');
		const ana = await seated('ana', 1, 'p-ana');
		assert.equal((await sender(ana, 'a').send(placeToken('ana-1'))).ok, true);
		assert.equal((await emitAck(host, 'seatDelete', { op: 'gone', ...fenceOf(host), seat: 'ana' })).ok, true);
		assert.equal((await table.seat('ana')).incarnation, 2);
		const check = async (clientId) => {
			assert.equal((await sender(host, clientId).send(undo(imageElem('ana-1')))).ok, true);
			assert.deepEqual(await stands(host), ['map']);
			const next = await seated('ana', 2, 'p-ana');
			assert.equal(received(next, 'sessionJoined')[0][0].player.tokenComponentId, null);
		};
		await check('h');
		await api.hub.flush();
		await api.close();
		api = table.api = await startApi({ storage: createFileStorage(dir) });
		closing.push(api.close);
		host = await seated('host', 1, 'p-host');
		await check('h2');
	});
});
