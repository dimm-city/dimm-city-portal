<script>
	// The Portal's settings, which are the operator's: how friends reach a Portal on the host's own computer, and the ways to sign in.
	import { onMount } from 'svelte';
	import { Card } from '@dimm-city/ui';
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

<Shell title="Settings" operator={!!operator}>
	{#if operator === null}
		<p class="loading" role="status">Loading…</p>
	{:else if operator}
		{#if $sharing?.state}<Card title="Playing online" headingLevel={2}><Sharing /></Card>{/if}
		<ProvidersCard />
	{:else}
		<OperatorOnly />
	{/if}
</Shell>
