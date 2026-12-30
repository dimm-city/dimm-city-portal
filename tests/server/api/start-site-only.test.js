import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, opId, ticketFor, sitWith } from '../apiFixtures.js';
import { emitAck } from '../fixtures.js';
import { removeTmpDirs } from '../storeFixtures.js';
import { authorize } from '../../../src/lib/server/callers.js';

after(removeTmpDirs);

const SITE_STARTS = 'This table\u2019s sittings are started by the site that runs it.';
const SITE_RESUMES = 'This table\u2019s sittings are resumed by the site that runs it.';

/** The host's HTTP credential: an invite secret for the host seat, made by whoever may. */
async function hostCredential(api, room, key, fence = {}) {
	const made = await api.call(key, 'POST', `/rooms/${room}/seats/host/invite`, { op: opId(), ...fence });
	assert.equal(made.status, 200, JSON.stringify(made));
	return `Seat ${room}:host:${made.body.secret}`;
}

/** A site opens a table and (before any sitting) the host's credential exists; the site ends the first sitting so a Start is due. */
async function siteTableBetweenSittings() {
	const t = await startApi();
	const site = await newSite(t, 'Site A');
	const table = await openTable(t, site, 'c12');
	const host = await hostCredential(t, 'c12', site.key, table.fence);
	assert.equal((await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'ended' })).status, 200);
	return { ...t, site, table, host };
}

