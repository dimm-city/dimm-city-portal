/**
 * The machine-readable `code` of the refusals a site must tell apart, sent beside `error` (whose text and the HTTP status do
 * not change). Only these refusals carry one; the table is in `docs/spec.md` (4.11).
 */
export const CODES = Object.freeze({
	/** The sitting's record is at its ordinary budget (`records.js`): only reductions are recorded now. */
	recordFull: 'record_full',
	/** The table's frozen copies and basics are at their 20 MB budget. */
	copyBudgetFull: 'copy_budget_full',
	/** The table holds as many files, or as many bytes of them, as it may. */
	filesFull: 'files_full',
	/** A change of a participation's audience named an audience version that is no longer the current one. */
	staleAudienceVersion: 'stale_audience_version',
	/** The command names a sitting that is not the table's current one, or a generation that is over. */
	staleGeneration: 'stale_generation',
	sittingPaused: 'sitting_paused',
	sittingEnded: 'sitting_ended',
	roomClosed: 'room_closed'
});
