/** The colours of the seats, by the number the hub gives each player's; the host's is none of them. */
const COLOURS = ['#e5383b', '#2f9bff', '#2fb457', '#ffd60a', '#a855f7', '#f77f00', '#14b8a6', '#ec4899'];
export const HOST_COLOUR = '#4b5563';

/** The colour of a player at a table, theirs for as long as they have the seat; the host's for anybody who is not one. @param {{ id: string, colour?: number }[]} players @param {string | undefined} id */
export function colourOf(players, id) {
	const colour = players.find((p) => p.id === id)?.colour;
	return colour === undefined ? HOST_COLOUR : COLOURS[colour % COLOURS.length];
}

/** The first letters of a name. @param {string} name */
export const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0].toUpperCase()).join('');

/** What is read on a colour: black or white. @param {string} colour as `#rrggbb` */
export function inkOn(colour) {
	const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
	return 0.299 * r + 0.587 * g + 0.114 * b > 140 ? '#111111' : '#ffffff';
}
