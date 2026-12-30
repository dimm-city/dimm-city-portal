/**
 * The `limits` option: its defaults (exported by the package as `DEFAULT_LIMITS`) and the check that turns it into the rules a hub
 * uses, and the words a rate limit answers with.
 */

import { isPlainObject } from './values.js';

/** @typedef {import('./rateLimit.js').Rule} Rule */

/**
 * The `limits` option's defaults. A rule is a token bucket: `burst` uses at once, then `perSecond` more each second.
 * Anything set to `Infinity` is off.
 */
export const DEFAULT_LIMITS = {
	connections: 2000,
	sessions: 200,
	totalLogBytes: 1024 * 1024 * 1024,
	unreadBytes: 64 * 1024 * 1024,
	totalUnreadBytes: 1024 * 1024 * 1024,
	addressShare: 0.25,
	playerShare: 0.25,
	createSession: { burst: 10, perSecond: 10 / 3600 },
	joinSession: { burst: 30, perSecond: 0.5 },
	hostCommands: { burst: 600, perSecond: 100 },
	playerCommands: { burst: 60, perSecond: 20 },
	reads: { burst: 100, perSecond: 20 },
	diceRolls: { burst: 10, perSecond: 1 },
	chat: { burst: 10, perSecond: 0.5 },
	fog: { burst: 2002, perSecond: 100 }
};

/**
 * The `limits` option with its defaults: a number or a rule per field, `null` for a rule that is off.
 * @param {unknown} option
 */
export function resolveLimits(option) {
	if (option !== undefined && option !== false && !isPlainObject(option)) {
		throw new TypeError('createPortalServer: limits must be an object or false');
	}
	const given = /** @type {Record<string, any>} */ (option || {});
	/** @type {Record<string, any>} */
	const out = { address: given.address === undefined ? (/** @type {any} */ handshake) => handshake.address : given.address };
	if (typeof out.address !== 'function') throw new TypeError('createPortalServer: limits.address must be a function');
	for (const [key, def] of Object.entries(DEFAULT_LIMITS)) {
		const value = given[key] === undefined ? def : given[key];
		if (typeof def === 'number') {
			if (typeof value !== 'number' || !(value > 0)) throw new TypeError(`createPortalServer: limits.${key} must be a number above 0`);
			out[key] = option === false ? Infinity : value;
			continue;
		}
		if (value !== Infinity && !isPlainObject(value)) throw new TypeError(`createPortalServer: limits.${key} must be { burst, perSecond } or Infinity`);
		const rule = value === Infinity ? null : { ...def, ...value };
		if (rule && !(typeof rule.burst === 'number' && typeof rule.perSecond === 'number' && rule.burst >= 1 && rule.perSecond > 0)) {
			throw new TypeError(`createPortalServer: limits.${key} needs a burst of at least 1 and a perSecond above 0, both numbers`);
		}
		out[key] = option === false || !rule || rule.burst === Infinity || rule.perSecond === Infinity ? null : rule;
	}
	return /** @type {{ address: (handshake: any) => unknown, connections: number, sessions: number, totalLogBytes: number, unreadBytes: number, totalUnreadBytes: number, addressShare: number, playerShare: number, createSession: Rule|null, joinSession: Rule|null, hostCommands: Rule|null, playerCommands: Rule|null, reads: Rule|null, diceRolls: Rule|null, chat: Rule|null, fog: Rule|null }} */ (out);
}

/** @param {number} ms */
export const slowDown = (ms) => {
	const seconds = Math.ceil(ms / 1000);
	return `That was too fast. Try again in ${seconds} second${seconds === 1 ? '' : 's'}.`;
};
/** What an ack says to a request over a rate limit. @param {number} ms */
export const refusal = (ms) => ({ ok: false, error: slowDown(ms), retryAfterMs: ms });
