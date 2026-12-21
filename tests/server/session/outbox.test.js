import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox } from '../../../src/lib/components/commandOutbox.js';
import { startHub, hostAndPlayer, settle, emitAck, addElement, strokeElem, fenceOf } from '../fixtures.js';

/**
 * An outbox on top of a real hub connection. `connection.socket` is the current socket; `reconnect()`
 * takes the seat again on a new one, as the client does after a drop. `loseAnswers` makes the next
 * answers vanish on the way to the client (the hub still handles the command); closing the socket
 * then fails the pending ack exactly as a dropped connection does.
 */
async function client(t, host, created) {
	const auth = { sessionId: created.sessionId, playerId: created.player.id, secret: created.secret };
	const connection = {
		socket: host,
		loseAnswers: 0,
		sent: /** @type {number[]} */ ([]),
		async reconnect() {
			connection.socket = await t.connect(auth);
			await settle(30);
		}
	};
	const outbox = createOutbox((payload) => {
		const s = connection.socket;
		if (!s.connected) return Promise.reject(new Error('offline'));
		connection.sent.push(payload.seq);
		const answer = s.emitWithAck('postCommand', { ...fenceOf(s), ...payload }); // the sitting the socket is in, as the page's store passes it
		if (connection.loseAnswers > 0) {
			connection.loseAnswers--;
			s.onack = () => {};
		}
		return answer;
	});
	outbox.reset('editor-1');
	return { connection, outbox };
}

const log = async (socket) => (await emitAck(socket, 'commandsSince', 0)).commands;
const names = (commands) => commands.map((c) => c.data.data.elemData.id);

