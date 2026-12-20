// The Dimm City rule set. Pure: it imports nothing of the Portal and does no I/O, keeps no clock and rolls nothing of
// its own. The Portal's contract for a rule set is in docs/rulesets.md.
import { actions } from './actions.js';
import { dice } from './dice.js';
import { views } from './views.js';

/**
 * A prepared gift put on a character's sheet: its data, a gear entry the site prepared, goes at the end of the sheet's `gear`,
 * with the Give's operation id as the entry's own id and the gift's id. Nothing else of the sheet changes.
 * @param {{ data: any, gift: { id: string, data: any }, entryId: string }} args
 */
export function give({ data, gift, entryId }) {
	if (data === null || typeof data !== 'object' || Array.isArray(data)) return { error: 'This sheet has no place for gear.', status: 409 };
	if (data.gear !== undefined && !Array.isArray(data.gear)) return { error: 'This sheet has no place for gear.', status: 409 };
	const entry = gift.data !== null && typeof gift.data === 'object' && !Array.isArray(gift.data) ? gift.data : {};
	return { data: { ...data, gear: [...(data.gear ?? []), { ...entry, entryId, gift: gift.id }] } };
}

/** The rule set a Portal installs: `createPortalServer(io, { ruleSets: [dimmCity] })`. */
export const dimmCity = { name: 'dimm-city', version: '1.0.0', dice, actions, give, views };
export default dimmCity;