describe('only the site starts a sitting on a table it runs', () => {
	test('the host (by invite secret over HTTP) and the operator are refused 403; the site starts it', async () => {
		const t = await siteTableBetweenSittings();
		const asHost = await t.call(t.host, 'POST', '/rooms/c12/sittings', { op: opId() });
		assert.equal(asHost.status, 403);
		assert.equal(asHost.body.error, SITE_STARTS);
		const asOperator = await t.call(t.operator, 'POST', '/rooms/c12/sittings', { op: opId() });
		assert.equal(asOperator.status, 403);
		assert.equal(asOperator.body.error, SITE_STARTS);
		const asSite = await t.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() });
		assert.equal(asSite.status, 200, JSON.stringify(asSite));
		await t.close();
	});

	test('the same gate refuses a host seat and the operator, by function, and lets the site and a table no site owns through', () => {
		const host = { kind: 'seat', room: 'r', seat: 'host', incarnation: 1, host: true, person: null };
		const siteRoom = { id: 'r', owner: 's1' };
		assert.equal(authorize(host, 'sittings.start', { room: siteRoom })?.status, 403);
		assert.equal(authorize({ kind: 'operator' }, 'sittings.start', { room: siteRoom })?.error, SITE_STARTS);
		assert.equal(authorize({ kind: 'site', site: 's1' }, 'sittings.start', { room: siteRoom }), null);
		assert.equal(authorize(host, 'sittings.start', { room: { id: 'r', owner: null } }), null);
		assert.equal(authorize({ kind: 'operator' }, 'sittings.start', { room: { id: 'r', owner: null } }), null);
		// Pause and End stay with the host and the operator; Resume, like Start, is the site's.
		for (const state of ['paused', 'ended']) {
			assert.equal(authorize(host, 'sittings.change', { room: siteRoom, state }), null);
			assert.equal(authorize({ kind: 'operator' }, 'sittings.change', { room: siteRoom, state }), null);
		}
		assert.deepEqual(authorize(host, 'sittings.change', { room: siteRoom, state: 'active' }), { status: 403, error: SITE_RESUMES });
		assert.deepEqual(authorize({ kind: 'operator' }, 'sittings.change', { room: siteRoom, state: 'active' }), { status: 403, error: SITE_RESUMES });
		assert.equal(authorize({ kind: 'site', site: 's1' }, 'sittings.change', { room: siteRoom, state: 'active' }), null);
		assert.equal(authorize(host, 'sittings.change', { room: { id: 'r', owner: null }, state: 'active' }), null);
		assert.equal(authorize({ kind: 'operator' }, 'sittings.change', { room: { id: 'r', owner: null }, state: 'active' }), null);
	});

	test('on a site table the host and the operator pause and end a sitting, the site alone resumes it (HTTP)', async () => {
		const t = await siteTableBetweenSittings();
		const started = await t.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() });
		const path = `/rooms/c12/sittings/${started.body.sitting}`;
		const paused = await t.call(t.host, 'PATCH', path, { op: opId(), sitting: started.body.sitting, generation: started.body.generation, state: 'paused' });
		assert.equal(paused.status, 200, JSON.stringify(paused));
		const fence = { sitting: started.body.sitting, generation: paused.body.generation };
		for (const who of [t.host, t.operator]) {
			const refused = await t.call(who, 'PATCH', path, { op: opId(), ...fence, state: 'active' });
			assert.equal(refused.status, 403);
			assert.equal(refused.body.error, SITE_RESUMES);
		}
		const resumed = await t.call(t.site.key, 'PATCH', path, { op: opId(), ...fence, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed));
		const pausedAgain = await t.call(t.operator, 'PATCH', path, { op: opId(), sitting: started.body.sitting, generation: resumed.body.generation, state: 'paused' });
		assert.equal(pausedAgain.status, 200, JSON.stringify(pausedAgain));
		const ended = await t.call(t.host, 'PATCH', path, { op: opId(), sitting: started.body.sitting, generation: pausedAgain.body.generation, state: 'ended' });
		assert.equal(ended.status, 200, JSON.stringify(ended));
		await t.close();
	});

	test('a host seat\u2019s socket on a site table pauses, and its Resume is refused the same way', async () => {
		const t = await startApi();
		const site = await newSite(t, 'Site A');
		const table = await openTable(t, site, 'c12');
		const { socket, failed } = await sitWith(t, ticketFor(table, 'host', 1, 'p-host'));
		assert.equal(failed, false);
		assert.equal((await emitAck(socket, 'pauseSitting')).ok, true);
		const refused = await emitAck(socket, 'resumeSitting');
		assert.equal(refused.ok, false);
		assert.equal(refused.error, SITE_RESUMES);
		const view = await t.call(site.key, 'GET', '/rooms/c12');
		assert.equal(view.body.state, 'paused');
		await t.close();
	});

	test('a host still resumes a table no site runs (over HTTP; a browser\u2019s table by socket is in the session tests)', async () => {
		const t = await startApi();
		assert.equal((await t.call(t.operator, 'PUT', '/rooms/own', { name: 'Own' })).status, 200);
		const host = await hostCredential(t, 'own', t.operator);
		const started = await t.call(host, 'POST', '/rooms/own/sittings', { op: opId() });
		assert.equal(started.status, 200, JSON.stringify(started));
		const path = `/rooms/own/sittings/${started.body.sitting}`;
		const paused = await t.call(host, 'PATCH', path, { op: opId(), sitting: started.body.sitting, generation: started.body.generation, state: 'paused' });
		assert.equal(paused.status, 200, JSON.stringify(paused));
		const resumed = await t.call(host, 'PATCH', path, { op: opId(), sitting: started.body.sitting, generation: paused.body.generation, state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed));
		await t.close();
	});

	test('a table the operator opened is started by its host and by the operator', async () => {
		const t = await startApi();
		assert.equal((await t.call(t.operator, 'PUT', '/rooms/own', { name: 'Own' })).status, 200);
		const host = await hostCredential(t, 'own', t.operator);
		const first = await t.call(host, 'POST', '/rooms/own/sittings', { op: opId() });
		assert.equal(first.status, 200, JSON.stringify(first));
		assert.equal((await t.call(t.operator, 'PATCH', `/rooms/own/sittings/${first.body.sitting}`, { op: opId(), sitting: first.body.sitting, generation: first.body.generation, state: 'ended' })).status, 200);
		const second = await t.call(t.operator, 'POST', '/rooms/own/sittings', { op: opId() });
		assert.equal(second.status, 200, JSON.stringify(second));
		await t.close();
	});

	test('GET /rooms/{room} says managed for a site table', async () => {
		const t = await siteTableBetweenSittings();
		assert.equal((await t.call(t.host, 'GET', '/rooms/c12')).body.managed, true);
		assert.equal((await t.call(t.operator, 'GET', '/rooms/c12')).body.managed, true);
		assert.equal((await t.call(t.operator, 'PUT', '/rooms/own', { name: 'Own' })).status, 200);
		assert.equal((await t.call(t.operator, 'GET', '/rooms/own')).body.managed, false);
		// The API opened both, so both stay when their session ends
		for (const room of ['c12', 'own']) assert.equal((await t.call(t.operator, 'GET', `/rooms/${room}`)).body.kept, true);
		await t.close();
	});
});
