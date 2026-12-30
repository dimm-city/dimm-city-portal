<script>
	// The operator's sign-in providers: each is off until the operator enters what the provider issued. A saved secret is never shown
	// again: the page says only that one is set, and lets it be replaced, or the provider turned off.
	import { onMount } from 'svelte';
	import { Button, Field } from '@dimm-city/ui';
	import { Dialog, List, ListRow, Notice, Panel } from '@dimm-city/ui/game';
	import { click } from '../../lib/components/attach.js';
	import Ask from '../manage/Ask.svelte';
	import CopyField from '../manage/CopyField.svelte';
	import { BASE, call, toWrong } from '../manage/api.js';
	import { sharing } from '../sharing.js';
	import { tellNews } from '../../lib/components/toast.js';

	/** `null` until read. @type {{ kept: boolean, why?: string, providers?: Record<string, { label: string, on: boolean, clientId: string, secretSet?: boolean }> }|null} */
	let state = $state(null);
	/** What is typed for each provider; the secret is cleared as soon as it is sent. @type {Record<string, { clientId: string, clientSecret: string }>} */
	let typed = $state({ google: { clientId: '', clientSecret: '' }, itch: { clientId: '', clientSecret: '' } });
	let error = $state('');
	/** What is missing, at its field. */
	let missing = $state({ clientId: '', clientSecret: '' });
	/** The provider that is being set up, and whether its steps are open: they stay on the dialog while it fades out. */
	let setting = $state('');
	let open = $state(false);
	const p = $derived(state?.providers?.[setting]);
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
		error = '';
		const answer = await send();
		if (answer.ok) {
			await read();
			open = false;
			tellNews(done);
		} else error = answer.error;
		busy = '';
	}

	/** @param {string} name @param {string} label @param {SubmitEvent} event */
	function save(name, label, event) {
		event.preventDefault();
		const { clientId, clientSecret } = typed[name];
		missing = {
			clientId: clientId.trim() ? '' : 'Enter the client ID.',
			clientSecret: name !== 'google' || clientSecret || state?.providers?.[name].secretSet ? '' : 'Enter the client secret.'
		};
		if (missing.clientId || missing.clientSecret) return toWrong(event.currentTarget);
		return act(`save-${name}`, () => call('PUT', `/accounts/providers/${name}`, { clientId, ...(clientSecret ? { clientSecret } : {}) }), `People can sign in with ${label}.`);
	}

	/** @param {string} name @param {string} label */
	async function turnOff(name, label) {
		const yes = await ask.confirm({ title: 'Turn off sign-in?', message: `Nobody can sign in with ${label} any more. What you entered here is deleted.`, yes: 'Turn off' });
		if (yes) await act(`off-${name}`, () => call('DELETE', `/accounts/providers/${name}`), `Sign-in with ${label} is off.`);
	}

	/** @param {string} name */
	function setUp(name) {
		error = '';
		missing = { clientId: '', clientSecret: '' };
		setting = name;
		open = true;
	}

	/** The address to register with the provider: where it sends the person back. @param {string} name @param {string} portal */
	const redirect = (name, portal = location.origin) => `${portal}${BASE}/accounts/${name}/callback`;
</script>

<Ask bind:this={ask} />
<Panel title="Sign-in" flush>
	<div class="about">
		{#if state === null}
			{#if !error}<p class="loading" role="status">Loading…</p>{/if}
		{:else if !state.kept}
			<p data-accounts-off>{WHY[state.why ?? 'memory']}</p>
		{:else}
			<p>Let people sign in, so that their tables follow them to any device. Guests can play all the same. No email address is kept.</p>
		{/if}
		{#if error && !open}<Notice tone="danger" role="alert">{error}</Notice>{/if}
	</div>
	{#if state?.kept}
		<List label="Sign-in">
			{#each Object.entries(state.providers ?? {}) as [name, p] (name)}
				<ListRow title={p.label} line={p.on ? 'On' : 'Off'}>
					{#snippet trail()}
						<Button variant="outline" aria-label="{p.on ? 'Change' : 'Set up'} {p.label}" {...click(() => setUp(name))}>{p.on ? 'Change' : 'Set up'}</Button>
						{#if p.on}<Button variant="outline" tone="danger" aria-label="Turn off {p.label}" busy={busy === `off-${name}`} {...click(() => turnOff(name, p.label))}>Turn off</Button>{/if}
					{/snippet}
				</ListRow>
			{/each}
		</List>
	{/if}
</Panel>

<Dialog {open} title="Sign-in with {p?.label ?? ''}" onclose={() => (open = false)}>
	{#if p}
		<form id="provider" novalidate onsubmit={(e) => save(setting, p.label, e)}>
			{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
			<ol>
				<li>
					<p>
						{#if setting === 'google'}
							In the <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Google Cloud console</a>, make an <strong>OAuth client ID</strong> for a <strong>Web application</strong>.
						{:else}
							In your <a href="https://itch.io/user/settings/oauth-apps" target="_blank" rel="noopener noreferrer">itch.io settings</a>, make a new <strong>OAuth application</strong>.
						{/if}
					</p>
				</li>
				<li>
					<p>Give it {$sharing?.state === 'on' ? 'these redirect addresses' : 'this redirect address'}.</p>
					{#if $sharing?.state === 'on'}
						<CopyField label="For your friends" value={redirect(setting, $sharing.url)} action="Copy" />
						<CopyField label="For this computer" value={redirect(setting)} action="Copy" />
					{:else}
						<CopyField label="Redirect address" value={redirect(setting)} action="Copy" />
					{/if}
				</li>
				<li>
					<p>Copy what {p.label} gives you to here.</p>
					<Field label="Client ID" maxlength={512} autocomplete="off" bind:value={typed[setting].clientId} error={missing.clientId} oninput={() => (missing.clientId = '')} required />
					{#if setting === 'google'}
						<Field
							label="Client secret"
							hint={p.secretSet ? 'Leave this empty to keep the secret you saved.' : 'You can’t see it again after saving.'}
							type="password"
							maxlength={512}
							autocomplete="off"
							spellcheck={false}
							bind:value={typed[setting].clientSecret}
							error={missing.clientSecret}
							oninput={() => (missing.clientSecret = '')}
							required={!p.secretSet}
						/>
					{/if}
				</li>
			</ol>
		</form>
	{/if}
	{#snippet footer()}
		<Button variant="outline" {...click(() => (open = false))}>Cancel</Button>
		<Button type="submit" form="provider" busy={busy === `save-${setting}`}>{busy === `save-${setting}` ? 'Saving…' : p?.on ? 'Save' : 'Turn on'}</Button>
	{/snippet}
</Dialog>

<style>
	.about {
		display: grid;
		gap: var(--dc-space-md);
		padding: var(--dcg-panel-padding);
		border-block-end: var(--dc-hairline-width) solid var(--dcg-line);
	}
	form {
		display: grid;
		gap: var(--dc-space-md);
	}
	/* The steps, one after another, each under its number */
	ol {
		display: grid;
		gap: var(--dc-space-lg);
		padding-inline-start: 1.5rem;
	}
	ol > li::marker {
		font-weight: bold;
		color: var(--dc-text-strong);
	}
	ol > li {
		padding-inline-start: var(--dc-space-xs);
	}
	ol > li > :global(* + *) {
		margin-block-start: var(--dc-space-md);
	}
</style>
