import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	startHub,
	joinSession,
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
	duplicateOf,
	placeToken,
	imageElem,
	strokeElem,
	rawEmit,
	nestedArray,
	storedSize,
	costOf,
	playerSetup,
	hostAndPlayer,
	fenceOf
} from '../fixtures.js';

/** The socket's sitting and generation as JSON members, for a packet written by hand. */
const fence = (socket) => JSON.stringify(fenceOf(socket)).slice(1, -1);

describe('element ownership (a player cannot claim what already exists)', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('a player cannot claim the host\'s image, stroke or erased element as a token', async () => {
		const s = await playerSetup(t);
		await s.accept(s.host, addElement(imageElem('map')), 'host map');
		await s.accept(s.host, addElement(strokeElem('ink')), 'host stroke');
		await s.accept(s.host, addElement(imageElem('gone')), 'host image later erased');
		await s.accept(s.host, erase(imageElem('gone')), 'host erases it');

		await s.refuse(s.player, placeToken('map'), 'claim map by placement');
		await s.refuse(s.player, addElement(imageElem('map')), 'claim map by bare add');
		await s.refuse(s.player, addElement(imageElem('ink')), 'claim a stroke id with image data');
		await s.refuse(s.player, addElement(imageElem('gone')), 'claim an erased host element');
		await s.refuse(s.player, inverse(erase(imageElem('gone'))), 'undo-erase of a host element');
		assert.equal(await s.playerToken(), null);

		// Having failed to claim it, the player cannot move or delete it either.
		await s.refuse(s.player, selectionTransform('map'), 'move map');
		await s.refuse(s.player, transformElement('map'), 'transform map');
		await s.refuse(s.player, erase(imageElem('map')), 'erase map');

		// And a genuine token still works afterwards.
		await s.accept(s.player, placeToken('mine'), 'own token');
		assert.equal(await s.playerToken(), 'mine');
		await s.refuse(s.player, erase(imageElem('map')), 'erase map with a token');
	});

	test('a player cannot claim, move or delete another player\'s token', async () => {
		const s = await playerSetup(t);
		const other = await t.connect();
		const otherJoined = await joinSession(other, s.created.sessionId, 'Other');
		await s.accept(s.player, placeToken('tokA'), 'A places');
		await s.refuse(other, placeToken('tokA'), 'B claims A\'s token');
		await s.refuse(other, selectionTransform('tokA'), 'B moves A\'s token');
		await s.refuse(other, erase(imageElem('tokA')), 'B erases A\'s token');
		await s.accept(other, placeToken('tokB'), 'B places own');
		await s.refuse(other, inverse(erase(imageElem('tokA'))), 'B undoes an erase of A\'s token');
		assert.equal(await s.playerToken(), 'tokA');
		assert.ok(otherJoined);
	});

	test('a player may re-add their own erased token (undo) but not after someone else owns the id', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		await s.accept(s.player, erase(imageElem('tok')), 'delete');
		await s.accept(s.player, inverse(erase(imageElem('tok'))), 'undo delete');
		assert.equal(await s.playerToken(), 'tok');
		// Re-adding while it is live is a claim of an existing element.
		await s.accept(s.player, erase(imageElem('tok')), 'delete again');
		await s.accept(s.player, placeToken('tok2'), 'a different token');
		await s.refuse(s.player, inverse(erase(imageElem('tok'))), 'cannot hold two');
	});

	test('inside one union a player may undo their own delete, but not hold two tokens', async () => {
		const s = await playerSetup(t);
		await s.refuse(s.player, union(addElement(imageElem('x')), addElement(imageElem('y'))), 'x and y');
		await s.accept(s.player, union(addElement(imageElem('x')), erase(imageElem('x')), addElement(imageElem('x'))), 'x, delete, x');
		assert.equal(await s.playerToken(), 'x');
	});

	test('the host\'s commands that cannot be reduced are still accepted', async () => {
		const s = await playerSetup(t);
		await s.accept(s.host, duplicate('a'), 'duplicate');
		await s.accept(s.host, duplicateOf(['a'], ['a2']), 'duplicate, the form js-draw 1.33 writes');
		await s.accept(s.host, { commandType: 'something-new', data: { a: 1 } }, 'unknown');
		await s.accept(s.host, union(addElement(imageElem('m1')), { commandType: 'duplicate', data: [] }), 'union with duplicate');
		await s.refuse(s.player, addElement(imageElem('m1')), 'the host element inside a union with duplicate is still the host\'s');
	});

	test('a player cannot post duplicate, in either form', async () => {
		const s = await playerSetup(t);
		await s.accept(s.host, addElement(imageElem('b')), 'host image');
		await s.refuse(s.player, duplicateOf(['b'], ['b2']), 'new form, unknown copy id');
		await s.refuse(s.player, duplicateOf([], ['z']), 'new form, a copy of nothing');
		await s.refuse(s.player, duplicate('b'), 'old form');
		await s.refuse(s.player, union(duplicateOf(['b'], ['b3'])), 'in a union');
		await s.refuse(s.player, inverse(duplicateOf(['b'], ['b4'])), 'inverted');
		assert.equal(await s.playerToken(), null);
		await s.accept(s.player, placeToken('b2'), 'the refused copy id was never taken');
	});
});

