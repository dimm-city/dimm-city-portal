<script>
	// The Portal's own settings, which are the operator's: how friends reach a Portal on the host's own computer, and the ways to sign in.
	import { onMount } from 'svelte';
	import { Panel } from '@dimm-city/ui/game';
	import OperatorOnly from '../manage/OperatorOnly.svelte';
	import Shell from '../manage/Shell.svelte';
	import { call, reach } from '../manage/api.js';
	import { sharing } from '../sharing.js';
	import TableHosts from './TableHosts.svelte';
	import ProvidersCard from './ProvidersCard.svelte';
	import Sharing from './Sharing.svelte';

	/** `null` while it is not known. @type {boolean|null} */
	let operator = $state(null);
	let local = $state(false);

	onMount(async () => {
		const session = await reach('/session');
		local = session.local === true;
		operator = session.role === 'operator';
	});

	async function signOut() {
		if ((await call('DELETE', '/session')).ok) location.reload();
	}
</script>

<svelte:head>
	<title>Settings · Dimm City Portal</title>
</svelte:head>

<Shell title="Settings" operator={!!operator} settings narrow={operator === false} onsignout={operator && !local ? signOut : undefined}>
	{#if operator === null}
		<p class="loading" role="status">Loading…</p>
	{:else if operator}
		<div class="parts">
			{#if $sharing?.state}<Panel title="Playing online"><Sharing /></Panel>{/if}
			<ProvidersCard />
			<div class="table-hosts"><Panel title="Table hosts"><TableHosts /></Panel></div>
		</div>
	{:else}
		<OperatorOnly />
	{/if}
</Shell>

<style>
	/* Side by side where two fit */
	.parts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 28rem), 1fr));
		gap: var(--dc-space-lg);
	}
	.table-hosts {
		grid-column: 1 / -1;
	}
</style>
