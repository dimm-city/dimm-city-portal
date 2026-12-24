import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApi, newSite, openTable, opId, ticketFor, sitWith } from '../apiFixtures.js';
import { received, settle, emitAck } from '../fixtures.js';
import { removeTmpDirs, until, tmpDir } from '../storeFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { createSeatTicket } from '../../../src/lib/server/token.js';

after(removeTmpDirs);

async function world() {
	const api = await startApi();
	const site = await newSite(api, 'Site A');
	const table = await openTable(api, site, 'c12');
	const ana = await table.seat('ana');
	return { ...api, api, site, table, ana, inc: ana.incarnation ?? 1 };
}

describe('seat tickets', () => {
	test('what a ticket makes its seat remember is in the table\u2019s write queue: the next write to the table waits for it', async () => {
		const real = createFileStorage(await tmpDir());
		/** Each `saveMeta` as it starts and ends; the one the ticket makes can be held. */
		const events = [];
		const hold = { armed: false, release: /** @type {null|(() => void)} */ (null) };
		const storage = {
			...real,
			saveMeta: async (/** @type {string} */ id, /** @type {any} */ meta) => {
				const n = events.filter((e) => e[0] === 'start').length + 1;
				events.push(['start', n]);
				if (hold.armed) {
					hold.armed = false;
					await new Promise((r) => (hold.release = () => r(undefined)));
				}
				await real.saveMeta(id, meta);
				events.push(['end', n]);
			}
		};
		const api = await startApi({ storage });
		const site = await newSite(api, 'Site A');
		const table = await openTable(api, site, 'c12');
		const host = await table.seat('host');
		const ana = await table.seat('ana');
		const first = await sitWith(api, ticketFor(table, 'host', host.incarnation ?? 1, 'p-host'));
		assert.equal(first.failed, false);
		events.length = 0;
		hold.armed = true;
		const sitting = sitWith(api, ticketFor(table, 'ana', ana.incarnation ?? 1, 'p-ana'));
		await until(() => hold.release, 'the ticket\u2019s write has started');
		first.socket.emit('sendChat', { op: crypto.randomUUID(), text: 'hello' });
		await emitAck(first.socket, 'commandsSince', 0); // the chat has reached the hub and is queued (or written)
		hold.release?.();
		assert.equal((await sitting).failed, false);
		await until(() => received(first.socket, 'chatMessage').length === 1, 'the chat line');
		const overlapping = events.some((e, i) => e[0] === 'start' && events[i + 1]?.[0] === 'start');
		assert.equal(overlapping, false, 'one write at a time: ' + JSON.stringify(events));
		await api.close();
	});

	test('a ticket from the owning site takes its seat, under the name and person it carries', async () => {
		const t = await world();
		const { joined, failed } = await sitWith(t, ticketFor(t.table, 'ana', t.inc, 'person-ana', { name: 'Ana Q' }));
		assert.equal(failed, false);
		assert.equal(joined.player.id, 'ana');
		assert.equal(joined.player.name, 'Ana Q');
		await t.close();
	});

	test('a ticket for another room, or signed with another site’s key, or expired, or garbled, takes nothing', async () => {
		const t = await world();
		const other = await newSite(t.api, 'Site B');
		const bad = [
			ticketFor(t.table, 'ana', t.inc, 'p', { room: 'elsewhere' }),
			ticketFor(t.table, 'ana', t.inc, 'p', {}, other.key),
			createSeatTicket({ site: t.site.id, portal: t.site.portal, room: 'c12', sitting: t.table.sitting, generation: t.table.generation, seat: 'ana', incarnation: t.inc, person: 'p', name: 'p' }, t.site.key, { expiresInSeconds: 1 }),
			ticketFor(t.table, 'ana', t.inc, 'p', { portal: 'another-portal' }),
			ticketFor(t.table, 'nobody', 1, 'p'),
			'not.a.ticket'
		];
		await settle(2100); // the one-second ticket is now expired
		for (const ticket of bad) assert.equal((await sitWith(t, ticket)).failed, true);
		await t.close();
	});

	test('a ticket of the old generation is refused after Resume, a fresh one is taken', async () => {
		const t = await world();
		const old = ticketFor(t.table, 'ana', t.inc, 'p');
		assert.equal((await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'paused' })).status, 200);
		const resumed = await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'active' });
		assert.equal(resumed.status, 200, JSON.stringify(resumed));
		t.table.generation = resumed.body.generation;
		assert.equal((await sitWith(t, old)).failed, true);
		assert.equal((await sitWith(t, ticketFor(t.table, 'ana', t.inc, 'p'))).failed, false);
		await t.close();
	});

	test('a ticket of an earlier incarnation is refused once the seat was deleted and added again', async () => {
		const t = await world();
		const old = ticketFor(t.table, 'ana', t.inc, 'p');
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		const again = await t.table.seat('ana');
		assert.ok(again.incarnation > t.inc);
		assert.equal((await sitWith(t, old)).failed, true);
		assert.equal((await sitWith(t, ticketFor(t.table, 'ana', again.incarnation, 'q'))).failed, false);
		await t.close();
	});

	test('deleting a seat disconnects its connected socket at once', async () => {
		const t = await world();
		const { socket } = await sitWith(t, ticketFor(t.table, 'ana', t.inc, 'p'));
		assert.equal(socket.connected, true);
		assert.equal((await t.table.send('DELETE', '/seats/ana')).status, 200);
		await until(() => !socket.connected, 'the socket to be disconnected');
		assert.deepEqual(received(socket, 'seatRemoved').map(([d]) => d.reason), ['Your seat at this table was taken away.'], 'the site took it: the holder is told so');
		await t.close();
	});

	test('an End tells each seat let in by a ticket that the session has ended', async () => {
		const t = await world();
		const { socket } = await sitWith(t, ticketFor(t.table, 'ana', t.inc, 'p'));
		assert.equal(received(socket, 'sessionJoined')[0][0].apiTable, true, 'a table opened over the API (M29)');
		assert.equal((await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'ended' })).status, 200);
		await until(() => !socket.connected, 'the socket to be disconnected');
		assert.deepEqual(received(socket, 'ticketEnded').map(([d]) => d.reason), ['The session has ended.']);
		await t.close();
	});

	test('a revoked site’s tickets stop working', async () => {
		const t = await world();
		const ticket = ticketFor(t.table, 'ana', t.inc, 'p');
		assert.equal((await t.api.call(t.api.operator, 'DELETE', `/sites/${t.site.id}`)).status, 200);
		assert.equal((await sitWith(t, ticket)).failed, true);
		await t.close();
	});

	test('a ticket is also a bearer credential for the HTTP routes, for that seat only', async () => {
		const t = await world();
		const ticket = `Bearer ${ticketFor(t.table, 'ana', t.inc, 'p')}`;
		const got = await t.api.call(ticket, 'GET', '/rooms/c12');
		assert.equal(got.status, 200);
		assert.equal((await t.api.call(ticket, 'PUT', '/rooms/c12/items/x', { op: opId(), ...t.table.fence, type: 't', audience: 'everyone', data: 1 })).status, 403);
		assert.equal((await t.api.call(ticket, 'GET', '/rooms')).status, 403);
		await t.close();
	});
});
