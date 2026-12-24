import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { startApi, newSite, openTable, ticketFor, sitWith, opId, putFile } from '../apiFixtures.js';
import { startHub } from '../fixtures.js';
import { received, settle, emitAck } from '../fixtures.js';
import { removeTmpDirs, tmpDir, until } from '../storeFixtures.js';

after(removeTmpDirs);

const SHEET = { type: 'dimm-city', revision: 3, files: ['portrait-1'], data: { note: 'MK_SHEET' } };

/** A storage over a folder whose metadata writes can be held, or made to fail. */
function gated(dir) {
	const real = createFileStorage(dir);
	const gate = { held: null, release: () => {}, fail: false };
	return {
		gate,
		hold: () => (gate.held = new Promise((r) => (gate.release = () => ((gate.held = null), r())))),
		storage: {
			...real,
			saveMeta: async (id, meta) => {
				if (gate.held) await gate.held;
				if (gate.fail) throw new Error('disk full');
				return real.saveMeta(id, meta);
			}
		}
	};
}

/** A site's table with seats ana and bo, sockets for host, ana and bo by ticket, and `hero`, ana's participation. */
async function world(options = {}) {
	const api = await startApi(options);
	const site = await newSite(api, 'Site A');
	const table = await openTable(api, site, 'c12');
	await putFile(api, table, 'portrait-1');
	const ana = await table.seat('ana');
	const bo = await table.seat('bo');
	const t = { ...api, api, site, table, ana, bo };
	t.bearer = (seat, inc, person) => `Bearer ${ticketFor(table, seat, inc, person)}`;
	t.sit = async (seat, inc, person) => (await sitWith(t, ticketFor(table, seat, inc, person))).socket;
	t.register = (id = 'hero', body = {}) =>
		table.send('PUT', `/targets/${id}`, { seat: 'ana', incarnation: ana.incarnation, person: 'p-ana', basics: { name: 'Hero' }, values: { hp: 7777777, ap: 3 }, sheet: SHEET, ...body });
	return t;
}

const keyOf = (id) => createHash('sha256').update(id).digest('base64url').slice(0, 16);

describe('storage keys', () => {
	test('a room id chosen to equal the storage key of another site’s room reaches nothing of it', async () => {
		const dir = await tmpDir();
		const one = await startApi({ storage: createFileStorage(dir), emptySessionTtlMs: 10 });
		const a = await newSite(one, 'A');
		const b = await newSite(one, 'B');
		const table = await openTable(one, a, 'campaign-a');
		assert.equal((await table.send('PUT', '/items/secret', { type: 'note', audience: 'host', data: { t: 'MK_OF_A' } })).status, 200);
		await one.hub.flush();
		await settle(60); // unloaded: it is only in storage now
		const stranger = await one.connect();
		stranger.emit('joinSession', { sessionId: keyOf('campaign-a'), player: { name: 'X' } });
		await until(() => received(stranger, 'error').length, 'a refusal');
		const opened = await one.call(b.key, 'PUT', `/rooms/${keyOf('campaign-a')}`, { name: 'B’s own' });
		assert.equal(opened.status, 200, JSON.stringify(opened.body));
		assert.ok(!JSON.stringify(opened.body).includes('MK_OF_A'));
		await one.call(b.key, 'POST', `/rooms/${keyOf('campaign-a')}/sittings`, { op: opId() });
		await one.hub.flush();
		await one.close();

		const two = await startApi({ storage: createFileStorage(dir) });
		const kept = await two.call(a.key, 'GET', '/rooms/campaign-a');
		assert.equal(kept.status, 200);
		assert.equal(kept.body.name, 'A table');
		assert.ok(JSON.stringify(kept.body).includes('MK_OF_A'), 'A’s room is as it was');
		assert.equal((await two.call(b.key, 'GET', `/rooms/${keyOf('campaign-a')}`)).body.name, 'B’s own');
		await two.close();
	});
});

