import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, SHEET, getRaw } from './recordFixtures.js';
import { received, settle, emitAck } from '../fixtures.js';
import { until } from '../storeFixtures.js';

const file = (t, key, id) => getRaw(t.api, key, `/rooms/c12/files/${id}`);
const listed = (body) => body.targets.map((x) => x.id);

/** hero (everyone sees its basics; its portrait is `rook-small`), with sockets for the host, ana and bo. */
async function table() {
	const t = await world();
	assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
	t.sockets = { host: await t.sit('host', 1, 'p-host'), ana: await t.sit('ana', t.ana.incarnation, 'p-ana'), bo: await t.sit('bo', t.bo.incarnation, 'p-bo') };
	return t;
}

test('a departed participation: every connected seat, the host seat included, is told it is removed, and a room read no longer lists it', async () => {
	const t = await table();
	assert.deepEqual(listed((await t.api.call(t.asBo(), 'GET', '/rooms/c12')).body), ['hero']);
	assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
	for (const [name, s] of Object.entries(t.sockets)) {
		await until(() => received(s, 'targetRemoved').some(([x]) => x.id === 'hero'), `${name} to be told`);
		assert.ok(!received(s, 'targetChanged').some(([x]) => x.state === 'left'), `${name} is never sent a left participation`);
	}
	for (const key of [t.asBo(), t.asAna(), t.asHost()]) assert.deepEqual(listed((await t.api.call(key, 'GET', '/rooms/c12')).body), [], 'a seat credential, the host\u2019s too, reads no departed participation');
	await t.close();
});

test('a reconnecting seat, the host included, is not given a departed participation back', async () => {
	const t = await table();
	await t.table.send('DELETE', '/targets/hero');
	await settle(50);
	for (const [seat, inc, person] of [['bo', t.bo.incarnation, 'p-bo'], ['host', 1, 'p-host'], ['ana', t.ana.incarnation, 'p-ana']]) {
		const again = await t.sit(seat, inc, person);
		await settle(100);
		const joined = received(again, 'sessionJoined').at(-1)?.[0];
		assert.deepEqual(joined?.targets ?? [], [], `${seat}'s join payload`);
		assert.ok(!again.raw.join('\n').includes('Rook'), `${seat} is sent nothing of it`);
	}
	await t.close();
});

test('a departed participation\u2019s portrait is refused to a player and to the host seat, over HTTP and the socket; the site still reads it', async () => {
	const t = await table();
	assert.deepEqual([(await file(t, t.asBo(), 'rook-small')).status, (await file(t, t.asHost(), 'rook-small')).status], [200, 200]);
	await t.table.send('DELETE', '/targets/hero');
	for (const [name, key] of [['bo', t.asBo()], ['ana', t.asAna()], ['host', t.asHost()]]) assert.equal((await file(t, key, 'rook-small')).status, 404, name);
	assert.equal((await file(t, t.asHost(), 'rook')).status, 404, 'the copy\u2019s files too');
	for (const [name, s] of Object.entries(t.sockets)) assert.equal((await emitAck(s, 'fileGet', { file: 'rook-small' })).ok, false, `${name} by socket`);
	assert.equal((await file(t, t.site.key, 'rook-small')).status, 200, 'the site still reads it');
	assert.equal((await file(t, t.api.operator, 'rook')).status, 200, 'the operator too');
	await t.close();
});

test('a present successor (a return naming its predecessor) makes the portrait readable again to its audience', async () => {
	const t = await table();
	await t.table.send('DELETE', '/targets/hero');
	assert.equal((await file(t, t.asBo(), 'rook-small')).status, 404);
	assert.equal((await t.put('hero2', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', audience: 'everyone', predecessor: 'hero' })).status, 200);
	assert.deepEqual([(await file(t, t.asBo(), 'rook-small')).status, (await file(t, t.asHost(), 'rook-small')).status], [200, 200]);
	assert.deepEqual(listed((await t.api.call(t.asBo(), 'GET', '/rooms/c12')).body), ['hero2']);
	await t.close();
});

test('the site and the operator still read the departed participation with its state and final values, and the record and the export hold it', async () => {
	const t = await table();
	await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 4 } }, t.asAna());
	await t.table.send('DELETE', '/targets/hero');
	for (const key of [t.site.key, t.api.operator]) {
		for (const path of ['/rooms/c12', '/rooms/c12?view=access']) {
			const hero = (await t.api.call(key, 'GET', path)).body.targets.find((x) => x.id === 'hero');
			assert.equal(hero?.state, 'left', path);
			assert.equal(hero.values.hp, 4, path);
			assert.ok(hero.audienceVersion >= 1, path);
		}
	}
	const full = (await t.api.call(t.site.key, 'GET', '/rooms/c12')).body.targets.find((x) => x.id === 'hero');
	assert.deepEqual([full.sheet, full.basics.name], [SHEET, 'Rook']);
	await t.pause();
	const header = (await t.read()).header;
	assert.equal(header.targets[0].state, 'left');
	const exported = await t.exported();
	assert.equal(exported.status, 200);
	assert.ok(exported.text.includes('"hero"'));
	await t.close();
});
