/**
 * The machine-readable `code` of the refusals a site must tell apart, sent beside `error` (whose text and the HTTP status do
 * not change). Only these refusals carry one; the table is in `docs/spec.md` (4.11).
 */
export const CODES = Object.freeze({
	/** The sitting's record does not take the operation (`records.js`): an ordinary one past the ordinary budget, a reduction past the caps. */
	recordFull: 'record_full',
	/** A paused room has no room left in its record for the reductions it still needs: its import, or its Resume, is refused (End and a close are not). */
	reserveMissing: 'reserve_missing',
	/** The table's sheets and basics are at their 20 MB budget. */
	copyBudgetFull: 'copy_budget_full',
	/** The table holds as many files, or as many bytes of them, as it may. */
	filesFull: 'files_full',
	/** A change of a participation's audience named an audience version that is no longer the current one. */
	staleAudienceVersion: 'stale_audience_version',
	/** The command names a sitting that is not the table's current one, or a generation that is over. */
	staleGeneration: 'stale_generation',
	sittingPaused: 'sitting_paused',
	/** The command names the table's current sitting, and it has ended (another sitting is `staleGeneration`). */
	sittingEnded: 'sitting_ended',
	roomClosed: 'room_closed'
});

/**
 * The code of the refusal "That session has ended.": `sitting_ended` when the command names the table's current sitting and
 * it has ended, `stale_generation` when it names another (an earlier one, or none the table has).
 * @param {SessionRecord} session @param {unknown} sitting
 */
export const endedCode = (session, sitting) => (sitting === session.sittingId ? CODES.sittingEnded : CODES.staleGeneration);

/** A socket's refusal on a sitting that is paused or, on an API table, ended: its words and its code. @param {SessionRecord} session */
export const frozenRefusal = (session) =>
	session.paused ? { error: 'The session is paused.', code: CODES.sittingPaused } : { error: 'That session has ended.', code: CODES.sittingEnded };
