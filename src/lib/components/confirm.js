import { get, writable } from 'svelte/store';
import { inSession, sessionId } from './PortalStore.js';

/**
 * The yes-or-no question the Portal's dialog shows now, or null.
 * @type {import('svelte/store').Writable<{ text: string, yes: string, no: string, resolve: (yes: boolean) => void } | null>}
 */
export const question = writable(null);

/** Questions asked while another one was open, in the order asked. @type {NonNullable<ReturnType<typeof get<typeof question>>>[]} */
const waiting = [];

/**
 * Ask a question in the Portal's own dialog. Answers true only if the person said yes and the page is still
 * in the session the question was asked in.
 * @param {string} text what is asked, shown as text
 * @param {string} yes the label of the button that answers yes
 * @param {string} no the label of the button that answers no
 * @returns {Promise<boolean>}
 */
export function ask(text, yes, no) {
	const asked = get(sessionId);
	return new Promise((/** @type {(yes: boolean) => void} */ resolve) => {
		const q = { text, yes, no, resolve };
		if (get(question)) waiting.push(q);
		else question.set(q);
	}).then((said) => said && get(inSession) && get(sessionId) === asked);
}

/** Answer the open question; the next one, if any, is shown. @param {boolean} yes */
export function answer(yes) {
	const q = get(question);
	if (!q) return;
	question.set(waiting.shift() ?? null);
	q.resolve(yes);
}

/** The open question and every waiting one answer no. */
export function cancelQuestions() {
	const all = [get(question), ...waiting.splice(0)];
	question.set(null);
	for (const q of all) q?.resolve(false);
}
