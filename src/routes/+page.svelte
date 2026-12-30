<script>
	import { Button } from '@dimm-city/ui';
	import { Dialog, Notice, Panel } from '@dimm-city/ui/game';
	import { Portal, invitedPortalId, sessionId } from '../lib/index.js';
	import ModeTabs from '../lib/components/ModeTabs.svelte';
	import { click } from '../lib/components/attach.js';
	import { acceptInvite, connectionStatus, inviteBlocked, notice, rejoining, sessionMode, sessionName, signedIn } from '../lib/components/PortalStore.js';
	import Nav from './manage/Nav.svelte';
	import SignInLinks from './manage/SignInLinks.svelte';
	import YourTables from './YourTables.svelte';
	import Sharing from './settings/Sharing.svelte';
	import { sharing } from './sharing.js';
	import { me, providers } from './manage/account.js';
	import { call } from './manage/api.js';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import { replaceState } from '$app/navigation';

	/** @type {{data: any}} */
	let { data } = $props();

	// Read once, at setup, on purpose: the invite link in the address bar at page load decides the session to join.
	untrack(() => {
		data.portalConfig.portalId = page.url.searchParams?.get('session') ?? null;
		data.portalConfig.mode = page.url.searchParams?.get('mode') ?? 'create';
		// An invite link from the built-in screens carries the seat in its fragment: keep it, and take it out of the address.
		if (window.location.hash) {
			acceptInvite(data.portalConfig.portalId, window.location.hash.slice(1));
			history.replaceState(history.state, '', window.location.pathname + window.location.search);
		}
	});
	const inSession = $derived(typeof $sessionId === 'string' && $sessionId !== '');
	// Shared from home (docs/home.md). A visitor opens no tables: without an invite link there is nothing here for them.
	const turnedAway = $derived(!!$sharing?.visitor && !inSession && !$invitedPortalId && !$rejoining);
	// The host's invite link reaches nobody until their friends can: pressing it shows how to let them in.
	let lettingIn = $state(false);
	$effect(() => inviteBlocked.set($sharing?.state && $sharing.state !== 'on' ? () => (lettingIn = true) : null));
	/** The rule sets the hub has installed (GET /portal), one of each name: a table created here plays by the one picked, or by none. @type {{ name: string, title: string }[]} */
	let ruleSets = $state([]);
	/** Who may create a table here (GET /portal). */
	let whoMayOpen = $state('anyone');
	/** Whether GET /portal has answered: it decides what the form holds, so the form waits for it, and stands still from then on. */
	let asked = $state(false);
	// A person signed in at this Portal (accounts, docs/accounts.md) is not asked for a name: the table is theirs, under their own.
	// Set again when the Portal below mounts again, which clears it. Never cleared here: a site's own sign-in (`config.auth`) sets it too.
	$effect(() => {
		if ($me && !$signedIn) signedIn.set(true);
	});
	// A visitor who may not create a table is told what to do in the form's place: the hub would refuse what they send.
	const mayNotCreate = $derived(
		!inSession && !turnedAway && !$rejoining && $sessionMode !== 'join' && (whoMayOpen === 'sites' || (whoMayOpen === 'people' && $me === null))
	);
	/** Whether this browser, or who is signed in, has a table to go back to; `null` until that is known. @type {boolean|null} */
	let any = $state(null);
	// Who came by an invite link came for that table
	const invited = $derived(!!$invitedPortalId || !!$rejoining);
	const waiting = $derived(!inSession && !$rejoining && $connectionStatus === 'connected' && (!asked || (whoMayOpen === 'people' && $me === undefined)));
	// Keep the address bar in step with the page: the invite link in a session, else whether the form creates or joins.
	let ready = $state(false);
	// replaceState throws until the router is up, which is after the first paint.
	onMount(() => {
		call('GET', '/portal').then((portal) => {
			ruleSets = [...new Map((portal.ruleSets ?? []).map((/** @type {{ name: string, title: string }} */ r) => [r.name, r])).values()];
			whoMayOpen = portal.whoMayOpen ?? 'anyone';
			asked = true;
		});
		const timer = setTimeout(() => (ready = true), 0);
		return () => clearTimeout(timer);
	});
	let wasInSession = false;
	$effect(() => {
		if (!ready) return;
		const id = $sessionId;
		const invited = $invitedPortalId;
		// page.url does not follow replaceState, so read the real address.
		const current = window.location.pathname + window.location.search;
		let target = current;
		if (id) {
			target = `${page.url.pathname}?mode=join&session=${id}`;
			wasInSession = true;
		} else if (wasInSession && !invited) {
			target = page.url.pathname; // left or ended: back to the bare path
			wasInSession = false;
		} else if (!invited) {
			const address = new URL(window.location.href);
			address.searchParams.delete('session');
			if ($sessionMode === 'join') address.searchParams.set('mode', 'join');
			else address.searchParams.delete('mode');
			target = address.pathname + address.search;
		}
		if (target !== current) replaceState(target, page.state);
	});
