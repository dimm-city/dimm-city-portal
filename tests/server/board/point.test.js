import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startHub, caughtUp, hostAndPlayer, joinSession, emitAck, received, until } from '../fixtures.js';

const pointed = (socket) => received(socket, 'pointed').map(([data]) => data);
const errors = (socket) => received(socket, 'error').map(([data]) => data.message);

describe('pointing at a place on the board', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub({ limits: { chat: { burst: 4, perSecond: 0.001 } } })));
	after(() => t.close());

	test('the others at the scene are told whose it is and where; nobody else, and nothing of it is kept', async () => {
		const { host, player, created } = await hostAndPlayer(t, 'Ari');
		player.emit('point', { from: [1, 2], to: [30.5, -4], name: 'Dana' });
		await until(() => pointed(host).length, 'the mark');
		const [seat] = received(host, 'playersUpdated').at(-1)[0].players.filter((p) => p.name === 'Ari');
		assert.deepEqual(pointed(host), [{ playerId: seat.id, playerName: 'Ari', from: [1, 2], to: [30.5, -4] }]);
		assert.deepEqual(pointed(player), [], 'the page that pointed shows its own');
		const late = await t.connect();
		await joinSession(late, created.sessionId, 'Late');
		assert.deepEqual(pointed(late), []);

		// The host prepares another scene: what is pointed at on one is not shown on the other
		const { sceneId } = await emitAck(host, 'sceneAdd', { name: 'Cellar' });
		assert.equal((await emitAck(host, 'sceneOpen', { id: sceneId })).ok, true);
		host.emit('point', { from: [0, 0], to: [0, 0] });
		player.emit('point', { from: [5, 5], to: [5, 5] });
		await until(() => pointed(late).length, 'the mark at the table');
		await Promise.all([caughtUp(host), caughtUp(player)]);
		assert.deepEqual([pointed(host).length, pointed(player).length, pointed(late).length], [1, 0, 1]);
	});

	test('what is no place is refused, and so is more than a seat may say', async () => {
		const { host, player } = await hostAndPlayer(t);
		for (const wrong of [undefined, { from: [1, 2] }, { from: [1, 2], to: [1, '2'] }]) player.emit('point', wrong);
		await until(() => errors(player).length === 3, 'three refusals');
		assert.deepEqual(new Set(errors(player)), new Set(['That is no place on the board.']));
		player.emit('point', { from: [1, 2], to: [1, 2] });
		player.emit('point', { from: [1, 2], to: [1, 2] });
		await until(() => errors(player).length === 4, 'the fourth');
		assert.match(errors(player).at(-1), /^That was too fast/);
		assert.equal(pointed(host).length, 1);
	});
});