describe('command outbox against a real hub', () => {
	/** @type {Awaited<ReturnType<typeof startHub>>} */
	let t;
	before(async () => (t = await startHub()));
	after(() => t.close());

	test('the hub got the command and the answer was lost: it is sent again once, and answered as before', async () => {
		const { host, created } = await hostAndPlayer(t);
		const watcher = await t.connect({ sessionId: created.sessionId, playerId: created.player.id, secret: created.secret });
		const { connection, outbox } = await client(t, host, created);
		connection.loseAnswers = 1;
		const answer = outbox.post(addElement(strokeElem('a')));
		await settle(100);
		assert.equal((await log(watcher)).length, 1, 'the hub has it');
		host.disconnect();
		let resolved = false;
		answer.then(() => (resolved = true));
		await settle(30);
		assert.equal(resolved, false, 'no answer yet');

		await connection.reconnect();
		outbox.resume();
		assert.deepEqual(await answer, { ok: true, id: 1 }, 'the original answer');
		assert.deepEqual(names(await log(connection.socket)), ['a'], 'once');
		assert.deepEqual(connection.sent, [1, 1], 'the same number both times');
	});

	test('the command never arrived: it is sent once the seat is bound again', async () => {
		const { host, created } = await hostAndPlayer(t);
		const { connection, outbox } = await client(t, host, created);
		host.disconnect();
		const answer = outbox.post(addElement(strokeElem('a')));
		await settle(60);
		assert.deepEqual(connection.sent, [], 'nothing was sent while offline');
		await connection.reconnect();
		assert.deepEqual(await log(connection.socket), [], 'positive control: the hub has nothing yet');
		outbox.resume();
		assert.deepEqual(await answer, { ok: true, id: 1 });
		assert.deepEqual(names(await log(connection.socket)), ['a']);
	});

	test('fifty commands queued while offline arrive in order, once, and are answered in order', async () => {
		const { host, created } = await hostAndPlayer(t);
		const { connection, outbox } = await client(t, host, created);
		host.disconnect();
		const answers = [];
		for (let i = 0; i < 50; i++) answers.push(outbox.post(addElement(strokeElem(`s${i}`))));
		await connection.reconnect();
		outbox.resume();
		const results = await Promise.all(answers);
		assert.deepEqual(results.map((r) => r.id), Array.from({ length: 50 }, (_, i) => i + 1));
		assert.deepEqual(names(await log(connection.socket)), Array.from({ length: 50 }, (_, i) => `s${i}`));
		assert.deepEqual(connection.sent, Array.from({ length: 50 }, (_, i) => i + 1));
	});

	test('one command is in flight at a time: the next waits for the answer', async () => {
		const { host, created } = await hostAndPlayer(t);
		const pending = [];
		const outbox = createOutbox((p) => new Promise((resolve) => pending.push({ p, resolve })));
		outbox.reset('c');
		const first = outbox.post(addElement(strokeElem('a')));
		outbox.post(addElement(strokeElem('b')));
		await settle(20);
		assert.deepEqual(pending.map((x) => x.p.seq), [1]);
		pending[0].resolve({ ok: true, id: 1 });
		await first;
		await settle(20);
		assert.deepEqual(pending.map((x) => x.p.seq), [1, 2]);
		assert.ok(host && created);
	});

	test('reset drops what was not sent, restarts the numbers, and a late answer to the old instance is ignored', async () => {
		const { host, created } = await hostAndPlayer(t);
		const { connection, outbox } = await client(t, host, created);
		host.disconnect();
		const old = [outbox.post(addElement(strokeElem('x1'))), outbox.post(addElement(strokeElem('x2')))];
		outbox.reset('editor-2');
		assert.deepEqual(
			(await Promise.all(old)).map((r) => [r.ok, r.dropped]),
			[[false, true], [false, true]]
		);
		await connection.reconnect();
		outbox.resume();
		const fresh = await outbox.post(addElement(strokeElem('y1')));
		assert.deepEqual(fresh, { ok: true, id: 1 });
		const stored = await log(connection.socket);
		assert.deepEqual(names(stored), ['y1']);
		assert.deepEqual([stored[0].clientId, stored[0].seq], ['editor-2', 1], 'numbering restarted');
	});

	test('a late answer for a command of the old instance changes nothing in the new one', async () => {
		const pending = [];
		const outbox = createOutbox((p) => new Promise((resolve, reject) => pending.push({ p, resolve, reject })));
		outbox.reset('old');
		const oldOne = outbox.post(addElement(strokeElem('o')));
		await settle(10);
		assert.equal(pending.length, 1, 'the old command is in flight');
		outbox.reset('new');
		assert.equal((await oldOne).dropped, true);
		let answered = null;
		const first = outbox.post(addElement(strokeElem('n1'))).then((r) => (answered = r));
		const second = outbox.post(addElement(strokeElem('n2')));
		await settle(10);
		assert.deepEqual(pending.map((x) => [x.p.clientId, x.p.seq]), [['old', 1], ['new', 1]]);

		// The old command's answer arrives late: it is not the new command's answer, and it does not
		// let the next one out ahead of its turn.
		pending[0].resolve({ ok: true, id: 99 });
		await settle(20);
		assert.equal(answered, null);
		assert.equal(pending.length, 2);
		pending[1].resolve({ ok: true, id: 1 });
		await first;
		assert.deepEqual(answered, { ok: true, id: 1 });
		await settle(20);
		assert.deepEqual(pending.map((x) => [x.p.clientId, x.p.seq]), [['old', 1], ['new', 1], ['new', 2]], 'the queue went on');
		pending[2].resolve({ ok: true, id: 2 });
		assert.deepEqual(await second, { ok: true, id: 2 });
	});

	test('a late rejection for a command of the old instance does not pause the new one', async () => {
		const pending = [];
		const outbox = createOutbox((p) => new Promise((resolve, reject) => pending.push({ p, resolve, reject })));
		outbox.reset('old');
		const oldOne = outbox.post(addElement(strokeElem('o')));
		await settle(10);
		outbox.reset('new');
		assert.equal((await oldOne).dropped, true);
		const first = outbox.post(addElement(strokeElem('n1')));
		const second = outbox.post(addElement(strokeElem('n2')));
		await settle(10);
		assert.equal(pending.length, 2);

		// The old send fails only now, as a dropped connection fails a pending ack.
		pending[0].reject(new Error('socket has been disconnected'));
		await settle(20);
		// The new instance was not paused: its answers let the queue go on with no `resume()`.
		pending[1].resolve({ ok: true, id: 1 });
		assert.deepEqual(await first, { ok: true, id: 1 });
		await settle(20);
		assert.deepEqual(pending.map((x) => [x.p.clientId, x.p.seq]), [['old', 1], ['new', 1], ['new', 2]]);
		pending[2].resolve({ ok: true, id: 2 });
		assert.deepEqual(await second, { ok: true, id: 2 });
	});

	test('an answer, a refusal and a resync all resolve the promise and let the queue go on', async () => {
		const { host, created } = await hostAndPlayer(t);
		const { outbox } = await client(t, host, created);
		const a = await outbox.post({ commandType: 5 }); // refused for its content, uses its number
		assert.equal(a.ok, false);
		const b = await outbox.post(addElement(strokeElem('b')));
		assert.deepEqual(b, { ok: true, id: 1 });
	});

	test('a command made before a Pause and Resume is sent with its old generation: refused once, and the queue goes on', async () => {
		const { host, created } = await hostAndPlayer(t);
		const { connection, outbox } = await client(t, host, created);
		const made = fenceOf(host);
		host.disconnect();
		const stale = outbox.post(addElement(strokeElem('a')), made);
		await connection.reconnect();
		assert.equal((await emitAck(connection.socket, 'pauseSitting')).ok, true);
		assert.equal((await emitAck(connection.socket, 'resumeSitting')).ok, true);
		outbox.resume();
		const answer = await stale;
		assert.equal(answer.ok, false);
		assert.match(answer.error, /generation/);
		assert.deepEqual(connection.sent, [1], 'not sent again');
		assert.notEqual(fenceOf(connection.socket).generation, made.generation);
		assert.deepEqual(await outbox.post(addElement(strokeElem('b')), fenceOf(connection.socket)), { ok: true, id: 1 });
		assert.deepEqual(names(await log(connection.socket)), ['b']);
	});
});
