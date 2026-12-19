// The Dimm City rule set. Pure: it imports nothing of the Portal and does no I/O, keeps no clock and rolls nothing of
// its own. The Portal's contract for a rule set is in docs/rulesets.md.
import { actions } from './actions.js';
import { dice } from './dice.js';
import { views } from './views.js';

export { LADDER } from './dice.js';

/** The rule set a Portal installs: `createPortalServer(io, { ruleSets: [dimmCity] })`. */
export const dimmCity = { name: 'dimm-city', version: '1.0.0', dice, actions, views };
export default dimmCity;
