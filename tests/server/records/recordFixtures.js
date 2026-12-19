import { createHash } from 'node:crypto';
import { startApi, newSite, openTable, ticketFor, sitWith, putFile, getRaw, png, opId } from '../apiFixtures.js';
import { testRuleSet } from '../testRuleSet.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';

export { opId, png, putFile, getRaw, ticketFor, sitWith };
export { testRuleSet };

/** The digest the design names: SHA-256 over bytes, `sha256:` and lowercase hex. Made here, not by the Portal's own code. */
export const digest = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

/** A frozen copy: one card, two actions (one with a cost, one whose cost is unknown). `rook-small` is the basics' portrait. */
export const SHEET = {
	type: 'test/sheet',
	revision: 41,
	files: ['rook', 'rook-small'],
	data: {
		note: 'MK_COPY_TEXT',
		cards: [
			{
				abilityId: 'ab-207',
				revision: 3,
				name: 'Ghost Step',
				actions: [
					{ actionId: 'act-1', label: 'Step through', cost: { ap: 2 } },
					{ actionId: 'act-2', label: 'Carry another', cost: null }
				]
			}
		]
	}
};
export const START = { hp: 9, ap: 4, credits: 1 };

/**
 * A site's table c12 with the test rule set pinned, the files `rook` and `rook-small`, seats ana and bo, and helpers to
 * play it: `register` puts ana's participation, `pause`/`resume`/`end` move the sitting and keep the fence, `read` fetches a
 * frozen sitting's record, `bearer` makes a seat's credential.
 */
export async function world({ dir, ...options } = {}, room = 'c12', ruleSets = [testRuleSet]) {
	// `dir`: keep the table in files there, so that `restart` finds it again.
	const start = () => startApi({ ruleSets, ...options, ...(dir ? { storage: createFileStorage(dir) } : {}) });
	let api = await start();
	const site = await newSite(api, 'Site A');
	const table = await openTable(api, site, room, {}, { ruleset: { name: testRuleSet.name, version: testRuleSet.version } });
	await putFile(api, table, 'rook');
	await putFile(api, table, 'rook-small', png(1));
	const ana = await table.seat('ana');
	const bo = await table.seat('bo');
	const t = { ...api, api, site, table, ana, bo, room };
	/** The Portal stops after its writes and starts again on the same storage: the same keys, tables and files. */
	t.restart = async () => {
		await api.hub.flush();
		await api.close();
		api = await start();
		Object.assign(t, api, { api });
		table.api = api;
	};
	t.bearer = (seat, inc, person) => `Bearer ${ticketFor(table, seat, inc, person)}`;
	t.asAna = () => t.bearer('ana', ana.incarnation, 'p-ana');
	t.asBo = () => t.bearer('bo', bo.incarnation, 'p-bo');
	t.asHost = () => t.bearer('host', 1, 'p-host');
	t.sit = async (seat, inc, person) => (await sitWith(t, ticketFor(table, seat, inc, person))).socket;
	t.put = (id, body = {}) => table.send('PUT', `/targets/${id}`, body);
	t.register = (id = 'hero', body = {}) =>
		t.put(id, { seat: 'ana', incarnation: ana.incarnation, person: 'p-ana', audience: ['ana'], basics: { name: 'Rook', portrait: 'file:rook-small' }, values: { ...START }, sheet: SHEET, ...body });
	/** An action as a seat: `as` is a credential. The operation id is fresh unless the body names one. */
	t.act = (target, action, body = {}, as = t.asAna()) => table.send('POST', `/targets/${target}/actions`, { action, ...body }, as);
	t.sitting = async (state, path = `/sittings/${table.sitting}`) => {
		const answer = await table.send('PATCH', path, { state });
		if (answer.status === 200 && state === 'active') table.generation = answer.body.generation;
		return answer;
	};
	t.pause = () => t.sitting('paused');
	t.resume = () => t.sitting('active');
	t.end = () => t.sitting('ended');
	/** A room as the operator sees it. */
	t.view = async () => (await api.call(api.operator, 'GET', `/rooms/${room}`)).body;
	/** The record of a frozen sitting, read as the site does: the header, the bytes and the operations parsed. */
	t.read = async (sitting = table.sitting, key = site.key) => {
		const header = await api.call(key, 'GET', `/rooms/${room}/sittings/${sitting}/record`);
		const raw = await getRaw(api, key, `/rooms/${room}/sittings/${sitting}/record/operations`);
		return { header: header.body, status: header.status, text: raw.text, type: raw.type, ops: raw.text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
	};
	t.exported = (sitting = table.sitting) => getRaw(api, site.key, `/rooms/${room}/export?sitting=${sitting}`);
	return t;
}

/** Import `exported` on a Portal of its own, as `room`. Resolves with that Portal, its site and the answer. */
export async function importOn(exported, room = 'c12') {
	const other = await startApi({ ruleSets: [testRuleSet] });
	const site = await newSite(other);
	const answer = await other.hub.handler(new Request(`http://portal.test/api/rooms/${room}/export`, { method: 'PUT', headers: { authorization: `Bearer ${site.key}`, 'content-type': 'application/json' }, body: exported.bytes }), { base: '/api' });
	return { other, site, status: answer.status, body: await answer.json() };
}
