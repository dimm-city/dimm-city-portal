<script>
	// The sites that may open and run tables here over the API, each with a key of its own.
	import { onMount } from 'svelte';
	import { Button, Field } from '@dimm-city/ui';
	import { Dialog, Fold, List, ListRow, Notice, Panel } from '@dimm-city/ui/game';
	import { click } from '../../../lib/components/attach.js';
	import { NAME_MAX, nameHint } from '../../../lib/components/names.js';
	import { tellNews } from '../../../lib/components/toast.js';
	import Ask from '../../manage/Ask.svelte';
	import CopyField from '../../manage/CopyField.svelte';
	import OperatorOnly from '../../manage/OperatorOnly.svelte';
	import Shell from '../../manage/Shell.svelte';
	import { call, reach, toWrong } from '../../manage/api.js';

	/** `null` while it is not known. @type {boolean|null} */
	let operator = $state(null);
	/** @type {{ site: string, name: string, revoked: boolean }[]|null} */
	let sites = $state(null);
	const live = $derived((sites ?? []).filter((site) => !site.revoked));
	const revoked = $derived((sites ?? []).filter((site) => site.revoked));
	let error = $state('');
	let siteName = $state('');
	let nameError = $state('');
	/** The key just issued: shown once. @type {{ name: string, key: string }|null} */
	let issued = $state(null);
	let given = $state(false);
	/** What is being sent, '' for nothing: a second press does not send it again. */
	let sending = $state('');
	/** @type {Ask} */
	let ask;

	async function load() {
		sites = (await call('GET', '/sites')).sites ?? [];
	}
	onMount(async () => {
		operator = (await reach('/session')).role === 'operator';
		if (operator) await load();
	});

	/** @param {string} what @param {() => Promise<Record<string, any>>} send @param {string} done */
	async function act(what, send, done) {
		if (sending) return;
		sending = what;
		error = '';
		const answer = await send();
		if (answer.ok) await load();
		else error = answer.error;
		tellNews(answer.ok ? done : '');
		sending = '';
		return answer;
	}

	/** @param {SubmitEvent} event */
	async function send(event) {
		event.preventDefault();
		const name = siteName.trim();
		nameError = name ? '' : 'Enter the site’s name.';
		if (nameError) return toWrong(event.currentTarget);
		const answer = await act('add', () => call('POST', '/sites', { name }), '');
		if (!answer?.ok) return;
		issued = { name, key: answer.key };
		given = true;
		siteName = '';
	}

	/** @param {{ site: string, name: string }} site */
	async function revoke(site) {
		const yes = await ask.confirm({
			title: 'Revoke this key?',
			message: `The key of ${site.name} and its players’ links stop working at once. Its tables stay until you delete them.`,
			yes: 'Revoke'
		});
		if (yes) await act('revoke', () => call('DELETE', `/sites/${site.site}`), `The key of ${site.name} is revoked.`);
	}
</script>

<svelte:head>
	<title>Sites · Dimm City Portal</title>
</svelte:head>

<Ask bind:this={ask} />
<Shell title="Settings" operator={!!operator} settings narrow={operator === false}>
	{#if operator === null || (operator && !sites)}
		<p class="loading" role="status">Loading…</p>
	{:else if !operator}
		<OperatorOnly />
	{:else}
		{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
		<Panel title="Sites" flush foot={add}>
			<div class="what">
				<p>
					A website of yours can open tables here and seat its players at them. Each site signs in with its own key:
					<a href="https://github.com/dimm-city/dimm-city-portal/blob/main/docs/configuration.md" target="_blank" rel="noopener noreferrer">how a site runs tables</a>.
				</p>
			</div>
			{#if live.length}
				<List label="Sites">
					{#each live as site (site.site)}
						<ListRow title={site.name}>
							{#snippet trail()}
								<Button variant="outline" tone="danger" aria-label="Revoke the key of {site.name}" {...click(() => revoke(site))}>Revoke key</Button>
							{/snippet}
						</ListRow>
					{/each}
				</List>
			{/if}
			{#if revoked.length}
				<!-- Only kept to be read -->
				<div class="revoked"><Fold title="Revoked keys" meta={revoked.length === 1 ? '1 site' : `${revoked.length} sites`} flush>
					<List>
						{#each revoked as site (site.site)}<ListRow title={site.name} />{/each}
					</List>
				</Fold></div>
			{/if}
		</Panel>
	{/if}
</Shell>
{#snippet add()}
	<form class="fields short" novalidate onsubmit={send}>
		<Field label="Add a site" hint={nameHint(siteName) ?? 'Its name. You get its key next.'} maxlength={NAME_MAX} autocomplete="off" bind:value={siteName} error={nameError} oninput={() => (nameError = '')} required>
			{#snippet beside()}<Button type="submit" variant="outline" busy={sending === 'add'}>Add site</Button>{/snippet}
		</Field>
	</form>
{/snippet}
<Dialog open={given} size="compact" title="Key for {issued?.name ?? ''}" onclose={() => (given = false)}>
	<div class="fields">
		<p role="status">Copy it now. You can’t see it again.</p>
		<CopyField label="Site key" value={issued?.key ?? ''} action="Copy key" main />
	</div>
	<!-- The dialog's own would be the brightest button, over the key that is to be copied -->
	{#snippet footer()}<Button variant="outline" {...click(() => (given = false))}>Done</Button>{/snippet}
</Dialog>

<style>
	.what {
		padding: var(--dcg-panel-padding);
		border-block-end: var(--dc-hairline-width) solid var(--dcg-line);
	}
	/* Its own last line is the panel's */
	.revoked {
		margin-block-end: calc(-1 * var(--dc-hairline-width));
		border-block-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
</style>
