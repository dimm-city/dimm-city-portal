<script>
	// The host's page for their table. A browser that keeps the host's seat there opens it as that seat, whenever and from any address of
	// it; any other by the host link (`/tables/<table>#<seat>:<secret>`), which is exchanged for a sign-in cookie and taken out of the
	// address at once.
	import { onMount } from 'svelte';
	import { Notice, Panel } from '@dimm-city/ui/game';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { heldSeats, notice } from '../../../lib/components/PortalStore.js';
	import { askAs, call, reach } from '../../manage/api.js';
	import { providersOn, whoAmI } from '../../manage/account.js';
	import SignInLinks from '../../manage/SignInLinks.svelte';
	import Shell from '../../manage/Shell.svelte';
	import TableManager from '../../manage/TableManager.svelte';

	const room = $derived(page.params.room ?? '');
	/** What lets this browser manage the table: the host's seat it keeps, its host link, or who sits at it (a person whose table it is, or the operator). '' for nothing, `null` while it is not known. @type {'seat'|'link'|'person'|'operator'|''|null} */
	let access = $state(null);
	/** The credential of the seat it keeps. @type {string|undefined} */
	let as = $state();
	let name = $state('');
	/** Its host link came from who opened it for them. A table opened in this browser is on its front page: signing out would keep nobody out. */
	let kept = $state(false);
	let expired = $state(false);
	let refused = $state(false);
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
		await reach('/session');
		const seat = heldSeats().find((held) => held.room === room);
		const held = seat ? await askAs(seat) : null;
		if (held?.host) {
			as = held.as;
			access = 'seat';
			return;
		}
		const signedIn = fragment ? await call('POST', '/session', { credential: `${room}:${fragment}` }) : null;
		refused = signedIn?.ok === false;
		const session = await call('GET', '/session');
		providers = await providersOn();
		// A person who hosts this table needs no host link: their cookie stands for them here (the Portal's fixed rule, docs/accounts.md).
		const mine = providers.length > 0 && (await whoAmI()) ? await call('GET', '/accounts/rooms') : {};
		if (mine.rooms?.some((/** @type {{ room: string, role: string }} */ r) => r.room === room && r.role === 'host')) access = 'person';
		else if (session.rooms?.includes(room)) access = 'link';
		else access = session.role === 'operator' ? 'operator' : '';
	});

	/** The host deleted the table: the front page says so. */
	function left() {
		notice.set({ text: `${name} is deleted.`, bad: false });
		goto('/');
	}

	async function signOut() {
		await call('DELETE', '/session');
		access = '';
	}
</script>

<svelte:head>
	<title>{name || 'Your table'} · Dimm City Portal</title>
</svelte:head>

<Shell title={access ? '' : 'Your table'} narrow={access === ''} back={{ href: '/', text: 'Your tables' }} onsignout={access === 'link' && kept ? signOut : undefined}>
	{#if access === null}
		<p class="loading" role="status">Loading…</p>
	{:else if access}
		<TableManager {room} role="host" {as} seated={access === 'seat' || access === 'person'} bind:name bind:kept onexpired={() => ((access = ''), (expired = true))} onleft={left} />
	{:else}
		{#if refused}<Notice tone="danger" role="alert">This host link doesn’t work for this table. Ask for a new one.</Notice>{/if}
		{#if expired}<Notice tone="warning" role="status">You were signed out. Open your host link again.</Notice>{/if}
		<Panel title="Open your table">
			<p>Only the table’s host can manage it. If that is you, open the host link you were given.</p>
			{#if providers.length > 0}
				<p>Or sign in, if this table is in your account.</p>
				<SignInLinks {providers} next="/tables/{encodeURIComponent(room)}" />
			{/if}
		</Panel>
	{/if}
</Shell>