describe('host commands and player tokens', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('when the host deletes a player\'s token the player can place another', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok1'), 'place');
		await s.refuse(s.player, placeToken('tok2'), 'second token while the first exists');
		await s.accept(s.host, erase(imageElem('tok1')), 'host deletes the token');
		assert.equal(await s.playerToken(), null);
		await s.accept(s.player, placeToken('tok2'), 'a new token');
		assert.equal(await s.playerToken(), 'tok2');
	});

	test('the host re-adding the token restores it when the owner has none', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok1'), 'place');
		await s.accept(s.host, erase(imageElem('tok1')), 'host deletes');
		await s.accept(s.host, inverse(erase(imageElem('tok1'))), 'host undoes the delete');
		assert.equal(await s.playerToken(), 'tok1');
		await s.accept(s.player, selectionTransform('tok1'), 'player can move it again');
	});

	test('a host re-add does not displace a token the player already placed', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok1'), 'place');
		await s.accept(s.host, erase(imageElem('tok1')), 'host deletes');
		await s.accept(s.player, placeToken('tok2'), 'new token');
		await s.accept(s.host, inverse(erase(imageElem('tok1'))), 'host undoes');
		assert.equal(await s.playerToken(), 'tok2');
	});

	test('a host undo of its own add, and a host erase of other things, behave', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok1'), 'place');
		await s.accept(s.host, erase(strokeElem('unrelated')), 'unrelated erase');
		assert.equal(await s.playerToken(), 'tok1');
		await s.accept(s.host, union(erase(imageElem('tok1'))), 'erase inside a union');
		assert.equal(await s.playerToken(), null);
		await s.accept(s.player, placeToken('tok3'), 'again');
		await s.accept(s.host, inverse(addElement(imageElem('tok3'))), 'host inverse of add is an erase');
		assert.equal(await s.playerToken(), null);
	});
});

