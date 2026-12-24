// M16: a person who takes a seat gets a token on the current scene, once per seat per scene.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startHub, createSession, joinSession, received, emitAck, caughtUp, erase, imageElem, placeToken } from '../fixtures.js';
import { rejoin, removeTmpDirs, sender, tmpDir } from '../storeFixtures.js';

const hubs = [];
after(async () => {
	for (const hub of hubs) await hub.close().catch(() => {});
	await removeTmpDirs();
});

/** A browser table kept in `dir`, with its host; `restart()` starts another hub on the same directory. */
async function table(dir) {
	const make = async () => {
		const hub = await startHub({ storage: createFileStorage(dir) });
		hubs.push(hub);
		return hub;
	};
	const t = { hub: await make() };
	t.hostSocket = await t.hub.connect();
	t.created = await createSession(t.hostSocket, 'Game', 'Dana');
	t.restart = async () => {
		await t.hub.hub.flush();
		await t.hub.close().catch(() => {});
		t.hub = await make();
	};
	return t;
}

test('no token is asked for on a table with no scene loaded', async () => {
	const t = await table(await tmpDir());
	const ari = await t.hub.connect();
	assert.equal((await joinSession(ari, t.created.sessionId, 'Ari')).tokenWanted, undefined);
});

test('a scene load asks each seat with no token, a join on it is asked, and a token placed is not asked for again, also after its removal, a reload and a restart', async () => {
	const t = await table(await tmpDir());
	const ari = await t.hub.connect();
	const seated = await joinSession(ari, t.created.sessionId, 'Ari');
	assert.equal(seated.tokenWanted, undefined);
	assert.deepEqual(await emitAck(ari, 'sceneLoaded'), { ok: false, error: 'Only the host loads a scene.' });
	assert.deepEqual(await emitAck(t.hostSocket, 'sceneLoaded'), { ok: true, scene: 1 });
	await caughtUp(ari);
	assert.deepEqual(received(ari, 'tokenWanted').map(([d]) => d), [{ scene: 1 }], 'the seated player is asked');
	assert.equal(received(t.hostSocket, 'tokenWanted').length, 0, 'the host has no token');

	// Someone who joins now is asked in the join payload, and again on a reload until a token is placed
	const bo = await t.hub.connect();
	const joined = await joinSession(bo, t.created.sessionId, 'Bo');
	assert.equal(joined.tokenWanted, true);
	assert.equal((await rejoin(t.hub, joined)).joined.tokenWanted, true);

	// Placed: the host removes it, and neither a reload nor a restart asks for it again on this scene
	const boSends = sender(bo, 'b');
	assert.equal((await boSends.send(placeToken('bo-token'))).ok, true);
	assert.equal((await sender(t.hostSocket, 'h').send(erase(imageElem('bo-token')))).ok, true);
	assert.equal((await rejoin(t.hub, joined)).joined.tokenWanted, undefined);
	await t.restart();
	assert.equal((await rejoin(t.hub, joined)).joined.tokenWanted, undefined, 'the restarted hub remembers it');
	assert.equal((await rejoin(t.hub, seated)).joined.tokenWanted, true, 'Ari placed none: still asked');

	// The next scene asks again
	const host = (await rejoin(t.hub, t.created)).socket;
	assert.deepEqual(await emitAck(host, 'sceneLoaded'), { ok: true, scene: 2 });
	assert.equal((await rejoin(t.hub, joined)).joined.tokenWanted, true);
});
