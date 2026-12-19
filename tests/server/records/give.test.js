import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emitAck } from '../fixtures.js';
import { world } from './recordFixtures.js';

test('the host gives by socket, recorded once on retry, only to a present participation', async (ctx) => {
	const t = await world();
	ctx.after(() => t.close());
	await t.register('hero');
	await t.table.send('PUT', '/items/lantern', { type: 'prop', audience: 'host', data: {} });
	const host = await t.sit('host', 1, 'p-host');
	const player = await t.sit('ana', t.ana.incarnation, 'p-ana');
	const gift = { ...t.table.fence, op: 'gift', id: 'lantern', target: 'hero' };
	assert.equal((await emitAck(player, 'itemGive', gift)).ok, false);
	assert.equal((await emitAck(host, 'itemGive', { ...gift, generation: 'old' })).ok, false);
	const first = await emitAck(host, 'itemGive', gift);
	assert.deepEqual(first, { ok: true, id: 'lantern', target: 'hero' });
	assert.deepEqual(await emitAck(host, 'itemGive', gift), first);
	assert.equal((await emitAck(host, 'itemGive', { ...gift, target: 'other' })).ok, false);
	await t.table.send('DELETE', '/targets/hero');
	assert.equal((await emitAck(host, 'itemGive', { ...gift, op: 'next' })).ok, false);
	await t.end();
	const gifts = (await t.read()).ops.filter((op) => op.type === 'item.give');
	assert.equal(gifts.length, 1);
	assert.equal(gifts[0].actor.person, 'p-host');
	assert.equal(gifts[0].target, 'hero');
	assert.deepEqual(gifts[0].data, { item: 'lantern' });
});
