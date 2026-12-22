import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { decideItem, MAX_ITEM_IDS } from '../../../src/lib/server/items.js';
import { startHub, createSession, joinSession, received, settle, emitAck, fenceOf } from '../fixtures.js';
import { removeTmpDirs, rejoin, tmpDir, until } from '../storeFixtures.js';

after(removeTmpDirs);

let counter = 0;
/** Send an item operation as the host's client does: a fresh operation id (or the one given), the sitting and generation the socket was told. */
const item = (socket, event, fields, op = `op-${++counter}`) => emitAck(socket, event, { op, ...fenceOf(socket), ...fields });
const put = (socket, id, audience, extra = {}, op) => item(socket, 'itemPut', { item: { id, type: `type-${id}`, audience, data: { title: id }, ...extra } }, op);
const show = (socket, id, audience, version, op) => item(socket, 'itemAudience', { id, audience, version }, op);
const hide = (socket, id, op) => item(socket, 'itemAudience', { id, audience: 'host', version: 0 }, op);
const update = (socket, id, version, data, op) => item(socket, 'itemUpdate', { id, version, data }, op);
const remove = (socket, id, op) => item(socket, 'itemDelete', { id }, op);

/** The ids of the items a socket's last join payload listed, then changed by the events after it. */
const itemIds = (socket) => {
	const ids = new Set();
	for (const { event, args } of socket.log) {
		if (event === 'sessionJoined' || event === 'sessionCreated') {
			ids.clear();
			for (const i of args[0].items) ids.add(i.id);
		}
		if (event === 'itemChanged') ids.add(args[0].id);
		if (event === 'itemRemoved') ids.delete(args[0].id);
	}
	return [...ids].sort();
};

/** A table with a host and two players, each with its own socket. */
async function table(options = {}) {
	const t = await startHub(options);
	const host = await t.connect();
	const created = await createSession(host);
	const ann = await t.connect();
	const annJoined = await joinSession(ann, created.sessionId, 'Ann');
	const bo = await t.connect();
	const boJoined = await joinSession(bo, created.sessionId, 'Bo');
	await settle();
	return { t, host, ann, bo, created, annJoined, boJoined, annId: annJoined.player.id, boId: boJoined.player.id };
}

