/**
 * Prepared gifts (design section 5a, "Gifts"). A site puts one list of possible gifts in a sitting, private to the host; Give puts
 * one of them on a present participation's sheet. The list is no item and takes no item or board slot. The hub never reads a
 * gift's `data` or a sheet's: the table's rule set's pure `give` makes the sheet's new `data`.
 */

import { CODES } from './codes.js';
import { MAX_ITEM_JSON, dataOk } from './items.js';
import { MAX_NAME_LENGTH } from './limits.js';
import { refusalOf } from './rulesets.js';
import { ID_PATTERN, MAX_SHEET_JSON, MAX_TABLE_COPY_BYTES, full, tableCopyBytes } from './targets.js';
import { cleanName, countJsonNodes } from './values.js';

/** What a sitting's gift list may be as JSON: it is one command's body. */
export const MAX_GIFTS_JSON = 1_000_000;

/** @typedef {{ id: string, name: string, data: unknown }} Gift */

/** A gift list as sent, its names trimmed, or null when it is not one: each gift's data is held to an item's. @param {unknown} list @returns {Gift[]|null} */
export function readGifts(list) {
	if (!Array.isArray(list) || JSON.stringify(list).length > MAX_GIFTS_JSON) return null;
	const gifts = list.map((g) => ({ id: g?.id, name: cleanName(g?.name), data: g?.data ?? null }));
	const ok = gifts.every((g) => typeof g.id === 'string' && ID_PATTERN.test(g.id) && g.name && dataOk(g.data, countJsonNodes));
	return ok && new Set(gifts.map((g) => g.id)).size === gifts.length ? /** @type {Gift[]} */ (gifts) : null;
}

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
	if (!rules?.give) return { error: 'This table’s rule set takes no gifts.', status: 409 };
	let done;
	try {
		done = rules.give({ data: structuredClone(target.sheet.data), gift: structuredClone(gift), entryId: p.op });
	} catch (e) {
		console.error('Portal rule set failed', e);
		return { error: 'The rule set could not do that.', status: 500 };
	}
	const refused = refusalOf(done);
	if (refused) return refused;
	const placed = placeSheetData(session, target, done?.data);
	if ('error' in placed) return placed;
	const { after, targets } = placed;
	return { before: target, after, targets, gift };
}

/**
 * A participation's sheet with the data a rule set made (from `give` or an action): its size is all the Portal checks. Changes nothing.
 * @param {{ gifts: Gift[]|null, targets: Map<string, import('./targets.js').Target> }} session @param {import('./targets.js').Target} target @param {unknown} data
 */
export function placeSheetData(session, target, data) {
	if (countJsonNodes(data, 64) < 0) return { error: 'The rule set gave no sheet.', status: 500 };
	const sheet = { ...target.sheet, data };
	if (JSON.stringify(sheet).length > MAX_SHEET_JSON) return { error: `A sheet is at most ${MAX_SHEET_JSON} bytes of JSON.`, status: 413, code: CODES.copyBudgetFull };
	const after = { ...target, sheet };
	const targets = new Map(session.targets).set(target.id, after);
	if (tableCopyBytes(targets.values(), session.gifts) > MAX_TABLE_COPY_BYTES) return full;
	return { after, targets };
}