describe('who sees and who may correct', () => {
	test('a correction is authorised against the participation as it stands when its turn comes', async () => {
		const dir = await tmpDir();
		const g = gated(dir);
		const t = await world({ storage: g.storage });
		assert.equal((await t.register()).status, 200);
		const ana = t.bearer('ana', t.ana.incarnation, 'p-ana');
		g.hold();
		const narrowed = t.table.send('PATCH', '/targets/hero', { audience: 'host', expect: 1 });
		await settle(30);
		const correction = t.api.call(ana, 'POST', '/rooms/c12/targets/hero/values', { op: opId(), ...t.table.fence, expect: 99, set: { hp: 1 } });
		await settle(30);
		g.gate.release();
		assert.equal((await narrowed).status, 200);
		const answer = await correction;
		assert.equal(answer.status, 404, JSON.stringify(answer.body));
		assert.ok(!JSON.stringify(answer.body).includes('7777777'), 'a refusal tells nothing of the values');
		await t.close();
	});

	test('a replacement holder of the owner’s seat, another person, is not the owner: basics only, and no correction', async () => {
		const t = await world();
		assert.equal((await t.register()).status, 200);
		const other = await t.sit('ana', t.ana.incarnation, 'p-other');
		const owner = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await settle(50);
		assert.ok(owner.raw.join('').includes('7777777'), 'the owner sees the values');
		assert.ok(other.raw.join('').includes('Hero'), 'the other person sees the basics');
		for (const mark of ['7777777', 'MK_SHEET', 'portrait-1']) assert.ok(!other.raw.join('').includes(mark), mark);
		const bearer = t.bearer('ana', t.ana.incarnation, 'p-other');
		const got = await t.api.call(bearer, 'GET', '/rooms/c12');
		assert.ok(!JSON.stringify(got.body).includes('7777777'));
		const refused = await t.api.call(bearer, 'POST', '/rooms/c12/targets/hero/values', { op: opId(), ...t.table.fence, expect: 1, set: { hp: 1 } });
		assert.equal(refused.status, 404);
		await t.close();
	});

	test('nothing a player outside the audience reads over HTTP carries the copy, the values or the person', async () => {
		const t = await world();
		assert.equal((await t.register()).status, 200);
		const bo = t.bearer('bo', t.bo.incarnation, 'p-bo');
		const bodies = [
			await t.api.call(bo, 'GET', '/rooms/c12'),
			await t.api.call(bo, 'POST', '/rooms/c12/targets/hero/values', { op: opId(), ...t.table.fence, expect: 5, set: { hp: 1 } }),
			await t.api.call(bo, 'PATCH', '/rooms/c12/targets/hero', { op: opId(), ...t.table.fence, audience: 'everyone', expect: 1 }),
			await t.api.call(bo, 'PUT', '/rooms/c12/targets/hero', { op: opId(), ...t.table.fence, seat: 'bo', incarnation: 1 })
		];
		assert.ok(JSON.stringify(bodies[0].body).includes('Hero'));
		for (const { body } of bodies) for (const mark of ['7777777', 'MK_SHEET', 'portrait-1', 'p-ana']) assert.ok(!JSON.stringify(body).includes(mark), mark);
		await t.close();
	});
});

describe('tickets are checked at the door; what changes the door closes it', () => {
	test('Resume and a new Start disconnect the sockets that came in by ticket; a fresh ticket comes in', async () => {
		const t = await world();
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'paused' });
		await settle(30);
		assert.equal(ana.connected, true, 'Pause keeps the generation');
		const resumed = await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'active' });
		t.table.generation = resumed.body.generation;
		await until(() => !ana.connected, 'the old ticket’s socket to go');
		const again = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.equal(again.connected, true);
		await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'ended' });
		await until(() => !again.connected, 'the ended sitting’s socket to go');
		await t.close();
	});

	test('revoking a site disconnects the sockets its tickets let in', async () => {
		const t = await world();
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		assert.equal((await t.api.call(t.api.operator, 'DELETE', `/sites/${t.site.id}`)).status, 200);
		await until(() => !ana.connected, 'the socket to go');
		await t.close();
	});

	test('a ticket’s moderate claim must match the seat: the host seat moderates, a player seat does not', async () => {
		const t = await world();
		assert.equal((await sitWith(t, ticketFor(t.table, 'host', 1, 'p-h', { moderate: false }))).failed, true);
		assert.equal((await sitWith(t, ticketFor(t.table, 'ana', t.ana.incarnation, 'p-a', { moderate: true }))).failed, true);
		assert.equal((await t.api.call(`Bearer ${ticketFor(t.table, 'ana', t.ana.incarnation, 'p-a', { moderate: true })}`, 'GET', '/rooms/c12')).status, 401);
		assert.equal((await sitWith(t, ticketFor(t.table, 'host', 1, 'p-h'))).failed, false);
		await t.close();
	});
});