describe('items: what the host may do', () => {
	test('a player cannot put, show, update or delete; the refusal says nothing of items', async () => {
		const { t, host, ann, annId } = await table();
		assert.equal((await put(host, 'a', [annId])).ok, true);
		for (const [event, fields] of [
			['itemPut', { item: { id: 'x', type: 't', audience: 'everyone', data: {} } }],
			['itemAudience', { id: 'a', audience: 'everyone', version: 1 }],
			['itemUpdate', { id: 'a', version: 1, data: 1 }],
			['itemDelete', { id: 'a' }]
		]) {
			const answer = await item(ann, event, fields);
			assert.deepEqual(answer, { ok: false, error: 'Only the host can change items.' });
		}
		await t.close();
	});

	test('a change names the sitting and generation: another sitting, an old generation or a pause changes nothing', async () => {
		const { t, host, annId } = await table();
		const fence = fenceOf(host);
		assert.equal((await item(host, 'itemPut', { item: { id: 'a', type: 't', audience: 'everyone', data: 1 }, sitting: 'other' })).ok, false);
		assert.equal((await item(host, 'itemPut', { item: { id: 'a', type: 't', audience: 'everyone', data: 1 }, generation: 'old' })).ok, false);
		assert.equal((await emitAck(host, 'itemPut', { op: 'no-fence', item: { id: 'a', type: 't', audience: 'everyone', data: 1 } })).ok, false);
		assert.equal((await emitAck(host, 'pauseSitting')).ok, true);
		assert.match((await put(host, 'a', 'everyone')).error, /paused/);
		const resumed = await emitAck(host, 'resumeSitting');
		assert.equal(resumed.ok, true);
		assert.equal(fenceOf(host).generation, resumed.generation);
		assert.notEqual(fence.generation, resumed.generation);
		const old = await emitAck(host, 'itemPut', { op: 'late', ...fence, item: { id: 'a', type: 't', audience: 'everyone', data: 1 } });
		assert.match(old.error, /generation/);
		assert.equal((await put(host, 'a', [annId])).ok, true, 'nothing of the refused ones was kept');
		await t.close();
	});

	test('a stale version is refused and changes nothing; the right one is applied', async () => {
		const { t, host, ann, annId } = await table();
		await put(host, 'a', 'everyone');
		assert.deepEqual(await update(host, 'a', 1, { title: 'two' }), { ok: true, id: 'a', version: 2 });
		const stale = await update(host, 'a', 1, { title: 'late' });
		assert.equal(stale.ok, false);
		assert.match(stale.error, /version/);
		assert.equal((await show(host, 'a', [annId], 1)).ok, false, 'a Show of an old version is stale too');
		await settle();
		assert.deepEqual(received(host, 'itemChanged').map(([i]) => [i.version, i.data.title]), [[1, 'a'], [2, 'two']]);
		assert.deepEqual(received(ann, 'itemChanged').map(([i]) => i.data.title), ['a', 'two']);
		await t.close();
	});

	test('an operation id used again for the same change gets the same answer and changes nothing twice; for another change it is refused', async () => {
		const { t, host, ann } = await table();
		const first = await put(host, 'a', 'everyone', {}, 'same');
		assert.deepEqual(first, { ok: true, id: 'a', version: 1 });
		assert.deepEqual(await put(host, 'a', 'everyone', {}, 'same'), first);
		const u = await update(host, 'a', 1, { n: 1 }, 'upd');
		assert.deepEqual(await update(host, 'a', 1, { n: 1 }, 'upd'), u, 'the repeat of an update is not stale');
		const other = await update(host, 'a', 1, { n: 2 }, 'upd');
		assert.equal(other.ok, false);
		assert.match(other.error, /different change/);
		await settle();
		assert.equal(received(ann, 'itemChanged').length, 2, 'told once for each change');
		assert.equal((await update(host, 'a', 2, { n: 3 })).version, 3, 'and the item is where the repeats left it');
		await t.close();
	});

	test("an item's allowed audiences limit what the host may give it, and hiding is always allowed", async () => {
		const { t, host, ann, bo, annId, boId } = await table();
		assert.equal((await put(host, 'a', 'everyone', { audiences: ['host', annId] })).ok, false, 'the first audience is checked too');
		assert.equal((await put(host, 'a', [annId], { audiences: [annId] })).ok, true);
		assert.equal((await show(host, 'a', 'everyone', 1)).ok, false);
		assert.equal((await show(host, 'a', [annId, boId], 1)).ok, false);
		assert.equal((await show(host, 'a', [annId], 1)).ok, true);
		assert.equal((await hide(host, 'a')).ok, true);
		await settle();
		assert.deepEqual(itemIds(ann), []);
		assert.deepEqual(itemIds(bo), []);
		await t.close();
	});

	test('widening gives the newly included seats the item; narrowing takes it back from those who lost it, by id alone', async () => {
		const { t, host, ann, bo, annId, boId } = await table();
		await put(host, 'a', [annId]);
		await settle();
		assert.deepEqual([itemIds(ann), itemIds(bo)], [['a'], []]);
		await show(host, 'a', [annId, boId], 1);
		await settle();
		assert.deepEqual(itemIds(bo), ['a']);
		await show(host, 'a', [boId], 2);
		await settle();
		assert.deepEqual([itemIds(ann), itemIds(bo)], [[], ['a']]);
		assert.deepEqual(received(ann, 'itemRemoved').at(-1), [{ id: 'a' }]);
		assert.equal(received(bo, 'itemRemoved').length, 0);
		await show(host, 'a', 'everyone', 3);
		await settle();
		assert.deepEqual(itemIds(ann), ['a']);
		await remove(host, 'a');
		await settle();
		assert.deepEqual([itemIds(ann), itemIds(bo)], [[], []]);
		await t.close();
	});

	test('a deleted item stays deleted: its id is not used again and nothing late brings it back', async () => {
		const { t, host, annId } = await table();
		await put(host, 'a', [annId]);
		await remove(host, 'a');
		for (const answer of [await show(host, 'a', 'everyone', 1), await update(host, 'a', 1, 1), await remove(host, 'a'), await put(host, 'a', 'everyone')]) {
			assert.equal(answer.ok, false);
		}
		await t.close();
	});

	test('the host sees every item, a player gets only the item and not who else sees it', async () => {
		const { t, host, ann, annId } = await table();
		await put(host, 'a', [annId], { audiences: [annId, 'everyone'] });
		await put(host, 'b', 'host');
		await settle();
		assert.deepEqual(itemIds(host), ['a', 'b']);
		assert.deepEqual(received(host, 'itemChanged')[0][0].audiences, [annId, 'everyone']);
		assert.deepEqual(received(ann, 'itemChanged')[0][0], { id: 'a', type: 'type-a', data: { title: 'a' } });
		await t.close();
	});
});

