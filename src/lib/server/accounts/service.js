/**
 * Accounts on a standalone Portal: the providers the operator turned on, the people, their sessions, and the two halves of a
 * sign-in (`begin`, `complete`). It knows nothing of tables. A Portal with no data folder cannot keep providers or people, so it has
 * none on; `kept` says so.
 */

import { createHash } from 'node:crypto';
import * as google from './google.js';
import * as itch from './itch.js';
import { FLOW_MS, challengeOf, decodeFlow, encodeFlow, newFlow, safeNext, sameState } from './oauth.js';
import { openPeople } from './people.js';
import { PROVIDERS, openProviders } from './providers.js';
import { memorySessions } from './sessions.js';

/** The most used states remembered at once (each for at most two flows' time): a bound on what callbacks can make the Portal hold. */
const MAX_USED = 10000;

/** What talks to a provider: replaced by the tests. @typedef {{ start: (of: { settings: any, redirectUri: string, state: string, challenge: string }) => string, finish: (of: { settings: any, code: string, verifier: string, redirectUri: string }) => Promise<{ subject: string, name: string }|null> }} Client */

/**
 * @param {{ directory?: string, clients?: Record<string, Client>, sessions?: ReturnType<typeof memorySessions> }} [options]
 *   `directory`: the data folder; `clients`: a provider's module, by name (a test's stand-in); `sessions`: where people's sessions are kept
 */
export async function createAccounts({ directory, clients: given, sessions = memorySessions() } = {}) {
	const clients = { google, itch, ...given };
	const providers = directory ? await openProviders(directory) : null;
	const people = directory ? await openPeople(directory) : null;
	/** States already used, so a callback is never accepted twice: by hash, until the flow would have expired anyway. @type {Map<string, number>} */
	const used = new Map();

	return {
		/** Whether this Portal can keep providers and people (it has a data folder). */
		kept: providers !== null,
		providers,
		people,
		sessions,
		/** The providers that are on. */
		on: () => providers?.on() ?? [],

		/**
		 * The first half: where to send the person, and the cookie that keeps the flow.
		 * @param {string} provider @param {{ redirectUri: string, next?: unknown }} of
		 * @returns {{ url: string, flow: string }|null} null when the provider is off
		 */
		begin(provider, { redirectUri, next }) {
			const settings = providers?.get(provider);
			if (!settings || !clients[provider]) return null;
			const { state, verifier } = newFlow();
			const url = clients[provider].start({ settings: { clientId: settings.clientId }, redirectUri, state, challenge: challengeOf(verifier) });
			return { url, flow: encodeFlow({ provider, state, verifier, next: safeNext(next), expires: Date.now() + FLOW_MS }) };
		},

		/**
		 * The second half. The flow cookie must be there, for this provider, unexpired, with the state the provider sent back, and used
		 * for the first time; the provider must still be on (one turned off meanwhile refuses a callback already in flight).
		 * @param {string} provider @param {{ flow: string|undefined, state: unknown, code: unknown, denied: boolean, redirectUri: string }} of
		 *   `redirectUri`: the Portal's own callback address, the one `begin` was given
		 * @returns {Promise<{ token: string, person: import('./people.js').Person, next: string }|{ error: string }>}
		 */
		async complete(provider, { flow: cookie, state, code, denied, redirectUri }) {
			const flow = decodeFlow(cookie);
			const now = Date.now();
			if (!flow || flow.provider !== provider || flow.expires <= now || flow.expires > now + FLOW_MS || !sameState(flow.state, state)) return { error: 'That sign-in did not start here, or it took too long.' };
			const mark = createHash('sha256').update(flow.state).digest('hex');
			for (const [key, until] of used) if (until <= now) used.delete(key);
			if (used.has(mark)) return { error: 'That sign-in was already used.' };
			if (used.size >= MAX_USED) used.delete(/** @type {string} */ (used.keys().next().value));
			used.set(mark, flow.expires + FLOW_MS);
			if (denied || typeof code !== 'string' || code === '' || code.length > 2048) return { error: 'The sign-in was not completed.' };
			const settings = providers?.get(provider);
			if (!settings || !clients[provider] || !people) return { error: 'That way of signing in is off.' };
			const who = await clients[provider].finish({ settings, code, verifier: flow.verifier, redirectUri });
			if (!who || typeof who.subject !== 'string' || who.subject === '') return { error: `${PROVIDERS[provider].label} did not confirm who you are.` };
			// A provider turned off while it was being asked finishes nothing.
			if (!providers?.get(provider)) return { error: 'That way of signing in is off.' };
			const person = await people.signIn(provider, who.subject, who.name);
			if (!person) return { error: 'The Portal could not save your sign-in. Try again.' };
			return { token: sessions.add(person.id).token, person, next: safeNext(flow.next) };
		},

		/** The person a session token stands for. @param {unknown} token */
		personOf(token) {
			const found = sessions.find(token);
			return found && people ? people.get(found.person) : null;
		}
	};
}
