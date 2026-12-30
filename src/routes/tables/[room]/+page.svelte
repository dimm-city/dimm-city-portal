<script>
	// The host's page for their table, reached by the host link (`/tables/<table>#<seat>:<secret>`): the link is exchanged for a
	// sign-in cookie and taken out of the address at once.
	import { onMount } from 'svelte';
	import { Button, ButtonRow, Card } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { page } from '$app/state';
	import { call } from '../../manage/api.js';
	import { providersOn, whoAmI } from '../../manage/account.js';
	import SignInLinks from '../../manage/SignInLinks.svelte';
	import Shell from '../../manage/Shell.svelte';
	import TableManager from '../../manage/TableManager.svelte';

	const room = $derived(page.params.room ?? '');
	/** What lets this browser manage the table: its host link, or who sits at it (the operator, or a person whose table it is). '' for nothing, `null` while it is not known. @type {'link'|'person'|''|null} */
	let access = $state(null);
	let name = $state('');
	/** The table's state in words. */
	let note = $state('');
	/** Its host link came from who opened it for them. A table opened in this browser is on its front page: signing out would keep nobody out. */
	let kept = $state(false);
	let expired = $state(false);
	let refused = $state(false);
	/** The host deleted the table. */
	let gone = $state(false);
	/** The ways to sign in. @type {string[]} */
	let providers = $state([]);

	onMount(async () => {
		let fragment = location.hash.slice(1);
		if (fragment) history.replaceState(null, '', location.pathname);
		try {
			fragment = decodeURIComponent(fragment);
		} catch {
			// not a link the Portal made: refused below as it is
		}
		const signedIn = fragment ? await call('POST', '/session', { credential: `${room}:${fragment}` }) : null;
		refused = signedIn?.ok === false;
		const session = await call('GET', '/session');
		if (session.role === 'operator') access = 'person';
		else if (session.room === room) access = 'link';
		else {
			providers = await providersOn();
			// A person who hosts this table needs no host link: their cookie stands for them here (the Portal's fixed rule, docs/accounts.md).
			const mine = providers.length > 0 && (await whoAmI()) ? await call('GET', '/accounts/rooms') : {};
			access = mine.rooms?.some((/** @type {{ room: string, role: string }} */ r) => r.room === room && r.role === 'host') ? 'person' : '';
		}
	});

	async function signOut() {
		await call('DELETE', '/session');
		access = '';
	}
</script>

<svelte:head>
	<title>{name || 'Your table'} · Dimm City Portal</title>
</svelte:head>

<Shell title={name || 'Your table'} named={!!name} {note} onsignout={access === 'link' && kept ? signOut : undefined}>
	{#if access === null}
		<p class="loading" role="status">Loading…</p>
	{:else if gone}
		<Notice role="status">The table is deleted.</Notice>
		<ButtonRow><Button variant="outline" href="/">Home</Button></ButtonRow>
	{:else if access}
		<TableManager {room} role="host" bind:name bind:note bind:kept onexpired={() => ((access = ''), (expired = true))} onleft={() => (gone = true)} />
	{:else}
		{#if refused}<Notice tone="danger" role="alert">This host link doesn’t work for this table. Ask for a new one.</Notice>{/if}
		{#if expired}<Notice tone="warning" role="status">You were signed out. Open your host link again.</Notice>{/if}
		<Card title="Open your table" headingLevel={2}>
			<p>Open the host link you were given: it lets this browser manage the table.</p>
			{#if providers.length > 0}
				<p>Or sign in, if this table is in your account.</p>
				<SignInLinks {providers} next="/tables/{encodeURIComponent(room)}" />
			{/if}
		</Card>
	{/if}
</Shell>
