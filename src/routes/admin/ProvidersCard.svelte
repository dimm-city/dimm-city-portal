<script>
	// The operator's sign-in providers: each is off until the operator enters what the provider issued. A saved secret is never shown
	// again: the page says only that one is set, and lets it be replaced, or the provider turned off.
	import { onMount } from 'svelte';
	import { Button, Card, Field } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';
	import { BASE, call } from '../manage/api.js';

	/** @type {{ onerror: (message: string) => void }} */
	let { onerror } = $props();

	/** `null` until read. @type {{ kept: boolean, why?: string, providers?: Record<string, { label: string, on: boolean, clientId: string, secretSet?: boolean }> }|null} */
	let state = $state(null);
	/** What is typed for each provider; the secret is cleared as soon as it is sent. @type {Record<string, { clientId: string, clientSecret: string }>} */
	let typed = $state({ google: { clientId: '', clientSecret: '' }, itch: { clientId: '', clientSecret: '' } });
	let notice = $state('');

	const WHY = /** @type {Record<string, string>} */ ({
		memory: 'This Portal keeps nothing between runs (it has no data folder), so it cannot keep sign-in providers. Start it with DATA_DIR set to turn them on.',
		site: 'This Portal signs people in with its site’s tokens, so it keeps no accounts of its own.',
		unreadable: 'This Portal could not read its file of people, so accounts are off. The file has not been changed.'
	});

	async function read() {
		const answer = await call('GET', '/accounts/providers');
		if (!answer.ok) return onerror(answer.error);
		state = answer;
		for (const [name, p] of Object.entries(answer.providers ?? {})) typed[name] = { clientId: /** @type {any} */ (p).clientId, clientSecret: '' };
	}
	onMount(read);

	/** @param {string} name @param {SubmitEvent} event */
	async function save(name, event) {
		event.preventDefault();
		onerror('');
		const answer = await call('PUT', `/accounts/providers/${name}`, { clientId: typed[name].clientId, ...(typed[name].clientSecret ? { clientSecret: typed[name].clientSecret } : {}) });
		typed[name].clientSecret = '';
		if (!answer.ok) return onerror(answer.error);
		notice = `${state?.providers?.[name]?.label} is on.`;
		await read();
	}

	/** @param {string} name */
	async function turnOff(name) {
		onerror('');
		const answer = await call('DELETE', `/accounts/providers/${name}`);
		if (!answer.ok) return onerror(answer.error);
		notice = `${state?.providers?.[name]?.label} is off.`;
		await read();
	}

	/** The address to register with the provider: where it sends the person back. @param {string} name */
	const redirect = (name) => `${location.origin}${BASE}/accounts/${name}/callback`;
</script>

<Card title="Sign-in providers" headingLevel={2}>
	{#if state === null}
		<p role="status">Loading…</p>
	{:else if !state.kept}
		<p data-accounts-off>{WHY[state.why ?? 'memory']}</p>
	{:else}
		<p><small>Off until you enter what the provider issued. People sign in with a provider to find their tables on any device; nobody has to. The Portal keeps no email address and no token.</small></p>
		{#if notice}<p class="notice" role="status">{notice}</p>{/if}
		{#each Object.entries(state.providers ?? {}) as [name, p] (name)}
			<section data-provider={name}>
				<h3>{p.label} <small>{p.on ? 'on' : 'off'}</small></h3>
				<Field label="Redirect address to register with {p.label}" value={redirect(name)} readonly autocomplete="off" />
				<form onsubmit={(e) => save(name, e)}>
					<Field label="{p.label} client id" maxlength={512} autocomplete="off" bind:value={typed[name].clientId} required />
					{#if name === 'google'}
						<Field
							label="{p.label} client secret"
							hint={p.secretSet ? 'A secret is set. Leave this empty to keep it, or type a new one to replace it.' : 'Shown here once, never again.'}
							type="password"
							maxlength={512}
							autocomplete="off"
							spellcheck={false}
							bind:value={typed[name].clientSecret}
							required={!p.secretSet}
						/>
					{/if}
					<Button type="submit">{p.on ? `Replace ${p.label} settings` : `Turn on ${p.label}`}</Button>
				</form>
				{#if p.on}<Button variant="outline" {...click(() => turnOff(name))}>Turn off {p.label}</Button>{/if}
			</section>
		{/each}
	{/if}
</Card>

<style>
	section,
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
		margin-top: var(--dc-space-md);
	}
	.notice {
		color: var(--dc-accent);
	}
</style>