describe('a seat taken away and added again inherits nothing', () => {
	test('private talk to the old holder is not shown to the new one', async () => {
		const t = await world();
		const ana = await t.sit('ana', t.ana.incarnation, 'p-ana');
		await t.sit('bo', t.bo.incarnation, 'p-bo');
		ana.emit('sendChat', { op: crypto.randomUUID(), text: 'MK_WHISPER for bo', to: ['bo'] });
		ana.emit('requestDiceRoll', { expression: '1d6', to: ['bo'] });
		await until(() => received(ana, 'chatMessage').length && received(ana, 'diceRollResult').length, 'the private talk');
		assert.equal((await t.table.send('DELETE', '/seats/bo')).status, 200);
		const again = await t.table.seat('bo');
		const fresh = await t.sit('bo', again.incarnation, 'p-new');
		await settle(50);
		const joined = received(fresh, 'sessionJoined')[0][0];
		assert.deepEqual([joined.chat, joined.diceRolls.filter((r) => r.to)], [[], []]);
		assert.ok(!fresh.raw.join('').includes('MK_WHISPER'));
		await t.close();
	});
});

describe('items are the table’s material', () => {
	test('a new sitting keeps the items and drops the participations; a deleted item stays deleted', async () => {
		const t = await world();
		assert.equal((await t.table.send('PUT', '/items/scene', { type: 'scene', audience: 'host', data: { t: 'kept' } })).status, 200);
		assert.equal((await t.table.send('PUT', '/items/old', { type: 'note', audience: 'host', data: {} })).status, 200);
		assert.equal((await t.table.send('DELETE', '/items/old')).status, 200);
		assert.equal((await t.register()).status, 200);
		await t.table.send('PATCH', `/sittings/${t.table.sitting}`, { state: 'ended' });
		const started = await t.api.call(t.site.key, 'POST', '/rooms/c12/sittings', { op: opId() });
		Object.assign(t.table, { sitting: started.body.sitting, generation: started.body.generation });
		const view = (await t.api.call(t.site.key, 'GET', '/rooms/c12')).body;
		assert.deepEqual(view.items.map((i) => i.id), ['scene']);
		assert.deepEqual(view.targets, []);
		assert.equal((await t.table.send('PUT', '/items/old', { type: 'note', audience: 'host', data: {} })).status, 409);
		await t.close();
	});
});

describe('opening a table', () => {
	test('a table being opened is found by nobody until it is stored: a read or a repeat waits for it, and the repeat answers alike', async () => {
		const g = gated(await tmpDir());
		const api = await startApi({ storage: g.storage });
		const site = await newSite(api, 'A');
		g.hold();
		let first = null;
		api.call(site.key, 'PUT', '/rooms/fresh', { name: 'Fresh' }).then((a) => (first = a));
		await settle(60);
		assert.equal(first, null);
		let read = null;
		let second = null;
		api.call(site.key, 'GET', '/rooms/fresh').then((a) => (read = a));
		api.call(site.key, 'PUT', '/rooms/fresh', { name: 'Fresh' }).then((a) => (second = a));
		await settle(40);
		assert.deepEqual([read, second], [null, null], 'a read and a repeat wait for the open');
		assert.deepEqual((await api.call(site.key, 'GET', '/rooms')).body.rooms, [], 'not listed before it is stored');
		g.gate.release();
		await until(() => first && second && read, 'the answers');
		assert.deepEqual([first.status, second.status, read.status], [200, 200, 200]);
		assert.deepEqual(second.body, first.body);
		await api.close();
	});
});

describe('two sites open the same id at once', () => {
	test('one gets the table, the other is told no such table', async () => {
		const api = await startApi({ storage: createFileStorage(await tmpDir()) });
		const a = await newSite(api, 'A');
		const b = await newSite(api, 'B');
		const answers = await Promise.all([api.call(a.key, 'PUT', '/rooms/race', { name: 'A' }), api.call(b.key, 'PUT', '/rooms/race', { name: 'B' })]);
		assert.deepEqual(answers.map((r) => r.status).sort(), [200, 404]);
		const winner = answers[0].status === 200 ? a : b;
		assert.equal((await api.call(winner.key, 'GET', '/rooms/race')).body.name, answers[0].status === 200 ? 'A' : 'B');
		assert.deepEqual((await api.call(api.operator, 'GET', '/rooms')).body.rooms.length, 1);
		await api.close();
	});
});

describe('deleting a table', () => {
	test('a repeated DELETE answers as the first did; the id stays gone for everyone, the operator included', async () => {
		const t = await world();
		const first = await t.api.call(t.site.key, 'DELETE', '/rooms/c12');
		assert.equal(first.status, 200);
		assert.deepEqual(await t.api.call(t.site.key, 'DELETE', '/rooms/c12'), first);
		const other = await newSite(t.api, 'B');
		assert.equal((await t.api.call(other.key, 'DELETE', '/rooms/c12')).status, 404);
		for (const key of [t.site.key, other.key, t.api.operator]) assert.equal((await t.api.call(key, 'PUT', '/rooms/c12', {})).status, 410);
		await t.close();
	});
});

