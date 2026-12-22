import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FILE_BYTES } from '../../../src/lib/server/files.js';
import { world, SHEET, png, putFile, getRaw, opId } from './recordFixtures.js';
import { received, settle } from '../fixtures.js';
import { until } from '../storeFixtures.js';

const ROOK = png(0);
const file = (t, key, id) => getRaw(t.api, key, `/rooms/c12/files/${id}`);

/** A table with ana's `hero` (copy and totals for ana and the host), bo and a late seat cy, each with a socket. */
async function seated(options = {}) {
	const t = await world(options);
	await t.register('hero', { values: { hp: 1357913, ap: 2468024, credits: 1 }, audience: ['ana'] });
	const cy = await t.table.seat('cy');
	t.cy = cy;
	t.asCy = () => t.bearer('cy', cy.incarnation, 'p-cy');
	t.sockets = { host: await t.sit('host', 1, 'p-host'), ana: await t.sit('ana', t.ana.incarnation, 'p-ana'), bo: await t.sit('bo', t.bo.incarnation, 'p-bo') };
	return t;
}

describe('who sees a sheet', () => {
	test('a copy and totals are seen by the owner and the host only, basics by everyone: events, refusals, files, a reconnect and a late join', async () => {
		const t = await seated();
		await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 2468025 } }, t.asAna());
		const late = await t.sit('cy', t.cy.incarnation, 'p-cy');
		const reconnect = await t.sit('bo', t.bo.incarnation, 'p-bo');
		// A refusal tells a seat nothing it could not see.
		const refusals = [await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.asBo()), await t.table.send('POST', '/targets/hero/values', { expect: 1, set: { hp: 1 } }, t.asBo())];
		await settle(100);
		const { ana, bo, host } = t.sockets;
		const bytes = (s) => s.raw.join('\n');
		for (const [name, s] of Object.entries({ ana, host })) for (const mark of ['MK_COPY_TEXT', '1357913', '2468025', 'Rook']) assert.ok(bytes(s).includes(mark), `${name} sees ${mark}`);
		for (const [name, s] of Object.entries({ bo, late, reconnect })) {
			assert.ok(bytes(s).includes('Rook'), `${name} sees the basics`);
			for (const mark of ['MK_COPY_TEXT', '1357913', '2468024', '2468025', 'ab-207', '"rook"', 'p-ana']) assert.ok(!bytes(s).includes(mark), `${name} must not see ${mark}`);
		}
		for (const r of refusals) {
			assert.equal(r.status, 404);
			for (const mark of ['MK_COPY_TEXT', '1357913', '2468025']) assert.ok(!JSON.stringify(r.body).includes(mark));
		}
		// Files: the portrait the basics name is every seat's; the rest of the copy's files follow the copy.
		for (const [key, small, big] of [[t.asAna(), 200, 200], [t.asHost(), 200, 200], [t.asBo(), 200, 404], [t.asCy(), 200, 404], [null, 401, 401]]) {
			assert.deepEqual([(await file(t, key, 'rook-small')).status, (await file(t, key, 'rook')).status], [small, big]);
		}
		await t.close();
	});

	test('sharing turned on and off again: the copy, totals and the copy’s files reach a seat and are taken away', async () => {
		const t = await seated();
		const { bo } = t.sockets;
		assert.equal((await file(t, t.asBo(), 'rook')).status, 404);
		assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: 'everyone', expect: 1 })).status, 200);
		await until(() => received(bo, 'targetChanged').some(([x]) => x.values?.hp === 1357913), 'bo to see the totals');
		assert.equal((await file(t, t.asBo(), 'rook')).status, 200, 'the copy’s file is bo’s too now');
		assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: ['ana'], expect: 2 })).status, 200);
		await until(() => received(bo, 'targetChanged').at(-1)?.[0].values === undefined, 'bo to lose the totals');
		assert.equal((await file(t, t.asBo(), 'rook')).status, 404, 'and taken away at once, asked again');
		assert.deepEqual((await file(t, t.asBo(), 'rook-small')).status, 200, 'the basics’ portrait stays');
		await t.close();
	});
});