</script>

<svelte:head>
	<!-- At a table, the tab is named by the table -->
	<title>{inSession && $sessionName ? `${$sessionName} · Dimm City Portal` : 'Dimm City Portal'}</title>
</svelte:head>
{#if !inSession}<Nav />{/if}
<main class:in-session={inSession} class:page-column={!inSession} class:invited>
	{#if inSession}
		<!-- The table's name is the page's heading: read out, never drawn over the board -->
		<h1 class="unseen">{$sessionName}</h1>
	{:else if invited}
		<h1 class="unseen">Dimm City Portal</h1>
	{:else}
		<div class="tables">
			{#if any}<h1 class="unseen">Dimm City Portal</h1>{/if}
			{#if any === false}
				<h1>Play together online</h1>
				<p class="lead">One table in the browser for any tabletop roleplaying game: maps and tokens, dice, handouts and chat.</p>
				<p>Create a table, send your players its link, and play. There is nothing to install and no account to make.</p>
			{/if}
			{#if ready}<YourTables bind:any />{/if}
		</div>
	{/if}
	<div class="enter">
		{#if turnedAway}
			<Panel title="You need an invite link"><p>Ask your host for the link to their table and open it.</p></Panel>
		{:else if mayNotCreate}
			<Panel lit region={false} above={modes}>
				{#if $notice}<Notice role="status">{$notice}</Notice>{/if}
				{#if whoMayOpen === 'sites'}
					<p>You can’t create a table here. To join one, open its invite link.</p>
				{:else}
					<p>Sign in to create a table.</p>
					<SignInLinks providers={$providers} next="/" />
				{/if}
			</Panel>
		{:else if waiting}
			<p class="loading" role="status">Loading…</p>
		{/if}
		<div hidden={turnedAway || mayNotCreate || waiting}>
			<Portal config={{ ...data.portalConfig, ruleSets }} player={data.player} />
		</div>
	</div>
</main>
{#snippet modes()}<ModeTabs />{/snippet}
{#if $sharing}
	<Dialog bind:open={lettingIn} title="Invite your friends">
		<Sharing />
		<!-- The dialog's own would be the brightest button, over the two ways to choose from -->
		{#snippet footer()}<Button variant="outline" {...click(() => (lettingIn = false))}>Close</Button>{/snippet}
	</Dialog>
{/if}

<style>
	main {
		position: relative;
	}
	main.in-session {
		min-height: 100dvh;
	}
	/* The tables there are, and beside them the form for one more; the form under them in a narrow window */
	main:not(.in-session) {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		gap: var(--dc-space-xl) var(--dc-space-3xl);
		padding-block-start: var(--dc-space-xl);
	}
	/* Who was invited has the one thing to do */
	main.invited:not(.in-session) {
		justify-content: center;
		grid-template-columns: minmax(0, 28rem);
	}
	@media (min-width: 56rem) {
		main:not(.in-session, .invited) {
			grid-template-columns: minmax(0, 1fr) 25rem;
		}
	}
	.tables {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	.tables p {
		max-inline-size: 36rem;
	}
	.lead {
		font: var(--dc-type-lead);
		color: var(--dc-text-strong);
	}
	/* The Portal's own form keeps to the page's column */
	.enter :global(.session-form-container[class]) {
		inline-size: auto;
	}
	.unseen {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		margin: 0;
	}
</style>
