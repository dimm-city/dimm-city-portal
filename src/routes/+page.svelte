<script>
	import { Button } from '@dimm-city/ui';
	import { Dialog, Panel } from '@dimm-city/ui/game';
	import { Portal, invitedPortalId, sessionId } from '../lib/index.js';
	import FormNotice from '../lib/components/FormNotice.svelte';
	import ModeTabs from '../lib/components/ModeTabs.svelte';
	import { click } from '../lib/components/attach.js';
	import { acceptInvite, inviteBlocked, noticeOnPage, rejoining, sessionMode, sessionName, signedIn, tablesOnPage } from '../lib/components/PortalStore.js';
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
	// The host's invite link reaches nobody until their friends can: pressing it shows how to let them in.
	let lettingIn = $state(false);
	$effect(() => inviteBlocked.set($sharing?.state && $sharing.state !== 'on' ? () => (lettingIn = true) : null));
	/** The rule sets the hub has installed (GET /portal), one of each name: a table created here plays by the one picked, or by none. @type {{ name: string, title: string }[]} */
	let ruleSets = $state([]);
	let canCreateTables = $state(false);
	let tableCreationReason = $state('');
	let tableCreation = $state('');
	let operator = $state(false);
	/** Whether GET /portal has answered: it decides what the form holds, so the form waits for it, and stands still from then on. */
	let asked = $state(false);
	// A person signed in at this Portal (accounts, docs/accounts.md) is not asked for a name: the table is theirs, under their own.
	// Set again when the Portal below mounts again, which clears it. Never cleared here: a site's own sign-in (`config.auth`) sets it too.
	$effect(() => {
		if ($me && !$signedIn) signedIn.set(true);
	});
	// A visitor who may not create a table is told what to do in the form's place: the hub would refuse what they send.
	const mayNotCreate = $derived(!inSession && !$rejoining && $sessionMode !== 'join' && !canCreateTables);
	/** How many tables this browser, or who is signed in, has to go back to; `null` until that is known. @type {number|null} */
	let count = $state(null);
	// Who came by an invite link came for that table
	const invited = $derived(!!$invitedPortalId || !!$rejoining);
	const waiting = $derived(!inSession && !$rejoining && !asked);
	// What the page shows is known: a visitor's first page, or their tables. Until then nothing stands on it that would move
	const known = $derived(inSession || (!waiting && (invited || count !== null)));
	// Keep the address bar in step with the page: the invite link in a session, else whether the form creates or joins.
	let ready = $state(false);
	// replaceState throws until the router is up, which is after the first paint.
	onMount(() => {
		reach('/portal').then((portal) => {
			ruleSets = [...new Map((portal.ruleSets ?? []).map((/** @type {{ name: string, title: string }} */ r) => [r.name, r])).values()];
			canCreateTables = portal.canCreateTables === true;
			tableCreationReason = portal.tableCreationReason ?? '';
			tableCreation = portal.tableCreation ?? '';
			operator = portal.operator === true;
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
{#if !inSession}<Nav {operator} />{/if}
<main class:in-session={inSession} class:page-column={!inSession} class:hero={!inSession && !count} class:invited>
	{#if inSession}
		<!-- The table's name is the page's heading: read out, never drawn over the board -->
		<h1 class="unseen">{$sessionName}</h1>
	{:else}
		<div class="news"><FormNotice /></div>
		{#if invited}
			<h1 class="unseen">Dimm City Portal</h1>
		{:else if count}
			<h1 id="your-tables">Your tables</h1>
		{:else if count === 0 && known}
			<div class="welcome">
				<h1>Play together online</h1>
				<p class="lead">One table in the browser for any tabletop roleplaying game: maps and tokens, dice, handouts and chat.</p>
			</div>
		{/if}
		{#if ready && !invited}<YourTables bind:count />{/if}
	{/if}
	{#if !known}<p class="loading" role="status">Loading…</p>{/if}
	<div class="enter" hidden={!known}>
		{#if mayNotCreate}
			<Panel lit={!count} region={false} above={modes}>
				<p>{tableCreationReason} To join a table, open the link from its host.</p>
				{#if tableCreation === 'signed-in' && !$me && $providers.length}
					<SignInLinks providers={$providers} next="/" />
				{/if}
			</Panel>
		{/if}
		<div hidden={mayNotCreate}>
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
	/* With no table yet the page is what this is, across all of it, and the one thing to do under it */
	main.hero:not(.in-session) {
		align-content: center;
		gap: var(--dc-space-xl);
		min-block-size: calc(100svh - 9rem);
	}
	/* By an invite link there is that alone, in the middle of the window */
	main.invited:not(.in-session) {
		justify-content: center;
		grid-template-columns: minmax(0, 28rem);
		gap: var(--dc-space-md);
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
	.welcome {
		display: grid;
		gap: var(--dc-space-md) var(--dc-space-2xl);
	}
	/* As large as the page is wide: its longest line reaches the edge */
	.welcome h1 {
		font-size: min(10vw - 0.2rem, 6.8rem);
		line-height: 1;
		text-wrap: balance;
	}
	@media (min-width: 42rem) {
		.welcome {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.welcome h1 {
			grid-column: 1 / -1;
		}
	}
	/* On a phone how it goes is told under the form, which stands in the first window whole */
	@media (max-width: 41.99rem) {
		.welcome {
			display: contents;
		}
		.welcome h1 {
			font-size: min(14.6vw, 6.8rem);
		}
		.welcome p:not(.lead) {
			order: 1;
		}
		main.hero:not(.in-session, .invited) {
			gap: var(--dc-space-lg);
		}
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
