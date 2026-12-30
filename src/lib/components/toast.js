import { ToastQueue } from '@dimm-city/ui/game';

/** The portal's own toasts: a host site's toasts, if it has any, are its own and are never shown here. */
export const toasts = new ToastQueue();

/**
 * The portal's `toast`. Every portal file imports this. `classes` names the tone, as it did for the
 * toast library the portal used before: 'error' and 'warning'; anything else is a plain status.
 * The message is shown as text. `action` is a button in the toast (`{ label, onaction }`): such a toast stays until it
 * is answered or dismissed.
 */
export const toast = {
	/**
	 * @param {string} message
	 * @param {{ classes?: string[], action?: { label: string, onaction: () => void } }} [options]
	 */
	push: (message, options = {}) => {
		const classes = options.classes ?? [];
		const tone = classes.includes('error') ? 'error' : classes.includes('warning') ? 'warning' : 'status';
		return toasts.push(String(message), { tone, action: options.action });
	}
};

let news = 0;
/** Say what the host has done with the table, in the place of the last such toast; '' only takes that one off. @param {string} message */
export function tellNews(message) {
	toasts.dismiss(news);
	if (message) news = toast.push(message);
}

let arrival = 0;
/** @type {string[]} */
let arrived = [];
/** Say who joined, those who come together in one toast. @param {string} name */
export function tellJoined(name) {
	arrived = toasts.items.some((item) => item.id === arrival) ? [...arrived, name] : [name];
	toasts.dismiss(arrival);
	arrival = toast.push(`${new Intl.ListFormat('en-GB').format(arrived)} joined.`);
}

/** An error belongs to the screen it was shown on: leaving that screen takes its error toasts with it. */
export function clearErrors() {
	for (const item of toasts.items) if (item.tone === 'error') toasts.dismiss(item.id);
}

/** What a table said stays at the table; why this page left it is a warning, and is still to be read. */
export function clearTable() {
	for (const item of toasts.items) if (item.tone !== 'warning') toasts.dismiss(item.id);
}
