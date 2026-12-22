import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHub, hostAndPlayer, received, settle, once } from '../fixtures.js';

describe('dice', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	const roll = async (socket, listener, payload) => {
		const p = once(listener, 'diceRollResult');
		socket.emit('requestDiceRoll', payload);
		return /** @type {Promise<any>} */ (p);
	};

	test('valid expressions produce a formatted result with values in range', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t, 'Pip');
		for (const [expr, count, sides, mods] of [
			['1d20', 1, 20, ''],
			['2d20', 2, 20, ''],
			['2d20{success}', 2, 20, '{success}'],
			['1d20{l}', 1, 20, '{l}'],
			['1d20{s}{success}', 1, 20, '{s}{success}'],
			['50d6', 50, 6, ''],
			['3d1000', 3, 1000, ''],
			['4d2', 4, 2, '']
		]) {
			const r = await roll(player, host, { expression: expr });
			assert.equal(r.sessionId, created.sessionId);
			assert.equal(r.playerId, joined.player.id);
			assert.equal(r.expression, expr);
			assert.equal(typeof r.at, 'number');
			const m = /^(\d+)d(\d+)(.*)@([\d,]+)$/.exec(r.result);
			assert.ok(m, r.result);
			assert.equal(Number(m[1]), count);
			assert.equal(Number(m[2]), sides);
			assert.equal(m[3], mods);
			const values = m[4].split(',').map(Number);
			assert.equal(values.length, count);
			for (const v of values) assert.ok(Number.isInteger(v) && v >= 1 && v <= sides, r.result);
		}
	});

	test('values actually vary and reach both ends of the range', async () => {
		const { host, player } = await hostAndPlayer(t);
		const seen = new Set();
		for (let i = 0; i < 6; i++) {
			const r = await roll(player, host, { expression: '50d4' });
			for (const v of r.result.split('@')[1].split(',')) seen.add(v);
		}
		assert.deepEqual([...seen].sort(), ['1', '2', '3', '4']);
	});

	test('the whole room, including the roller, gets the result', async () => {
		const { host, player } = await hostAndPlayer(t);
		const a = once(host, 'diceRollResult');
		const b = once(player, 'diceRollResult');
		player.emit('requestDiceRoll', { expression: '1d6' });
		const [ra, rb] = await Promise.all([a, b]);
		assert.deepEqual(ra, rb);
	});

	test('playerName comes from the server record, not the payload', async () => {
		const { host, player } = await hostAndPlayer(t, 'Pip');
		const r = await roll(player, host, {
			expression: '1d6',
			playerName: 'Mallory',
			playerId: 'forged',
			sessionId: 'forged'
		});
		assert.equal(r.playerName, 'Pip');
		assert.notEqual(r.playerId, 'forged');
		assert.notEqual(r.sessionId, 'forged');
	});

	test('count and sides caps, and garbage, give an error to the caller and broadcast nothing', async () => {
		const { host, player } = await hostAndPlayer(t);
		const bad = [
			'51d6',
			'0d6',
			'1d1',
			'1d0',
			'1d1001',
			'3000000d20',
			'1dx',
			'd20',
			'1d',
			'20',
			'1d20 ',
			' 1d20',
			'1d20{}',
			'1d20{toolongmodifiername}',
			'1d20{a}{b}{c}{d}{e}',
			'1d20{1}',
			'1d20;DROP',
			'1d20\n',
			'1d20{l}garbage',
			'-1d20',
			'1.5d20',
			'1d20.5',
			'',
			42,
			null,
			{},
			[],
			['1d20']
		];
		for (const expression of bad) {
			const err = once(player, 'error');
			player.emit('requestDiceRoll', { expression });
			const e = await err;
			assert.equal(typeof e.message, 'string', String(expression));
		}
		await settle();
		assert.equal(received(host, 'diceRollResult').length, 0);
		assert.equal(received(player, 'diceRollResult').length, 0);
		assert.equal(received(host, 'error').length, 0, 'errors go to the caller only');
	});

	test('a whole-number modifier is added to the total: it is in the expression and the roll, never in the dice the roller draws (M28)', async () => {
		const { host, player } = await hostAndPlayer(t);
		const up = await roll(player, host, { expression: '2d6+3' });
		assert.equal(up.expression, '2d6+3');
		assert.equal(up.modifier, 3);
		assert.match(up.result, /^2d6@\d,\d$/);
		const down = await roll(player, host, { expression: '1D20-1{L}' });
		assert.deepEqual([down.expression, down.modifier], ['1d20-1{l}', -1]);
		assert.match(down.result, /^1d20\{l\}@\d+$/);
		const none = await roll(player, host, { expression: '1d20+0' });
		assert.deepEqual([none.expression, 'modifier' in none], ['1d20', false]);
		assert.equal((await roll(player, host, { expression: '1d4+1000' })).modifier, 1000);
		for (const expression of ['1d20+1001', '1d20-1001', '1d20+', '1d20++1', '1d20+1.5', '1d20+1+1', '1d20{l}+1']) {
			const err = once(player, 'error');
			player.emit('requestDiceRoll', { expression });
			assert.equal(typeof (await err).message, 'string', expression);
		}
	});

	test('expressions are case-insensitive and normalised', async () => {
		const { host, player } = await hostAndPlayer(t);
		const r = await roll(player, host, { expression: '2D20{Success}' });
		assert.match(r.result, /^2d20\{success\}@\d+,\d+$/);
		assert.equal(r.expression, '2d20{success}');
	});

	test('diceTheme is relayed only when it is a small plain object', async () => {
		const { host, player } = await hostAndPlayer(t);
		const theme = { colorset: 'ice', foreground: '#fff', nested: { a: [1, 2] } };
		assert.deepEqual((await roll(player, host, { expression: '1d6', diceTheme: theme })).diceTheme, theme);
		const big = { blob: 'x'.repeat(2100) };
		for (const diceTheme of [big, 'a string', 5, [1, 2], [], true, undefined, null]) {
			const r = await roll(player, host, { expression: '1d6', diceTheme });
			assert.equal(r.diceTheme, null, JSON.stringify(diceTheme)?.slice(0, 30));
		}
		// The boundary: exactly 2048 characters of JSON is still fine.
		const edge = { k: 'x'.repeat(2048 - '{"k":""}'.length) };
		assert.equal(JSON.stringify(edge).length, 2048);
		assert.deepEqual((await roll(player, host, { expression: '1d6', diceTheme: edge })).diceTheme, edge);
		edge.k += 'x';
		assert.equal((await roll(player, host, { expression: '1d6', diceTheme: edge })).diceTheme, null);
	});

	test('a socket in no session cannot roll', async () => {
		const { host } = await hostAndPlayer(t);
		const stranger = await t.connect();
		const err = once(stranger, 'error');
		stranger.emit('requestDiceRoll', { expression: '1d6', sessionId: 'x' });
		await err;
		await settle();
		assert.equal(received(host, 'diceRollResult').length, 0);
	});

	test('only the last 50 rolls are kept and handed to new joiners, oldest first', async () => {
		const { host, player, created } = await hostAndPlayer(t);
		for (let i = 1; i <= 55; i++) {
			const p = once(host, 'diceRollResult');
			player.emit('requestDiceRoll', { expression: `1d${i + 1}` });
			await p;
		}
		const late = await t.connect();
		const joined = await new Promise((resolve) => {
			late.once('sessionJoined', resolve);
			late.emit('joinSession', { sessionId: created.sessionId, player: { name: 'Late' } });
		});
		assert.equal(joined.diceRolls.length, 50);
		assert.equal(joined.diceRolls[0].expression, '1d7');
		assert.equal(joined.diceRolls[49].expression, '1d56');
		assert.equal(joined.diceRolls[0].playerName, 'Pip');
	});
});
