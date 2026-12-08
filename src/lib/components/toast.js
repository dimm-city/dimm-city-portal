import { toast as hostToast } from '@zerodevx/svelte-toast';

/** The name of the portal's own toast container, so it never shows the host site's toasts. */
export const TOAST_TARGET = 'dimm-city-portal';

/** @param {string} text */
const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The portal's `toast`. Every portal file imports this, never `@zerodevx/svelte-toast`, so every
 * toast goes to the portal's container and none to a container the host site may have.
 */
export const toast = {
	/**
	 * Shows `message` as text: the library renders a message as HTML, so `&`, `<` and `>` are escaped.
	 * @param {string} message
	 * @param {import('@zerodevx/svelte-toast').SvelteToastOptions} [options]
	 */
	push: (message, options = {}) => hostToast.push(escapeHtml(message), { ...options, target: TOAST_TARGET })
};
