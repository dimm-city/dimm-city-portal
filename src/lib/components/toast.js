import { ToastQueue } from '@dimm-city/ui/game';

/** The portal's own toasts: a host site's toasts, if it has any, are its own and are never shown here. */
export const toasts = new ToastQueue();

/**
 * The portal's `toast`. Every portal file imports this. `classes` names the tone, as it did for the
 * toast library the portal used before: 'error' and 'warning'; anything else is a plain status.
 * The message is shown as text.
 */
export const toast = {
	/**
	 * @param {string} message
	 * @param {{ classes?: string[] }} [options]
	 */
	push: (message, options = {}) => {
		const classes = options.classes ?? [];
		const tone = classes.includes('error') ? 'error' : classes.includes('warning') ? 'warning' : 'status';
		return toasts.push(String(message), { tone });
	}
};
