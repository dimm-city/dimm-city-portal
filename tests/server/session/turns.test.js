// The turn order: what the host's page makes of it, and what the hub keeps and shows everybody.
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { MAX_TURNS, turnsWithout } from '../../../src/lib/server/turns.js';
import { atTurn, nextTurn, withoutTurn, withTurn } from '../../../src/lib/components/turns.js';
import { caughtUp, emitAck, hostAndPlayer, joinSession, received, removeSeat, startHub } from '../fixtures.js';
import { rejoin, removeTmpDirs, tmpDir } from '../storeFixtures.js';

const names = (turns) => turns.order.map((t) => t.name).join(' ');
const turn = (id, roll = null, more = {}) => ({ id, name: id, roll, ...more });

describe('the turn order on the host’s page', () => {
	test('the highest roll is first, one without a roll last, and equals stay as they came', () => {
		let turns = { round: 0, now: '', order: [turn('ana'), turn('bo'), turn('cy')] };
		for (const t of [turn('bo', 12), turn('ogre', 12), turn('ana', 17), turn('rat', -1)]) turns = withTurn(turns, t);
		assert.equal(names(turns), 'ana bo ogre rat cy');
		assert.equal(turns.now, '', 'nobody’s turn before the first');
	});

	test('it goes round, and counts the rounds', () => {
		let turns = { round: 0, now: '', order: [turn('ana', 3), turn('bo', 2)] };
		const seen = [];
		for (let i = 0; i < 4; i++) {
			turns = nextTurn(turns);
			seen.push(`${turns.round} ${turns.now} ${atTurn(turns).next.name}`);
		}
		assert.deepEqual(seen, ['1 ana bo', '1 bo ana', '2 ana bo', '2 bo ana']);
	});

	test('one who goes on their own turn makes it the next one’s, also the last of the round and the last of all', () => {
		const turns = { round: 1, now: 'bo', order: [turn('ana', 3), turn('bo', 2)] };
		assert.deepEqual(withoutTurn(turns, 'ana'), { round: 1, now: 'bo', order: [turn('bo', 2)] });
		const alone = withoutTurn(turns, 'bo');
		assert.deepEqual(alone, { round: 2, now: 'ana', order: [turn('ana', 3)] });
		const none = withoutTurn(alone, 'ana');
		assert.deepEqual([none.now, none.order], ['', []]);
		assert.equal(withTurn(none, turn('cy', 1)).now, 'cy', 'the first to come back in has the turn');
	});
});

describe('a player who has gone', () => {
	const [ana, ogre, bo] = [turn('ana', 9, { seat: 's1' }), turn('ogre', 5), turn('bo', 3, { seat: 's2' })];
	const order = [ana, ogre, bo];
	test('is in the order no more, and their turn is the next one’s', () => {
		assert.deepEqual(turnsWithout({ round: 2, now: 'ogre', order }, 's1'), { round: 2, now: 'ogre', order: [ogre, bo] });
		assert.deepEqual(turnsWithout({ round: 2, now: 'ana', order }, 's1'), { round: 2, now: 'ogre', order: [ogre, bo] });
		assert.deepEqual(turnsWithout({ round: 2, now: 'bo', order }, 's2'), { round: 3, now: 'ana', order: [ana, ogre] });
		assert.deepEqual(turnsWithout({ round: 0, now: '', order }, 's2'), { round: 0, now: '', order: [ana, ogre] });
		assert.deepEqual(turnsWithout({ round: 1, now: 'bo', order: [bo] }, 's2'), { round: 2, now: '', order: [] });
	});
	test('changes nothing when they were not in it', () => {
		const turns = { round: 1, now: 'ogre', order };
		assert.equal(turnsWithout(turns, 's9'), turns);
		assert.equal(turnsWithout(null, 's1'), null);
	});
});

describe('the turn order at a table', () => {
	const hubs = [];
	const start = async (options) => {
		const hub = await startHub(options);
		hubs.push(hub);
		return hub;
	};
	after(async () => {
		await Promise.all(hubs.map((h) => h.close().catch(() => {})));
		await removeTmpDirs();
	});
	const set = (socket, turns) => emitAck(socket, 'turnsSet', { turns });
	const last = (socket) => received(socket, 'turnsChanged').at(-1)?.[0].turns;

	test('the host’s is sent to everybody, to who joins later and after a restart, until the host ends it', async () => {
		const dir = await tmpDir();
		const first = await start({ storage: createFileStorage(dir) });
		const { host, player, created, joined } = await hostAndPlayer(first);
		assert.equal(joined.turns, null);
		const turns = { round: 2, now: 'a', order: [turn('a', 17, { seat: joined.player.id }), turn('b')] };
		assert.deepEqual(await set(host, turns), { ok: true });
		await caughtUp(player);
		for (const page of [host, player]) assert.deepEqual(last(page), turns);
		assert.deepEqual((await joinSession(await first.connect(), created.sessionId, 'Late')).turns, turns);
		await first.hub.flush();
		await first.close();

		const second = await start({ storage: createFileStorage(dir) });
		const back = await rejoin(second, joined);
		assert.deepEqual(back.joined.turns, turns);
		const again = await rejoin(second, created);
		assert.deepEqual(await set(again.socket, null), { ok: true });
		await caughtUp(back.socket);
		assert.equal(last(back.socket), null);
	});

	test('a player the host removes leaves the order, for everybody', async () => {
		const first = await start();
		const { host, player, created, joined } = await hostAndPlayer(first);
		const other = await first.connect();
		await joinSession(other, created.sessionId, 'Other');
		await set(host, { round: 1, now: 'a', order: [turn('a', 17, { seat: joined.player.id }), turn('b', 3)] });
		await removeSeat(host, joined.player.id);
		await caughtUp(other);
		for (const page of [host, other]) assert.deepEqual(last(page), { round: 1, now: 'b', order: [turn('b', 3)] });
		assert.equal(player.connected, false);
	});

	test('a player, a paused session and what is no turn order change nothing', async () => {
		const { host, player } = await hostAndPlayer(await start());
		const turns = { round: 0, now: '', order: [turn('a')] };
		assert.deepEqual(await set(player, turns), { ok: false, error: 'Only the host can change the turn order.' });
		for (const wrong of [
			undefined,
			'x',
			{ ...turns, order: 'a' },
			{ ...turns, now: 'a' },
			{ ...turns, round: 1 },
			{ ...turns, round: 1.5, now: 'a' },
			{ ...turns, order: [turn('a'), turn('a')] },
			{ ...turns, order: [turn('a', 1.5)] },
			{ ...turns, order: [{ id: 'a', name: ' ', roll: null }] },
			{ ...turns, order: [turn('a', 1, { seat: '' })] },
			{ ...turns, order: Array.from({ length: MAX_TURNS + 1 }, (_, i) => turn(`t${i}`)) }
		]) {
			assert.equal((await set(host, wrong)).ok, false, JSON.stringify(wrong)?.slice(0, 80));
		}
		assert.equal((await emitAck(host, 'pauseSitting', {})).ok, true);
		assert.equal((await set(host, turns)).error, 'The session is paused.');
		assert.equal(last(host), undefined);
	});
});
