// The Portal's refusals that a person at a table can cause and that are written for the API's callers, in that person's words.
// The API's own texts stay as they are; the screens show every refusal through `inWords`.
export const WORDS = new Map([
	['No such seat.', 'That player has already left.'],
	['No such participation.', 'That character is no longer at this table.'],
	['That participation has left.', 'That character has left the table.'],
	['That participation has no sheet.', 'That character has no sheet.'],
	['The rule set could not do that.', 'That didn’t work. Try again.'],
	['That item has changed since: its version is not the one you named.', 'That item was changed meanwhile. Try again.'],
	['The table has as many items as it can hold.', 'This table is full of items. Delete one first.'],
	['That generation is over: the table was resumed.', 'The table went on without this page. Try again.'],
	['Your earlier token pictures are still in the board’s history. They are freed when the host’s canvas is next saved; try again in a moment.', 'You changed your token’s picture too often. Try again in a moment.'],
	["You have used your share of this session's history. It is freed when the host's canvas is next compacted.", 'You have moved or drawn too much at once. Try again in a moment.'],
	['A sitting is under way.', 'The session is running already.'],
	['The session is paused.', 'The table is paused.'],
	['The sitting is already paused.', 'The table is paused already.'],
	['The sitting is not paused.', 'The table is running already.'],
	['Only an ended sitting is acknowledged; a Pause is not.', 'The session has not ended yet.'],
	['A table opened in a browser has no sittings to start.', 'This table’s session has ended. Create a new table to play again.']
]);

/** A refusal in the words the screens use. @param {string} refusal */
export const inWords = (refusal) => WORDS.get(refusal) ?? refusal;