describe('files follow what refers to them', () => {
	test('one image named by a sheet and by a revealed item: the reveal hidden, the copy’s audience still reads it and every other seat is refused, also on a reconnect', async () => {
		const t = await seated();
		assert.equal((await t.table.send('PUT', '/items/reveal', { type: 'handout', audience: 'everyone', files: ['rook'], data: { title: 'The picture' } })).status, 200);
		assert.deepEqual([(await file(t, t.asBo(), 'rook')).status, (await file(t, t.asCy(), 'rook')).status], [200, 200], 'shown to everyone, every seat reads it');
		assert.equal((await t.table.send('PATCH', '/items/reveal', { audience: 'host', version: 1 })).status, 200);
		const reads = async () => ({
			ana: (await file(t, t.asAna(), 'rook')).status,
			host: (await file(t, t.asHost(), 'rook')).status,
			bo: (await file(t, t.asBo(), 'rook')).status,
			cy: (await file(t, t.asCy(), 'rook')).status
		});
		assert.deepEqual(await reads(), { ana: 200, host: 200, bo: 404, cy: 404 }, 'the copy’s audience still reads it');
		t.sockets.bo.disconnect();
		await t.sit('bo', t.bo.incarnation, 'p-bo');
		assert.deepEqual(await reads(), { ana: 200, host: 200, bo: 404, cy: 404 }, 'also after a reconnect');
		assert.deepEqual((await file(t, t.asAna(), 'rook')).bytes, ROOK, 'the bytes are the ones put');
		// Take the item off and the image stays the copy’s alone; narrow the copy and nobody but the host has it.
		await t.table.send('DELETE', '/items/reveal');
		await t.table.send('PATCH', '/targets/hero', { audience: ['bo'], expect: 1 });
		assert.deepEqual(await reads(), { ana: 404, host: 200, bo: 200, cy: 404 });
		await t.close();
	});

	test('an item’s files go to the seats that may see the item and to nobody else, every request checked at that moment', async () => {
		const t = await seated();
		await putFile(t.api, t.table, 'map', png(7));
		await t.table.send('PUT', '/items/for-bo', { type: 'handout', audience: ['bo'], files: ['map'], data: {} });
		assert.deepEqual([(await file(t, t.asBo(), 'map')).status, (await file(t, t.asAna(), 'map')).status, (await file(t, t.asHost(), 'map')).status], [200, 404, 200]);
		await t.table.send('DELETE', '/seats/bo');
		const again = await t.table.seat('bo');
		assert.equal((await file(t, t.bearer('bo', again.incarnation, 'p-bo'), 'map')).status, 404, 'a seat added again is not the seat it was shown to');
		await t.table.send('PUT', '/items/nothing', { type: 'handout', audience: 'everyone', data: {} });
		await putFile(t.api, t.table, 'unused', png(9));
		assert.deepEqual([(await file(t, t.asHost(), 'unused')).status, (await file(t, t.asAna(), 'unused')).status], [404, 404], 'a file nothing refers to is sent to no seat');
		assert.equal((await file(t, t.site.key, 'unused')).status, 200, 'the site that put it reads it');
		await t.close();
	});

	test('files are pictures of at most 5 MB and at most a hundred, put by the site, the operator, the host or a player for their token, and taken away by the first three', async () => {
		const t = await world();
		const put = (id, bytes, type, key) => putFile(t.api, t.table, id, bytes, key, type);
		assert.equal((await put('text', Buffer.from('<script>alert(1)</script>'), 'image/png')).status, 400, 'bytes that are not the picture they say');
		assert.equal((await put('svg', Buffer.from('<svg/>'), 'image/svg+xml')).status, 400);
		assert.equal((await put('big', Buffer.concat([png(), Buffer.alloc(MAX_FILE_BYTES + 1 - png().length)]), 'image/png')).status, 413);
		assert.equal((await put('p1', png(3), 'image/png', t.asHost())).status, 200, 'the host may');
		assert.equal((await put('p-bo1', png(1), 'image/png', t.asBo())).status, 200, 'a player puts the picture of their token');
		assert.equal((await put('p-bo2', png(2), 'image/png', t.asBo())).status, 200, 'and replaces it');
		assert.equal((await file(t, t.site.key, 'p-bo1')).status, 404, 'the picture it replaced, which nothing names, is gone');
		assert.equal((await put('p-ana', png(5), 'image/png', t.asAna())).status, 200, 'each seat has its own');
		assert.equal((await putFile(t.api, t.table, 'x', png(), null)).status, 401);
		for (let i = 0; i < 95; i++) assert.equal((await put(`f${i}`, png(i), 'image/png')).status, 200, `file ${i}`);
		assert.equal((await put('one-too-many', png(), 'image/png')).status, 413);
		const type = await file(t, t.site.key, 'p1');
		assert.deepEqual([type.type, type.bytes], ['image/png', png(3)]);
		assert.equal((await t.table.send('DELETE', '/files/p1', {}, t.asHost())).status, 200);
		assert.equal((await file(t, t.site.key, 'p1')).status, 404);
		assert.equal((await t.table.send('DELETE', '/files/p1')).status, 404);
		await t.close();
	});

	test('a file is put again under the same operation id once: a retry changes nothing, and other bytes under it are refused', async () => {
		const t = await world();
		const query = new URLSearchParams({ op: opId(), ...t.table.fence });
		const send = (bytes) => t.api.hub.handler(new Request(`http://portal.test/api/rooms/c12/files/again?${query}`, { method: 'PUT', headers: { authorization: `Bearer ${t.site.key}`, 'content-type': 'image/png' }, body: bytes }), { base: '/api' });
		assert.equal((await send(png(1))).status, 200);
		assert.equal((await send(png(1))).status, 200);
		assert.equal((await send(png(2))).status, 409);
		assert.deepEqual((await file(t, t.site.key, 'again')).bytes, png(1));
		await t.close();
	});
});

