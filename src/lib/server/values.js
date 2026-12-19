/**
 * Small pure helpers the hub shares: plain-object and name checks, what a value costs against `maxLogBytes`, hashes and digests, and
 * the JSON walk that counts nodes.
 */

import { createHash, timingSafeEqual } from 'crypto';
import { ENTRY_COST, MAX_NAME_LENGTH, NODE_COST } from './limits.js';

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
export function isPlainObject(value) {
	if (value === null || typeof value !== 'object') return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/**
 * @param {unknown} value
 * @returns {string|null} the trimmed name, or null when it is not a valid name
 */
export function cleanName(value) {
	if (typeof value !== 'string') return null;
	const name = value.trim();
	return name.length >= 1 && name.length <= MAX_NAME_LENGTH ? name : null;
}

/**
 * What a command or a snapshot element costs against `maxLogBytes`: its JSON's UTF-8 bytes and a charge per node.
 * @param {number} size
 * @param {number} nodes
 */
export const costOf = (size, nodes) => size + NODE_COST * nodes;
/** What an ownership entry costs against `maxLogBytes`. @param {string} id */
export const entryCost = (id) => jsonBytes(id) + ENTRY_COST;
/** The UTF-8 bytes of a value's JSON: what the board costs is what its export writes (`roomExport.js`, `importLimit`). @param {unknown} v */
export const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v));
/** What a fog operation of JSON length `size` adds to `fogBytes`: its length and a comma. @param {number} size */
export const fogCost = (size) => size + 1;

/** @param {string} secret */
export const hashSecret = (secret) => createHash('sha256').update(secret).digest('hex');

/** What a command asked, as a short digest: an operation id used again for something else is told apart. @param {unknown} data */
export function digestOf(data) {
	try {
		return createHash('sha256').update(JSON.stringify(data) ?? '').digest('base64url');
	} catch {
		return '';
	}
}

/**
 * @param {unknown} given
 * @param {string} expectedHash
 */
export function secretMatches(given, expectedHash) {
	if (typeof given !== 'string') return false;
	const a = createHash('sha256').update(given).digest();
	const b = Buffer.from(expectedHash, 'hex');
	return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * True when `value` is JSON-safe all the way down (null, booleans, finite numbers, strings,
 * arrays, plain objects) and at most `maxDepth` levels deep. Iterative, so depth cannot overflow
 * the stack.
 * @param {unknown} value
 * @param {number} maxDepth
 * @returns {number} the number of nodes (every array, object, string, number, boolean and null),
 *   or -1 when the value is not JSON-safe
 */
export function countJsonNodes(value, maxDepth) {
	let nodes = 0;
	/** @type {[unknown, number][]} */
	const stack = [[value, 1]];
	while (stack.length) {
		const [v, depth] = /** @type {[unknown, number]} */ (stack.pop());
		nodes += 1;
		if (v === null || typeof v === 'boolean' || typeof v === 'string') continue;
		if (typeof v === 'number') {
			if (!Number.isFinite(v)) return -1;
			continue;
		}
		if (depth > maxDepth) return -1;
		if (Array.isArray(v)) {
			for (const item of v) stack.push([item, depth + 1]);
		} else if (isPlainObject(v)) {
			for (const key of Object.keys(v)) stack.push([v[key], depth + 1]);
		} else {
			return -1;
		}
	}
	return nodes;
}

/** @param {number} status @param {string} error @param {Record<string, any>} [more] */
export const fail = (status, error, more = {}) => ({ ok: false, status, error, ...more });
