import { get, writable } from 'svelte/store';
import { inSession, sessionId } from './PortalStore.js';

/**
 * The yes-or-no question the Portal's dialog shows now, or null.
 * @type {import('svelte/store').Writable<{ text: string, yes: string, no: string, also?: string, title?: string, resolve: (said: boolean | 'also') => void } | null>}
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
 * @param {{ also?: string, title?: string }} [more] `also`, the label of a second way to say yes, between no and yes: the
 *   promise then answers 'also' for it; `title`, the dialog's title when it is not the yes label
 * @returns {Promise<boolean | 'also'>}
 */
export function ask(text, yes, no, { also, title } = {}) {
	const asked = get(sessionId);
	return new Promise((/** @type {(said: boolean | 'also') => void} */ resolve) => {
		const q = { text, yes, no, ...(also ? { also } : {}), ...(title ? { title } : {}), resolve };
		if (get(question)) waiting.push(q);
		else question.set(q);
	}).then((said) => (said && get(inSession) && get(sessionId) === asked ? said : false));
}

/** Answer the open question; the next one, if any, is shown. @param {boolean | 'also'} said */
export function answer(said) {
	const q = get(question);
	if (!q) return;
	question.set(waiting.shift() ?? null);
	q.resolve(said);
}

/** The open question and every waiting one answer no. */
export function cancelQuestions() {
	const all = [get(question), ...waiting.splice(0)];
	question.set(null);
	for (const q of all) q?.resolve(false);
}