describe('items: a player learns nothing of what it is not shown', () => {
	test('no version reaches a player, and a change that leaves its view as it was sends it nothing', async () => {
		const { t, host, ann, bo, created, annId, boId } = await table();
		await put(host, 'a', 'everyone');
		await hide(host, 'a');
		// Changed twice while hidden: a version count would tell the players so when it is shown again.
		await update(host, 'a', 2, { title: 'x' });
		await update(host, 'a', 3, { title: 'y' });
		await show(host, 'a', 'everyone', 4);
		await put(host, 'b', [annId]);
		// Widened to Bo: Ann's view of it does not change, so Ann is told nothing (else she learns the audience changed).
		await show(host, 'b', [annId, boId], 1);
		await settle();
		const late = await t.connect();
		const joined = await joinSession(late, created.sessionId);
		for (const i of [...received(ann, 'itemChanged'), ...received(bo, 'itemChanged')].map(([i]) => i).concat(joined.items)) {
			assert.equal('version' in i, false, JSON.stringify(i));
		}
		assert.deepEqual(received(ann, 'itemChanged').map(([i]) => [i.id, i.data.title]), [['a', 'a'], ['a', 'y'], ['b', 'b']]);
		assert.deepEqual(received(bo, 'itemChanged').map(([i]) => [i.id, i.data.title]), [['a', 'a'], ['a', 'y'], ['b', 'b']]);
		assert.equal(received(host, 'itemChanged').length, 7, 'the host is told of every change');
		await t.close();
	});

	test('after 500 later operations of the sitting, an old operation replayed gets its first answer, brings nothing back and shows nothing', async () => {
		const { t, host, ann, annId } = await table();
		const firstPutG = await put(host, 'a', [annId], {}, 'old-put-a').then(() => put(host, 'g', [annId], {}, 'old-put-g'));
		const firstPutA = { ok: true };
		const firstDel = await remove(host, 'g', 'old-del-g');
		await hide(host, 'a', 'old-hide-a');
		await put(host, 'c', 'host');
		for (let v = 1; v <= 500; v++) assert.equal((await update(host, 'c', v, v)).ok, true);
		await settle();
		const told = received(ann, 'itemChanged').length + received(ann, 'itemRemoved').length;
		// Every operation of the sitting is remembered: a replay is answered as it was first and changes nothing.
		assert.deepEqual(await put(host, 'g', [annId], {}, 'old-put-g'), firstPutG, 'a deleted id stays deleted');
		assert.equal((await put(host, 'a', [annId], {}, 'old-put-a')).ok, firstPutA.ok, 'a live id is not put again');
		assert.equal((await show(host, 'a', [annId], 1)).ok, false, 'an old Show is stale');
		assert.deepEqual(await remove(host, 'g', 'old-del-g'), firstDel);
		await settle();
		assert.equal(received(ann, 'itemChanged').length + received(ann, 'itemRemoved').length, told);
		assert.deepEqual(itemIds(ann), []);
		await t.close();
	});
});

describe('items: the ids a table remembers', () => {
	test('at the cap a new id is refused and every deletion is still remembered: it fails closed', () => {
		const countNodes = () => 1;
		const session = { items: new Map(), itemsGone: new Set(Array.from({ length: MAX_ITEM_IDS - 1 }, (_, i) => `gone-${i}`)), players: new Map() };
		const live = { id: 'live', type: 't', audience: 'host', version: 1, data: null };
		session.items.set('live', live);
		const put = (id) => decideItem(session, 'put', { item: { id, type: 't', audience: 'host', data: null } }, countNodes);
		assert.match(/** @type {any} */ (put('new')).error, /as many items/);
		assert.match(/** @type {any} */ (put('gone-0')).error, /deleted/);
		assert.equal('error' in decideItem(session, 'delete', { id: 'live' }, countNodes), false, 'a delete is never refused for the cap');
	});
});

