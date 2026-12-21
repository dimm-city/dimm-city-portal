import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, getRaw, opId } from './recordFixtures.js';
import { settle } from '../fixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { startApi } from '../apiFixtures.js';
import { testRuleSet } from '../testRuleSet.js';

const MARKS = ['MK_COPY_TEXT', '1357913', '2468024', 'ab-207', '"rook"'];
const file = (t, key, id) => getRaw(t.api, key, `/rooms/c12/files/${id}`);
const bytes = (socket) => socket.raw.join('\n');
const share = (t, audience, expect, op = opId()) => t.table.send('PATCH', '/targets/hero', { op, audience, expect });

/** ana's `hero`, private to ana (and the host), with bo seated and watching. */
async function privateHero(options = {}) {
	const t = await world(options);
	const registered = await t.register('hero', { values: { hp: 1357913, ap: 2468024, credits: 1 }, audience: ['ana'] });
	assert.deepEqual(registered.body, { ok: true, target: 'hero', rev: 1, audienceVersion: 1 }, 'registration answers audience version 1');
	t.bo.socket = await t.sit('bo', t.bo.incarnation, 'p-bo');
	return t;
}

/** What bo has received and may read: nothing of the copy, its totals or its files. */
async function boSeesNothing(t, why) {
	await settle(100);
	for (const mark of MARKS) assert.ok(!bytes(t.bo.socket).includes(mark), `${why}: bo must not see ${mark}`);
	assert.equal((await file(t, t.asBo(), 'rook')).status, 404, `${why}: the copy’s file`);
}