describe('a file stays what it was while anything refers to it', () => {
	test('a file id is put once: other bytes under a new operation are refused, and the copy keeps its picture', async () => {
		const t = await seated();
		const again = await putFile(t.api, t.table, 'rook', png(99));
		assert.equal(again.status, 409);
		assert.deepEqual((await file(t, t.asAna(), 'rook')).bytes, ROOK, 'the sheet’s picture is the one it was admitted with');
		await t.close();
	});

	test('a file a participation or an item names is not taken away; one nothing names is', async () => {
		const t = await seated();
		await putFile(t.api, t.table, 'map', png(7));
		await t.table.send('PUT', '/items/handout', { type: 'handout', audience: 'everyone', files: ['map'], data: {} });
		for (const id of ['rook', 'rook-small', 'map']) assert.equal((await t.table.send('DELETE', `/files/${id}`)).status, 409, id);
		assert.deepEqual([(await file(t, t.asAna(), 'rook')).status, (await file(t, t.asBo(), 'rook-small')).status, (await file(t, t.asBo(), 'map')).status], [200, 200, 200]);
		await t.table.send('DELETE', '/items/handout');
		assert.equal((await t.table.send('DELETE', '/files/map')).status, 200, 'once nothing names it');
		await t.close();
	});

	test('a closed table sends nothing to a seat, also to one that holds an invite link', async () => {
		const t = await seated();
		await t.table.send('PUT', '/items/handout', { type: 'handout', audience: 'everyone', files: ['rook'], data: { title: 'MK_HANDOUT' } });
		const invite = await t.table.send('POST', '/seats/bo/invite');
		const link = `Seat c12:bo:${invite.body.secret}`;
		assert.equal((await file(t, link, 'rook')).status, 200, 'before the close');
		assert.equal((await t.api.call(t.site.key, 'PATCH', '/rooms/c12', { op: opId(), state: 'closed' })).status, 200);
		const room = await t.api.call(link, 'GET', '/rooms/c12');
		assert.notEqual(room.status, 200);
		assert.ok(!JSON.stringify(room.body).includes('MK_HANDOUT'));
		assert.notEqual((await file(t, link, 'rook')).status, 200);
		await t.close();
	});
});

