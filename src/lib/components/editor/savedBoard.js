// What a board on its own (`BoardEditor`) hands back: the board in the shape a room export holds a scene set aside, from the board it was
// opened on and what is on the canvas now. No Svelte and no DOM, so it is tested alone (tests/server/board/standalone.test.js).

/** The owner of what the editor adds: a room export requires its host's seat to be `host`, so an element drawn here is that seat's. */
export const HOST_SEAT = 'host';

/**
 * @typedef {{ elements: Record<string, any>[], owners: [string, string, boolean][], tokens: Record<string, string>, seats: Record<string, number>, commands: Record<string, any>[], fog: Record<string, any>[] }} Board
 */

/**
 * The board as it is now. Its elements are the canvas, so no command is left to replay. The opened board's owners stay, an element erased
 * since is kept as an owner entry that is not live (as the hub keeps one), and an element added since is the host's. A seat keeps its token,
 * and the incarnation it had, while the token's element is on the canvas.
 * @param {Partial<Board> | null} was - the board the editor was opened on
 * @param {Record<string, any>[]} elements - the serialized canvas @param {Record<string, any>[]} fog
 * @returns {Board}
 */
export function savedBoard(was, elements, fog) {
	const ids = new Set(elements.map((e) => e.id));
	/** @type {[string, string, boolean][]} */
	const owners = (was?.owners ?? []).map(([id, owner, live]) => [id, owner, live && ids.has(id)]);
	const known = new Set(owners.map(([id]) => id));
	for (const id of ids) if (!known.has(id)) owners.push([id, HOST_SEAT, true]);
	const tokens = was?.tokens ?? {};
	const incarnations = was?.seats ?? {};
	const seated = Object.keys(tokens).filter((seat) => ids.has(tokens[seat]));
	return {
		elements,
		owners,
		tokens: Object.fromEntries(seated.map((seat) => [seat, tokens[seat]])),
		seats: Object.fromEntries(seated.flatMap((seat) => (incarnations[seat] === undefined ? [] : [[seat, incarnations[seat]]]))),
		commands: [],
		fog
	};
}

/** The files the elements name: a picture is `file:<id>`. @param {Record<string, any>[]} elements @returns {string[]} */
export const filesNamedBy = (elements) => [...new Set(elements.flatMap((e) => (e.name === 'image-component' && /^file:/.test(e.data?.src) ? [e.data.src.slice(5)] : [])))];
