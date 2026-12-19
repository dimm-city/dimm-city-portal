/**
 * Pictures are files (design section 7): a picture at the table is a file of the table's files resource, and what shows it
 * names the file by id. The board names it in an image component's `src` as `file:<id>`; an item names its files in `files`
 * and its `data` holds the id; a participation's basics hold `file:<id>` and its copy lists `files`. No picture travels as a
 * data URL in a board command, a snapshot, an item or a participation any more: `embeddedPicture` finds one, and the hub
 * refuses a new write that carries it. A table saved before still holds data URLs in its board; they are read as they are.
 */

/** How the board names a file: an image component's `src`. */
export const FILE_SRC = /^file:([A-Za-z0-9_-]{1,128})$/;
/** What a refusal says of an embedded picture. */
export const EMBEDDED =
	'A picture is a file of the table: put it as a file first, then name it by its id. A data URL is not accepted (a picture a table saved that way can be moved or erased, not added again).';

/** What the host is told of a file an item or a participation names. @param {string} id */
export const PROTECTED = (id) =>
	`The file ${id} belongs to an item or a participation, so it cannot also be on the board. Put the picture as a file of its own; to reveal an item's picture, Show the item.`;

/** The file id a board `src` names, or null. @param {unknown} src */
export const fileOfSrc = (src) => (typeof src === 'string' ? (FILE_SRC.exec(src)?.[1] ?? null) : null);

const isImage = (/** @type {any} */ v) => v !== null && typeof v === 'object' && v.name === 'image-component' && v.data !== null && typeof v.data === 'object';

/**
 * The `src` of every image component a board command puts on the board: an add, in a union, and an erase seen through an inverse
 * (an undo of a delete puts it back). A plain erase carries the element it removes and puts nothing.
 * @param {unknown} command
 * @returns {unknown[]}
 */
function addedSources(command) {
	/** @type {unknown[]} */
	const out = [];
	/** @type {[any, boolean, number][]} */
	const stack = [[command, true, 0]];
	while (stack.length) {
		const [c, adding, depth] = /** @type {[any, boolean, number]} */ (stack.pop());
		if (depth > 64 || c === null || typeof c !== 'object') continue;
		switch (c.commandType) {
			case 'add-element':
				if (adding && isImage(c.data?.elemData)) out.push(c.data.elemData.data.src);
				break;
			case 'erase':
				if (!adding && Array.isArray(c.data)) for (const e of c.data) if (isImage(e)) out.push(e.data.src);
				break;
			case 'union':
				if (Array.isArray(c.data?.data)) for (const inner of c.data.data) stack.push([inner, adding, depth + 1]);
				break;
			case 'inverse':
				stack.push([c.data, !adding, depth + 1]);
				break;
		}
	}
	return out;
}

/**
 * Why a board command may not be accepted for its pictures, or null: every picture it adds is `file:<id>` of a file at the table
 * that the sender may name. A player names a file the board names already, or one a seat put that no item or participation names
 * (board material: a token, a map), so a file a site or the operator put, or one an item or a frozen copy shows to its audience
 * alone, is never made everyone's by a player who knows or guesses its id. Either refusal
 * says the same, so a player learns nothing of a file they may not name.
 * A file an item or a participation names is protected: no sender may add it, and the host (`reveal`) is told why, a player the same
 * single message.
 * @param {unknown} command @param {Map<string, unknown>} files @param {(id: string) => boolean} [mayName]
 * @param {(id: string) => boolean} [isProtected] @param {boolean} [reveal]
 */
export function pictureRefusal(command, files, mayName = () => true, isProtected = () => false, reveal = false) {
	for (const src of addedSources(command)) {
		const id = fileOfSrc(src);
		if (id === null) return EMBEDDED;
		if (files.has(id) && isProtected(id) && reveal) return PROTECTED(id);
		if (!files.has(id) || isProtected(id) || !mayName(id)) return `That picture is not a file of this table: ${id}. Put the file first.`;
	}
	return null;
}

/**
 * The file ids the image components in a command or a snapshot element name, wherever they are in it. Added to `into`.
 * @param {unknown} value @param {Set<string>} into
 */
export function namedFiles(value, into) {
	/** @type {unknown[]} */
	const stack = [value];
	while (stack.length) {
		const v = /** @type {any} */ (stack.pop());
		if (v === null || typeof v !== 'object') continue;
		if (Array.isArray(v)) stack.push(...v);
		else {
			if (isImage(v)) {
				const id = fileOfSrc(v.data.src);
				if (id !== null) into.add(id);
			}
			stack.push(...Object.values(v));
		}
	}
	return into;
}

/** Whether a string anywhere in plain data is a data URL of a picture (an item's data, a participation's basics and copy). @param {unknown} value */
export function embeddedPicture(value) {
	/** @type {unknown[]} */
	const stack = [value];
	while (stack.length) {
		const v = stack.pop();
		if (typeof v === 'string') {
			if (/^\s*data:image\//i.test(v)) return true;
		} else if (v !== null && typeof v === 'object') stack.push(...Object.values(v));
	}
	return false;
}
