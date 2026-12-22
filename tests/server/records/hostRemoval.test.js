import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { world } from './recordFixtures.js';
import { received, emitAck } from '../fixtures.js';
import { until, tmpDir, removeTmpDirs } from '../storeFixtures.js';

after(removeTmpDirs);

// The host's Remove (the Players dialog's, the socket command seatDelete) is a departure, and the site can tell it from a seat it has not seen yet.

/** The host takes `seat` away from its own socket. */
const removeAs = (t, host, seat) => emitAck(host, 'seatDelete', { op: crypto.randomUUID(), ...t.table.fence, seat });
const access = async (t) => (await t.api.call(t.site.key, 'GET', '/rooms/c12?view=access')).body;

test('a host removal with a registered participation: it leaves with its final values, its copy goes at once, the record has one seat.delete line', async () => {
	const t = await world();
	assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
	await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 4 } }, t.asAna());
	const host = await t.sit('host', 1, 'p-host');
	const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
	const done = await removeAs(t, host, 'ana');
	assert.equal(done.ok, true, JSON.stringify(done));
	for (const [name, s] of [['host', host], ['bo', bo]]) await until(() => received(s, 'targetRemoved').some(([x]) => x.id === 'hero'), `${name} to drop the copy`);
	const hero = (await access(t)).targets.find((x) => x.id === 'hero');
	assert.deepEqual([hero.state, hero.values.hp], ['left', 4]);
	assert.equal((await t.api.call(t.asBo(), 'GET', '/rooms/c12')).body.targets.length, 0, 'no seat is served it');
	await t.end();
	const { ops, header } = await t.read();
	const removal = ops.filter((o) => o.type === 'seat.delete');
	assert.deepEqual(removal.map((o) => o.data), [{ seat: 'ana', incarnation: t.ana.incarnation }]);
	assert.deepEqual(removal.map((o) => o.actor.seat), ['host']);
	assert.equal(ops.filter((o) => o.type === 'target.left').length, 0, 'the removal is the one line');
	assert.equal(header.targets.find((x) => x.target === 'hero').state, 'left');
	await t.close();
});

test('the access view lists the seats removed, also one removed before any participation was registered', async () => {
	const t = await world();
	assert.deepEqual((await access(t)).retiredSeats, []);
	const host = await t.sit('host', 1, 'p-host');
	assert.equal((await removeAs(t, host, 'bo')).ok, true);
	assert.deepEqual((await access(t)).retiredSeats, [{ id: 'bo', incarnation: t.bo.incarnation }]);
	// Added again under the id: the incarnation before it stays retired, the new one is a seat
	const again = await t.table.seat('bo');
	const view = await access(t);
	assert.deepEqual(view.retiredSeats, [{ id: 'bo', incarnation: t.bo.incarnation }]);
	assert.ok(view.seats.some((s) => s.id === 'bo' && s.incarnation === again.incarnation));
	assert.equal((await t.api.call(t.site.key, 'GET', '/rooms/c12')).body.retiredSeats, undefined, 'the whole read is unchanged');
	await t.close();
});

test('a departure by removal stays through a restart, Pause and Resume', async () => {
	const t = await world({ dir: await tmpDir() });
	assert.equal((await t.register('hero', { audience: 'everyone' })).status, 200);
	const host = await t.sit('host', 1, 'p-host');
	assert.equal((await removeAs(t, host, 'ana')).ok, true);
	host.disconnect();
	await t.restart();
	assert.equal((await access(t)).targets.find((x) => x.id === 'hero').state, 'left', 'the restarted hub has it');
	assert.equal((await t.pause()).status, 200);
	assert.equal((await t.read()).header.targets.find((x) => x.target === 'hero').state, 'left', 'the Pause carries it');
	const exported = await t.exported();
	assert.ok(JSON.parse(exported.text).targets.some((x) => x.id === 'hero' && x.state === 'left'), 'and its export');
	assert.equal((await t.resume()).status, 200);
	const view = await access(t);
	assert.equal(view.targets.find((x) => x.id === 'hero').state, 'left');
	assert.deepEqual(view.retiredSeats, [{ id: 'ana', incarnation: t.ana.incarnation }]);
	await t.close();
});
