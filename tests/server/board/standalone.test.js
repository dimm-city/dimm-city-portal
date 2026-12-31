// A board edited on its own (`BoardEditor`): what it saves is a scene set aside as a room export holds one. The saved board is fed through
// the server's import, shown at a table and exported again, and it comes back as it was saved: owners (an element erased since is kept as
// not live), tokens and the seats' incarnations, fog, the picture it names and the scene's own id.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { filesNamedBy, HOST_SEAT, savedBoard } from '../../../src/lib/components/editor/savedBoard.js';
import { fileDigest } from '../../../src/lib/fileLimits.js';
import { readExport } from '../../../src/lib/server/roomExport.js';
import { sha256 } from '../../../src/lib/server/records.js';
import { caughtUp, emitAck, imageElem, PICTURE, received, strokeElem } from '../fixtures.js';
import { newSite, openTable, opId, getRaw, putFile, png, sitWith, startApi, ticketFor } from '../apiFixtures.js';
import { readLog } from '../storeFixtures.js';

/** A scene id as a site makes one. */
const EDITED = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const COVER = { op: 'cover' };
const bytesOf = (/** @type {import('node:buffer').Buffer} */ b) => ({ type: 'image/png', data: b.toString('base64') });

/** The board an author opened: a map, a player's token, a stroke, and a stroke erased long ago. */
const opened = (/** @type {number} */ ana) => ({
	elements: [imageElem('map', 100), imageElem('tok', 300), strokeElem('old')],
	owners: [['map', HOST_SEAT, true], ['tok', 'ana', true], ['old', HOST_SEAT, true], ['gone', HOST_SEAT, false]],
	tokens: { ana: 'tok' },
	seats: { ana },
	commands: [],
	fog: [COVER]
});

describe('what a board on its own saves', () => {
	test('the board it was opened on, less what was erased and more what was drawn: owners, tokens, fog', () => {
		const was = opened(3);
		const canvas = [imageElem('map', 100), imageElem('tok', 300), strokeElem('new')];
		const saved = savedBoard(was, canvas, [COVER, { op: 'uncover' }]);
		assert.deepEqual(saved.owners, [['map', HOST_SEAT, true], ['tok', 'ana', true], ['old', HOST_SEAT, false], ['gone', HOST_SEAT, false], ['new', HOST_SEAT, true]]);
		assert.deepEqual([saved.tokens, saved.seats, saved.commands, saved.fog.length], [{ ana: 'tok' }, { ana: 3 }, [], 2]);
		assert.equal(saved.elements, canvas);
		const without = savedBoard(was, [imageElem('map', 100)], []);
		assert.deepEqual([without.tokens, without.seats, without.owners.find(([id]) => id === 'tok')], [{}, {}, ['tok', 'ana', false]], 'a token erased in the editor leaves its seat with none');
		assert.deepEqual(savedBoard(null, [strokeElem('a')], []), { elements: [strokeElem('a')], owners: [['a', HOST_SEAT, true]], tokens: {}, seats: {}, commands: [], fog: [] });
	});

	test('the files it names are the pictures of its elements, once each', () => {
		assert.deepEqual(filesNamedBy([imageElem('a'), imageElem('b'), strokeElem('s'), { ...imageElem('c'), data: { src: 'data:image/png;base64,AA' } }]), [PICTURE]);
	});

	test('a file’s digest is written the same way on both sides', () => {
		const hex = createHash('sha256').update(png(1)).digest('hex');
		assert.equal(fileDigest(hex), sha256(png(1)));
	});

	test('a saved board imports as a scene set aside, keeps its id, is shown at a table as saved and exports as it was', async () => {
		const api = await startApi();
		const other = await startApi();
		try {
			const site = await newSite(api);
			const table = await openTable(api, site, 'e1');
			const ana = await table.seat('ana');
			const put = await putFile(api, table, PICTURE, png(1));
			assert.equal((await table.send('PATCH', `/sittings/${table.sitting}`, { state: 'paused' })).status, 200);
			const doc = JSON.parse((await getRaw(api, site.key, `/rooms/e1/export?sitting=${table.sitting}`)).bytes);
			const first = doc.scenes[0];
			const saved = savedBoard(opened(ana.incarnation), [imageElem('map', 100), imageElem('tok', 300), strokeElem('new')], [COVER]);
			const file = { id: PICTURE, ...bytesOf(png(1)), sha256: put.body.sha256 };
			const made = { ...doc, files: [file], scenes: [first, { id: EDITED, name: 'Edited', notes: '', board: saved }] };

			const read = readExport(JSON.parse(JSON.stringify(made)));
			assert.ok(!('error' in read), JSON.stringify(read));
			assert.equal(read.doc.scenes[1].id, EDITED, 'an import keeps the scene ids it is given');

			const there = await newSite(other);
			const sent = await other.hub.handler(new Request('http://portal.test/api/rooms/e2/export', { method: 'PUT', headers: { authorization: `Bearer ${there.key}`, 'content-type': 'application/json' }, body: JSON.stringify(made) }), { base: '/api' });
			assert.equal(sent.status, 200, JSON.stringify(await sent.clone().json()));
			const exported = (/** @type {string} */ room) => getRaw(other, there.key, `/rooms/${room}/export?sitting=${doc.sitting}`).then((r) => JSON.parse(r.bytes));
			const kept = (await exported('e2')).scenes.find((s) => s.id === EDITED);
			assert.deepEqual(kept.board, saved, 'exported as it was imported');

			const resumed = await other.call(there.key, 'PATCH', `/rooms/e2/sittings/${doc.sitting}`, { op: opId(), generation: doc.generation, state: 'active' });
			assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
			const asTable = { ...table, site: there, room: 'e2', generation: resumed.body.generation };
			const host = (await sitWith(other, ticketFor(asTable, 'host', 1, 'p-host'))).socket;
			const player = (await sitWith(other, ticketFor(asTable, 'ana', ana.incarnation, 'p-ana'))).socket;
			assert.equal((await emitAck(host, 'sceneShow', { id: EDITED })).ok, true);
			await caughtUp(player);
			const told = received(player, 'sceneChanged').at(-1)[0];
			assert.deepEqual([told.sceneId, told.fog, told.tokenComponentId], [EDITED, [COVER], 'tok'], 'the seat has its token, the board its fog');
			const { elements } = await readLog(host);
			assert.deepEqual(elements.map((e) => e.id).sort(), ['map', 'new', 'tok']);

			// Back to the first scene: the edited one is set aside again, as it was saved
			assert.equal((await emitAck(host, 'sceneShow', { id: first.id })).ok, true);
			assert.equal((await other.call(there.key, 'PATCH', `/rooms/e2/sittings/${doc.sitting}`, { op: opId(), generation: resumed.body.generation, state: 'paused' })).status, 200);
			const again = (await exported('e2')).scenes.find((s) => s.id === EDITED);
			assert.deepEqual(again.board, saved, 'shown and set aside again, the board is what was saved');
		} finally {
			await other.close();
			await api.close();
		}
	});
});