describe('the HTTP layer', () => {
	const request = (t, path, init) => t.hub.handler(new Request(`http://portal.test/api${path}`, init), { base: '/api' });

	test('a body is JSON: another content type is 415, a bad escape in the path is 400, a wrong method is 405 with Allow', async () => {
		const t = await world();
		const auth = { authorization: `Bearer ${t.site.key}` };
		const text = await request(t, '/rooms/c12', { method: 'PUT', headers: { ...auth, 'content-type': 'text/plain' }, body: '{"name":"x"}' });
		assert.equal(text.status, 415);
		const escape = await request(t, '/rooms/%E0%A4%A', { method: 'GET', headers: auth });
		assert.equal(escape.status, 400);
		const method = await request(t, '/rooms/c12', { method: 'POST', headers: auth });
		assert.equal(method.status, 405);
		assert.equal(method.headers.get('allow'), 'PUT, GET, PATCH, DELETE');
		for (const r of [text, escape, method]) assert.equal(r.headers.get('access-control-allow-origin'), null);
		await t.close();
	});

	test('a body with no length is read only up to the limit', async () => {
		const t = await world();
		let sent = 0;
		const endless = new ReadableStream({
			pull(controller) {
				sent += 65536;
				controller.enqueue(new Uint8Array(65536).fill(32));
			}
		});
		const answer = await Promise.race([
			request(t, '/rooms/c12', { method: 'PUT', headers: { authorization: `Bearer ${t.site.key}`, 'content-type': 'application/json' }, body: endless, duplex: 'half' }),
			settle(3000).then(() => null)
		]);
		assert.ok(answer, 'answered');
		assert.equal(answer.status, 413);
		assert.ok(sent < 4_000_000, `read ${sent} bytes`);
		await t.close();
	});

	test('a seat’s reads over HTTP are rate limited as its socket reads are', async () => {
		const t = await world({ limits: { reads: { burst: 2, perSecond: 0.01 } } });
		const bo = t.bearer('bo', t.bo.incarnation, 'p-bo');
		const statuses = [];
		for (let i = 0; i < 4; i++) statuses.push((await t.api.call(bo, 'GET', '/rooms/c12')).status);
		assert.deepEqual(statuses, [200, 200, 429, 429]);
		await t.close();
	});
});

describe('the key file', () => {
	test('one with no operator key is left as it is and the API stays off', async () => {
		const dir = await tmpDir();
		const kept = JSON.stringify({ portalId: 'p1', sites: [{ id: '0123456789abcdef', name: 'Site A' }], rooms: [['c12', { owner: '0123456789abcdef', name: 'T' }]] });
		await fs.writeFile(path.join(dir, 'admin.json'), kept);
		const t = await startHub({ storage: createFileStorage(dir) });
		await assert.rejects(t.hub.ready, /no operator key/);
		assert.equal(await fs.readFile(path.join(dir, 'admin.json'), 'utf8'), kept);
		await t.close();
	});


	test('is its owner’s only, also when a leftover temporary file was wider', async () => {
		const dir = await tmpDir();
		await fs.writeFile(path.join(dir, 'admin.json.tmp'), 'x', { mode: 0o644 });
		await fs.chmod(path.join(dir, 'admin.json.tmp'), 0o644);
		await createFileStorage(dir).saveAdmin({ operatorKey: 'dco_x' });
		assert.equal((await fs.stat(path.join(dir, 'admin.json'))).mode & 0o077, 0);
	});
});