describe('shape rules for players', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	const withData = (id, patch) => {
		const e = imageElem(id);
		return addElement({ ...e, ...patch, data: { ...e.data, ...(patch.data ?? {}) } });
	};
	const placeWith = (id, chunk, extra = {}) => ({
		commandType: 'union',
		data: { ...(chunk === undefined ? {} : { applyChunkSize: chunk }), ...extra, data: [addElement(imageElem(id)), transformElement(id)] }
	});

	test('union.applyChunkSize must be absent or a positive integer', async () => {
		const s = await playerSetup(t);
		for (const bad of [0, -1, -100, 1.5, 0.5, '5', null, true, [], {}]) {
			await s.refuse(s.player, placeWith('tok', bad), `applyChunkSize ${JSON.stringify(bad)}`);
		}
		await s.accept(s.player, placeWith('tok', 100), 'chunk 100');
		assert.equal(await s.playerToken(), 'tok');
		const s2 = await playerSetup(t);
		await s2.accept(s2.player, placeWith('tok', undefined), 'no chunk size');
	});

	test('union description must be a short string; unions need 1 to 8 commands', async () => {
		const s = await playerSetup(t);
		await s.refuse(s.player, placeWith('tok', 100, { description: 5 }), 'numeric description');
		await s.refuse(s.player, placeWith('tok', 100, { description: 'd'.repeat(201) }), 'long description');
		await s.refuse(s.player, { commandType: 'union', data: { data: [] } }, 'empty union');
		await s.refuse(s.player, { commandType: 'union', data: { data: [], junk: 'x'.repeat(100) } }, 'empty union with junk');
		await s.refuse(s.player, inverse({ commandType: 'union', data: { data: [] } }), 'inverse of empty union');
		const many = Array.from({ length: 9 }, () => transformElement('tok'));
		await s.accept(s.player, placeWith('tok', 1, { description: 'd'.repeat(200) }), 'description at the limit');
		await s.refuse(s.player, { commandType: 'union', data: { data: many } }, 'nine commands');
		await s.accept(s.player, { commandType: 'union', data: { data: many.slice(0, 8) } }, 'eight commands');
	});

	test('commands that would make js-draw throw are refused', async () => {
		const s = await playerSetup(t);
		await s.accept(s.player, placeToken('tok'), 'place');
		const m9 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
		const cases = {
			'selection without transform': { commandType: 'selection-tool-transform', data: { elems: ['tok'], deltaZIndex: 1 } },
			'selection with 6-number transform': { commandType: 'selection-tool-transform', data: { elems: ['tok'], transform: [1, 0, 0, 0, 1, 0], deltaZIndex: 1 } },
			'selection with string in transform': { commandType: 'selection-tool-transform', data: { elems: ['tok'], transform: [...m9.slice(0, 8), '1'], deltaZIndex: 1 } },
			'selection with no deltaZIndex': { commandType: 'selection-tool-transform', data: { elems: ['tok'], transform: m9 } },
			'selection with huge deltaZIndex': { commandType: 'selection-tool-transform', data: { elems: ['tok'], transform: m9, deltaZIndex: 1e300 } },
			'selection with long id': { commandType: 'selection-tool-transform', data: { elems: ['t'.repeat(129)], transform: m9, deltaZIndex: 1 } },
			'transform-element without transfm': { commandType: 'transform-element', data: { id: 'tok', targetZIndex: 5, origZIndex: 1 } },
			'transform-element with 6-number transfm': { commandType: 'transform-element', data: { id: 'tok', transfm: [1, 0, 0, 0, 1, 0], targetZIndex: 5 } },
			'transform-element without targetZIndex': { commandType: 'transform-element', data: { id: 'tok', transfm: m9 } },
			'transform-element with absurd z': { commandType: 'transform-element', data: { id: 'tok', transfm: m9, targetZIndex: 1e9 + 1 } },
			'transform-element with bad origZIndex': { commandType: 'transform-element', data: { id: 'tok', transfm: m9, targetZIndex: 1, origZIndex: 'a' } }
		};
		for (const [why, cmd] of Object.entries(cases)) await s.refuse(s.player, cmd, why);
		await s.accept(s.player, { commandType: 'transform-element', data: { id: 'tok', transfm: m9, targetZIndex: 1e9, origZIndex: -1e9 } }, 'extreme but allowed z');
		await s.accept(s.player, { commandType: 'transform-element', data: { id: 'tok', transfm: m9, targetZIndex: 5 } }, 'origZIndex may be absent');
	});

	test('a player moves their token and does not turn, size or stretch it, but as it is placed or changed for another', async () => {
		const s = await playerSetup(t);
		const by = (/** @type {number[]} */ transform) => ({ commandType: 'selection-tool-transform', data: { elems: ['tok'], transform, deltaZIndex: 0 } });
		const once = (/** @type {number[]} */ transfm) => ({ commandType: 'transform-element', data: { id: 'tok', transfm, targetZIndex: 5 } });
		const placed = (/** @type {string} */ id, /** @type {any[]} */ ...first) => ({
			commandType: 'union',
			data: { data: [...first, addElement(imageElem(id)), { commandType: 'transform-element', data: { id, transfm: [3, 0, 10, 0, 3, 10, 0, 0, 1], targetZIndex: 5 } }] }
		});
		await s.accept(s.player, placed('first'), 'placed at any size');
		await s.accept(s.player, placed('tok', erase(imageElem('first'))), 'changed for another at any size');
		await s.accept(s.player, by([1, 0, 40, 0, 1, -25, 0, 0, 1]), 'moved');
		await s.accept(s.player, once([1, 0, 40, 0, 1, -25, 0, 0, 1]), 'moved by the other command');
		for (const [why, matrix] of Object.entries({
			larger: [2, 0, 0, 0, 2, 0, 0, 0, 1],
			stretched: [1, 0, 0, 0, 40, 0, 0, 0, 1],
			turned: [0, -1, 0, 1, 0, 0, 0, 0, 1],
			'larger by the last number': [1, 0, 0, 0, 1, 0, 0, 0, 0.1]
		})) {
			await s.refuse(s.player, by(matrix), why);
			await s.refuse(s.player, once(matrix), `${why}, by the other command`);
		}
		await s.accept(s.host, by([2, 0, 0, 0, 2, 0, 0, 0, 1]), 'the host sizes any token');
	});

	test('add-element shape: image data, size, transform and z-index are checked', async () => {
		const s = await playerSetup(t);
		const cases = {
			'no data': addElement({ name: 'image-component', id: 'a', zIndex: 1, loadSaveData: {} }),
			'data not an object': addElement({ ...imageElem('a'), data: 'x' }),
			'src missing': withData('a', { data: { src: undefined } }),
			'src not a data URL': withData('a', { data: { src: 'https://example.com/x.png' } }),
			'src is a script': withData('a', { data: { src: 'javascript:alert(1)' } }),
			'src svg-less text': withData('a', { data: { src: 'data:text/html;base64,AAAA' } }),
			'width zero': withData('a', { data: { width: 0 } }),
			'height negative': withData('a', { data: { height: -1 } }),
			'width a string': withData('a', { data: { width: '5' } }),
			'label a number': withData('a', { data: { label: 5 } }),
			'transform of 6': withData('a', { data: { transform: [1, 0, 0, 0, 1, 0] } }),
			'transform with null': withData('a', { data: { transform: [1, 0, 0, 0, 1, 0, 0, 0, null] } }),
			'zIndex huge': withData('a', { zIndex: 1e308 }),
			'zIndex string': withData('a', { zIndex: '5' }),
			'zIndex missing': addElement({ ...imageElem('a'), zIndex: undefined }),
			'id empty': withData('', {}),
			'id too long': withData('a'.repeat(129), {}),
			'id a number': addElement({ ...imageElem('a'), id: 5 }),
			'name not an image': addElement({ ...imageElem('a'), name: 'text' }),
			'erase with bad element': erase({ name: 'image-component', id: 'a' })
		};
		for (const [why, cmd] of Object.entries(cases)) await s.refuse(s.player, cmd, why);
		await s.accept(s.player, withData('a'.repeat(128), { zIndex: -1e9, data: { label: 'ok' } }), 'edge values');
	});

	test('the 9-number matrix is what js-draw serialises', async () => {
		// Mat33.toArray() has nine entries and the loader does `new Mat33(...transfm)`.
		const { Mat33 } = await import('@js-draw/math');
		assert.equal(Mat33.identity.toArray().length, 9);
		assert.equal(imageElem('x').data.transform.length, 9);
		assert.equal(transformElement('x').data.transfm.length, 9);
	});

	test('a player command over 1,000,000 characters is refused, the host is not limited by it', async () => {
		const big = await startHub({}, { maxHttpBufferSize: 5e6 });
		try {
			const s = await playerSetup(big);
			const withSrc = (n) => addElement({ ...imageElem('tok'), data: { ...imageElem('tok').data, label: 'A'.repeat(n) } });
			await s.refuse(s.player, withSrc(1000001), 'over the cap');
			await s.refuse(s.player, withSrc(1100000), 'well over');
			await s.accept(s.player, withSrc(990000), 'just under the cap');
			const hostBig = addElement({ ...strokeElem('h'), loadSaveData: { pad: 'x'.repeat(1500000) } });
			await s.accept(s.host, hostBig, 'host above the player cap');
		} finally {
			await big.close();
		}
	});
});

