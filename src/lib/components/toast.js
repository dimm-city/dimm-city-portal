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

/** An error belongs to the screen it was shown on: leaving that screen takes its error toasts with it. */
export function clearErrors() {
	for (const item of toasts.items) if (item.tone === 'error') toasts.dismiss(item.id);
}
