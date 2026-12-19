import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	startHub,
	joinSession,
	hostAndPlayer,
	received,
	settle,
	emitAck,
	post,
	addElement,
	erase,
	transformElement,
	selectionTransform,
	inverse,
	union,
	duplicate,
	placeToken,
	imageElem,
	strokeElem,
	fenceOf
} from '../fixtures.js';

describe('command log', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('ids are 1, 2, 3 per session and commandsSince returns exactly the later ones', async () => {
		const a = await hostAndPlayer(t);
		const b = await hostAndPlayer(t);
		const ids = [];
		for (const n of ['a', 'b', 'c']) ids.push((await post(a.host, addElement(strokeElem(n)))).id);
		assert.deepEqual(ids, [1, 2, 3]);
		// A second session counts from 1 on its own.
		assert.equal((await post(b.host, addElement(strokeElem('x')))).id, 1);

		const all = await emitAck(a.player, 'commandsSince', 0);
		assert.deepEqual(
			all.commands.map((c) => c.id),
			[1, 2, 3]
		);
		const later = await emitAck(a.player, 'commandsSince', 1);
		assert.deepEqual(
			later.commands.map((c) => c.data.data.elemData.id),
			['b', 'c']
		);
		assert.deepEqual((await emitAck(a.player, 'commandsSince', 3)).commands, []);
		assert.deepEqual((await emitAck(a.player, 'commandsSince', 99)).commands, []);
	});

	test('the sender does not receive its own newCommand; everyone else in the room does', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		const third = await t.connect();
		await joinSession(third, created.sessionId, 'Third');
		await settle();
		const ack = await post(host, addElement(strokeElem('s')), 'client-xyz');
		await settle();
		assert.equal(received(host, 'newCommand').length, 0);
		for (const s of [player, third]) {
			const [cmd] = received(s, 'newCommand')[0];
			assert.deepEqual(cmd, {
				id: ack.id,
				playerId: created.player.id,
				clientId: 'client-xyz',
				seq: 1,
				data: addElement(strokeElem('s'))
			});
		}
	});

	test('clientId is stored and returned by commandsSince', async () => {
		const { host, player } = await hostAndPlayer(t);
		await post(host, addElement(strokeElem('s')), 'abc');
		const { commands } = await emitAck(player, 'commandsSince', 0);
		assert.equal(commands[0].clientId, 'abc');
		assert.equal(commands[0].data.commandType, 'add-element');
	});

	test('bad commands are refused and never stored or broadcast', async () => {
		const { host, player } = await hostAndPlayer(t);
		const bad = [
			{ data: null, clientId: 'c' },
			{ data: [], clientId: 'c' },
			{ data: 'x', clientId: 'c' },
			{ data: {}, clientId: 'c' },
			{ data: { commandType: 5 }, clientId: 'c' },
			{ data: addElement(strokeElem('s')) },
			{ data: addElement(strokeElem('s')), clientId: 5 },
			{ data: addElement(strokeElem('s')), clientId: 'x'.repeat(65) },
			{ data: addElement(strokeElem('s')), clientId: '' }
		];
		for (const [i, payload] of bad.entries()) {
			// A payload with a valid client id and seq uses its number even when refused, so each
			// gets a client id of its own and reaches the checks on `data`.
			const clientId = payload.clientId === 'c' ? `c${i}` : payload.clientId;
			const ack = await emitAck(host, 'postCommand', { seq: 1, ...fenceOf(host), ...payload, ...('clientId' in payload && { clientId }) });
			assert.equal(ack.ok, false, JSON.stringify(payload));
			assert.equal(typeof ack.error, 'string');
		}
		const fine = await emitAck(host, 'postCommand', {
			data: addElement(strokeElem('s')),
			clientId: 'x'.repeat(64),
			seq: 1,
			...fenceOf(host)
		});
		assert.equal(fine.ok, true);
		assert.equal(fine.id, 1);
		await settle();
		assert.equal(received(player, 'newCommand').length, 1);
	});

	test('commandsSince with bad ids answers with no commands', async () => {
		const { host } = await hostAndPlayer(t);
		await post(host, addElement(strokeElem('s')));
		for (const bad of [-1, 1.5, 'x', '0', null, undefined, {}, [], NaN, Infinity]) {
			assert.deepEqual(await emitAck(host, 'commandsSince', bad), { commands: [], hasMore: false });
		}
	});
});