describe('JSON safety and depth for every sender', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	const deep = (levels) => ({ commandType: 'set-background', data: { n: nestedArray(levels) } });

	test('depth 64 is accepted and 65 refused, for host and player alike', async () => {
		const s = await playerSetup(t);
		// data object is level 1, `data` object level 2, then the arrays.
		await s.accept(s.host, deep(62), 'host at 64 levels');
		await s.refuse(s.host, deep(63), 'host at 65 levels');
		await s.refuse(s.player, deep(63), 'player at 65 levels (also unreducible)');
		const placement = (levels) => {
			const e = imageElem('tok');
			return union(addElement({ ...e, loadSaveData: { n: nestedArray(levels) } }), transformElement('tok'));
		};
		await s.refuse(s.player, placement(80), 'player placement with deep loadSaveData');
		await s.accept(s.player, placement(10), 'shallow loadSaveData is fine');
	});

	test('a placement with loadSaveData nested 8000 deep is refused, and the log stays readable', async () => {
		const s = await playerSetup(t);
		await s.accept(s.host, addElement(imageElem('map')), 'host first');
		const e = JSON.stringify(imageElem('tok')).replace('"loadSaveData":{}', `"loadSaveData":{"x":${'['.repeat(8000)}${']'.repeat(8000)}}`);
		rawEmit(s.player, 'postCommand', `{"data":{"commandType":"add-element","data":{"elemData":${e}}},"clientId":"p","seq":1,${fence(s.player)}}`);
		await settle(300);
		assert.equal(received(s.host, 'newCommand').length, 0);
		const { commands } = await emitAck(s.host, 'commandsSince', 0);
		assert.equal(commands.length, 1);
		assert.equal((await emitAck(s.player, 'commandsSince', 0)).commands.length, 1);
		assert.equal(await s.playerToken(), null);
		await s.accept(s.player, placeToken('tok'), 'the player can still place a token');
	});

	test('absurdly deep and non-finite packets are refused without damage', async () => {
		const s = await playerSetup(t);
		rawEmit(s.host, 'postCommand', `{"data":{"commandType":"x","n":${'['.repeat(20000)}${']'.repeat(20000)}},"clientId":"h","seq":1,${fence(s.host)}}`);
		rawEmit(s.host, 'postCommand', `{"data":{"commandType":"x","n":1e999},"clientId":"h","seq":2,${fence(s.host)}}`);
		rawEmit(s.player, 'postCommand', `{"data":{"commandType":"selection-tool-transform","data":{"elems":["t"],"transform":[1,0,1e999,0,1,0,0,0,1],"deltaZIndex":1}},"clientId":"p","seq":1,${fence(s.player)}}`);
		await settle(300);
		assert.equal(received(s.player, 'newCommand').length, 0);
		assert.equal(await s.logLength(), 0);
		await s.accept(s.host, addElement(strokeElem('fine')), 'still works');
	});
});

