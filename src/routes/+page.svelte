<script>
	import { Button } from '@dimm-city/ui';
	import { Dialog, Panel } from '@dimm-city/ui/game';
	import { Portal, invitedPortalId, sessionId } from '../lib/index.js';
	import FormNotice from '../lib/components/FormNotice.svelte';
	import ModeTabs from '../lib/components/ModeTabs.svelte';
	import { click } from '../lib/components/attach.js';
	import { acceptInvite, connectionStatus, inviteBlocked, noticeOnPage, rejoining, sessionMode, sessionName, signedIn, tablesOnPage } from '../lib/components/PortalStore.js';
	import Nav from './manage/Nav.svelte';
	import SignInLinks from './manage/SignInLinks.svelte';
	import YourTables from './YourTables.svelte';
	import Sharing from './settings/Sharing.svelte';
	import { sharing } from './sharing.js';
	import { me, providers } from './manage/account.js';
	import { reach } from './manage/api.js';
	import { page } from '$app/state';
	import { onDestroy, onMount, untrack } from 'svelte';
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
	// Why a person is back here stands over everything on the page, not in the form under it
	noticeOnPage.set(true);
	onDestroy(() => noticeOnPage.set(false));
	$effect(() => tablesOnPage.set(!invited && !!count));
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
	/** How many tables this browser, or who is signed in, has to go back to; `null` until that is known. @type {number|null} */
	let count = $state(null);
	// Who came by an invite link came for that table
	const invited = $derived(!!$invitedPortalId || !!$rejoining);
	const waiting = $derived(!inSession && !$rejoining && $connectionStatus === 'connected' && (!asked || (whoMayOpen === 'people' && $me === undefined)));
	// What the page shows is known: a visitor's first page, or their tables. Until then nothing stands on it that would move
	const known = $derived(inSession || (!waiting && (invited || turnedAway || count !== null)));
	// Keep the address bar in step with the page: the invite link in a session, else whether the form creates or joins.
	let ready = $state(false);
	// replaceState throws until the router is up, which is after the first paint.
	onMount(() => {
		reach('/portal').then((portal) => {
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
<main class:in-session={inSession} class:page-column={!inSession} class:hero={!inSession && !count} class:invited class:one={count === 1}>
	{#if inSession}
		<!-- The table's name is the page's heading: read out, never drawn over the board -->
		<h1 class="unseen">{$sessionName}</h1>
	{:else}
		<div class="news"><FormNotice /></div>
		{#if invited}
			<h1 class="unseen">Dimm City Portal</h1>
		{:else if count}
			<h1>Your tables</h1>
		{:else if count === 0 && known}
			<div class="welcome">
				<h1>Play together online</h1>
				<p class="lead">One table in the browser for any tabletop roleplaying game: maps and tokens, dice, handouts and chat.</p>
				{#if turnedAway || whoMayOpen === 'sites'}
					<p>Open the link your host sends you, and play. There is nothing to install and no account to make.</p>
				{:else}
					<p>Create a table, send your players its link, and play. There is nothing to install{whoMayOpen === 'people' ? ', and your players need no account' : ' and no account to make'}.</p>
				{/if}
			</div>
		{/if}
		{#if ready && !invited}<YourTables bind:count />{/if}
	{/if}
	{#if !known}<p class="loading" role="status">Loading…</p>{/if}
	<div class="enter" hidden={!known}>
		{#if turnedAway}
			<Panel lit title="You need an invite link"><p>Ask your host for the link to their table and open it.</p></Panel>
		{:else if mayNotCreate}
			<Panel lit={!count} region={false} above={modes}>
				{#if whoMayOpen === 'sites'}
					<p>You can’t create a table here. To join one, open its invite link.</p>
				{:else if $providers.length}
					<p>Sign in to create a table.</p>
					<SignInLinks providers={$providers} next="/" />
				{:else}
					<p>Only people who sign in can create a table here, and no way to sign in is turned on yet. To join one, open its invite link.</p>
				{/if}
			</Panel>
		{/if}
		<div hidden={turnedAway || mayNotCreate}>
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
	/* The tables there are, side by side, and under them the form for one more */
	main:not(.in-session) {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
		gap: var(--dc-space-lg);
		padding-block: var(--dc-space-xl) var(--dc-space-lg);
	}
	/* With no table yet, or by an invite link, there is one thing to do: it stands in the middle of the window */
	main.hero:not(.in-session) {
		align-content: center;
		justify-content: center;
		grid-template-columns: minmax(0, 28rem);
		gap: var(--dc-space-xl);
		min-block-size: calc(100svh - 9rem);
	}
	/* What stands there keeps its upper edge, whichever of the form's tabs is open */
	main.hero:not(.in-session, .invited) {
		align-content: start;
	}
	@media (min-width: 56rem) {
		main.hero:not(.in-session, .invited) {
			grid-template-columns: minmax(0, 1fr) 26rem;
			align-items: start;
			gap: var(--dc-space-3xl);
			padding-block-start: max(var(--dc-space-xl), 16svh);
		}
		/* One table leaves room for the form beside it */
		main.one:not(.in-session, .hero) {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			align-items: start;
		}
		.one h1 {
			grid-column: 1 / -1;
		}
	}
	/* Why a person is back here, first on the page */
	.news {
		grid-column: 1 / -1;
		display: grid;
		gap: var(--dc-space-sm);
	}
	.news:not(:has(:global(*))) {
		display: none;
	}
	main.invited:not(.in-session) {
		gap: var(--dc-space-md);
	}
	.welcome {
		container-type: inline-size;
		display: grid;
		gap: var(--dc-space-md);
	}
	.welcome h1 {
		/* The longest word is whole, beside the form too */
		font-size: min(var(--dc-size-9), 17cqi);
		line-height: 1.05;
		text-wrap: balance;
	}
	.lead {
		font: var(--dc-type-lead);
		color: var(--dc-text-strong);
	}
	/* The Portal's own form keeps to the page's column */
	.enter :global(.session-form-container[class]) {
		inline-size: auto;
	}
	/* Under the tables there are, the form is a plain panel: the bright frames are theirs */
	main:not(.hero) .enter :global(.session-form-container[class]) {
		--dcg-frame-border: var(--dcg-line);
		--dcg-panel-border-width: var(--dc-hairline-width);
		--dcg-panel-corner: 0px;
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
