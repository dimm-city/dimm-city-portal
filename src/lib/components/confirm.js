import { get, writable } from 'svelte/store';
import { inSession, sessionId } from './PortalStore.js';

/**
 * A yes-or-no question. `title` asks it, `message` says what follows from a yes and `yes` is the button that does it, in red unless
 * the answer is `undoable`. The pages outside a session ask in the same shape (src/routes/manage/Ask.svelte).
 * @typedef {{ title: string, message: string, yes: string, undoable?: boolean }} Question
 */

/** Before a table is deleted, wherever that is done. @param {string} name @returns {Question} */
export const deleting = (name) => ({
	title: `Delete ${name}?`,
	message: 'Its scenes, characters, handouts and chat are deleted for everyone. This can’t be undone.',
	yes: 'Delete table'
});

/**
 * The question the Portal's dialog shows now, or null.
 * @type {import('svelte/store').Writable<Question & { resolve: (said: boolean) => void } | null>}
 */
export const question = writable(null);

/** Questions asked while another one was open, in the order asked. @type {NonNullable<ReturnType<typeof get<typeof question>>>[]} */
const waiting = [];

/**
 * Ask a question in the Portal's own dialog. Answers true only if the person said yes and the page is still in the session the question
 * was asked in.
 * @param {Question} asking
 * @returns {Promise<boolean>}
 */
export function ask(asking) {
	const asked = get(sessionId);
	return new Promise((/** @type {(said: boolean) => void} */ resolve) => {
		const q = { ...asking, resolve };
		if (get(question)) waiting.push(q);
		else question.set(q);
	}).then((said) => said && get(inSession) && get(sessionId) === asked);
}

/** Answer the open question; the next one, if any, is shown. @param {boolean} said */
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
