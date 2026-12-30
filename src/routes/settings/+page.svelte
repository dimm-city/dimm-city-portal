<script>
	// The Portal's own settings, which are the operator's: how friends reach a Portal on the host's own computer, and the ways to sign in.
	import { onMount } from 'svelte';
	import { Panel } from '@dimm-city/ui/game';
	import OperatorOnly from '../manage/OperatorOnly.svelte';
	import Shell from '../manage/Shell.svelte';
	import { call } from '../manage/api.js';
	import { sharing } from '../sharing.js';
	import ProvidersCard from './ProvidersCard.svelte';
	import Sharing from './Sharing.svelte';

	/** `null` while it is not known. @type {boolean|null} */
	let operator = $state(null);

	onMount(async () => (operator = (await call('GET', '/session')).role === 'operator'));
</script>

<svelte:head>
	<title>Settings · Dimm City Portal</title>
</svelte:head>

<Shell title="Settings" operator={!!operator} settings narrow={operator === false}>
	{#if operator === null}
		<p class="loading" role="status">Loading…</p>
	{:else if operator}
		<div class="parts">
			{#if $sharing?.state}<Panel title="Playing online"><Sharing /></Panel>{/if}
			<ProvidersCard />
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
</style>