describe('the copy through a departure, a Pause and a return', () => {
	test('a participation deleted, and its audience narrowed: the copy, totals and files are gone from the seats that lose them', async () => {
		const t = await seated();
		await t.table.send('PATCH', '/targets/hero', { audience: ['ana', 'bo'], expect: 1 });
		const { bo, ana } = t.sockets;
		await until(() => received(bo, 'targetChanged').some(([x]) => x.sheet), 'bo to be given the copy');
		assert.equal((await file(t, t.asBo(), 'rook')).status, 200);
		await t.table.send('PATCH', '/targets/hero', { audience: ['ana'], expect: 2 });
		await until(() => received(bo, 'targetChanged').at(-1)?.[0].sheet === undefined, 'bo to lose the copy');
		assert.equal((await file(t, t.asBo(), 'rook')).status, 404);
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
		await until(() => received(ana, 'targetRemoved').some(([x]) => x.id === 'hero'), 'ana to be told it left');
		assert.equal((await file(t, t.asAna(), 'rook')).status, 404, 'the copy’s files go with it');
		assert.equal((await file(t, t.asAna(), 'rook-small')).status, 404, 'and the basics’ portrait: a departed participation grants no read');
		assert.equal((await file(t, t.asHost(), 'rook')).status, 404, 'to the host seat either');
		// A reconnect does not bring them back.
		const again = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await settle(100);
		assert.ok(!again.raw.join('').includes('MK_COPY_TEXT'));
		await t.close();
	});

	test('the whole copy is still readable and usable by its audience after a Pause, a Resume and a same-sitting return', async () => {
		const t = await seated();
		const copy = (await t.api.call(t.asAna(), 'GET', '/rooms/c12')).body.targets[0].sheet;
		assert.deepEqual(copy, SHEET);
		await t.pause();
		await t.resume();
		const afterResume = (await t.api.call(t.asAna(), 'GET', '/rooms/c12')).body.targets[0];
		assert.deepEqual(afterResume.sheet, SHEET, 'through Pause and Resume, text, media and costs');
		assert.equal((await t.act('hero', 'test/use', { ref: { abilityId: 'ab-207', revision: 3, actionId: 'act-1' } })).status, 200, 'and usable');
		await t.table.send('DELETE', '/targets/hero');
		await t.pause();
		await t.resume();
		const back = await t.put('hero-2', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', audience: ['ana'], predecessor: 'hero' });
		assert.equal(back.status, 200, JSON.stringify(back));
		const returned = (await t.api.call(t.asAna(), 'GET', '/rooms/c12')).body.targets.find((x) => x.id === 'hero-2');
		assert.deepEqual(returned.sheet, SHEET, 'the same copy');
		assert.equal((await t.act('hero-2', 'test/use', { ref: { abilityId: 'ab-207', revision: 3, actionId: 'act-1' } })).status, 200, 'still usable');
		await t.close();
	});

	test('there is no command that removes one card from a copy: a copy changes only by the participation leaving', async () => {
		const t = await seated();
		const attempts = [
			['PATCH', '/targets/hero', { sheet: { ...SHEET, data: { cards: [] } } }],
			['PATCH', '/targets/hero', { remove: 'ab-207' }],
			['DELETE', '/targets/hero/cards/ab-207', {}],
			['DELETE', '/targets/hero/sheet', {}],
			['PUT', '/targets/hero', { seat: 'ana', incarnation: t.ana.incarnation, sheet: { ...SHEET, data: { cards: [] } } }]
		];
		for (const [method, path, body] of attempts) {
			const r = await t.table.send(method, path, body);
			assert.notEqual(r.status, 200, `${method} ${path}`);
		}
		assert.deepEqual((await t.view()).targets[0].sheet, SHEET);
		await t.close();
	});

	test('a return in the same sitting after a Pause names its predecessor, with the original copy and last values at revision 1', async () => {
		const t = await seated();
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } })).status, 200);
		assert.equal((await t.table.send('POST', '/targets/hero/values', { expect: 2, set: { hp: 5 } }, t.asAna())).status, 200);
		await t.table.send('DELETE', '/targets/hero');
		await t.pause();
		await t.resume();
		const next = await t.put('hero-2', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero' });
		assert.equal(next.status, 200, JSON.stringify(next));
		const view = (await t.view()).targets.find((x) => x.id === 'hero-2');
		assert.deepEqual([view.sheet, view.basics, view.values, view.rev, view.predecessor], [SHEET, { name: 'Rook', portrait: 'file:rook-small' }, { hp: 5, ap: 2468023, credits: 1 }, 1, 'hero']);
		await t.pause();
		const put = (await t.read()).ops.find((o) => o.target === 'hero-2');
		assert.deepEqual([put.type, put.data.predecessor, put.data.rev, put.data.result], ['target.put', 'hero', 1, { hp: 5, ap: 2468023, credits: 1 }]);
		await t.close();
	});

	test('a predecessor already followed, of another person or still present is refused, and a return carrying values or a copy is refused', async () => {
		const t = await seated();
		const as = (id, extra) => t.put(id, { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero', ...extra });
		assert.equal((await as('r0')).status, 409, 'still present');
		await t.table.send('DELETE', '/targets/hero');
		assert.equal((await as('r1', { person: 'p-bo', seat: 'bo', incarnation: t.bo.incarnation })).status, 409, 'another person');
		assert.equal((await as('r2', { values: { hp: 99 } })).status, 400, 'a return carrying values');
		assert.equal((await as('r3', { sheet: SHEET })).status, 400, 'a return carrying a copy');
		assert.equal((await as('r4', { basics: { name: 'Else' } })).status, 400);
		assert.equal((await as('ok')).status, 200);
		assert.equal((await as('twice')).status, 409, 'already followed');
		assert.deepEqual((await t.view()).targets.map((x) => x.id).sort(), ['hero', 'ok']);
		await t.close();
	});
});

describe('a byte limit counts bytes', () => {
	test('a sheet and an item are measured in UTF-8 bytes: three-byte letters under the character count are still refused over the bytes', async () => {
		const t = await world();
		// 40 000 three-byte letters: about 40 000 characters of JSON and 120 000 bytes, over the 100 000 bytes a sheet may have.
		const sheet = (text) => ({ ...SHEET, data: { ...SHEET.data, note: text } });
		assert.equal((await t.register('hero', { sheet: sheet('あ'.repeat(40000)) })).status, 400);
		assert.equal((await t.register('hero', { sheet: sheet('あ'.repeat(30000)) })).status, 200);
		// An item's data is at most 10 000 bytes: 4 000 three-byte letters are 12 000.
		assert.notEqual((await t.table.send('PUT', '/items/n1', { type: 'note', audience: 'host', data: { t: 'あ'.repeat(4000) } })).status, 200);
		assert.equal((await t.table.send('PUT', '/items/n1', { type: 'note', audience: 'host', data: { t: 'あ'.repeat(3000) } })).status, 200);
		await t.close();
	});
});
