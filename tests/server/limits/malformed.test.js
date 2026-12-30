import { test, describe, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
	rawEmit,
	nestedArray,
	startHub,
	createSession,
	joinSession,
	hostAndPlayer,
	received,
	settle,
	once,
	emitAck,
	post,
	addElement,
	strokeElem,
	fenceOf
} from '../fixtures.js';

const EVENTS = [
	'createSession',
	'joinSession',
	'leaveSession',
	'endSession',
	'postCommand',
	'commandsSince',
	'requestDiceRoll'
];

const PAYLOADS = () => [
	undefined,
	null,
	0,
	-1,
	1e308,
	true,
	'x',
	'',
	[],
	[1, 2, 3],
	{},
	{ sessionId: 5 },
	{ sessionId: {} },
	{ sessionId: '__proto__' },
	{ sessionId: 'constructor', player: { name: 'p' } },
	{ sessionId: ['a'], player: 'x' },
	{ name: 5, player: 5 },
	{ name: {}, player: { name: {} } },
	{ name: 'x' }, // createSession with no host/player
	{ name: 'x', host: { name: 'old style host' } },
	{ name: 'x', player: null },
	{ name: 'x', player: [] },
	{ name: 'x', player: { name: '' } },
	{ name: 'x', player: { name: '   ' } },
	{ name: 'x', player: { name: 'y'.repeat(61) } },
	{ player: { name: 'p' } },
	{ data: 5, clientId: 5 },
	{ data: null },
	{ data: [] },
	{ data: 'x', clientId: 'c' },
	{ data: {}, clientId: 'c' },
	{ data: { commandType: 5 }, clientId: 'c' },
	{ data: { commandType: 'union', data: null }, clientId: 'c' },
	{ data: { commandType: 'union', data: { data: [null, 5, 'x', []] } }, clientId: 'c' },
	{ data: { commandType: 'inverse', data: { commandType: 'inverse' } }, clientId: 'c' },
	{ data: { commandType: 'erase', data: [null, 5, {}] }, clientId: 'c' },
	{ data: { commandType: 'add-element', data: { elemData: 'x' } }, clientId: 'c' },
	{ data: { commandType: 'selection-tool-transform', data: { elems: {} } }, clientId: 'c' },
	{ data: { commandType: 'add-element', data: { elemData: { id: {}, name: [] } } }, clientId: {} },
	{ expression: 5 },
	{ expression: {} },
	{ expression: '1dx' },
	{ expression: '3000000d20' },
	{ data: { commandType: 'x', n: nestedArray(1000) }, clientId: 'c' },
	{ expression: '1d20', diceTheme: nestedArray(500) },
	{ expression: '1d20', diceTheme: 'x' },
	{ expression: '1d20', diceTheme: [] },
	{ expression: '1d20', diceTheme: { a: 'x'.repeat(5000) } },
	JSON.parse('{"__proto__": {"polluted": true}, "sessionId": "x"}'),
	function () {} // not sendable, becomes undefined/null on the wire
];

const ACKS = [
	['no ack', (e, p) => [e, p]],
	['ack function', (e, p) => [e, p, () => {}]],
	['non-function ack', (e, p) => [e, p, 'not a function']],
	['object ack', (e, p) => [e, p, {}]]
];

