<script>
	// The operator's sign-in providers: each is off until the operator enters what the provider issued. A saved secret is never shown
	// again: the page says only that one is set, and lets it be replaced, or the provider turned off.
	import { onMount } from 'svelte';
	import { Button, Card, Field } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { click } from '../../lib/components/attach.js';
	import Ask from '../manage/Ask.svelte';
	import CopyField from '../manage/CopyField.svelte';
	import { BASE, call } from '../manage/api.js';
	import { sharing } from '../sharing.js';

	/** `null` until read. @type {{ kept: boolean, why?: string, providers?: Record<string, { label: string, on: boolean, clientId: string, secretSet?: boolean }> }|null} */
	let state = $state(null);
	/** What is typed for each provider; the secret is cleared as soon as it is sent. @type {Record<string, { clientId: string, clientSecret: string }>} */
	let typed = $state({ google: { clientId: '', clientSecret: '' }, itch: { clientId: '', clientSecret: '' } });
	let error = $state('');
	let notice = $state('');
	/** The provider whose form is open, '' for none. */
	let open = $state('');
	/** What is being sent, '' for nothing: a second press does not send it again. */
	let busy = $state('');
	/** @type {Ask} */
	let ask;

	const WHY = /** @type {Record<string, string>} */ ({
		memory: 'This Portal keeps nothing between runs, so it cannot keep sign-in settings. Start it with DATA_DIR set to turn them on.',
		site: 'This Portal signs people in through its site, so it keeps no accounts of its own.',
		unreadable: 'This Portal could not read its file of people, so accounts are off. The file has not been changed.'
	});

	async function read() {
		const answer = await call('GET', '/accounts/providers');
		if (!answer.ok) return void (error = answer.error);
		state = answer;
		for (const [name, p] of Object.entries(answer.providers ?? {})) typed[name] = { clientId: /** @type {any} */ (p).clientId, clientSecret: '' };
	}
	onMount(read);

	/** @param {string} what @param {() => Promise<Record<string, any>>} send @param {string} done */
	async function act(what, send, done) {
		if (busy) return;
		busy = what;
		error = notice = '';
		const answer = await send();
		if (answer.ok) {
			await read();
			open = '';
			notice = done;
		} else error = answer.error;
		busy = '';
	}

	/** @param {string} name @param {string} label @param {SubmitEvent} event */
	function save(name, label, event) {
		event.preventDefault();
		const { clientId, clientSecret } = typed[name];
		return act(`save-${name}`, () => call('PUT', `/accounts/providers/${name}`, { clientId, ...(clientSecret ? { clientSecret } : {}) }), `People can sign in with ${label}.`);
	}

	/** @param {string} name @param {string} label */
	async function turnOff(name, label) {
		const yes = await ask.confirm({ title: 'Turn off sign-in?', message: `Nobody can sign in with ${label} any more. What you entered here is deleted.`, yes: 'Turn off' });
		if (yes) await act(`off-${name}`, () => call('DELETE', `/accounts/providers/${name}`), `Sign-in with ${label} is off.`);
	}

	/** The address to register with the provider: where it sends the person back. @param {string} name @param {string} portal */
	const redirect = (name, portal = location.origin) => `${portal}${BASE}/accounts/${name}/callback`;
</script>

<Ask bind:this={ask} />
<Card title="Sign-in" headingLevel={2}>
	{#if state === null}
		{#if !error}<p class="loading" role="status">Loading…</p>{/if}
	{:else if !state.kept}
		<p data-accounts-off>{WHY[state.why ?? 'memory']}</p>
	{:else}
		<p>People can sign in to see their tables on any device. No email address is kept.</p>
	{/if}
	{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
	{#if notice}<Notice tone="success" role="status">{notice}</Notice>{/if}
	{#if state?.kept}
		<ul class="rows">
			{#each Object.entries(state.providers ?? {}) as [name, p] (name)}
				<li data-provider={name}>
					<div class="what">
						<strong>{p.label}</strong>
						{#if p.on}<small>On</small>{/if}
					</div>
					<div class="do">
						<Button variant="outline" aria-label="{p.on ? 'Change' : 'Set up'} {p.label}" aria-expanded={open === name} {...click(() => (open = open === name ? '' : name))}>{p.on ? 'Change' : 'Set up'}</Button>
						{#if p.on}<Button variant="outline" tone="danger" aria-label="Turn off {p.label}" busy={busy === `off-${name}`} {...click(() => turnOff(name, p.label))}>Turn off</Button>{/if}
					</div>
					{#if open === name}
						<form onsubmit={(e) => save(name, p.label, e)}>
							{#if $sharing?.state === 'on'}
								<CopyField label="Redirect address for your friends" hint="Register this address with {p.label}." value={redirect(name, $sharing.url)} action="Copy address" />
								<CopyField label="Redirect address for this computer" hint="Register this one too, to sign in here yourself." value={redirect(name)} action="Copy address" />
							{:else}
								<CopyField label="Redirect address" hint="Register this address with {p.label}." value={redirect(name)} action="Copy address" />
							{/if}
							<Field label="Client ID" maxlength={512} autocomplete="off" bind:value={typed[name].clientId} required />
							{#if name === 'google'}
								<Field
									label="Client secret"
									hint={p.secretSet ? 'Leave this empty to keep the secret you saved.' : 'You can’t see it again after saving.'}
									type="password"
									maxlength={512}
									autocomplete="off"
									spellcheck={false}
									bind:value={typed[name].clientSecret}
									required={!p.secretSet}
								/>
							{/if}
							<Button type="submit" busy={busy === `save-${name}`}>{busy === `save-${name}` ? 'Saving…' : p.on ? 'Save' : 'Turn on'}</Button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</Card>

<style>
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		flex-basis: 100%;
		gap: var(--dc-space-md);
		margin-block: var(--dc-space-md);
	}
</style>
