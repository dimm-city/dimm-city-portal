<script>
	// The host's page for their table, reached by the host link (`/tables/<table>#<seat>:<secret>`): the link is exchanged for a
	// sign-in cookie and taken out of the address at once.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { call } from '../../manage/api.js';
	import { providersOn, signOut as signOutPerson, whoAmI } from '../../manage/account.js';
	import SignInLinks from '../../manage/SignInLinks.svelte';
	import Shell from '../../manage/Shell.svelte';
	import SignIn from '../../manage/SignIn.svelte';
	import TableManager from '../../manage/TableManager.svelte';

	const room = $derived(page.params.room ?? '');
	/** `null` while it is not known whether someone is signed in. @type {boolean|null} */
	let signedIn = $state(null);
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
		if (person) {
			await signOutPerson();
			person = false;
		} else await call('DELETE', '/session');
		signedIn = false;
		expired = false;
	}
</script>

<svelte:head>
	<title>Your table · Dimm City Portal</title>
</svelte:head>

<Shell title="Your table" signedIn={signedIn === true} onsignout={signOut}>
	{#if signedIn === null}
		<p role="status">Loading…</p>
	{:else if signedIn}
		<TableManager {room} role="host" onexpired={() => ((signedIn = false), (expired = true))} onleft={() => ((signedIn = false), (gone = true))} />
	{:else if gone}
		<p role="status">The session has ended and the table is deleted.</p>
		<p><a href="/tables">Your tables</a></p>
	{:else}
		{#if refused}<p role="alert">That host link is not accepted for this table. Check it, or ask for a new one.</p>{/if}
		{#if expired}<p role="status">You were signed out. Sign in again with your host link.</p>{/if}
		<SignIn
			title="Open your table"
			label="Host link"
			hint="Paste the host link you were given, or its last part after the #."
			normalize={credential}
			onsignin={(who) => (signedIn = who.role === 'host')}
		/>
		{#if providers.length > 0}<p>Or sign in, if this is your table.</p><SignInLinks {providers} next="/tables/{encodeURIComponent(room)}" />{/if}
	{/if}
</Shell>
