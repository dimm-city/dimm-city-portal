import { startApi, newSite, openTable, ticketFor, sitWith, getRaw, opId } from '../apiFixtures.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';
import { testRuleSet } from '../testRuleSet.js';

export { opId, dimmCity, testRuleSet };

/** What a rule set is exercised with: a sheet with a card (one fixed cost, one unknown, one range), the starting values, and one refusal of each kind. */
export const SAMPLES = {
	'dimm-city': {
		set: dimmCity,
		start: { hp: 9, ap: 4, dreamCredits: 1 },
		sheet: {
			type: 'dimm-city/citizen-file',
			revision: 41,
			files: [],
			data: {
				cards: [
					{
						abilityId: 'ab-207',
						revision: 3,
						name: 'Ghost Step',
						display: 'Ghost Step',
						actions: [
							{ actionId: 'act-1', label: 'Step through', cost: { ap: 2 } },
							{ actionId: 'act-2', label: 'Carry another', cost: null },
							{ actionId: 'act-3', label: 'Push', cost: { ap: { min: 1, max: 3 } } }
						]
					}
				],
				gear: [{ name: 'Radio' }],
				augs: []
			}
		},
		use: 'dimm-city/use',
		spend: 'dimm-city/spend',
		award: { action: 'dimm-city/award', input: { dreamCredits: 2, note: 'a clever plan' } },
		overdraft: { action: 'dimm-city/spend', input: { ap: 99 } }
	},
	test: {
		set: testRuleSet,
		start: { hp: 9, ap: 4, credits: 1 },
		sheet: {
			type: 'test/sheet',
			revision: 41,
			files: [],
			data: { cards: [{ abilityId: 'ab-207', revision: 3, name: 'Ghost Step', actions: [{ actionId: 'act-1', label: 'Step through', cost: { ap: 2 } }, { actionId: 'act-2', label: 'Carry another', cost: null }] }] }
		},
		use: 'test/use',
		spend: 'test/spend',
		award: { action: 'test/award', input: { credits: 2, note: 'a clever plan' } },
		overdraft: { action: 'test/spend', input: { ap: 99 } }
	}
};
export const REF = { abilityId: 'ab-207', revision: 3, actionId: 'act-1' };
export const NO_COST = { abilityId: 'ab-207', revision: 3, actionId: 'act-2' };

/**
 * A site's table c12 that plays by `sample.set`, chosen as the table's setting at open and pinned by the Start, with seats ana
 * and bo. `register` puts ana's participation, `act` takes an action as a seat, `pause` freezes the sitting, `read` fetches its
 * record. `ruleSets` is what the Portal has installed (default: the sample's own); `dir` keeps the table in files.
 */
export async function table(sample, { ruleSets = [sample.set], dir, settings = { settings: { ruleset: sample.set.name } }, start = {}, ...hubOptions } = {}) {
	const api = await startApi({ ruleSets, ...(dir ? { storage: createFileStorage(dir) } : {}), ...hubOptions });
	const site = await newSite(api, 'Site A');
	const room = await openTable(api, site, 'c12', settings, start);
	const ana = await room.seat('ana');
	const bo = await room.seat('bo');
	const t = { api, site, room, ana, bo, sample, close: api.close };
	t.bearer = (seat, inc, person) => `Bearer ${ticketFor(room, seat, inc, person)}`;
	t.asAna = () => t.bearer('ana', ana.incarnation, 'p-ana');
	t.asBo = () => t.bearer('bo', bo.incarnation, 'p-bo');
	t.asHost = () => t.bearer('host', 1, 'p-host');
	t.sit = async (seat, inc, person) => (await sitWith(api, ticketFor(room, seat, inc, person))).socket;
	t.register = (id = 'hero', body = {}) =>
		room.send('PUT', `/targets/${id}`, { seat: 'ana', incarnation: ana.incarnation, person: 'p-ana', audience: ['ana'], basics: { name: 'Rook' }, values: { ...sample.start }, sheet: sample.sheet, ...body });
	t.act = (target, action, body = {}, as = t.asAna()) => room.send('POST', `/targets/${target}/actions`, { action, ...body }, as);
	t.pause = async () => (await room.send('PATCH', `/sittings/${room.sitting}`, { state: 'paused' }));
	t.view = async () => (await api.call(api.operator, 'GET', '/rooms/c12')).body;
	t.read = async () => {
		const header = await api.call(site.key, 'GET', `/rooms/c12/sittings/${room.sitting}/record`);
		const raw = await getRaw(api, site.key, `/rooms/c12/sittings/${room.sitting}/record/operations`);
		return { header: header.body, ops: raw.text.split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
	};
	return t;
}