describe('the feeds: private talk takes no room from anyone else', () => {
	test('a seat gets the last messages and rolls it may see, as many as if there were no private ones', async () => {
		const { t, host, ann, created, annJoined, annId } = await table();
		for (let i = 1; i <= 100; i++) host.emit('sendChat', { op: crypto.randomUUID(), text: `p${i}` });
		for (let i = 1; i <= 5; i++) host.emit('sendChat', { op: crypto.randomUUID(), text: `s${i}`, to: [annId] });
		for (let i = 1; i <= 50; i++) host.emit('requestDiceRoll', { expression: '1d6' });
		for (let i = 1; i <= 3; i++) host.emit('requestDiceRoll', { expression: '1d8', to: [annId] });
		await until(() => received(ann, 'chatMessage').length === 105 && received(ann, 'diceRollResult').length === 53, 'the messages and rolls');
		const later = await t.connect();
		const joined = await joinSession(later, created.sessionId);
		assert.deepEqual(joined.chat.map((m) => m.id), Array.from({ length: 100 }, (_, i) => i + 1), 'the whole public window, no gap at its start');
		assert.equal(joined.diceRolls.length, 50);
		ann.disconnect();
		const back = (await rejoin(t, { ...annJoined, sessionId: created.sessionId })).joined;
		assert.equal(back.chat.length, 100);
		assert.deepEqual(back.chat.slice(-5).map((m) => m.text), ['s1', 's2', 's3', 's4', 's5']);
		assert.equal(back.diceRolls.length, 50);
		assert.deepEqual(back.diceRolls.slice(-3).map((r) => r.expression), ['1d8', '1d8', '1d8']);
		await t.close();
	});
});

describe('items: stored before confirmed', () => {
	/** A storage whose metadata writes can be held or failed. */
	function gated(dir) {
		const real = createFileStorage(dir);
		const gate = { held: null, release: null, fail: false };
		const storage = {
			...real,
			saveMeta: async (id, meta) => {
				if (gate.fail) throw new Error('disk full');
				if (gate.held) await gate.held;
				return real.saveMeta(id, meta);
			}
		};
		gate.hold = () => (gate.held = new Promise((r) => (gate.release = () => ((gate.held = null), r()))));
		return { storage, gate, real };
	}

	test('while the write is held nobody has been told, the host included; when it is stored, all are', async () => {
		const { storage, gate } = gated(await tmpDir());
		const t = await startHub({ storage });
		const host = await t.connect();
		const created = await createSession(host);
		const ann = await t.connect();
		const joined = await joinSession(ann, created.sessionId);
		await settle();
		gate.hold();
		let answer = null;
		put(host, 'a', 'everyone').then((a) => (answer = a));
		await settle(100);
		assert.equal(answer, null);
		assert.equal(received(ann, 'itemChanged').length, 0);
		assert.equal(received(host, 'itemChanged').length, 0);
		const back = await rejoin(t, joined); // a seat that reconnects meanwhile is not shown it either
		assert.deepEqual(back.joined.items, []);
		gate.release();
		await until(() => answer, 'the answer');
		assert.equal(answer.ok, true);
		await settle();
		assert.equal(received(ann, 'itemChanged').length, 1);
		assert.equal(received(host, 'itemChanged').length, 1);
		await t.close();
	});

	test('a write that fails is neither confirmed nor shown nor remembered; the same operation can be tried again', async () => {
		const { storage, gate, real } = gated(await tmpDir());
		const t = await startHub({ storage });
		const host = await t.connect();
		const created = await createSession(host);
		const ann = await t.connect();
		await joinSession(ann, created.sessionId);
		await settle();
		gate.fail = true;
		assert.equal((await put(host, 'a', 'everyone', {}, 'try')).ok, false);
		gate.fail = false;
		await settle();
		assert.equal(received(ann, 'itemChanged').length, 0);
		assert.deepEqual(await put(host, 'a', 'everyone', {}, 'try'), { ok: true, id: 'a', version: 1 });
		assert.deepEqual((await real.load(created.sessionId)).meta.items.map((i) => i.id), ['a']);
		await t.close();
	});
});

