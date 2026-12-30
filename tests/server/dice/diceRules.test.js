import { test, describe, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Server } from 'socket.io';
import { startHub, createSession, joinSession, received, settle, once } from '../fixtures.js';
import { createPortalServer } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

/** A rule set that has only dice, for a test of what the hub does with them: a table chooses it by its name. */
const gameWith = (dice) => ({ name: 'game', version: '1.0.0', actions: {}, dice });

// Deterministic dice: crypto.randomInt takes values from a queue, then falls back to the real one.
const require = createRequire(import.meta.url);
const nodeCrypto = require('crypto');
const realRandomInt = nodeCrypto.randomInt;
/** @type {number[]} */
const queue = [];
before(() => {
	nodeCrypto.randomInt = function (...args) {
		return queue.length ? /** @type {number} */ (queue.shift()) : realRandomInt.apply(this, args);
	};
	require('module').syncBuiltinESMExports();
});
after(() => {
	nodeCrypto.randomInt = realRandomInt;
	require('module').syncBuiltinESMExports();
});
const dice = (...values) => queue.push(...values);

const PLAIN = '1d20{success}';
const LUCID = '2d20{success}{l}';
const SURREAL = '2d20{success}{s}';

/** Roll from `from` and wait for the result on `on`. */
async function roll(from, on, expression, diceTheme) {
	const p = once(on, 'diceRollResult');
	from.emit('requestDiceRoll', { expression, diceTheme });
	return /** @type {Promise<any>} */ (p);
}

/** A host and two players on a hub with the Dimm City rules. */
async function table(hub) {
	queue.length = 0;
	const host = await hub.connect();
	const created = await createSession(host, undefined, undefined, 'dimm-city');
	const a = await hub.connect();
	const joinedA = await joinSession(a, created.sessionId, 'Ari');
	const b = await hub.connect();
	const joinedB = await joinSession(b, created.sessionId, 'Bo');
	await settle();
	const auth = (j) => ({ sessionId: j.sessionId, playerId: j.player.id, secret: j.secret });
	return { host, a, b, created, joinedA, joinedB, authA: auth(joinedA), authB: auth(joinedB) };
}

