<script>
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { call } from '../../../manage/api.js';
	import Shell from '../../../manage/Shell.svelte';
	import SignIn from '../../../manage/SignIn.svelte';
	import TableManager from '../../../manage/TableManager.svelte';

	const room = $derived(page.params.room ?? '');
	/** @type {boolean|null} */
	let signedIn = $state(null);
	let name = $state('');
	/** The table's state in words. */
	let note = $state('');

	onMount(async () => {
		const answer = await call('GET', '/session');
		signedIn = answer.ok && answer.role === 'operator';
	});

	async function signOut() {
		await call('DELETE', '/session');
		signedIn = false;
	}
</script>

<svelte:head>
	<title>{name || 'Table'} · Portal admin</title>
</svelte:head>

<Shell title={name || 'Table'} named={!!name} {note} signedIn={signedIn === true} onsignout={signOut}>
	{#if signedIn === null}
		<p class="loading" role="status">Loading…</p>
	{:else if signedIn}
		<TableManager {room} role="operator" bind:name bind:note onleft={() => goto('/admin')} onexpired={() => (signedIn = false)} />
	{:else}
		<SignIn title="Operator sign-in" label="Operator key" hint="The key the Portal made on its first start, kept in its data folder." onsignin={(who) => (signedIn = who.role === 'operator')} />
	{/if}
</Shell>
