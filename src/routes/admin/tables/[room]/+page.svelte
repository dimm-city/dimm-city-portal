<script>
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { call } from '../../../manage/api.js';
	import OperatorOnly from '../../../manage/OperatorOnly.svelte';
	import Shell from '../../../manage/Shell.svelte';
	import TableManager from '../../../manage/TableManager.svelte';

	const room = $derived(page.params.room ?? '');
	/** `null` while it is not known. @type {boolean|null} */
	let operator = $state(null);
	let name = $state('');

	onMount(async () => (operator = (await call('GET', '/session')).role === 'operator'));
</script>

<svelte:head>
	<title>{name || 'Table'} · Dimm City Portal</title>
</svelte:head>

<Shell title={operator === false ? 'Settings' : ''} narrow={operator === false} operator={!!operator} back={operator ? { href: '/admin', text: 'All tables' } : undefined}>
	{#if operator === null}
		<p class="loading" role="status">Loading…</p>
	{:else if operator}
		<TableManager {room} role="operator" bind:name onleft={() => goto('/admin')} />
	{:else}
		<OperatorOnly />
	{/if}
</Shell>