describe('fixture "a delayed share never undoes a later unshare": a participation’s audience version', () => {
	test('the enable held back, the disable first: the disable is accepted though already private, and the late enable is refused and reveals nothing', async () => {
		const t = await privateHero();
		const enable = { op: opId(), audience: 'everyone', expect: 1 }; // made against version 1, held back
		const disable = await share(t, ['ana'], 1);
		assert.deepEqual(disable.body, { ok: true, target: 'hero', audienceVersion: 2 }, 'accepted and counted, the audience unchanged');
		const late = await share(t, enable.audience, enable.expect, enable.op);
		assert.equal(late.status, 409);
		assert.equal(late.body.audienceVersion, 2, 'the refusal carries the current version');
		for (const mark of MARKS) assert.ok(!JSON.stringify(late.body).includes(mark), `the refusal holds no ${mark}`);
		await boSeesNothing(t, 'after the late enable');
		const view = (await t.view()).targets[0];
		assert.deepEqual([view.audience, view.audienceVersion, view.rev], [['ana'], 2, 1], 'private, version 2, values untouched');
		await t.pause();
		const lines = (await t.read()).ops.filter((o) => o.type === 'target.audience');
		assert.deepEqual(lines.map((o) => o.data), [{ audience: ['ana'], audienceVersion: 2 }], 'the record holds the disable alone');
		await t.close();
	});

	test('the mirror: the enable first; the disable made against version 1 is refused with version 2, and sent again against 2 under a new id it is accepted', async () => {
		const t = await privateHero();
		assert.deepEqual((await share(t, 'everyone', 1)).body, { ok: true, target: 'hero', audienceVersion: 2 });
		const stale = await share(t, ['ana'], 1);
		assert.deepEqual([stale.status, stale.body.audienceVersion], [409, 2]);
		assert.equal((await file(t, t.asBo(), 'rook')).status, 200, 'still shared after the refusal');
		const again = await share(t, ['ana'], stale.body.audienceVersion);
		assert.deepEqual(again.body, { ok: true, target: 'hero', audienceVersion: 3 });
		assert.equal((await file(t, t.asBo(), 'rook')).status, 404, 'unshared');
		await t.close();
	});

	test('an identical retry of an accepted change answers it again and is not applied again, also after a restart and a later change', async () => {
		const dir = await tmpDir();
		const t = await privateHero({ dir });
		const enable = { op: opId(), audience: 'everyone', expect: 1 };
		const first = await share(t, enable.audience, enable.expect, enable.op);
		assert.equal((await share(t, ['ana'], 2)).status, 200);
		await t.restart();
		t.bo.socket = await t.sit('bo', t.bo.incarnation, 'p-bo');
		assert.deepEqual(await share(t, enable.audience, enable.expect, enable.op), first, 'the first answer');
		assert.equal((await share(t, 'everyone', 2, enable.op)).status, 409, 'its id with another expect is other content');
		await boSeesNothing(t, 'after the retry');
		assert.equal((await t.view()).targets[0].audienceVersion, 3, 'survives the restart, not moved by the retry');
		await t.close();
		await removeTmpDirs();
	});

	test('a change names its version: none, or not a whole number, is 400; only the PATCH changes an audience, a PUT of a registered id carrying one is refused', async () => {
		const t = await privateHero();
		for (const expect of [undefined, '1', 1.5, null]) assert.equal((await t.table.send('PATCH', '/targets/hero', { audience: 'everyone', expect })).status, 400, String(expect));
		const put = await t.put('hero', { seat: 'ana', incarnation: t.ana.incarnation, audience: 'everyone' });
		assert.equal(put.status, 409, 'seeded once');
		const moved = await t.put('hero', { seat: 'ana', incarnation: t.ana.incarnation });
		assert.deepEqual(moved.body, { ok: true, target: 'hero', rev: 1, audienceVersion: 1 }, 'a put that moves nothing changes nothing');
		await boSeesNothing(t, 'after the puts');
		await t.close();
	});

	test('a move to the seat’s new incarnation takes the owner’s place in the audience along and counts as a change; a change made before it is refused', async () => {
		const t = await privateHero();
		await t.table.send('DELETE', '/seats/ana');
		const ana = await t.table.seat('ana');
		const moved = await t.put('hero', { seat: 'ana', incarnation: ana.incarnation, person: 'p-ana' });
		assert.deepEqual(moved.body, { ok: true, target: 'hero', rev: 1, audienceVersion: 2 });
		assert.equal((await share(t, 'everyone', 1)).status, 409, 'made against the audience before the move');
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } }, t.bearer('ana', ana.incarnation, 'p-ana'))).status, 200, 'the new holder reads and acts');
		await boSeesNothing(t, 'after the move');
		await t.close();
	});

	test('separate from rev, kept through Pause, Resume, export and import; a return starts at 1; the site reads it, a player does not', async () => {
		const t = await privateHero();
		assert.equal((await t.act('hero', 'test/spend', { input: { ap: 1 } })).status, 200);
		assert.equal((await share(t, ['ana'], 1)).status, 200);
		let view = (await t.view()).targets[0];
		assert.deepEqual([view.rev, view.audienceVersion], [2, 2], 'a value change leaves the audience version, an audience change the rev');
		const asAna = await t.api.call(t.asAna(), 'GET', '/rooms/c12');
		assert.deepEqual([asAna.status, asAna.body.targets[0].rev, asAna.body.targets[0].audienceVersion], [200, 2, undefined], 'the owner reads its totals, not the audience version');
		await t.pause();
		await t.resume();
		assert.equal((await t.view()).targets[0].audienceVersion, 2, 'kept through a Pause and a Resume');
		await t.pause();
		const doc = JSON.parse((await t.exported()).text);
		assert.equal(doc.targets[0].audienceVersion, 2, 'in the export');
		const other = await startApi({ ruleSets: [testRuleSet] });
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', doc)).status, 200);
		assert.equal((await other.call(other.operator, 'GET', '/rooms/x1')).body.targets[0].audienceVersion, 2, 'and after an import');
		const without = { ...doc, targets: doc.targets.map(({ audienceVersion: _v, ...rest }) => rest) };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x2/export', without)).status, 400, 'an export without it');
		await other.close();
		await t.resume();
		assert.equal((await t.table.send('DELETE', '/targets/hero')).status, 200);
		const back = await t.put('back', { seat: 'ana', incarnation: t.ana.incarnation, person: 'p-ana', predecessor: 'hero' });
		assert.equal(back.body.audienceVersion, 1, 'a return starts at 1');
		view = (await t.view()).targets.find((x) => x.id === 'back');
		assert.equal(view.audienceVersion, 1);
		await t.close();
	});
});

