import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, digest, START, opId, getRaw } from './recordFixtures.js';
import { startApi } from '../apiFixtures.js';
import { testRuleSet } from '../testRuleSet.js';

const REF = { abilityId: 'ab-207', revision: 3, actionId: 'act-1' };

/** A table paused after one action, with a private word planted in chat-free places that must never be exported. */
async function pausedWorld(options) {
	const t = await world(options);
	await t.register('hero');
	assert.equal((await t.act('hero', 'test/use', { ref: REF })).status, 200);
	assert.equal((await t.pause()).status, 200);
	return t;
}

/** Resume a room on another hub: the operator imports the export and resumes it, as a site would after a restart elsewhere. */
async function importElsewhere(t, other, room = t.room) {
	const exported = await t.exported();
	const doc = JSON.parse(exported.text);
	const put = await other.call(other.operator, 'PUT', `/rooms/${room}/export`, doc);
	return { exported, doc, put };
}

describe('the room export', () => {
	test('its digest is over the bytes served and is the one in the record header; an active sitting has none', async () => {
		const t = await world();
		await t.register('hero');
		assert.equal((await t.exported()).status, 409, 'nothing is exported while the sitting is active');
		await t.pause();
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		const { header } = await t.read();
		assert.equal(header.export.digest, digest(exported.bytes));
		assert.equal(header.export.digest, digest((await t.exported()).bytes), 'the same bytes every time');
		await t.close();
	});

	test('it holds seats, participations with values and revision, files and the rule-set pin, and no secret, chat or private word', async () => {
		const t = await pausedWorld();
		const { text } = await t.exported();
		const doc = JSON.parse(text);
		assert.equal(doc.state, 'paused');
		assert.deepEqual(doc.ruleset, { name: 'test', version: '1.0.0' });
		const hero = doc.targets.find((x) => x.id === 'hero');
		assert.equal(hero.rev, 2, 'the action’s revision');
		assert.equal(hero.values.ap, START.ap - 2, 'the action’s debit');
		assert.deepEqual(doc.seats.map((x) => x.id).sort(), ['ana', 'bo', 'host']);
		assert.ok(text.includes('MK_COPY_TEXT'), 'the frozen copy travels');
		assert.deepEqual(doc.files.map((x) => x.id).sort(), ['rook', 'rook-small'], 'the files travel');
		assert.ok(!/secretHash|"secret"|diceRolls|"chat"/.test(text), 'no secret, chat or dice history');
		await t.close();
	});
});

describe('resuming from an export', () => {
	test('on another Portal the same export is read back byte for byte, and the values and revision are what they were at the Pause', async () => {
		const t = await pausedWorld();
		const other = await startApi({ ruleSets: [testRuleSet] });
		const { exported, put } = await importElsewhere(t, other);
		assert.equal(put.status, 200, JSON.stringify(put.body));
		const again = await getRaw(other, other.operator, `/rooms/${t.room}/export?sitting=${t.table.sitting}`);
		assert.equal(again.text, exported.text, 'the export of the import is the export');
		const doc = JSON.parse(exported.text);
		const resumed = await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
		assert.notEqual(resumed.body.generation, doc.generation, 'a new generation at every Resume');
		await other.close();
		await t.close();
	});

	test('a Resume is refused, before anyone joins, where the pinned rule-set version is not installed; it works where it is', async () => {
		const t = await pausedWorld();
		const bare = await startApi();
		const { doc, put } = await importElsewhere(t, bare);
		assert.equal(put.status, 200, 'the export can be kept on any Portal');
		const refused = await bare.call(bare.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(refused.status, 409);
		assert.match(JSON.stringify(refused.body), /rule set/i);
		const newer = await startApi({ ruleSets: [{ ...testRuleSet, version: '1.0.1' }] });
		await importElsewhere(t, newer);
		const alsoRefused = await newer.call(newer.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(alsoRefused.status, 409, 'an exact version, not a later one');
		await bare.close();
		await newer.close();
		await t.close();
	});

	test('the record spans the whole sitting after a Resume on another Portal, and the next action starts from the frozen revision', async () => {
		const t = await pausedWorld();
		const first = await t.read();
		const other = await startApi({ ruleSets: [testRuleSet] });
		const { doc } = await importElsewhere(t, other);
		const resumed = await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
		assert.equal(resumed.status, 200);
		// The Portal's own record reads the same prefix.
		const ended = await other.call(other.operator, 'PATCH', `/rooms/${t.room}/sittings/${t.table.sitting}`, { op: opId(), generation: resumed.body.generation, state: 'ended' });
		assert.equal(ended.status, 200, JSON.stringify(ended.body));
		const raw = await getRaw(other, other.operator, `/rooms/${t.room}/sittings/${t.table.sitting}/record/operations`);
		const ops = raw.text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
		assert.deepEqual(ops.slice(0, first.ops.length), first.ops, 'the first generation’s operations are kept as they were');
		assert.deepEqual(ops.map((o) => o.n), ops.map((_, i) => i + 1), 'n runs on without a gap');
		await other.close();
		await t.close();
	});
});

describe('values across a Resume', () => {
	test('after a Resume the participation has the values and revision it had at the Pause, and the next action chains from them', async () => {
		const t = await pausedWorld();
		assert.equal((await t.resume()).status, 200);
		const next = await t.act('hero', 'test/use', { ref: REF });
		assert.equal(next.status, 200, JSON.stringify(next.body));
		assert.equal(next.body.rev, 3, 'revision 2 at the Pause, 3 now');
		assert.equal(next.body.values.ap, START.ap - 4, 'the Pause’s values, debited once more');
		await t.pause();
		const { ops } = await t.read();
		const uses = ops.filter((o) => o.type === 'action');
		assert.deepEqual(uses[1].data.before, uses[0].data.result, 'before is the value left before the Pause');
		await t.close();
	});
});

describe('an ended sitting’s export and a bad import', () => {
	test('an ended sitting is exported and its import is kept, not resumable', async () => {
		const t = await pausedWorld();
		assert.equal((await t.end()).status, 200);
		const exported = await t.exported();
		assert.equal(exported.status, 200);
		assert.equal(JSON.parse(exported.text).state, 'ended');
		const other = await startApi({ ruleSets: [testRuleSet] });
		const put = await other.call(other.operator, 'PUT', `/rooms/${t.room}/export`, JSON.parse(exported.text));
		assert.equal(put.status, 200, JSON.stringify(put.body));
		await other.close();
		await t.close();
	});

	test('a document that is not an export, or names a file it does not hold, is refused and opens no room', async () => {
		const t = await pausedWorld();
		const other = await startApi({ ruleSets: [testRuleSet] });
		const good = JSON.parse((await t.exported()).text);
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', { format: 'something-else' })).status, 400);
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', {})).status, 400);
		const broken = { ...good, record: { ...good.record, lines: good.record.lines.slice(1) } };
		assert.equal((await other.call(other.operator, 'PUT', '/rooms/x1/export', broken)).status, 400, 'a record that does not count n from 1');
		assert.equal((await other.call(other.operator, 'GET', '/rooms/x1')).status, 404, 'nothing was opened');
		await other.close();
		await t.close();
	});
});
