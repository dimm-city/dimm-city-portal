// The characters of a table opened in the browser: its people write them, a player their own and the host anyone’s, and what happens to
// one is said in the chat to those who may read its sheet.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { newSite, opId as anyId, openTable, sitWith, startApi, ticketFor } from '../apiFixtures.js';
import { caughtUp, createSession, emitAck, fenceOf, joinSession, received, removeSeat } from '../fixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

after(removeTmpDirs);
let ops = 0;
/** Send a command as the page does. */
const send = (socket, event, fields) => emitAck(socket, event, { op: `op-${++ops}`, ...fenceOf(socket), ...fields });
/** The character as a seat was last sent it. */
const seen = (socket, id = 'vex') => received(socket, 'targetChanged').map(([t]) => t).findLast((t) => t.id === id);
/** What the hub put in the chat of a seat, each with how many it was for when it was not for all. */
const notes = (socket) => received(socket, 'chatMessage').map(([m]) => m).filter((m) => m.note).map((m) => `${m.playerName} ${m.text.replaceAll('\u00a0', ' ')}${m.to ? ` (${m.to.length})` : ''}`);

/** A browser's table that plays Dimm City, with a host and two players. */
async function table(ctx, options = {}, ruleSet = dimmCity) {
	const api = await startApi({ ruleSets: [ruleSet], ...options });
	ctx.after(() => api.close());
	const [host, ari, bo] = [await api.connect(), await api.connect(), await api.connect()];
	const created = await createSession(host, 'Friday Game', 'Dana', ruleSet.name);
	const mine = await joinSession(ari, created.sessionId, 'Ari');
	await joinSession(bo, created.sessionId, 'Bo');
	return { api, host, ari, bo, created, mine };
}
const quiet = (...sockets) => Promise.all(sockets.map(caughtUp));

test('a player writes their own character and the host one for a player; its sheet is for those two, its name for all', async (ctx) => {
	const { host, ari, bo, mine } = await table(ctx);
	const vex = await send(ari, 'targetPut', { target: 'vex', basics: { name: ' Vex ' }, values: { hp: 9, ap: 4 } });
	assert.deepEqual(vex, { ok: true, target: 'vex', rev: 1, audienceVersion: 1 });
	await quiet(host, ari, bo);
	assert.deepEqual([seen(ari).mine, seen(ari).basics, seen(ari).values], [true, { name: 'Vex' }, { hp: 9, ap: 4, dreamCredits: 0 }]);
	assert.deepEqual([seen(host).seat, seen(host).values.hp], [mine.player.id, 9]);
	assert.deepEqual(seen(bo), { id: 'vex', basics: { name: 'Vex' } });

	// A player's is theirs whatever seat they name, and never the host's
	assert.ok((await send(ari, 'targetPut', { target: 'two', seat: 'someone', basics: { name: 'Two' } })).ok);
	assert.equal(seen(ari, 'two').mine, true);
	assert.match((await send(host, 'targetPut', { target: 'x', basics: { name: 'X' } })).error, /Choose who plays/);
	assert.ok((await send(host, 'targetPut', { target: 'mo', seat: mine.player.id, basics: { name: 'Mo' }, values: { hp: 3 } })).ok);
	await quiet(ari);
	assert.equal(seen(ari, 'mo').mine, true);

	for (const [fields, why] of [
		[{ basics: {} }, 'Enter a name.'],
		[{ basics: { name: 'x'.repeat(61) } }, 'Name: 60 characters at most.'],
		[{ basics: { name: 'X' }, values: { hp: 'lots' } }, 'A character’s values are numbers.']
	]) assert.equal((await send(ari, 'targetPut', { target: 'bad', ...fields })).error, why);

	// Renamed and taken away by its player or the host, nobody else
	assert.match((await send(bo, 'targetPut', { target: 'vex', basics: { name: 'Mine' } })).error, /Only its player or the host/);
	assert.match((await send(bo, 'targetDelete', { target: 'vex' })).error, /Only its player or the host/);
	assert.ok((await send(host, 'targetPut', { target: 'vex', basics: { name: 'Vexa' }, values: { hp: 1 } })).ok);
	await quiet(ari);
	assert.deepEqual([seen(ari).basics.name, seen(ari).values.hp], ['Vexa', 9], 'only the name');
	assert.ok((await send(ari, 'targetDelete', { target: 'mo' })).ok);
	await quiet(bo);
	assert.deepEqual(received(bo, 'targetRemoved').map(([t]) => t.id), ['mo']);
	assert.deepEqual(notes(bo), ['Ari added Vex.', 'Ari added Two.', 'Dana added Mo, played by Ari.', 'Dana renamed Vex to Vexa.', 'Ari took Mo off the table.']);
});

