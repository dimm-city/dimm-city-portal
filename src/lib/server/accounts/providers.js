/**
 * The sign-in providers the operator has turned on: what each issued (Google: client id and client secret; itch.io: client id),
 * kept in the Portal's data folder as `providers.json`, readable by its owner only, replaced in one step. Never from an
 * environment variable. A saved secret is never read back out to a screen: `view()` says only that one is set.
 */

import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The providers, and what each is asked for. */
export const PROVIDERS = /** @type {Record<string, { label: string, secret: boolean }>} */ ({
	google: { label: 'Google', secret: true },
	itch: { label: 'itch.io', secret: false }
});
const MAX = 512;
const text = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim().length >= 1 && v.trim().length <= MAX && !/[\s\p{Cc}]/u.test(v.trim()) ? v.trim() : null);

/**
 * @param {string} directory - the data folder
 * @returns {Promise<ReturnType<typeof make>>}
 */
export async function openProviders(directory) {
	const file = path.join(directory, 'providers.json');
	/** @type {Record<string, { clientId: string, clientSecret?: string }>} */
	let stored = {};
	try {
		const read = JSON.parse(await readFile(file, 'utf8'));
		for (const name of Object.keys(PROVIDERS)) if (read?.[name] && text(read[name].clientId)) stored[name] = { clientId: read[name].clientId, ...(text(read[name].clientSecret) ? { clientSecret: read[name].clientSecret } : {}) };
	} catch (e) {
		if (/** @type {any} */ (e)?.code !== 'ENOENT') throw e;
	}
	return make(file, stored);
}

/** @param {string} file @param {Record<string, { clientId: string, clientSecret?: string }>} stored */
function make(file, stored) {
	let tail = Promise.resolve();
	/** Write the file: one at a time, mode 0600 (set again after the write, as `mode` applies only to a new file), replaced in one step. */
	const save = () => {
		const run = tail.then(async () => {
			await writeFile(file + '.tmp', JSON.stringify(stored), { mode: 0o600 });
			await chmod(file + '.tmp', 0o600);
			await rename(file + '.tmp', file);
		});
		tail = run.catch(() => {});
		return run;
	};
	return {
		/** What a sign-in needs, or null when the provider is off. @param {string} name */
		get: (name) => stored[name] ?? null,
		/** The names of the providers that are on. */
		on: () => Object.keys(PROVIDERS).filter((n) => stored[n]),
		/** What a screen may show: never a secret. */
		view: () => Object.fromEntries(Object.entries(PROVIDERS).map(([name, { label, secret }]) => [name, { label, on: !!stored[name], clientId: stored[name]?.clientId ?? '', ...(secret ? { secretSet: !!stored[name]?.clientSecret } : {}) }])),
		/**
		 * Turn a provider on, or replace what it has. A Google secret left out keeps the one saved.
		 * @param {string} name @param {Record<string, unknown>} fields
		 * @returns {Promise<{ error: string }|{ ok: true }>}
		 */
		async set(name, fields) {
			const spec = PROVIDERS[name];
			if (!spec) return { error: 'No such provider.' };
			const clientId = text(fields.clientId);
			if (!clientId) return { error: 'A client id is required.' };
			const clientSecret = spec.secret ? (fields.clientSecret === undefined || fields.clientSecret === '' ? stored[name]?.clientSecret : (text(fields.clientSecret) ?? undefined)) : undefined;
			if (spec.secret && !clientSecret) return { error: 'A client secret is required.' };
			const before = stored[name];
			stored[name] = { clientId, ...(clientSecret ? { clientSecret } : {}) };
			try {
				await save();
			} catch (e) {
				if (before) stored[name] = before;
				else delete stored[name];
				console.error('Portal could not save its sign-in providers', /** @type {any} */ (e)?.code);
				return { error: 'That could not be saved. Try again.' };
			}
			return { ok: true };
		},
		/** Turn a provider off and forget what it issued. @param {string} name */
		async remove(name) {
			if (!PROVIDERS[name]) return { error: 'No such provider.' };
			const before = stored[name];
			delete stored[name];
			try {
				await save();
			} catch (e) {
				if (before) stored[name] = before;
				console.error('Portal could not save its sign-in providers', /** @type {any} */ (e)?.code);
				return { error: 'That could not be saved. Try again.' };
			}
			return { ok: true };
		}
	};
}
