import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { emitAck, fenceOf, received, strokeElem, until } from './fixtures.js';

export { until };

/** Shared by the persistence tests. */

const tmpDirs = [];
export const tmpDir = async () => {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-store-'));
	tmpDirs.push(dir);
	return dir;
};
/** Pass to `after`. */
export const removeTmpDirs = () => Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true })));

/** A rule set whose dice keep a count, so each seat's pending state is easy to tell apart. */
export const counting = {
	name: 'counting',
	version: '1',
	actions: {},
	dice: {
		resolve: (asked) => ({ expression: asked }),
		read: () => ({ name: 'roll', dice: [1], kept: 1, picked: false }),
		after: (_summary, state, who) => (who.host ? '' : (Number(state) || 0) + 1),
		label: (state) => (state ? `pending ${state}` : '')
	}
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

/**
 * A table's metadata as the hub writes it (`metaOf`), for a test that stores one by hand: every field, `over` in place of any.
 * @param {Record<string, any>} [over]
 */
export const storedMeta = (over = {}) => ({
	name: 'n',
	hostId: 'h',
	sittingId: 'sitting-1',
	sittingEnded: false,
	generation: 'generation-1',
	paused: false,
	api: false,
	owner: null,
	invites: true,
	autoEndDays: null,
	autoDeleteDays: null,
	privateForGuests: true,
	activeAt: Date.now(),
	targets: [],
	gifts: null,
	epochs: [],
	locked: false,
	removed: [],
	players: [{ id: 'h', incarnation: 1, name: 'Dana', host: true, secretHash: 'ab', userId: null, diceState: '' }],
	diceRolls: [],
	chat: [],
	chatId: 0,
	items: [],
	itemsGone: [],
	itemOps: [],
	seq: 0,
	records: [],
	ruleset: null,
	ruleSetName: null,
	files: [],
	closed: null,
	fog: [],
	...over
});