describe('items: across a restart', () => {
	test('an accepted operation is answered again, and a deleted id stays deleted', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const host = await first.connect();
		const created = await createSession(host);
		const answer = await put(host, 'a', 'everyone', {}, 'once');
		await put(host, 'b', 'everyone');
		await remove(host, 'b');
		await first.hub.flush();
		await first.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		const back = (await rejoin(second, created)).socket;
		assert.deepEqual(await put(back, 'a', 'everyone', {}, 'once'), answer);
		assert.equal((await put(back, 'b', 'everyone')).ok, false);
		assert.deepEqual(itemIds(back), ['a']);
		await second.close();
	});
});

describe('private messages and rolls', () => {
	test('go to the sender and the recipients only, are kept, and the history of a join is filtered the same way', async () => {
		const { t, host, ann, bo, created, annId } = await table();
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'public one' });
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'secret to Ann', to: [annId] });
		bo.emit('sendChat', { op: crypto.randomUUID(), text: 'public two' });
		await until(() => received(bo, 'chatMessage').length === 2 && received(ann, 'chatMessage').length === 3, 'the messages');
		await settle();
		assert.deepEqual(received(bo, 'chatMessage').map(([m]) => m.text), ['public one', 'public two']);
		assert.deepEqual(received(ann, 'chatMessage').map(([m]) => m.text), ['public one', 'secret to Ann', 'public two']);
		assert.deepEqual(received(host, 'chatMessage').map(([m]) => m.id).filter((id) => typeof id === 'number'), [1, 2], 'public ids have no gap');
		const later = await t.connect();
		const joined = await joinSession(later, created.sessionId);
		assert.deepEqual(joined.chat.map((m) => m.text), ['public one', 'public two']);
		await t.close();
	});

	test('a private roll goes to the roller and the recipients; others get no roll at all', async () => {
		const { t, host, ann, bo, annId } = await table();
		host.emit('requestDiceRoll', { expression: '1d20', to: [annId] });
		await until(() => received(ann, 'diceRollResult').length === 1, 'the roll');
		await settle();
		assert.equal(received(host, 'diceRollResult').length, 1);
		assert.equal(received(bo, 'diceRollResult').length, 0);
		await t.close();
	});

	test('recipients must be seats at the table, and the option turns them off for guests', async () => {
		const { t, host } = await table();
		host.emit('sendChat', { op: crypto.randomUUID(), text: 'x', to: ['nobody'] });
		await until(() => received(host, 'error').length === 1, 'an error');
		await t.close();
		const off = await table({ privateForGuests: false });
		off.host.emit('sendChat', { op: crypto.randomUUID(), text: 'x', to: [off.annId] });
		await until(() => received(off.host, 'error').length === 1, 'an error');
		assert.match(received(off.host, 'error')[0][0].message, /guests/);
		off.host.emit('sendChat', { op: crypto.randomUUID(), text: 'public still works' });
		await until(() => received(off.ann, 'chatMessage').length === 1, 'a public message');
		await off.t.close();
	});
});

