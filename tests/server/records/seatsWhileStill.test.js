import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { digest, getRaw, opId } from './recordFixtures.js';
import { removeTmpDirs, tmpDir } from '../storeFixtures.js';
import { newSite, openTable, startApi } from '../apiFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';

after(removeTmpDirs);

/** The operator's own table, the calls of its page, and what its frozen sitting is read as. */
async function operatorsTable(options) {
	let api = await startApi(options());
	const table = await openTable(api, { key: api.operator, id: null }, 'own');
	const t = {
		table,
		get api() {
			return api;
		},
		async restart() {
			await api.hub.flush();
			await api.close();
			table.api = api = await startApi(options());
		},
		async sitting(state) {
			const answer = await table.send('PATCH', `/sittings/${table.sitting}`, { state }, api.operator);
			assert.equal(answer.status, 200, JSON.stringify(answer.body));
			if (state === 'active') table.generation = answer.body.generation;
			return answer.body;
		},
		send: async (method, path, body) => {
			const answer = await table.send(method, path, body, api.operator);
			assert.equal(answer.status, 200, `${method} ${path}: ${JSON.stringify(answer.body)}`);
			return answer.body;
		},
		seats: async () => (await api.call(api.operator, 'GET', '/rooms/own')).body.seats.map((s) => s.name),
		/** The header, the operations and the export, which must name each other. */
		async frozen() {
			const at = `/rooms/own/sittings/${table.sitting}/record`;
			const { body: header } = await api.call(api.operator, 'GET', at);
			const { text } = await getRaw(api, api.operator, `${at}/operations`);
			const { text: room } = await getRaw(api, api.operator, `/rooms/own/export?sitting=${table.sitting}`);
			assert.equal(header.digest, digest(text), 'the digest is of the operations as served');
			assert.equal(header.count, text.split('\n').filter(Boolean).length);
			assert.equal(header.export.digest, digest(room), 'the export digest is of the export as served');
			assert.equal(header.finalSeq, JSON.parse(room).seq);
			return { header, ops: text.split('\n').filter(Boolean).map((l) => JSON.parse(l)), room: JSON.parse(room) };
		}
	};
	return t;
}

describe('who plays, while play stands still', () => {
	test('at a paused table no site runs seats are added, renamed, given a new link and taken away, and its record holds it', async (ctx) => {
		const dir = await tmpDir();
		const t = await operatorsTable(() => ({ storage: createFileStorage(dir) }));
		ctx.after(() => t.api.close());
		await t.send('PUT', '/seats/ana', { name: 'Ana' });
		const paused = await t.sitting('paused');
		await t.send('PUT', '/seats/bo', { name: 'Bo' });
		await t.send('PUT', '/seats/ana', { name: 'Anna' });
		assert.equal(typeof (await t.send('POST', '/seats/bo/invite')).secret, 'string');
		await t.send('DELETE', '/seats/ana');
		assert.deepEqual(await t.seats(), ['Host', 'Bo']);

		const { header, ops, room } = await t.frozen();
		assert.deepEqual([header.state, header.op, header.generation], ['paused', paused.op, t.table.generation], 'still the same Pause');
		assert.deepEqual(ops.map((o) => [o.type, o.data.seat]), [['seat.put', 'ana'], ['seat.put', 'bo'], ['seat.put', 'ana'], ['seat.delete', 'ana']]);
		assert.deepEqual(room.seats.map((s) => s.name), ['Host', 'Bo']);
		await t.restart();
		assert.deepEqual((await t.frozen()).header, header, 'the same after a restart');

		const elsewhere = await startApi();
		ctx.after(() => elsewhere.close());
		const imported = await elsewhere.call(elsewhere.operator, 'PUT', '/rooms/own/export', room);
		assert.equal(imported.status, 200, JSON.stringify(imported.body));

		await t.sitting('active');
		await t.send('PUT', '/seats/cy', { name: 'Cy' });
		await t.sitting('paused');
		await t.send('DELETE', '/seats/cy');
		await t.sitting('ended');
		const ended = await t.frozen();
		assert.deepEqual(ended.ops.slice(-2).map((o) => [o.type, o.data.seat]), [['seat.put', 'cy'], ['seat.delete', 'cy']]);
	});

	test('and before the first session and after one, whose record stays as it ended', async (ctx) => {
		const t = await operatorsTable(() => ({}));
		ctx.after(() => t.api.close());
		const { api, table } = t;
		assert.equal((await api.call(api.operator, 'PUT', '/rooms/new', { name: 'New' })).status, 200);
		assert.equal((await api.call(api.operator, 'PUT', '/rooms/new/seats/ana', { op: opId(), name: 'Ana' })).status, 200);
		assert.deepEqual((await api.call(api.operator, 'GET', '/rooms/new')).body.seats.map((s) => s.name), ['Host', 'Ana']);

		await t.send('PUT', '/seats/ana', { name: 'Ana' });
		await t.sitting('ended');
		const { header } = await t.frozen();
		await t.send('PUT', '/seats/bo', { name: 'Bo' });
		await t.send('DELETE', '/seats/ana');
		const after = await t.frozen();
		assert.deepEqual(after.room.seats.map((s) => s.name), ['Host', 'Bo']);
		assert.deepEqual([after.header.digest, after.header.count, after.header.finalSeq], [header.digest, header.count, header.finalSeq]);
		assert.equal((await api.call(api.operator, 'POST', `/rooms/own/sittings/${table.sitting}/ack`, { op: opId(), generation: header.generation, finalSeq: header.finalSeq, digest: header.digest })).status, 200);
		await t.send('PUT', '/seats/cy', { name: 'Cy' });
		assert.deepEqual(await t.seats(), ['Host', 'Bo', 'Cy']);
	});

	test('a site’s table takes none of it: its record is as the site was given it', async (ctx) => {
		const api = await startApi();
		ctx.after(() => api.close());
		const table = await openTable(api, await newSite(api));
		await table.seat('ana');
		await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' });
		for (const [method, path] of [['PUT', '/seats/bo'], ['DELETE', '/seats/ana'], ['POST', '/seats/ana/invite']]) {
			const answer = await table.send(method, path, { name: 'Bo' });
			assert.deepEqual([answer.status, answer.body.code], [409, 'sitting_paused'], `${method} ${path}`);
		}
	});
});