describe('store before confirm: participations, corrections and items', () => {
	/** Each write: what to send for it, after `hero` (ana's, values hp 7777777) and item `note` (host only) exist. */
	const writes = {
		'values.correct': (t) => t.api.call(t.bearer('ana', t.ana.incarnation, 'p-ana'), 'POST', '/rooms/c12/targets/hero/values', { op: 'w1', ...t.table.fence, expect: 1, set: { hp: 5 } }),
		'targets.delete': (t) => t.api.call(t.site.key, 'DELETE', '/rooms/c12/targets/hero', { op: 'w1', ...t.table.fence }),
		'targets.audience': (t) => t.api.call(t.site.key, 'PATCH', '/rooms/c12/targets/hero', { op: 'w1', ...t.table.fence, audience: 'everyone', expect: 1 }),
		'items.put': (t) => t.api.call(t.site.key, 'PUT', '/rooms/c12/items/new', { op: 'w1', ...t.table.fence, type: 'note', audience: 'everyone', data: { t: 'MK_NEW' } }),
		'items.audience': (t) => t.api.call(t.site.key, 'PATCH', '/rooms/c12/items/note', { op: 'w1', ...t.table.fence, audience: 'everyone', version: 1 }),
		'items.update': (t) => t.api.call(t.site.key, 'PATCH', '/rooms/c12/items/note', { op: 'w1', ...t.table.fence, data: { t: 'MK_CHANGED' }, version: 1 }),
		'items.delete': (t) => t.api.call(t.site.key, 'DELETE', '/rooms/c12/items/note', { op: 'w1', ...t.table.fence })
	};

	async function ready(storage) {
		const t = await world({ storage });
		assert.equal((await t.register()).status, 200);
		assert.equal((await t.table.send('PUT', '/items/note', { type: 'note', audience: 'host', data: { t: 'MK_NOTE' } })).status, 200);
		t.watchers = { ana: await t.sit('ana', t.ana.incarnation, 'p-ana'), bo: await t.sit('bo', t.bo.incarnation, 'p-bo') };
		await settle(40);
		t.view = async () => JSON.stringify((await t.api.call(t.api.operator, 'GET', '/rooms/c12')).body);
		t.heard = () => JSON.stringify(Object.values(t.watchers).map((s) => s.raw.length));
		return t;
	}

	for (const [name, send] of Object.entries(writes)) {
		test(`${name}: held, nobody is answered or told and the table is as it was; failed, 503 and nothing changed; retried, taken once`, async () => {
			const g = gated(await tmpDir());
			const t = await ready(g.storage);
			const view = await t.view();
			const heard = t.heard();
			g.hold();
			let answer = null;
			send(t).then((a) => (answer = a));
			await settle(80);
			assert.equal(answer, null, 'not answered');
			assert.equal(t.heard(), heard, 'nobody told');
			g.gate.fail = true;
			g.gate.release();
			await until(() => answer, 'the answer');
			assert.equal(answer.status, 503, JSON.stringify(answer.body));
			assert.equal(await t.view(), view, 'nothing changed');
			assert.equal(t.heard(), heard, 'nobody told');
			g.gate.fail = false;
			const taken = await send(t);
			assert.equal(taken.status, 200, JSON.stringify(taken.body));
			assert.deepEqual(await send(t), taken, 'a repeat is the same answer');
			await t.close();
		});
	}
});

describe('the socket path is the same path', () => {
	test('a socket’s correction is refused for a seat outside the audience as over HTTP', async () => {
		const t = await world();
		assert.equal((await t.register()).status, 200);
		const bo = await t.sit('bo', t.bo.incarnation, 'p-bo');
		const answer = await emitAck(bo, 'valuesCorrect', { op: opId(), ...t.table.fence, target: 'hero', expect: 1, set: { hp: 1 } });
		assert.deepEqual(answer, { ok: false, error: 'No such participation.' });
		await t.close();
	});
});

describe('refused credentials from one address', () => {
	test('past the address’s share, a request that names a table with a credential that does not hold is refused before the table is looked at', async () => {
		let loads = 0;
		const real = createFileStorage(await tmpDir());
		const storage = { ...real, load: (...a) => (loads++, real.load(...a)) };
		const api = await startApi({ storage, limits: { joinSession: { burst: 2, perSecond: 0.01 } } });
		const site = await newSite(api);
		await openTable(api, site, 'c12');
		await api.hub.flush();
		const ask = (address, header) => api.hub.handler(new Request('http://portal.test/api/rooms/c12', { headers: { authorization: header } }), { base: '/api', address });
		const statuses = [];
		for (let i = 0; i < 4; i++) statuses.push((await ask('203.0.113.9', `Seat c12:host:wrong${i}`)).status);
		assert.deepEqual(statuses, [401, 401, 429, 429]);
		const counted = loads;
		assert.equal((await ask('203.0.113.9', 'Seat c12:host:wrong')).status, 429);
		assert.equal(loads, counted, 'a refused request loads nothing');
		assert.equal((await ask('198.51.100.7', 'Seat c12:host:wrong')).status, 401, 'another address has its own share');
		assert.equal((await ask('203.0.113.9', 'Bearer not-a-ticket')).status, 429, 'any other credential from there waits');
		assert.equal((await ask('203.0.113.9', `Bearer ${site.key}`)).status, 200, 'a site’s key loads nothing to check and does not wait');
		await api.close();
	});
});