describe('Dimm City rules on the hub', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub({ ruleSets: [dimmCity] })));
	after(() => t.close());

	test('a plain check with nothing pending is rolled as asked, with every ruleset field', async () => {
		const s = await table(t);
		dice(12);
		const r = await roll(s.a, s.host, PLAIN);
		assert.deepEqual(
			{ ...r, at: undefined, diceTheme: undefined, sessionId: undefined, playerId: undefined },
			{
				sessionId: undefined,
				playerId: undefined,
				playerName: 'Ari',
				expression: PLAIN,
				result: '1d20{success}@12',
				diceTheme: undefined,
				at: undefined,
				asked: PLAIN,
				name: '1d20',
				dice: [12],
				kept: 12,
				picked: true,
				outcome: 'Success',
				description: 'You do it',
				note: '',
				next: ''
			}
		);
		assert.equal(r.playerId, s.joinedA.player.id);
		assert.equal(typeof r.at, 'number');
	});

	test('a natural 20 makes the next check Lucid whatever standard check is asked; a natural 1 Surreal', async () => {
		const s = await table(t);
		dice(20);
		const first = await roll(s.a, s.host, PLAIN);
		assert.equal(first.outcome, 'Triumph');
		assert.equal(first.next, 'Lucid');
		for (const [asked, expression, note] of [
			[PLAIN, LUCID, 'Lucid carried over'],
			[LUCID, LUCID, ''],
			[SURREAL, PLAIN, 'Lucid and Surreal cancel']
		]) {
			// put the player back into Lucid first
			dice(20);
			await roll(s.a, s.host, PLAIN);
			dice(4, 17);
			const r = await roll(s.a, s.host, asked);
			assert.equal(r.asked, asked);
			assert.equal(r.expression, expression, asked);
			assert.equal(r.note, note, asked);
			queue.length = 0;
		}
		// Surreal
		dice(1);
		const one = await roll(s.b, s.host, PLAIN);
		assert.equal(one.outcome, 'Catastrophe');
		assert.equal(one.next, 'Surreal');
		dice(4, 17);
		const surreal = await roll(s.b, s.host, PLAIN);
		assert.equal(surreal.expression, SURREAL);
		assert.equal(surreal.name, 'Surreal');
		assert.equal(surreal.kept, 4);
		assert.equal(surreal.outcome, 'Failure');
	});

	test('a Lucid roll after a natural 20: fields, the state is used up', async () => {
		const s = await table(t);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(4, 17);
		const r = await roll(s.a, s.host, PLAIN);
		assert.deepEqual(
			{ ...r, at: undefined, diceTheme: undefined, sessionId: undefined, playerId: undefined },
			{
				sessionId: undefined,
				playerId: undefined,
				playerName: 'Ari',
				expression: LUCID,
				result: '2d20{success}{l}@4,17',
				diceTheme: undefined,
				at: undefined,
				asked: PLAIN,
				name: 'Lucid',
				dice: [4, 17],
				kept: 17,
				picked: true,
				outcome: 'Success',
				description: 'You do it',
				note: 'Lucid carried over',
				next: ''
			}
		);
		dice(9);
		const after = await roll(s.a, s.host, PLAIN);
		assert.equal(after.expression, PLAIN, 'used up');
		assert.equal(after.next, '');
	});

	test('a kept 20 on a Lucid roll starts another; a kept 1 flips to Surreal', async () => {
		const s = await table(t);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(3, 20);
		const again = await roll(s.a, s.host, PLAIN);
		assert.equal(again.kept, 20);
		assert.equal(again.next, 'Lucid');
		dice(1, 1);
		const flip = await roll(s.a, s.host, PLAIN);
		assert.equal(flip.expression, LUCID);
		assert.equal(flip.kept, 1);
		assert.equal(flip.next, 'Surreal');
	});

	test('a pending state that turns a plain check into Lucid or Surreal says so; an asked-for roll has no note', async () => {
		const s = await table(t);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(5, 6);
		const lucid = await roll(s.a, s.host, PLAIN);
		assert.deepEqual([lucid.expression, lucid.note, lucid.asked, lucid.name], [LUCID, 'Lucid carried over', PLAIN, 'Lucid']);
		dice(1);
		await roll(s.b, s.host, PLAIN);
		dice(5, 6);
		const surreal = await roll(s.b, s.host, PLAIN);
		assert.deepEqual([surreal.expression, surreal.note], [SURREAL, 'Surreal carried over']);
		// asked for by the player: no note, with or without a pending state of the same kind
		dice(5, 6);
		const askedLucid = await roll(s.a, s.host, LUCID);
		assert.deepEqual([askedLucid.expression, askedLucid.note], [LUCID, '']);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(5, 6);
		const same = await roll(s.a, s.host, LUCID);
		assert.deepEqual([same.expression, same.note], [LUCID, ''], 'same on same needs no note');
		dice(5, 6);
		const askedSurreal = await roll(s.a, s.host, SURREAL);
		assert.deepEqual([askedSurreal.expression, askedSurreal.note], [SURREAL, '']);
		// the cancel note is unchanged
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(5);
		assert.equal((await roll(s.a, s.host, SURREAL)).note, 'Lucid and Surreal cancel');
	});

	test('picked: true when kept is one of the dice, false when it is a total', async () => {
		const s = await table(t);
		const cases = [
			[PLAIN, [12], true],
			[LUCID, [4, 17], true],
			[SURREAL, [4, 17], true],
			['1d6', [3], true],
			['2d20', [4, 17], false],
			['2d20{l}', [4, 17], true],
			['2d20{s}', [4, 17], true],
			['2d20{success}', [4, 17], false],
			['2d20{success}{l}{s}', [1, 20], false]
		];
		for (const [expr, values, picked] of cases) {
			dice(...values);
			const r = await roll(s.a, s.host, expr);
			assert.equal(r.picked, picked, expr);
		}
		dice(4, 17);
		assert.equal((await roll(s.host, s.a, '2d20{success}{l}{s}')).kept, 21);
	});

	test('Lucid and Surreal cancel with a note; the same on the same does not stack', async () => {
		const s = await table(t);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(9);
		const cancel = await roll(s.a, s.host, SURREAL);
		assert.deepEqual([cancel.asked, cancel.expression, cancel.note, cancel.name, cancel.dice.length], [SURREAL, PLAIN, 'Lucid and Surreal cancel', '1d20', 1]);
		assert.equal(cancel.next, '', 'the state was used up');
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(5, 6);
		const same = await roll(s.a, s.host, LUCID);
		assert.deepEqual([same.expression, same.note, same.dice.length], [LUCID, '', 2]);
		dice(1);
		await roll(s.b, s.host, PLAIN);
		dice(5, 6);
		const sameSurreal = await roll(s.b, s.host, SURREAL);
		assert.deepEqual([sameSurreal.expression, sameSurreal.note], [SURREAL, '']);
	});

	test('a roll that is not a check neither uses nor changes the state', async () => {
		const s = await table(t);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		for (const [expr, values] of [
			['2d20', [20, 20]],
			['1d6', [1]],
			['3d6{success}', [1, 1, 1]],
			['2d20{success}', [8, 12]],
			['1d20{success}{l}', [20]],
			['2d20{l}', [1, 1]]
		]) {
			dice(...values);
			const r = await roll(s.a, s.host, expr);
			assert.equal(r.expression, expr);
			assert.equal(r.asked, expr);
			assert.equal(r.outcome, '');
			assert.equal(r.description, '');
			assert.equal(r.note, '');
			assert.equal(r.next, 'Lucid', `${expr} keeps the pending state`);
			assert.ok(!/[{}]/.test(r.name), r.name);
		}
		dice(1, 2);
		const used = await roll(s.a, s.host, PLAIN);
		assert.equal(used.expression, LUCID);
		// and a non-check does not set one
		dice(20, 20);
		const nope = await roll(s.b, s.host, '2d20');
		assert.deepEqual([nope.name, nope.kept, nope.dice, nope.next], ['2d20', 40, [20, 20], '']);
		dice(7);
		assert.equal((await roll(s.b, s.host, PLAIN)).expression, PLAIN);
	});

	test('the host is exempt: rolled as asked, no state, no next', async () => {
		const s = await table(t);
		dice(20);
		const r = await roll(s.host, s.a, PLAIN);
		assert.deepEqual(
			{ ...r, at: undefined, diceTheme: undefined, sessionId: undefined, playerId: undefined },
			{
				sessionId: undefined,
				playerId: undefined,
				playerName: 'Host',
				expression: PLAIN,
				result: '1d20{success}@20',
				diceTheme: undefined,
				at: undefined,
				asked: PLAIN,
				name: '1d20',
				dice: [20],
				kept: 20,
				picked: true,
				outcome: 'Triumph',
				description: 'Best-case outcome, extra impact',
				note: '',
				next: ''
			}
		);
		for (const asked of [PLAIN, LUCID, SURREAL]) {
			dice(1, 1);
			const again = await roll(s.host, s.a, asked);
			assert.equal(again.expression, asked);
			assert.equal(again.note, '');
			assert.equal(again.next, '');
		}
		const back = await t.connect({ sessionId: s.created.sessionId, playerId: s.created.player.id, secret: s.created.secret });
		await settle(40);
		assert.equal(received(back, 'sessionJoined')[0][0].player.diceNext, '');
	});

	test('a modified client that asks for a plain check while Surreal is pending gets a Surreal roll', async () => {
		const s = await table(t);
		dice(1);
		await roll(s.a, s.host, PLAIN);
		dice(18, 6);
		const r = await roll(s.a, s.host, PLAIN);
		assert.equal(r.expression, SURREAL);
		assert.equal(r.kept, 6);
		assert.equal(r.asked, PLAIN);
	});

	test('two tabs of one player rolling back to back: the state is applied once, in order', async () => {
		const s = await table(t);
		const tab2 = await t.connect(s.authA);
		await settle(40);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(4, 17, 9);
		const seen = [];
		s.host.on('diceRollResult', (r) => seen.push(r));
		s.a.emit('requestDiceRoll', { expression: PLAIN });
		tab2.emit('requestDiceRoll', { expression: PLAIN });
		await settle(150);
		assert.equal(seen.length, 2);
		assert.deepEqual(seen.map((r) => r.expression), [LUCID, PLAIN]);
		assert.deepEqual(seen.map((r) => r.next), ['', '']);
		s.host.off('diceRollResult');
	});

	test('the state lives with the seat: reconnect, diceNext, more than 50 rolls by others', async () => {
		const s = await table(t);
		assert.equal(s.joinedA.player.diceNext, '');
		assert.equal(s.created.player.diceNext, '');
		dice(20);
		await roll(s.a, s.host, PLAIN);
		s.a.disconnect();
		await settle(60);
		// 60 rolls by someone else push everything of Ari's out of the 50 recent rolls
		for (let i = 0; i < 60; i++) {
			dice(9);
			await roll(s.b, s.host, PLAIN);
		}
		const back = await t.connect(s.authA);
		await settle(60);
		const joined = received(back, 'sessionJoined')[0][0];
		assert.equal(joined.rejoined, true);
		assert.equal(joined.player.diceNext, 'Lucid');
		assert.equal(joined.diceRolls.length, 50);
		assert.ok(joined.diceRolls.every((r) => r.playerId !== s.joinedA.player.id));
		dice(5, 8);
		const r = await roll(back, s.host, PLAIN);
		assert.equal(r.expression, LUCID);
		// Bo, who only ever rolled 9, has nothing pending.
		assert.equal((await roll(s.b, s.host, PLAIN)).expression, PLAIN);
	});

	test('a new player starts empty and one player\'s state never affects another\'s', async () => {
		const s = await table(t);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(1);
		await roll(s.b, s.host, PLAIN);
		const late = await t.connect();
		const joined = await joinSession(late, s.created.sessionId, 'Cy');
		assert.equal(joined.player.diceNext, '');
		dice(10);
		assert.equal((await roll(late, s.host, PLAIN)).expression, PLAIN);
		dice(5, 6);
		assert.equal((await roll(s.a, s.host, PLAIN)).expression, LUCID);
		dice(5, 6);
		assert.equal((await roll(s.b, s.host, PLAIN)).expression, SURREAL);
		// a second session is separate too
		const host2 = await t.connect();
		const created2 = await createSession(host2, undefined, undefined, 'dimm-city');
		const p2 = await t.connect();
		await joinSession(p2, created2.sessionId, 'Ari');
		dice(5);
		assert.equal((await roll(p2, host2, PLAIN)).expression, PLAIN);
	});

	test('stored rolls in the join payload carry the ruleset fields, and next', async () => {
		const s = await table(t);
		dice(20);
		await roll(s.a, s.host, PLAIN);
		dice(3, 4);
		await roll(s.a, s.host, PLAIN);
		dice(2, 3);
		await roll(s.host, s.a, '2d6');
		const late = await t.connect();
		const joined = await joinSession(late, s.created.sessionId, 'Cy');
		assert.equal(joined.diceRolls.length, 3);
		const [first, second, third] = joined.diceRolls;
		assert.deepEqual([first.name, first.outcome, first.next, first.asked], ['1d20', 'Triumph', 'Lucid', PLAIN]);
		assert.deepEqual([second.name, second.kept, second.next, second.asked], ['Lucid', 4, '', PLAIN]);
		assert.deepEqual(
			[third.name, third.dice, third.kept, third.outcome, third.description, third.note, third.next],
			['2d6', [2, 3], 5, '', '', '', '']
		);
	});

	test('validation of what is asked is unchanged', async () => {
		const s = await table(t);
		for (const bad of ['51d6', '1dx', '3000000d20', 5, null]) {
			const err = once(s.a, 'error');
			s.a.emit('requestDiceRoll', { expression: bad });
			await err;
		}
		await settle();
		assert.equal(received(s.host, 'diceRollResult').length, 0);
	});
});

