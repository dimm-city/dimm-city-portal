<script>
	// The host's page for their table, reached by the host link (`/tables/<table>#<seat>:<secret>`): the link is exchanged for a
	// sign-in cookie and taken out of the address at once.
	import { onMount } from 'svelte';
	import { Button } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { page } from '$app/state';
	import { call } from '../../manage/api.js';
	import { providersOn, whoAmI } from '../../manage/account.js';
	import SignInLinks from '../../manage/SignInLinks.svelte';
	import Shell from '../../manage/Shell.svelte';
	import SignIn from '../../manage/SignIn.svelte';
	import TableManager from '../../manage/TableManager.svelte';

	const room = $derived(page.params.room ?? '');
	/** `null` while it is not known whether someone is signed in. @type {boolean|null} */
	let signedIn = $state(null);
	let name = $state('');
	/** The table's state in words. */
	let note = $state('');
	let expired = $state(false);
	let refused = $state(false);
	/** The host ended a table opened in the browser: it is gone with its session. */
	let gone = $state(false);
	/** Signed in as a person who hosts this table (no host link), and the ways to sign in. */
	let person = $state(false);
	/** @type {string[]} */
	let providers = $state([]);

	/** The host link as pasted, or as the address gave it, is `seat:secret`: the table is this page's. @param {string} typed */
	const credential = (typed) => `${room}:${typed.includes('#') ? typed.slice(typed.indexOf('#') + 1) : typed}`;

	onMount(async () => {
		let fragment = location.hash.slice(1);
		if (fragment) history.replaceState(null, '', location.pathname);
		try {
			fragment = decodeURIComponent(fragment);
		} catch {
			// not a link the Portal made: refused below as it is
		}
		const answer = fragment ? await call('POST', '/session', { credential: credential(fragment) }) : await call('GET', '/session');
		signedIn = answer.ok && answer.role === 'host' && answer.room === room;
		refused = !!fragment && !signedIn;
		providers = await providersOn();
		if (!signedIn && providers.length > 0 && (await whoAmI())) {
			// A person who hosts this table needs no host link: their cookie stands for them here (the Portal's fixed rule, docs/accounts.md).
			const mine = await call('GET', '/accounts/rooms');
			person = signedIn = !!mine.rooms?.some((/** @type {{ room: string, role: string }} */ r) => r.room === room && r.role === 'host');
		}
	});

	async function signOut() {
		await call('DELETE', '/session');
		signedIn = false;
		expired = false;
	}
</script>

<svelte:head>
	<title>{name || 'Your table'} · Dimm City Portal</title>
</svelte:head>

<Shell title={name || 'Your table'} named={!!name} {note} signedIn={signedIn === true && !person} onsignout={signOut}>
	{#if signedIn === null}
		<p class="loading" role="status">Loading…</p>
	{:else if signedIn}
		<TableManager {room} role="host" bind:name bind:note onexpired={() => ((signedIn = false), (expired = true))} onleft={() => ((signedIn = false), (gone = true))} />
	{:else if gone}
		<Notice role="status">The session has ended and the table is deleted.</Notice>
		<div><Button variant="outline" href="/">Your tables</Button></div>
	{:else}
		{#if refused}<Notice tone="danger" role="alert">This host link doesn’t work for this table. Ask for a new one.</Notice>{/if}
		{#if expired}<Notice tone="warning" role="status">You were signed out. Sign in again.</Notice>{/if}
		<SignIn
			title="Open your table"
			label="Host link"
			hint="Paste the host link you were given, or its last part after the #."
			normalize={credential}
			onsignin={(who) => (signedIn = who.role === 'host')}
		>
			{#if providers.length > 0}
				<p>Or sign in, if this table is in your account.</p>
				<SignInLinks {providers} next="/tables/{encodeURIComponent(room)}" />
			{/if}
		</SignIn>
	{/if}
</Shell>