test('its player fills the sheet and the host sets its values; the chat says what happened to those who may read it', async (ctx) => {
	const { host, ari, bo } = await table(ctx);
	await send(ari, 'targetPut', { target: 'vex', basics: { name: 'Vex' }, values: { hp: 9, ap: 4 } });
	const act = (socket, action, input, ref) => send(socket, 'actionUse', { target: 'vex', action: `dimm-city/${action}`, input, ...(ref ? { ref } : {}) });
	assert.ok((await act(ari, 'write', { kind: 'ability', name: 'Veil', cost: { ap: 1 } })).ok);
	assert.ok((await act(host, 'write', { kind: 'gear', name: 'Rope' })).ok);
	await quiet(ari);
	const { abilityId, revision } = seen(ari).sheet.data.cards[0];
	assert.equal((await act(ari, 'use', {}, { abilityId, revision, actionId: 'use' })).values.ap, 3);
	assert.equal((await act(host, 'damage', { amount: 20 })).values.hp, 0, 'more than is left takes it to 0');
	assert.ok((await act(ari, 'remove', { kind: 'gear', ref: seen(ari).sheet.data.gear[0].id })).ok, 'its player takes a thing off too');
	await quiet(ari);
	const back = await send(host, 'valuesCorrect', { target: 'vex', expect: seen(host).rev, set: { hp: 5 } });
	assert.equal(back.values?.hp, 5, JSON.stringify(back));
	assert.match((await send(bo, 'valuesCorrect', { target: 'vex', expect: back.rev, set: { hp: 1 } })).error, /No such/);
	await quiet(host, ari, bo);
	const said = [
		'Ari added Vex.',
		'Ari Vex: Ability added: Veil. (2)',
		'Dana Vex: Gear added: Rope. (2)',
		'Ari Vex: Used Veil. AP 3 (was 4). (2)',
		'Dana Vex: Took 20 HP of damage and is down. HP 0 (was 9). (2)',
		'Ari Vex: Gear removed: Rope. (2)',
		'Dana Vex: HP 5 (was 0). (2)'
	];
	assert.deepEqual(notes(ari), ['Bo joined the table.', ...said]);
	assert.deepEqual(notes(host), ['Ari joined the table.', 'Bo joined the table.', ...said]);
	assert.deepEqual(notes(bo), [said[0]]);
	assert.deepEqual(received(ari, 'targetNotice').map(([n]) => n.text), ['Gear added: Rope.', 'Took 20 HP of damage and is down.']);
});

test('a character leaves with the player the host removes, and stays over a restart; the table goes on with the rule set’s newest version', async (ctx) => {
	const storage = await tmpDir();
	const first = await table(ctx, { storage: createFileStorage(storage) });
	await send(first.ari, 'targetPut', { target: 'vex', basics: { name: 'Vex' }, values: { hp: 9 } });
	await first.api.close();
	const newer = { ...dimmCity, version: '9.0.0' };
	const api = await startApi({ ruleSets: [newer], storage: createFileStorage(storage) });
	ctx.after(() => api.close());
	const again = await api.connect({ sessionId: first.created.sessionId, playerId: first.created.player.id, secret: first.created.secret });
	const [joined] = received(again, 'sessionJoined')[0] ?? [await new Promise((resolve) => again.once('sessionJoined', resolve))];
	assert.deepEqual([joined.ruleset.version, joined.targets.map((t) => t.basics.name)], ['9.0.0', ['Vex']]);
	assert.ok((await send(again, 'actionUse', { target: 'vex', action: 'dimm-city/damage', input: { amount: 1 } })).ok);
	await removeSeat(again, first.mine.player.id);
	await quiet(again);
	assert.deepEqual(received(again, 'targetRemoved').map(([t]) => t.id), ['vex']);
	assert.equal(notes(again).at(-1), 'Dana removed Ari from the table.');
});

