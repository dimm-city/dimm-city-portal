import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { emitAck, fenceOf, received, strokeElem } from './fixtures.js';

/** Shared by the persistence tests. */

const tmpDirs = [];
export const tmpDir = async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-store-'));
	tmpDirs.push(dir);
	return dir;
};
/** Pass to `after`. */
export const removeTmpDirs = () => Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));

/** Wait for a condition; never a fixed time. */
export async function until(check, what = 'condition') {
	const end = Date.now() + 5000;
	for (;;) {
		const value = await check();
		if (value) return value;
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await new Promise((r) => setTimeout(r, 10));
	}
}

/** A ruleset whose state is a count, so each seat's pending state is easy to tell apart. */
export const counting = {
	id: 'counting',
	resolve: (asked) => ({ expression: asked }),
	read: () => ({ name: 'roll', dice: [1], kept: 1, picked: false }),
	after: (_summary, state, who) => (who.host ? '' : (Number(state) || 0) + 1),
	label: (state) => (state ? `pending ${state}` : '')
};

/** A host or player socket that numbers its commands as a client does. */
export function sender(socket, clientId = 'c1') {
	const me = {
		seq: 0,
		lastId: 0,
		send: async (data) => {
			const ack = await emitAck(socket, 'postCommand', { data, clientId, seq: ++me.seq, ...fenceOf(socket) });
			if (ack.ok) me.lastId = ack.id;
			return ack;
		}
	};
	return me;
}

export const stroke = (id, zIndex = 1) => ({ ...strokeElem(id), zIndex });

/** What a client sees of the log: the commands, the snapshot it points to, and the snapshot's elements. */
export async function readLog(socket) {
	const first = await emitAck(socket, 'commandsSince', 0);
	const elements = [];
	for (let offset = 0; first.snapshot && offset !== null; ) {
		const page = await emitAck(socket, 'snapshotPage', { offset });
		elements.push(...page.elements);
		offset = page.nextOffset;
	}
	const since = first.snapshot?.uptoId ?? 0;
	const commands = [];
	for (let at = since; ; ) {
		const page = await emitAck(socket, 'commandsSince', at);
		commands.push(...page.commands);
		if (!page.hasMore || !page.commands.length) break;
		at = page.commands.at(-1).id;
	}
	return { snapshot: first.snapshot ?? null, elements, commands };
}

export const auth = (payload) => ({ sessionId: payload.sessionId, playerId: payload.player.id, secret: payload.secret });

/** Rejoin with old credentials; resolves with the payload (or the refusal). */
export async function rejoin(hub, payload) {
	const socket = await hub.connect(auth(payload));
	await until(
		() => received(socket, 'sessionJoined').length || received(socket, 'rejoinFailed').length || received(socket, 'rejoinUnavailable').length,
		'a rejoin answer'
	);
	return { socket, joined: received(socket, 'sessionJoined')[0]?.[0], failed: received(socket, 'rejoinFailed').length > 0 };
}

/**
 * Install a snapshot the way a client does.
 * @param {import('socket.io-client').Socket} socket - the host's
 * @param {{ seq: number }} host - what `sender` made for it
 * @param {number} uptoId
 * @param {any[]} elements
 */
export async function compact(socket, host, uptoId, elements) {
	const begin = await emitAck(socket, 'snapshotBegin', { uptoId, clientId: 'c1', seq: host.seq, count: elements.length });
	if (!begin.ok) throw new Error(begin.error);
	const part = await emitAck(socket, 'snapshotPart', { elements });
	if (!part.ok) throw new Error(part.error);
	const end = await emitAck(socket, 'snapshotEnd');
	if (!end.ok) throw new Error(end.error);
}
