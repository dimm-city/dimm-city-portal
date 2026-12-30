/**
 * A text with the web addresses in it told apart, in order: each part has `href` when it is one. What closes a sentence after an address
 * is not part of it. @param {string} text @returns {{ text: string, href?: string }[]}
 */
export const linked = (text) =>
	text
		.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?')\]])/i)
		.map((part, i) => (i % 2 ? { text: part, href: part } : { text: part }))
		.filter((part) => part.text);