test('at a table a site opened the characters stay the site’s: no seat writes one, or what only a browser’s table writes', async (ctx) => {
	const api = await startApi({ ruleSets: [dimmCity] });
	ctx.after(() => api.close());
	const t = { ...(await openTable(api, await newSite(api), 'c12', { settings: { ruleset: 'dimm-city' } })), connect: api.connect };
	const { body: seat } = await t.send('PUT', '/seats/ana', { op: anyId(), sitting: t.sitting, generation: t.generation, name: 'Ana' });
	await t.send('PUT', '/targets/hero', { op: anyId(), sitting: t.sitting, generation: t.generation, seat: 'ana', incarnation: seat.incarnation, basics: { name: 'Hero' }, values: { hp: 4 }, sheet: { type: 'x', revision: 1, files: [], data: {} } });
	const { socket: ana, joined } = await sitWith(t, ticketFor(t, 'ana', seat.incarnation, 'p-ana'));
	assert.deepEqual([joined.ruleset.who['dimm-city/write'], joined.ruleset.who['dimm-city/remove']], [[], ['host']]);
	assert.match((await send(ana, 'targetPut', { target: 'mine', basics: { name: 'Mine' } })).error, /come from the site/);
	assert.match((await send(ana, 'targetDelete', { target: 'hero' })).error, /come from the site/);
	assert.match((await send(ana, 'actionUse', { target: 'hero', action: 'dimm-city/write', input: { kind: 'gear', name: 'Rope' } })).error, /does not let this seat/);
	const { socket: host } = await sitWith(t, ticketFor(t, 'host', 1, 'p-host'));
	assert.match((await send(host, 'valuesCorrect', { target: 'hero', expect: 1, set: { hp: 9 } })).error, /Only the participation/);
});

test('a table with no rule set has no characters', async (ctx) => {
	const { api } = await table(ctx);
	const host = await api.connect();
	await createSession(host, 'Plain', 'Dana');
	assert.match((await send(host, 'targetPut', { target: 'vex', basics: { name: 'Vex' } })).error, /has no characters/);
});

test('a character written at the table is held to the bounds its rule set states, with a correction\u2019s sentence', async (ctx) => {
	const { ari } = await table(ctx);
	const put = (target, values) => send(ari, 'targetPut', { target, basics: { name: target }, values });
	for (const hp of [5000, 1000, -1, 0.5]) {
		const refused = await put('big', { hp });
		assert.deepEqual([refused.ok, refused.error], [false, 'HP takes a whole number from 0 to 999.'], `hp ${hp}`);
	}
	assert.equal(seen(ari, 'big'), undefined, 'nothing was written');
	assert.ok((await put('top', { hp: 999 })).ok);
	assert.ok((await put('zero', { hp: 0 })).ok);
	assert.equal((await put('dc', { dreamCredits: 1000000 })).error, 'Dream Credits takes a whole number from 0 to 999999.');
	const set = await send(ari, 'valuesCorrect', { target: 'top', expect: 1, set: { hp: 5000 } });
	assert.equal(set.error, 'HP takes a whole number from 0 to 999.', 'a correction is refused as before');
});

test('a rule set that states no bounds takes any number in a written character', async (ctx) => {
	const values = dimmCity.views.participation.values.map(({ min, max, ...rest }) => rest);
	const loose = { ...dimmCity, views: { ...dimmCity.views, participation: { ...dimmCity.views.participation, values } } };
	const { ari } = await table(ctx, {}, loose);
	assert.ok((await send(ari, 'targetPut', { target: 'big', basics: { name: 'Big' }, values: { hp: 5000.5 } })).ok);
});