describe('command log capacity', () => {
	test('the command that would exceed maxCommands is refused and nothing is dropped', async () => {
		const t = await startHub({ maxCommands: 3 });
		try {
			const { host, player } = await hostAndPlayer(t);
			for (const n of ['map', 'b', 'c']) {
				assert.equal((await post(host, addElement(strokeElem(n)))).ok, true);
			}
			await settle();
			const delivered = received(player, 'newCommand').length;
			const refused = await post(host, addElement(strokeElem('overflow')));
			assert.equal(refused.ok, false);
			assert.match(refused.error, /limit/i);
			// Players hit the same wall, with their own permitted command.
			assert.equal((await post(player, placeToken('tok'))).ok, false);
			await settle();
			assert.equal(received(player, 'newCommand').length, delivered);
			const { commands } = await emitAck(player, 'commandsSince', 0);
			assert.deepEqual(
				commands.map((c) => [c.id, c.data.data.elemData.id]),
				[
					[1, 'map'],
					[2, 'b'],
					[3, 'c']
				]
			);
		} finally {
			await t.close();
		}
	});

	test('a refused-for-capacity player command does not change the token record', async () => {
		const t = await startHub({ maxCommands: 1 });
		try {
			const { host, player, joined } = await hostAndPlayer(t);
			await post(host, addElement(strokeElem('map')));
			assert.equal((await post(player, placeToken('tok'))).ok, false);
			const back = await t.connect({
				sessionId: joined.sessionId,
				playerId: joined.player.id,
				secret: joined.secret
			});
			await settle();
			assert.equal(received(back, 'sessionJoined')[0][0].player.tokenComponentId, null);
		} finally {
			await t.close();
		}
	});
});

