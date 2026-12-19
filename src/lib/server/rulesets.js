/**
 * Rule sets: a table's game rules as a pure module, pinned (name and version) for the sitting. The Portal asks one thing
 * of it, to turn an action into new tracked values; it never reads the frozen copy or a cost itself.
 *
 *   { name, version, actions: { 'game/spend': { who: ['owner'], roll?: (input) => ['1d20'], act: ({ before, sheet, ref, input, rolls }) =>
 *       ({ result, input? }) | ({ error, status? }) } } }
 *
 * `act` must be pure: the same `before`, `sheet`, `ref`, `input` and `rolls` give the same `result`, which is how a
 * record is checked. The Portal rolls the dice `roll` names and records them, so no client sends a result or a roll.
 */

import { valuesOk, withValues } from './targets.js';

const WHO = ['owner', 'host'];
const MAX_INPUT_JSON = 4000;
const MAX_ROLLS = 8;

/** `name@version`, the key a pin is looked up by. @param {{ name: string, version: string }} pin */
export const pinKey = ({ name, version }) => `${name}@${version}`;

/** @typedef {{ name: string, version: string, actions: Record<string, { who: string[], roll?: (input: any) => string[], act: (args: Record<string, any>) => Record<string, any> }> }} RuleSet */

/** The installed rule sets by `name@version`; throws for a module that is not one. @param {unknown} list @returns {Map<string, RuleSet>} */
export function installRuleSets(list) {
	if (list === undefined) return new Map();
	const bad = (/** @type {string} */ why) => new TypeError(`createPortalServer: ruleSets ${why}`);
	if (!Array.isArray(list)) throw bad('must be an array of rule sets');
	const sets = new Map();
	for (const set of /** @type {any[]} */ (list)) {
		if (!set || typeof set.name !== 'string' || typeof set.version !== 'string' || !set.name || !set.version) throw bad('each need a name and a version');
		if (set.name.includes('@') || sets.has(pinKey(set))) throw bad(`name ${pinKey(set)} twice or with an @`);
		const actions = set.actions;
		if (!actions || typeof actions !== 'object') throw bad(`${pinKey(set)} needs actions`);
		for (const [name, a] of Object.entries(actions)) {
			if (!a || typeof a.act !== 'function' || !Array.isArray(a.who) || a.who.length < 1 || a.who.some((/** @type {string} */ w) => !WHO.includes(w)) || (a.roll !== undefined && typeof a.roll !== 'function')) {
				throw bad(`${pinKey(set)}: action ${name} needs who (owner and/or host) and act`);
			}
		}
		sets.set(pinKey(set), set);
	}
	return sets;
}

const isRef = (/** @type {any} */ r) =>
	r && typeof r === 'object' && !Array.isArray(r) && typeof r.abilityId === 'string' && typeof r.actionId === 'string' && (typeof r.revision === 'string' || Number.isFinite(r.revision)) && Object.keys(r).length === 3;

/**
 * Decide an action by the table's rule set. Changes nothing.
 * @param {{ rules: RuleSet|null, target: import('./targets.js').Target, p: Record<string, any>, roll: (expression: string) => number[]|null }} args
 */
export function decideAction({ rules, target, p, roll }) {
	if (!rules) return { error: 'This table has no rule set.', status: 409 };
	const spec = typeof p.action === 'string' && Object.hasOwn(rules.actions, p.action) ? rules.actions[p.action] : null;
	if (!spec) return { error: 'That is not an action of this table\u2019s rule set.', status: 400 };
	if (p.ref !== undefined && !isRef(p.ref)) return { error: 'An action names its ability, the revision and the action: { abilityId, revision, actionId }.', status: 400 };
	const input = p.input ?? {};
	if (input === null || typeof input !== 'object' || Array.isArray(input) || JSON.stringify(input).length > MAX_INPUT_JSON) return { error: 'An action\u2019s input is a small plain object.', status: 400 };
	/** @type {{ dice: string, values: number[] }[]} */
	const rolls = [];
	try {
		const wanted = spec.roll?.(structuredClone(input)) ?? [];
		if (!Array.isArray(wanted) || wanted.length > MAX_ROLLS) throw new Error('bad rolls');
		for (const dice of wanted) {
			const values = roll(dice);
			if (!values) throw new Error('bad dice');
			rolls.push({ dice, values });
		}
		const done = spec.act({ before: structuredClone(target.values), sheet: structuredClone(target.sheet), ref: p.ref, input: structuredClone(input), rolls: structuredClone(rolls) });
		if (done?.error) return { error: String(done.error), status: done.status ?? 400 };
		if (!done || !valuesOk(done.result, new Set(Object.keys(target.values)))) return { error: 'The rule set gave values that are not the participation\u2019s.', status: 500 };
		const after = withValues(target, { ...target.values, ...done.result });
		return {
			before: target,
			after,
			answer: { ok: true, target: target.id, rev: after.rev, values: after.values, rolls },
			record: { type: 'action', target: target.id, data: { action: p.action, ...(p.ref ? { ref: p.ref } : {}), input: done.input ?? input, rolls, rev: after.rev, before: target.values, result: after.values } }
		};
	} catch (e) {
		console.error('Portal rule set failed', e);
		return { error: 'The rule set could not do that.', status: 500 };
	}
}