describe('log size budget and paging', () => {
	test('maxLogBytes refuses what would not fit, keeps everything, and takes a command that fits exactly', async () => {
		const t = await startHub({ maxLogBytes: 2000 });
		try {
			const { host, player, created } = await hostAndPlayer(t);
			const pid = created.player.id;
			const pad = (n) => ({ commandType: 'set-background', data: { pad: 'x'.repeat(n) } });
			const first = pad(500);
			assert.equal((await post(host, first, 'c')).ok, true);
			const used = costOf(1, pid, 'c', first);
			assert.ok(used < 2000);
			const refused = await post(host, pad(2000), 'c');
			assert.equal(refused.ok, false);
			assert.match(refused.error, /limit/i);
			// The player is bound by the same budget.
			assert.equal((await post(player, placeToken('tok'))).ok, false);
			// A command whose cost lands exactly on the budget is accepted ...
			const room = 2000 - used;
			const exact = pad(room - costOf(2, pid, 'c', pad(0)));
			assert.equal(costOf(2, pid, 'c', exact), room);
			assert.equal((await post(host, exact, 'c')).ok, true);
			// ... and nothing more fits, not even the smallest command.
			assert.equal((await post(host, pad(0), 'c')).ok, false);
			const { commands } = await emitAck(host, 'commandsSince', 0);
			assert.deepEqual(commands.map((c) => c.id), [1, 2]);
		} finally {
			await t.close();
		}
	});

	test('the budget charges for nodes: tiny-node data is refused where a string of the same JSON length fits', async () => {
		const t = await startHub({ maxLogBytes: 2000 });
		try {
			const { host } = await hostAndPlayer(t);
			const nodeHeavy = { commandType: 'x', n: Array.from({ length: 100 }, () => []) };
			const json = JSON.stringify(nodeHeavy).length;
			const stringy = { commandType: 'x', n: 'z'.repeat(json - JSON.stringify({ commandType: 'x', n: '' }).length) };
			assert.equal(JSON.stringify(stringy).length, json);
			assert.ok(json + 100 < 2000, 'the JSON length alone would fit');
			const refused = await post(host, nodeHeavy);
			assert.equal(refused.ok, false);
			assert.match(refused.error, /limit/i);
			assert.equal((await post(host, stringy)).ok, true);
		} finally {
			await t.close();
		}
	});

	test('a page that lands exactly on 8 MiB keeps going; the page stops only once it passes', async () => {
		const t = await startHub({}, { maxHttpBufferSize: 12e6 });
		try {
			const { host, player, created } = await hostAndPlayer(t);
			const pid = created.player.id;
			const pad = (n) => ({ commandType: 'set-background', data: { pad: 'x'.repeat(n) } });
			const PAGE = 8 * 1024 * 1024;
			const a = pad(3e6);
			const sizeA = storedSize(1, pid, 'c', a);
			const b = pad(PAGE - sizeA - storedSize(2, pid, 'c', pad(0)));
			assert.equal(sizeA + storedSize(2, pid, 'c', b), PAGE);
			for (const c of [a, b, pad(10)]) assert.equal((await post(host, c, 'c')).ok, true);
			const page = await emitAck(player, 'commandsSince', 0);
			assert.deepEqual(page.commands.map((c) => c.id), [1, 2, 3]);
			assert.equal(page.hasMore, false);
		} finally {
			await t.close();
		}
	});

	test('commandsSince pages at about 8 MB, with hasMore, always returning at least one command', async () => {
		const t = await startHub({}, { maxHttpBufferSize: 12e6 });
		try {
			const { host, player } = await hostAndPlayer(t);
			const bulky = (n) => ({ commandType: 'set-background', data: { pad: 'x'.repeat(n) } });
			for (let i = 0; i < 4; i++) assert.equal((await post(host, bulky(3e6), 'c')).ok, true);
			const page1 = await emitAck(player, 'commandsSince', 0);
			assert.deepEqual(page1.commands.map((c) => c.id), [1, 2, 3]);
			assert.equal(page1.hasMore, true);
			const page2 = await emitAck(player, 'commandsSince', 3);
			assert.deepEqual(page2.commands.map((c) => c.id), [4]);
			assert.equal(page2.hasMore, false);
			// Nothing on the wire object but the documented fields.
			assert.deepEqual(Object.keys(page2.commands[0]).sort(), ['clientId', 'data', 'id', 'playerId', 'seq']);
			assert.deepEqual(await emitAck(player, 'commandsSince', 4), { commands: [], hasMore: false });
		} finally {
			await t.close();
		}
	});

	test('a single command bigger than a page is still returned alone', async () => {
		const t = await startHub({}, { maxHttpBufferSize: 12e6 });
		try {
			const { host, player } = await hostAndPlayer(t);
			assert.equal((await post(host, { commandType: 'set-background', data: { pad: 'x'.repeat(9e6) } })).ok, true);
			assert.equal((await post(host, addElement(strokeElem('small')))).ok, true);
			const page1 = await emitAck(player, 'commandsSince', 0);
			assert.deepEqual(page1.commands.map((c) => c.id), [1]);
			assert.equal(page1.hasMore, true);
			const page2 = await emitAck(player, 'commandsSince', 1);
			assert.deepEqual(page2.commands.map((c) => c.id), [2]);
			assert.equal(page2.hasMore, false);
		} finally {
			await t.close();
		}
	});

	test('small logs come back whole with hasMore false', async () => {
		const t = await startHub();
		try {
			const { host } = await hostAndPlayer(t);
			for (let i = 0; i < 5; i++) await post(host, addElement(strokeElem(`s${i}`)));
			const r = await emitAck(host, 'commandsSince', 0);
			assert.equal(r.commands.length, 5);
			assert.equal(r.hasMore, false);
		} finally {
			await t.close();
		}
	});
});