describe('who sees what: a marker in every secret', () => {
	const MARKS = {
		hostOnly: 'MK_HOSTONLY',
		forAnn: 'MK_FORANN',
		forBo: 'MK_FORBO',
		everyone: 'MK_EVERYONE',
		shownThenHidden: 'MK_SHOWNHIDDEN',
		deleted: 'MK_DELETED',
		delayedShow: 'MK_DELAYEDSHOW',
		widened: 'MK_WIDENED',
		chatHostAnn: 'MK_CHAT_HOST_ANN',
		chatAnnBo: 'MK_CHAT_ANN_BO',
		rollBoAnn: 'MK_ROLL_BO_ANN',
		rollHostBo: 'MK_ROLL_HOST_BO',
		publicChat: 'MK_PUBLIC_CHAT'
	};
	const ALL = Object.values(MARKS);
	/** Item markers go in the id, the type and the data: the id and type of a hidden item are secrets too. */
	const secretItem = (socket, mark, audience, extra) => put(socket, `id-${mark}`, audience, { type: `type-${mark}`, data: { text: mark }, ...extra });

	/** Everything a socket received, events and answers alike, as bytes. */
	const bytes = (socket) => socket.raw.join('\n');

	test('no seat ever receives a secret it was not shown, through hide, delete, delayed shows, reconnects, late joins and a restart', async () => {
		const dir = await tmpDir();
		const first = await startHub({ storage: createFileStorage(dir) });
		const host = await first.connect();
		const created = await createSession(host);
		const ann = await first.connect();
		const annJoined = await joinSession(ann, created.sessionId, 'Ann');
		const bo = await first.connect();
		const boJoined = await joinSession(bo, created.sessionId, 'Bo');
		await settle();
		const annId = annJoined.player.id;
		const boId = boJoined.player.id;
		const M = MARKS;

		for (const [mark, audience] of [
			[M.hostOnly, 'host'],
			[M.forAnn, [annId]],
			[M.forBo, [boId]],
			[M.everyone, 'everyone'],
			[M.shownThenHidden, 'host'],
			[M.deleted, [annId]],
			[M.delayedShow, [annId]],
			[M.widened, [boId]]
		]) {
			assert.equal((await secretItem(host, mark, audience)).ok, true, mark);
		}
		const id = (mark) => `id-${mark}`;
		// Shown, then hidden.
		assert.equal((await show(host, id(M.shownThenHidden), [annId], 1)).ok, true);
		assert.equal((await hide(host, id(M.shownThenHidden))).ok, true);
		// Shown, then deleted; a late Show and a new put under the id are refused.
		assert.equal((await remove(host, id(M.deleted))).ok, true);
		assert.equal((await show(host, id(M.deleted), [annId, boId], 1)).ok, false);
		assert.equal((await secretItem(host, M.deleted, 'everyone')).ok, false);
		// A Show made before a Hide arrives after it.
		assert.equal((await hide(host, id(M.delayedShow))).ok, true);
		assert.equal((await show(host, id(M.delayedShow), [annId, boId], 1)).ok, false);
		// A player tries: refused, and the refusal holds nothing.
		assert.equal((await put(bo, id(M.hostOnly), 'everyone')).ok, false);
		assert.equal((await emitAck(bo, 'itemDelete', { op: 'b1', ...fenceOf(bo), id: id(M.forAnn) })).ok, false);

		// Public and private talk, interleaved so that a gap in public ids would show.
		const say = async (socket, text, to) => {
			const before = received(socket, 'chatMessage').length;
			socket.emit('sendChat', { op: crypto.randomUUID(), text, to });
			await until(() => received(socket, 'chatMessage').length > before, text);
		};
		await say(host, `${M.publicChat} 1`);
		await say(host, M.chatHostAnn, [annId]);
		await say(ann, M.chatAnnBo, [boId]);
		await say(bo, `${M.publicChat} 2`);
		await say(host, `${M.publicChat} 3`);
		bo.emit('requestDiceRoll', { expression: '1d20', diceTheme: { note: M.rollBoAnn }, to: [annId] });
		await until(() => received(ann, 'diceRollResult').length === 1, 'private roll');
		host.emit('requestDiceRoll', { expression: '1d20', diceTheme: { note: M.rollHostBo }, to: [boId] });
		await until(() => received(bo, 'diceRollResult').length === 2, 'second private roll');
		await settle();

		// Ann reconnects; Bo stays. A seat joins late.
		ann.disconnect();
		const annAgain = (await rejoin(first, { ...annJoined, sessionId: created.sessionId })).socket;
		const late = await first.connect();
		const lateJoined = await joinSession(late, created.sessionId, 'Late');
		// Widened for the late joiner, then narrowed again.
		assert.equal((await show(host, id(M.widened), [boId, lateJoined.player.id], 1)).ok, true);
		assert.equal((await show(host, id(M.widened), [boId], 2)).ok, true);
		await settle();
		const lateAgain = (await rejoin(first, lateJoined)).socket;

		// The hub restarts: the same seats come back to the same table.
		await first.hub.flush();
		await first.close();
		const second = await startHub({ storage: createFileStorage(dir) });
		const hostBack = (await rejoin(second, created)).socket;
		const annBack = (await rejoin(second, annJoined)).socket;
		const boBack = (await rejoin(second, boJoined)).socket;
		const lateBack = (await rejoin(second, lateJoined)).socket;
		const newcomer = await second.connect();
		await joinSession(newcomer, created.sessionId, 'Newcomer');
		// The tombstone and the operations survived the restart.
		assert.equal((await show(hostBack, id(M.deleted), 'everyone', 1)).ok, false);
		assert.equal((await secretItem(hostBack, M.deleted, 'everyone')).ok, false);
		await settle();

		// What each socket may have received, and what it must have.
		const publics = [M.everyone, M.publicChat];
		const rules = new Map([
			['host', { socket: host, may: ALL.filter((m) => ![M.chatAnnBo, M.rollBoAnn, M.rollHostBo].includes(m) || m === M.rollHostBo), must: [M.hostOnly, M.forAnn, M.forBo, M.everyone, M.shownThenHidden, M.chatHostAnn, M.rollHostBo] }],
			['ann', { socket: ann, may: [...publics, M.forAnn, M.shownThenHidden, M.deleted, M.delayedShow, M.chatHostAnn, M.chatAnnBo, M.rollBoAnn], must: [M.forAnn, M.shownThenHidden, M.deleted, M.delayedShow, M.chatHostAnn, M.chatAnnBo, M.rollBoAnn] }],
			['annAgain', { socket: annAgain, may: [...publics, M.forAnn, M.chatHostAnn, M.chatAnnBo, M.rollBoAnn], must: [M.forAnn, M.chatHostAnn, M.chatAnnBo, M.rollBoAnn] }],
			['bo', { socket: bo, may: [...publics, M.forBo, M.widened, M.chatAnnBo, M.rollBoAnn, M.rollHostBo], must: [M.forBo, M.widened, M.chatAnnBo, M.rollBoAnn, M.rollHostBo] }],
			['late', { socket: late, may: [...publics, M.widened], must: [M.widened, M.everyone] }],
			['lateAgain', { socket: lateAgain, may: publics, must: [M.everyone] }],
			['hostBack', { socket: hostBack, may: ALL.filter((m) => ![M.chatAnnBo, M.rollBoAnn].includes(m)), must: [M.hostOnly, M.forAnn, M.forBo, M.everyone, M.chatHostAnn, M.rollHostBo] }],
			['annBack', { socket: annBack, may: [...publics, M.forAnn, M.chatHostAnn, M.chatAnnBo, M.rollBoAnn], must: [M.forAnn, M.chatHostAnn, M.chatAnnBo, M.rollBoAnn] }],
			['boBack', { socket: boBack, may: [...publics, M.forBo, M.widened, M.chatAnnBo, M.rollBoAnn, M.rollHostBo], must: [M.forBo, M.widened, M.chatAnnBo, M.rollBoAnn, M.rollHostBo] }],
			['lateBack', { socket: lateBack, may: publics, must: [M.everyone] }],
			['newcomer', { socket: newcomer, may: publics, must: [M.everyone, M.publicChat] }]
		]);
		for (const [name, { socket, may, must }] of rules) {
			const all = bytes(socket);
			assert.ok(all.length > 0, `${name}: the bytes were recorded`);
			for (const mark of must) assert.ok(all.includes(mark), `${name} should have received ${mark}`);
			for (const mark of ALL.filter((m) => !may.includes(m))) assert.ok(!all.includes(mark), `${name} received ${mark}`);
		}

		// Nothing numbered gives a hidden thing away: each seat's public chat ids run without a gap, and a seat that
		// was never shown anything sees no item at all.
		for (const [name, { socket }] of rules) {
			const ids = [];
			for (const { event, args } of socket.log) {
				if (event === 'chatMessage') ids.push(args[0].id);
				if (event === 'sessionJoined') ids.push(...args[0].chat.map((m) => m.id));
			}
			const numbers = [...new Set(ids.filter((n) => typeof n === 'number'))].sort((a, b) => a - b);
			assert.deepEqual(numbers, numbers.map((_, i) => numbers[0] + i), `${name}: public message ids have no gap`);
		}
		assert.deepEqual(itemIds(newcomer), [`id-${M.everyone}`]);
		assert.deepEqual(itemIds(lateBack), [`id-${M.everyone}`]);
		assert.deepEqual(itemIds(annBack), [`id-${M.everyone}`, `id-${M.forAnn}`].sort());
		assert.deepEqual(itemIds(hostBack), [M.hostOnly, M.forAnn, M.forBo, M.everyone, M.shownThenHidden, M.delayedShow, M.widened].map((m) => `id-${m}`).sort());
		await second.close();
	});
});
