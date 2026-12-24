/**
 * What a seat is told when it takes its seat (`sessionCreated`, `sessionJoined`): the table as it may see it, its own seat, the
 * dice rules' next label, a new seat's secret, and the size its commands may have.
 */

import { MAX_PLAYER_COMMAND_JSON, MAX_RULESET_TEXT, Z_SLOTS } from './limits.js';
import { wantsToken } from './seats.js';
import { sessionState } from './views.js';

/** @typedef {import('./types.js').SessionRecord} SessionRecord */
/** @typedef {import('./types.js').PlayerRecord} PlayerRecord */
/** @typedef {import('./types.js').DiceRules} DiceRules */

/**
 * @param {{
 *   io: import('socket.io').Server,
 *   ruleSetOf: (session: SessionRecord) => import('./rulesets.js').RuleSet|undefined,
 *   diceOf: (session: SessionRecord) => DiceRules|null,
 *   wantsSnapshot: (session: SessionRecord) => boolean
 * }} deps - `io`: its engine's largest message decides the largest command
 */
export function createJoinPayload({ io, ruleSetOf, diceOf, wantsSnapshot }) {
	/**
	 * The dice rules' label for a state, '' when the table has none or they misbehave.
	 * @param {SessionRecord} session
	 * @param {unknown} state
	 */
	function safeLabel(session, state) {
		try {
			const text = diceOf(session)?.label(structuredClone(state));
			return typeof text === 'string' && text.length <= MAX_RULESET_TEXT ? text : '';
		} catch {
			return '';
		}
	}

	/** @param {boolean} host */
	function limits(host) {
		const max = /** @type {any} */ (io.engine)?.opts?.maxHttpBufferSize ?? 1e6;
		const bytes = Math.max(0, max - 16384);
		return { maxCommandBytes: host ? bytes : Math.min(bytes, MAX_PLAYER_COMMAND_JSON) };
	}

	/**
	 * @param {SessionRecord} session
	 * @param {PlayerRecord} player
	 * @param {boolean} rejoined
	 * @param {string} [secret] - only when the seat was just made
	 * @param {string|null} [person] - the person the seat's ticket named
	 * @param {number} [zSlot] - the z-index class of the page this goes to (`bind`)
	 */
	function joinPayload(session, player, rejoined, secret, person = null, zSlot = 0) {
		return {
			...sessionState(session, player, person, ruleSetOf(session)),
			epoch: session.epoch,
			now: Date.now(),
			player: {
				id: player.id,
				name: player.name,
				host: player.host,
				tokenComponentId: player.tokenComponentId,
				...(diceOf(session) ? { diceNext: safeLabel(session, player.diceState) } : {})
			},
			...(secret ? { secret } : {}),
			rejoined,
			limits: limits(player.host),
			zSlot,
			zSlots: Z_SLOTS,
			...(player.host && wantsSnapshot(session) ? { snapshotWanted: true } : {}),
			// The seat has no token on the scene the host loaded: its page places one (M16)
			...(wantsToken(session, player) ? { tokenWanted: true } : {})
		};
	}

	return joinPayload;
}
