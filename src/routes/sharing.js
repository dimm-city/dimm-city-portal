// Sharing from home (docs/home.md), as the page follows it: what the Portal says about it, read again every few seconds, so a
// sign-in done in another tab moves this one on.
import { writable } from 'svelte/store';
import { inviteOrigin } from '../lib/components/PortalStore.js';
import { call } from './manage/api.js';

/**
 * `null` when sharing controls are unavailable.
 * @type {import('svelte/store').Writable<{ service?: 'cloudflare'|'tailscale'|null, state?: 'off'|'starting'|'sign-in'|'approve'|'on', url?: string, link?: string, error?: string }|null>}
 */
export const sharing = writable(null);

async function read() {
	const answer = await call('GET', '/sharing');
	if (answer.ok) {
		sharing.set(answer);
		// The host plays on this computer's own address, which leads friends nowhere: links carry the public one.
		inviteOrigin.set(answer.state === 'on' ? (answer.url ?? '') : '');
	} else if (answer.status === 403 || answer.status === 404) {
		sharing.set(null);
		inviteOrigin.set('');
	}
	return answer;
}

/** Follow it for as long as the page is open. Returns what stops that. */
export function followSharing() {
	/** @type {ReturnType<typeof setTimeout>} */
	let timer;
	let stopped = false;
	const again = async () => {
		const answer = await read();
		if (!stopped && ![403, 404].includes(answer.status)) timer = setTimeout(again, 2000);
	};
	again();
	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}

/** Share with a service, or stop. Resolves to the refusal's words, or ''. @param {'cloudflare'|'tailscale'|null} service */
export async function share(service) {
	const answer = await (service ? call('PUT', `/sharing?service=${service}`) : call('DELETE', '/sharing'));
	await read();
	return answer.ok ? '' : answer.error;
}