describe('no ruleset', () => {
	test('the hub rolls what is asked and sends none of the ruleset fields', async () => {
		const t = await startHub();
		try {
			const host = await t.connect();
			const created = await createSession(host);
			const p = await t.connect();
			const joined = await joinSession(p, created.sessionId);
			assert.ok(!('diceNext' in created.player));
			assert.ok(!('diceNext' in joined.player));
			dice(20);
			const r = await roll(p, host, PLAIN);
			assert.deepEqual(Object.keys(r).sort(), ['at', 'diceTheme', 'expression', 'playerId', 'playerName', 'result', 'sessionId']);
			assert.equal(r.result, '1d20{success}@20');
			dice(5);
			assert.equal((await roll(p, host, PLAIN)).expression, PLAIN, 'no carry-over');
			const late = await joinSession(await t.connect(), created.sessionId);
			assert.ok(late.diceRolls.every((x) => !('next' in x) && !('asked' in x)));
		} finally {
			await t.close();
		}
	});
});

describe('a misbehaving ruleset never takes the hub down or changes the state', () => {
	/** A small stateful ruleset whose parts can be broken one at a time. */
	const make = (broken = {}) => ({
		resolve: (asked, state) => broken.resolve?.(asked, state) ?? { expression: asked },
		read: (result) => broken.read?.(result) ?? { name: 'n', dice: [1], kept: 1, picked: true },
		after: (summary, state) => (broken.after ? broken.after(summary, state) : { n: state.n + 1 }),
		label: (state) => (broken.label ? broken.label(state) : state.n ? `n=${state.n}` : '')
	});
	const state0 = () => ({ n: 0 });
	// A new seat's state is '' (the hub does not know the ruleset's shape): treat it as zero.
	const zero = (st) => (st === '' ? state0() : st);
	const withState = (rules) => ({
		...rules,
		resolve: (a, st, w) => rules.resolve(a, zero(st), w),
		after: (s, st, w) => rules.after(s, zero(st), w),
		label: (st) => rules.label(zero(st))
	});

	const cases = {
		'resolve throws': { resolve: () => { throw new Error('boom'); } },
		'resolve mutates the state then throws': { resolve: (a, st) => { st.n = 999; throw new Error('boom'); } },
		'resolve returns a string': { resolve: () => 'nope' },
		'resolve returns null-ish': { resolve: () => ({ expression: undefined }) },
		'resolve returns an invalid expression': { resolve: () => ({ expression: 'banana' }) },
		'resolve returns an over-cap expression': { resolve: () => ({ expression: '51d6' }) },
		'resolve returns too many sides': { resolve: () => ({ expression: '1d1001' }) },
		'resolve returns a modifier, which a rule set does not roll: its read totals': { resolve: () => ({ expression: '1d6+2' }) },
		'resolve returns a non-string note': { resolve: () => ({ expression: '1d6', note: 5 }) },
		'resolve returns a promise': { resolve: () => Promise.resolve({ expression: '1d6' }) },
		'read throws': { read: () => { throw new Error('boom'); } },
		'read returns garbage': { read: () => 'x' },
		'read returns a bad kept': { read: () => ({ name: 'n', dice: [1], kept: 'x' }) },
		'read returns a non-boolean picked': { read: () => ({ name: 'n', dice: [1], kept: 1, picked: 1 }) },
		'read returns bad dice': { read: () => ({ name: 'n', dice: 'x', kept: 1 }) },
		'read returns a non-string outcome': { read: () => ({ name: 'n', dice: [1], kept: 1, outcome: 5 }) },
		'after throws': { after: () => { throw new Error('boom'); } },
		'after returns undefined': { after: () => undefined },
		'after returns something that is not JSON': { after: () => ({ f() {} }) },
		'after returns a huge state': { after: () => 'x'.repeat(5000) },
		'label throws': { label: () => { throw new Error('boom'); } },
		'label returns a number': { label: () => 5 }
	};

	test('the healthy test ruleset rolls, so the cases below fail for their own reason', async () => {
		const t = await startHub({ ruleSets: [gameWith(withState(make()))] });
		try {
			const host = await t.connect();
			const created = await createSession(host, undefined, undefined, 'game');
			const p = await t.connect();
			await joinSession(p, created.sessionId, 'Pat');
			const r = await roll(p, host, '1d6');
			assert.equal(r.next, 'n=1');
			assert.equal(r.name, 'n');
		} finally {
			await t.close();
		}
	});

	for (const [name, broken] of Object.entries(cases)) {
		test(name, async () => {
			const errors = mock.method(console, 'error', () => {});
			const rules = withState(make(broken));
			const t = await startHub({ ruleSets: [gameWith(rules)] });
			try {
				const host = await t.connect();
				const created = await createSession(host, undefined, undefined, 'game');
				const p = await t.connect();
				const joined = await joinSession(p, created.sessionId, 'Pat');
				await settle();
				const err = once(p, 'error');
				p.emit('requestDiceRoll', { expression: '1d6' });
				const e = await err;
				assert.equal(typeof e.message, 'string');
				await settle(60);
				assert.equal(received(host, 'diceRollResult').length, 0, 'nothing broadcast');
				assert.equal(received(p, 'diceRollResult').length, 0);
				// the hub still serves, and the seat is exactly as before
				const back = await t.connect({ sessionId: joined.sessionId, playerId: joined.player.id, secret: joined.secret });
				await settle(40);
				assert.equal(received(back, 'sessionJoined')[0][0].player.diceNext, '');
				const late = await joinSession(await t.connect(), created.sessionId, 'Late');
				assert.deepEqual(late.diceRolls, []);
				assert.ok(errors.mock.callCount() >= 1, 'the failure is logged');
			} finally {
				mock.restoreAll();
				await t.close();
			}
		});
	}

	test('a roll with a modifier at a rule-set table is refused before the rule set is asked, and nothing is logged', async () => {
		const errors = mock.method(console, 'error', () => {});
		let asked = 0;
		const healthy = withState(make());
		const t = await startHub({ ruleSets: [gameWith({ ...healthy, resolve: (...a) => (asked++, healthy.resolve(...a)) })] });
		try {
			const host = await t.connect();
			const created = await createSession(host, undefined, undefined, 'game');
			const p = await t.connect();
			await joinSession(p, created.sessionId, 'Pat');
			await settle();
			const err = once(p, 'error');
			p.emit('requestDiceRoll', { expression: '1d6+3' });
			assert.equal((await err).message, 'A roll at this table takes no modifier.');
			await settle(60);
			assert.deepEqual([asked, errors.mock.callCount(), received(host, 'diceRollResult').length], [0, 0, 0]);
		} finally {
			mock.restoreAll();
			await t.close();
		}
	});

	test('a failed roll leaves the state alone and a later good roll sees it', async () => {
		let breakNow = false;
		const rules = {
			resolve: (asked, st) => {
				if (breakNow) throw new Error('boom');
				return { expression: asked, note: `n was ${st.n}` };
			},
			read: () => ({ name: 'n', dice: [1], kept: 1, picked: true }),
			after: (s, st) => ({ n: st.n + 1 }),
			label: (st) => `n=${st.n}`
		};
		// the hub's seats start with '' so this ruleset treats '' as zero
		const wrapped = {
			...rules,
			resolve: (a, st) => rules.resolve(a, st === '' ? { n: 0 } : st),
			after: (s, st) => rules.after(s, st === '' ? { n: 0 } : st),
			label: (st) => rules.label(st === '' ? { n: 0 } : st)
		};
		mock.method(console, 'error', () => {});
		const t = await startHub({ ruleSets: [gameWith(wrapped)] });
		try {
			const host = await t.connect();
			const created = await createSession(host, undefined, undefined, 'game');
			const p = await t.connect();
			await joinSession(p, created.sessionId, 'Pat');
			assert.equal((await roll(p, host, '1d6')).note, 'n was 0');
			assert.equal((await roll(p, host, '1d6')).next, 'n=2');
			breakNow = true;
			for (let i = 0; i < 3; i++) {
				const err = once(p, 'error');
				p.emit('requestDiceRoll', { expression: '1d6' });
				await err;
			}
			breakNow = false;
			const r = await roll(p, host, '1d6');
			assert.equal(r.note, 'n was 2', 'failed rolls did not advance the state');
			assert.equal(r.next, 'n=3');
		} finally {
			mock.restoreAll();
			await t.close();
		}
	});

	test('dice that are not an object with the four functions make the rule set refused at startup', async () => {
		const good = make();
		for (const dice of ['x', 5, [], () => {}, {}, true, null, { ...good, read: undefined }, { ...good, label: 'x' }]) {
			assert.throws(() => createPortalServer(new Server(), { ruleSets: [gameWith(dice)] }), TypeError, String(dice));
		}
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [gameWith(good)] }));
		assert.doesNotThrow(() => createPortalServer(new Server(), { ruleSets: [{ name: 'plain', version: '1', actions: {} }] }), 'dice are optional');
	});

	test('a class instance works as a ruleset', async () => {
		class Counting {
			note = 'class';
			resolve(asked) {
				return { expression: asked, note: this.note };
			}
			read() {
				return { name: 'n', dice: [1], kept: 1, picked: true };
			}
			after(summary, state) {
				return (state === '' ? 0 : state) + 1;
			}
			label(state) {
				return state ? `n=${state}` : '';
			}
		}
		const t = await startHub({ ruleSets: [gameWith(new Counting())] });
		try {
			const host = await t.connect();
			const created = await createSession(host, undefined, undefined, 'game');
			assert.equal(created.player.diceNext, '');
			const r = await roll(host, host, '1d6');
			assert.deepEqual([r.note, r.next], ['class', 'n=1']);
			assert.equal((await roll(host, host, '1d6')).next, 'n=2');
		} finally {
			await t.close();
		}
	});
});
