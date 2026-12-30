import { clearErrors } from './toast.js';

/**
 * Ask the user for a file. What was wrong with the one before goes as it is chosen. Resolves `null` if they cancel.
 * @param {string} accept
 * @returns {Promise<File | null>}
 */
export function pickFile(accept) {
	return new Promise((resolve) => {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = accept;
		input.style.display = 'none';
		document.body.appendChild(input);
		const done = (/** @type {File | null} */ file) => {
			input.remove();
			if (file) clearErrors();
			resolve(file);
		};
		input.addEventListener('change', () => done(input.files?.[0] ?? null));
		input.addEventListener('cancel', () => done(null));
		input.click();
	});
}