describe('permission policy for non-hosts', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	/** Fresh session with a host and one player; helpers for the player. */
	async function setup() {
		const ctx = await hostAndPlayer(t);
		const logLength = async () => (await emitAck(ctx.host, 'commandsSince', 0)).commands.length;
		const tokenId = async () => {
			const back = await t.connect({
				sessionId: ctx.joined.sessionId,
				playerId: ctx.joined.player.id,
				secret: ctx.joined.secret
			});
			await settle(40);
			const id = received(back, 'sessionJoined')[0][0].player.tokenComponentId;
			back.disconnect();
			return id;
		};
		/** Expect a refusal that stores and broadcasts nothing. */
		const refuse = async (cmd, why) => {
			const before = await logLength();
			const sent = received(ctx.host, 'newCommand').length;
			const ack = await post(ctx.player, cmd);
			assert.equal(ack.ok, false, why);
			assert.equal(typeof ack.error, 'string');
			await settle(30);
			assert.equal(await logLength(), before, `${why}: stored`);
			assert.equal(received(ctx.host, 'newCommand').length, sent, `${why}: broadcast`);
		};
		const accept = async (cmd, why) => {
			const ack = await post(ctx.player, cmd);
			assert.equal(ack.ok, true, `${why}: ${ack.error}`);
			return ack;
		};
		return { ...ctx, logLength, tokenId, refuse, accept };
	}

	test('a player cannot draw', async () => {
		const s = await setup();
		await s.refuse(addElement(strokeElem('s1')), 'stroke');
		await s.refuse(union(addElement(strokeElem('s1'))), 'stroke in union');
		await s.refuse(addElement({ ...imageElem('i'), name: 'text' }), 'text');
	});

	test('token placement is a union of add image and transform, and sets tokenComponentId', async () => {
		const s = await setup();
		const ack = await s.accept(placeToken('tok1'), 'place');
		assert.equal(ack.id, 1);
		assert.equal(await s.tokenId(), 'tok1');
		// The host and others see it.
		assert.equal(received(s.host, 'newCommand').length, 1);
	});

	test('a player\'s postCommand ack carries their token id after the decision', async () => {
		const s = await setup();
		const placed = await post(s.player, placeToken('tok1'));
		assert.equal(placed.ok, true);
		assert.equal(placed.tokenComponentId, 'tok1');
		const second = await post(s.player, placeToken('tok2'));
		assert.equal(second.ok, false);
		assert.equal(second.tokenComponentId, 'tok1', 'a refusal still reports the current token');
		const stroke = await post(s.player, addElement(strokeElem('s1')));
		assert.equal(stroke.ok, false);
		assert.equal(stroke.tokenComponentId, 'tok1');
		const erased = await post(s.player, erase(imageElem('tok1')));
		assert.equal(erased.ok, true);
		assert.equal(erased.tokenComponentId, null);
		const hostAck = await post(s.host, addElement(strokeElem('h1')));
		assert.equal(hostAck.ok, true);
		assert.equal('tokenComponentId' in hostAck, false, 'hosts get no token id');
	});

	test('a second token is refused', async () => {
		const s = await setup();
		await s.accept(placeToken('tok1'), 'first');
		await s.refuse(placeToken('tok2'), 'second token');
		await s.refuse(addElement(imageElem('tok3')), 'second token, bare add');
		assert.equal(await s.tokenId(), 'tok1');
	});

	test('transform of the own token is accepted; of anyone else\'s element is refused', async () => {
		const s = await setup();
		await post(s.host, addElement(strokeElem('hostStroke')));
		await post(s.host, addElement(imageElem('hostImage')));
		await s.refuse(selectionTransform('tok1'), 'no token yet');
		await s.accept(placeToken('tok1'), 'place');
		await s.accept(selectionTransform('tok1'), 'drag');
		await s.accept(transformElement('tok1'), 'transform-element');
		await s.refuse(selectionTransform('hostStroke'), 'host stroke');
		await s.refuse(selectionTransform('hostImage'), 'host image');
		await s.refuse(selectionTransform('tok1', 'hostImage'), 'mixed selection');
		await s.refuse(selectionTransform(), 'empty selection');
		// js-draw 1.33 adds `selectionCenter`; it throws on anything but numbers, so a player may not send more.
		const centered = (selectionCenter) => {
			const cmd = selectionTransform('tok1');
			return { ...cmd, data: { ...cmd.data, selectionCenter } };
		};
		await s.accept(centered(undefined), 'no selectionCenter, as older editors send it');
		await s.accept(centered(null), 'a null selectionCenter, which js-draw reads as absent');
		await s.refuse(centered('middle'), 'selectionCenter is a string');
		await s.refuse(centered([1, 'x']), 'selectionCenter holds a string');
		await s.accept(centered([5, 6, 0]), 'selectionCenter as js-draw writes it: x, y and 0');
		await s.refuse(centered(Array(1000).fill(0)), 'selectionCenter is bulk');
		await s.refuse(transformElement('hostImage'), 'transform-element of host image');
		await s.refuse(union(transformElement('tok1'), transformElement('hostImage')), 'union with one foreign');
	});

	test('erase of the own token is accepted and clears the token id', async () => {
		const s = await setup();
		await s.accept(placeToken('tok1'), 'place');
		await s.refuse(erase(imageElem('other')), 'erase foreign image');
		await s.refuse(erase(imageElem('tok1'), imageElem('other')), 'erase token and another');
		await s.refuse(erase(), 'empty erase');
		await s.accept(erase(imageElem('tok1')), 'erase own token');
		assert.equal(await s.tokenId(), null);
		await s.refuse(selectionTransform('tok1'), 'transform after erase');
		await s.accept(placeToken('tok2'), 'a new token after deleting the old one');
		assert.equal(await s.tokenId(), 'tok2');
	});

	test('erase with no token is refused', async () => {
		const s = await setup();
		await s.refuse(erase(imageElem('tok1')), 'erase without a token');
	});

	test('inverse of a drag is accepted; inverse of a foreign drag is refused', async () => {
		const s = await setup();
		await s.accept(placeToken('tok1'), 'place');
		await s.accept(inverse(selectionTransform('tok1')), 'undo drag');
		await s.refuse(inverse(selectionTransform('other')), 'undo foreign drag');
		assert.equal(await s.tokenId(), 'tok1');
	});

	test('inverse of the placement union removes the token; undoing the erase brings it back', async () => {
		const s = await setup();
		await s.accept(placeToken('tok1'), 'place');
		await s.accept(inverse(placeToken('tok1')), 'undo placement');
		assert.equal(await s.tokenId(), null);
		await s.refuse(inverse(placeToken('tok1')), 'undo placement again with no token');
		// Redo is the inverse of the inverse.
		await s.accept(inverse(inverse(placeToken('tok1'))), 'redo placement');
		assert.equal(await s.tokenId(), 'tok1');
		await s.accept(erase(imageElem('tok1')), 'delete');
		assert.equal(await s.tokenId(), null);
		await s.accept(inverse(erase(imageElem('tok1'))), 'undo delete re-adds');
		assert.equal(await s.tokenId(), 'tok1');
	});

	test('inverse of an add or erase of something that is not the token is refused', async () => {
		const s = await setup();
		await s.refuse(inverse(erase(strokeElem('s1'))), 'undo erase of a stroke');
		await s.refuse(inverse(addElement(strokeElem('s1'))), 'undo add of a stroke');
		await s.refuse(inverse(addElement(imageElem('tok1'))), 'undo add with no token');
		await s.accept(placeToken('tok1'), 'place');
		await s.refuse(inverse(erase(imageElem('other'))), 'undo erase of foreign image while owning a token');
		await s.refuse(inverse(addElement(imageElem('other'))), 'undo add of foreign image');
		await s.accept(inverse(addElement(imageElem('tok1'))), 'undo add of own token image');
		assert.equal(await s.tokenId(), null);
	});

	test('replacing the token in one union is allowed; a union that smuggles a stroke is not', async () => {
		const s = await setup();
		await s.accept(placeToken('tok1'), 'place');
		await s.accept(union(erase(imageElem('tok1')), addElement(imageElem('tok2'))), 'swap');
		assert.equal(await s.tokenId(), 'tok2');
		await s.refuse(union(transformElement('tok2'), addElement(strokeElem('s'))), 'smuggled stroke');
		assert.equal(await s.tokenId(), 'tok2');
	});

	test('a refused union changes nothing, even when its first part was fine', async () => {
		const s = await setup();
		await s.refuse(union(addElement(imageElem('tok1')), addElement(strokeElem('s'))), 'image then stroke');
		assert.equal(await s.tokenId(), null);
		await s.accept(placeToken('tok1'), 'place still works');
	});

	test('duplicate, unknown and malformed commands are refused', async () => {
		const s = await setup();
		await s.accept(placeToken('tok1'), 'place');
		await s.refuse(duplicate('tok1'), 'duplicate');
		await s.refuse({ commandType: 'set-background', data: {} }, 'unknown type');
		await s.refuse({ commandType: 'add-element', data: {} }, 'add-element without elemData');
		await s.refuse({ commandType: 'add-element', data: { elemData: { name: 'image-component' } } }, 'no id');
		await s.refuse({ commandType: 'erase', data: {} }, 'erase not an array');
		await s.refuse({ commandType: 'erase', data: ['tok1'] }, 'erase of bare ids');
		await s.refuse({ commandType: 'transform-element', data: { id: 5 } }, 'numeric id');
		await s.refuse({ commandType: 'selection-tool-transform', data: { elems: [5] } }, 'numeric elems');
		await s.refuse({ commandType: 'selection-tool-transform', data: { elems: 'tok1' } }, 'elems not array');
		await s.refuse({ commandType: 'union', data: { data: 'x' } }, 'union without array');
		await s.refuse({ commandType: 'union', data: [] }, 'union data is array');
		await s.refuse({ commandType: 'inverse' }, 'inverse of nothing');
		await s.refuse({ commandType: 'inverse', data: [] }, 'inverse of array');
		await s.refuse({ commandType: '__proto__', data: {} }, 'proto type');
	});

	test('excessive nesting is refused for players; the host may nest', async () => {
		const s = await setup();
		await s.accept(placeToken('tok1'), 'place');
		const wrap = (cmd, levels) => {
			let c = cmd;
			for (let i = 0; i < levels; i++) c = i % 2 ? union(c) : inverse(c);
			return c;
		};
		// Even number of inverses so the net effect is a plain transform.
		await s.accept(wrap(selectionTransform('tok1'), 8), 'eight levels deep');
		await s.refuse(wrap(selectionTransform('tok1'), 9), 'nine levels deep');
		await s.refuse(wrap(selectionTransform('tok1'), 2000), 'absurdly deep');
		assert.equal((await post(s.host, wrap(selectionTransform('tok1'), 9))).ok, true);
	});

	test('the host may do everything', async () => {
		const s = await setup();
		for (const [cmd, why] of [
			[addElement(strokeElem('s1')), 'stroke'],
			[placeToken('h1'), 'token'],
			[placeToken('h2'), 'a second token'],
			[erase(strokeElem('s1')), 'erase'],
			[transformElement('s1'), 'transform'],
			[inverse(addElement(strokeElem('s1'))), 'undo'],
			[duplicate('s1'), 'duplicate'],
			[{ commandType: 'set-background', data: { anything: 1 } }, 'unknown type']
		]) {
			const ack = await post(s.host, cmd);
			assert.equal(ack.ok, true, why);
		}
		assert.equal(await s.logLength(), 8);
	});

	test('a player\'s token state is per player', async () => {
		const s = await setup();
		const second = await t.connect();
		const j2 = await joinSession(second, s.created.sessionId, 'Two');
		assert.ok(j2);
		await s.accept(placeToken('tok1'), 'player one');
		assert.equal((await post(second, placeToken('tok2'))).ok, true);
		assert.equal((await post(second, selectionTransform('tok1'))).ok, false, 'two moving one');
		assert.equal((await post(second, erase(imageElem('tok1')))).ok, false, 'two erasing one');
	});
});