describe('malformed input never takes the hub down', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	let errors;
	before(async () => {
		t = await startHub();
		errors = mock.method(console, 'error', () => {});
	});
	after(async () => {
		mock.restoreAll();
		await t.close();
	});

	const stillWorks = async () => {
		const s = await t.connect();
		const created = await createSession(s, 'After the storm');
		const joiner = await t.connect();
		const joined = await joinSession(joiner, created.sessionId, 'Ok');
		assert.equal(joined.name, 'After the storm');
		assert.equal((await post(s, addElement(strokeElem('ok')))).ok, true);
		joiner.emit('requestDiceRoll', { expression: '1d6' });
		await once(s, 'diceRollResult');
		s.disconnect();
		joiner.disconnect();
	};

	const makeSocket = async (state) => {
		if (state === 'outsider') return t.connect();
		const host = await t.connect();
		const created = await createSession(host);
		if (state === 'host') return host;
		const player = await t.connect();
		await joinSession(player, created.sessionId);
		return player;
	};
	const ENDS_SESSION = new Set(['leaveSession', 'endSession']);

	for (const state of ['outsider', 'player', 'host']) {
		test(`every event with every payload, sender is a ${state}`, async () => {
			for (const event of EVENTS) {
				for (const [ackName, shape] of ACKS) {
					let socket = await makeSocket(state);
					for (const payload of PAYLOADS()) {
						socket.emit(...shape(event, payload));
						// Round trip to prove the server is still serving this socket.
						const resp = await emitAck(socket, 'commandsSince', 0);
						assert.ok(Array.isArray(resp.commands), `${event}/${ackName}`);
						if (ENDS_SESSION.has(event) && state !== 'outsider') {
							socket.disconnect();
							socket = await makeSocket(state);
						}
					}
					socket.disconnect();
				}
			}
			assert.equal(errors.mock.callCount(), 0, 'a handler threw: ' + errors.mock.calls[0]?.arguments);
			await stillWorks();
		});
	}

	test('the original crashers', async () => {
		const s = await t.connect();
		s.emit('joinSession'); // no payload
		s.emit('createSession', { name: 'x' }); // no host
		s.emit('commandsSince', 0); // no callback
		s.emit('commandsSince'); // nothing at all
		await settle();
		const host = await t.connect();
		const created = await createSession(host);
		host.emit('requestDiceRoll', { expression: '1dx' });
		host.emit('requestDiceRoll', { expression: '3000000d20' });
		host.emit('requestDiceRoll');
		host.emit('postCommand');
		host.emit('postCommand', null, null);
		await settle();
		assert.equal(received(host, 'diceRollResult').length, 0);
		assert.equal(errors.mock.callCount(), 0);
		assert.ok((await emitAck(host, 'commandsSince', 0)).commands);
		assert.ok(created.sessionId);
		await stillWorks();
	});

	test('deeply nested and non-finite payloads on every event', async () => {
		const payloads = [
			'['.repeat(20000) + ']'.repeat(20000),
			`{"data":{"commandType":"x","n":${'['.repeat(20000)}${']'.repeat(20000)}},"clientId":"c"}`,
			'{"data":{"commandType":"x","n":1e999},"clientId":"c"}',
			`{"sessionId":"x","name":${'['.repeat(5000)}${']'.repeat(5000)},"player":{"name":1e999}}`,
			'{"expression":"1d20","diceTheme":{"a":[[[[1e999]]]]}}',
			`{"expression":"1d20","diceTheme":${'['.repeat(30000)}${']'.repeat(30000)}}`
		];
		for (const state of ['outsider', 'player', 'host']) {
			for (const event of EVENTS) {
				for (const json of payloads) {
					const s = await makeSocket(state);
					rawEmit(s, event, json);
					await settle(5);
					if (s.connected) assert.ok(Array.isArray((await emitAck(s, 'commandsSince', 0)).commands));
					s.disconnect();
				}
			}
		}
		assert.equal(errors.mock.callCount(), 0, 'a handler threw: ' + errors.mock.calls[0]?.arguments);
		await stillWorks();
	});

	test('malformed handshake auth never crashes or binds', async () => {
		for (const auth of [
			undefined,
			{},
			{ sessionId: '' },
			{ sessionId: 5 },
			{ sessionId: {}, playerId: [], secret: null },
			{ sessionId: '__proto__', playerId: '__proto__', secret: '__proto__' },
			{ sessionId: 'constructor', playerId: 'constructor', secret: 'x' },
			{ sessionId: 'x', playerId: 5, secret: 5 }
		]) {
			const s = await t.connect(auth);
			await settle(30);
			assert.deepEqual(await emitAck(s, 'commandsSince', 0), { commands: [], hasMore: false });
			assert.equal(received(s, 'sessionJoined').length, 0);
			s.disconnect();
		}
		assert.equal(errors.mock.callCount(), 0);
		await stillWorks();
	});

	test('a disconnect storm leaves the hub usable', async () => {
		const { host, player } = await hostAndPlayer(t);
		for (let i = 0; i < 5; i++) {
			player.emit('postCommand', { data: addElement(strokeElem(`s${i}`)), clientId: 'c', seq: i + 1, ...fenceOf(player) });
		}
		player.disconnect();
		host.disconnect();
		await settle();
		await stillWorks();
	});
});
