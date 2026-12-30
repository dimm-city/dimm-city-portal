import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
	startHub,
	createSession,
	joinSession,
	hostAndPlayer,
	caughtUp,
	received,
	settle,
	post,
	addElement,
	erase,
	inverse,
	placeToken,
	removeSeat,
	imageElem,
	strokeElem,
	selectionTransform
} from '../fixtures.js';

/** The roster of the last `playersUpdated` a socket received. */
const lastRoster = (socket) => received(socket, 'playersUpdated').at(-1)[0].players;

describe('token ids in the roster', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('each page at a table has a z-index class no other connected page has; a page that goes gives its class back', async () => {
		const host = await t.connect();
		const created = await createSession(host);
		const one = await joinSession(await t.connect(), created.sessionId, 'One');
		const twoSocket = await t.connect();
		const two = await joinSession(twoSocket, created.sessionId, 'Two');
		assert.deepEqual([created.zSlot, one.zSlot, two.zSlot], [0, 1, 2]);
		assert.equal(created.zSlots, 2048);
		twoSocket.disconnect();
		await settle();
		const three = await joinSession(await t.connect(), created.sessionId, 'Three');
		assert.equal(three.zSlot, 2, 'the class the page that went had');
		// Another table counts its own pages.
		const other = await createSession(await t.connect());
		assert.equal(other.zSlot, 0);
	});

	test('a player has their colour for as long as they have the seat, whoever goes; a new one has the first that is free', async () => {
		const host = await t.connect();
		const { sessionId, host: { id: hostId } } = await createSession(host);
		const seats = [];
		for (const name of ['One', 'Two', 'Three']) seats.push(await joinSession(await t.connect(), sessionId, name));
		const colours = () => Object.fromEntries(lastRoster(host).map((p) => [p.name, p.colour]));
		await settle();
		assert.deepEqual(colours(), { One: 0, Two: 1, Three: 2 });
		await removeSeat(host, seats[0].player.id);
		await settle();
		assert.deepEqual(colours(), { Two: 1, Three: 2 }, 'nobody changes colour');
		const four = await joinSession(await t.connect(), sessionId, 'Four');
		assert.deepEqual(four.players.map((p) => [p.name, p.colour]), [['Two', 1], ['Three', 2], ['Four', 0]]);
		assert.ok(!four.players.some((p) => p.id === hostId) && !('colour' in four.host));
	});

	test('the join payload and playersUpdated carry token ids; the host is always null', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t);
		assert.equal(created.host.tokenComponentId, null);
		assert.deepEqual(joined.players, [
			{ id: joined.player.id, name: 'Pip', connected: true, tokenComponentId: null, colour: 0 }
		]);
		await post(player, placeToken('tok1'));
		await settle();
		assert.equal(lastRoster(host)[0].tokenComponentId, 'tok1');
		assert.equal(received(host, 'playersUpdated').at(-1)[0].host.tokenComponentId, null);
		// The host's roster says which seats are guests'; a player's says nobody's.
		assert.equal(lastRoster(host)[0].guest, true);
		assert.ok(!('guest' in received(player, 'playersUpdated').at(-1)[0].host));
		const late = await t.connect();
		const second = await joinSession(late, created.sessionId, 'Late');
		const pip = second.players.find((p) => p.name === 'Pip');
		assert.equal(pip.tokenComponentId, 'tok1');
		assert.equal(second.players.find((p) => p.name === 'Late').tokenComponentId, null);
	});

	test('an update is sent on place, remove, undo of remove, host erase and host undo; none on a move', async () => {
		const { host, player } = await hostAndPlayer(t);
		const updates = () => received(host, 'playersUpdated').length;
		const roster = () => lastRoster(host)[0].tokenComponentId;
		const step = async (who, cmd, expectedToken, why) => {
			const before = updates();
			const mine = received(player, 'playersUpdated').length;
			assert.equal((await post(who, cmd)).ok, true, why);
			await settle();
			assert.equal(updates(), before + 1, `${why}: one update`);
			assert.equal(roster(), expectedToken, why);
			assert.equal(received(player, 'playersUpdated').length, mine + 1, `${why}: the player gets it too`);
		};
		await step(player, placeToken('tok1'), 'tok1', 'place');
		await step(player, erase(imageElem('tok1')), null, 'remove');
		await step(player, inverse(erase(imageElem('tok1'))), 'tok1', 'undo of remove');
		await step(host, erase(imageElem('tok1')), null, 'host erase');
		await step(host, inverse(erase(imageElem('tok1'))), 'tok1', 'host undo of erase');

		const before = updates();
		assert.equal((await post(player, selectionTransform('tok1'))).ok, true);
		assert.equal((await post(host, selectionTransform('tok1'))).ok, true);
		assert.equal((await post(host, addElement(strokeElem('s1')))).ok, true);
		await settle();
		assert.equal(updates(), before, 'no update for a move or a command touching no token');
	});

	test('after a player is removed their token is off the board: another player cannot take its id, and no undo of the host brings it back', async () => {
		const { host, player, created, joined } = await hostAndPlayer(t, 'Leaver');
		// Another player is already seated when the leaver goes.
		const other = await t.connect();
		await joinSession(other, created.sessionId, 'Other');
		// 'removed' was taken off the board by the leaver; 'onBoard' was removed and put back.
		await post(player, placeToken('removed'));
		await post(player, erase(imageElem('removed')));
		await post(player, placeToken('onBoard'));
		await post(player, erase(imageElem('onBoard')));
		await post(player, inverse(erase(imageElem('onBoard'))));
		await removeSeat(host, joined.player.id);
		await settle();
		assert.deepEqual(
			lastRoster(host).map((p) => p.name),
			['Other']
		);
		// Every page is told once, the host's too
		for (const page of [host, other]) assert.deepEqual(received(page, 'newCommand').at(-1)[0].data, { commandType: 'erase', data: ['onBoard'] });

		// The seated player can neither take, move nor erase either id.
		for (const id of ['removed', 'onBoard']) {
			for (const cmd of [placeToken(id), selectionTransform(id), erase(imageElem(id))]) {
				const ack = await post(other, cmd);
				assert.equal(ack.ok, false, `${id}: ${cmd.commandType}`);
				assert.equal(ack.tokenComponentId, null);
			}
		}
		// What the host takes back is accepted, for what else was in it, and the token is taken off again on every page
		for (const id of ['removed', 'onBoard']) {
			assert.equal((await post(host, inverse(erase(imageElem(id), strokeElem(`with-${id}`))))).ok, true);
			await caughtUp(other);
			for (const page of [host, other]) assert.deepEqual(received(page, 'newCommand').at(-1)[0].data, { commandType: 'erase', data: [id] });
		}
		await settle();
		assert.equal(lastRoster(host).find((p) => p.name === 'Other').tokenComponentId, null);
	});
});
