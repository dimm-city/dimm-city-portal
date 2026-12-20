/**
 * Prepared gifts (design section 5a, "Gifts"). A site puts one list of possible gifts in a sitting, private to the host; Give puts
 * one of them on a present participation's sheet. The list is no item and takes no item or board slot. The hub never reads a
 * gift's `data` or a sheet's: the table's rule set's pure `give` makes the sheet's new `data`.
 */

import { CODES } from './codes.js';
import { MAX_ITEM_JSON } from './items.js';
import { MAX_NAME_LENGTH } from './limits.js';
import { MAX_SHEET_JSON, MAX_TABLE_COPY_BYTES, tableCopyBytes } from './targets.js';
import { countJsonNodes, isPlainObject } from './values.js';

/** What a sitting's gift list may be as JSON: it is one command's body. */
export const MAX_GIFTS_JSON = 1_000_000;
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_ERROR_LENGTH = 300;

/** @typedef {{ id: string, name: string, data: unknown }} Gift */

/** A gift list as sent, cleaned, or null when it is not one. @param {unknown} list @returns {Gift[]|null} */
export function readGifts(list) {
	if (!Array.isArray(list) || JSON.stringify(list).length > MAX_GIFTS_JSON) return null;
	const ids = new Set();
	/** @type {Gift[]} */
	const gifts = [];
	for (const g of list) {
		if (!isPlainObject(g) || Object.keys(g).some((k) => !['id', 'name', 'data'].includes(k))) return null;
		const name = typeof g.name === 'string' ? g.name.trim() : '';
		if (typeof g.id !== 'string' || !ID.test(g.id) || ids.has(g.id) || name.length < 1 || name.length > MAX_NAME_LENGTH) return null;
		const data = g.data ?? null;
		if (countJsonNodes(data, 64) < 0 || JSON.stringify(data).length > MAX_ITEM_JSON) return null;
		ids.add(g.id);
		gifts.push({ id: g.id, name, data });
	}
	return gifts;
}

const full = { error: `The table's sheets, basics and gift list may be ${MAX_TABLE_COPY_BYTES} bytes in all.`, status: 413, code: CODES.copyBudgetFull };

/**
 * The sitting's gift list: taken once. Changes nothing.
 * @param {{ gifts: Gift[]|null, targets: Map<string, import('./targets.js').Target> }} session @param {Record<string, any>} p
 */
export function decideGiftList(session, p) {
	if (session.gifts) return { error: 'This sitting has its gift list already.', status: 409 };
	const gifts = readGifts(p.gifts);
	if (!gifts) return { error: `Gifts are a list of { id, name, data }: unique ids of 1 to 128 letters, digits, - or _, a name of 1 to ${MAX_NAME_LENGTH} characters, data of at most ${MAX_ITEM_JSON} bytes of JSON, ${MAX_GIFTS_JSON} bytes in all.`, status: 400 };
	if (tableCopyBytes(session.targets.values(), gifts) > MAX_TABLE_COPY_BYTES) return full;
	return { gifts };
}

/**
 * Give one prepared gift to a present participation: its sheet as the rule set's `give` leaves it. Changes nothing.
 * @param {{ gifts: Gift[]|null, targets: Map<string, import('./targets.js').Target> }} session @param {Record<string, any>} p
 * @param {import('./rulesets.js').RuleSet|undefined} rules
 */
export function decideGift(session, p, rules) {
	const gift = session.gifts?.find((g) => g.id === p.gift);
	if (!gift) return { error: 'No such gift.', status: 404 };
	const target = typeof p.target === 'string' ? session.targets.get(p.target) : undefined;
	if (!target) return { error: 'No such participation.', status: 404 };
	if (target.state === 'left') return { error: 'That participation has left.', status: 409 };
	if (!target.sheet) return { error: 'That participation has no sheet.', status: 409 };
	if (typeof rules?.give !== 'function') return { error: 'This table’s rule set takes no gifts.', status: 409 };
	let done;
	try {
		done = rules.give({ data: structuredClone(target.sheet.data), gift: structuredClone(gift), entryId: p.op });
	} catch (e) {
		console.error('Portal rule set failed', e);
		return { error: 'The rule set could not do that.', status: 500 };
	}
	if (isPlainObject(done) && typeof done.error === 'string') {
		const status = Number.isInteger(done.status) && done.status >= 400 && done.status <= 499 ? done.status : 400;
		return { error: done.error.slice(0, MAX_ERROR_LENGTH) || 'The rule set refused that.', status };
	}
	if (!isPlainObject(done) || !('data' in done) || countJsonNodes(done.data, 64) < 0) return { error: 'The rule set gave no sheet.', status: 500 };
	const sheet = { ...target.sheet, data: done.data };
	if (JSON.stringify(sheet).length > MAX_SHEET_JSON) return { error: `A sheet is at most ${MAX_SHEET_JSON} bytes of JSON.`, status: 413, code: CODES.copyBudgetFull };
	const after = { ...target, sheet };
	const targets = new Map(session.targets).set(target.id, after);
	if (tableCopyBytes(targets.values(), session.gifts) > MAX_TABLE_COPY_BYTES) return full;
	return { before: target, after, targets, gift };
}
