/**
 * The account commands that touch no table: who the signed-in person is, their name, signing out, and the operator's providers. Each
 * has passed `authorize` before it gets here (callers.js decides who may call it); these only do it.
 */

import { PROVIDERS } from './providers.js';
import { CREATOR_LINK, cleanPersonName } from './people.js';
import { newSecret } from '../seats.js';
import { hashToken } from '../signins.js';

/** Why a Portal that cannot keep providers refuses to set one, by `why`. */
const REFUSED = /** @type {Record<string, string>} */ ({
	site: 'This Portal signs people in with its site\u2019s tokens.',
	memory: 'This Portal keeps nothing between runs, so it cannot keep sign-in providers. Give it a data folder (DATA_DIR).',
	unreadable: 'The Portal could not read providers.json or people.json in its data folder, so sign-in is off. Restore or remove the damaged file, then restart the Portal.'
});

/**
 * @param {{ readonly accounts: Awaited<ReturnType<typeof import('./service.js').createAccounts>>, why: string, creatorLinksEnabled: boolean, dropSockets: (matches: (user: { id: string, person?: string }) => boolean, reason: string) => void }} deps
 *   `accounts` is read when a command runs: the hub reads its data folder after it is made
 *   `why`: for a Portal that cannot keep accounts, what the operator is told (`memory`, or `site` when a site's own tokens sign people in)
 * @returns {(command: string, caller: any, p: Record<string, any>) => Promise<Record<string, any>>}
 */
export function accountCommands(deps) {
	/** @param {number} status @param {string} error */
	const fail = (status, error) => ({ ok: false, status, error });
	return async function run(command, caller, p) {
		const { accounts, why, dropSockets } = deps;
		if (command === 'creators.list') return { ok: true, creators: accounts.people?.creators() ?? [], canCreateLink: deps.creatorLinksEnabled && !!accounts.people };
		if (command === 'creators.create') {
			if (!deps.creatorLinksEnabled) return fail(409, 'This Portal’s table creation policy does not allow host invitations.');
			if (!accounts.people) return fail(409, 'A data directory is required to save host invitations.');
			const name = cleanPersonName(p.name);
			if (!name) return fail(400, 'Enter a name of 1 to 60 characters.');
			const credential = `dcc_${newSecret()}`;
			const person = await accounts.people.signIn(CREATOR_LINK, hashToken(credential), name);
			return person ? { ok: true, id: person.id, name: person.name, credential } : fail(503, 'The host invitation could not be saved.');
		}
		if (command === 'creators.revoke') {
			if (!await accounts.people?.revokeCreator(p.person)) return fail(404, 'This host no longer has access.');
			dropSockets((user) => user.id === p.person, 'Your access to host tables was removed.');
			return { ok: true };
		}
		if (command === 'providers.list') return { ok: true, kept: accounts.kept, ...(accounts.kept ? { providers: accounts.providers?.view() } : { why }) };
		if (command === 'providers.put' || command === 'providers.delete') {
			if (!accounts.providers) return fail(409, REFUSED[why] ?? REFUSED.memory);
			if (typeof p.provider !== 'string' || !(p.provider in PROVIDERS)) return fail(404, 'No such provider.');
			const done = command === 'providers.put' ? await accounts.providers.set(p.provider, p) : await accounts.providers.remove(p.provider);
			return 'error' in done ? fail(/saved/.test(done.error) ? 503 : 400, done.error) : { ok: true, providers: accounts.providers.view() };
		}
		const person = accounts.people?.get(caller.person);
		if (!person) return fail(404, 'No such person.');
		if (command === 'account.get') return { ok: true, name: person.name, provider: PROVIDERS[person.provider]?.label ?? person.provider };
		if (command === 'account.rename') {
			const renamed = await accounts.people?.rename(person.id, p.name);
			return renamed ? { ok: true, name: renamed.name } : fail(400, 'A name of 1 to 60 characters is required.');
		}
		// account.signout: the cookie's own session ends, and so do the sockets it opened.
		const found = await accounts.sessionOf(p.token);
		if (found && found.person.id === person.id) {
			try {
				await accounts.signIns.drop(p.token);
			} catch (e) {
				// The entry stays, so the session is still good: the person is told and tries again.
				console.error('Portal could not end a sign-in', e);
				return fail(503, 'That could not be done right now. Try again in a moment.');
			}
			dropSockets((user) => user.person === found.key, 'You signed out, so you left the table.');
		}
		return { ok: true };
	};
}
