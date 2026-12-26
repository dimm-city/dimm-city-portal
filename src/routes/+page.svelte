<script>
	import { Card, Field } from '@dimm-city/ui';
	import { Dialog } from '@dimm-city/ui/game';
	import { Portal, invitedPortalId, sessionId } from '../lib/index.js';
	import { acceptInvite, inviteBlocked, notice, rejoining, sessionMode, sessionName, signedIn } from '../lib/components/PortalStore.js';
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
	// The rule sets the hub has installed (GET /portal), by name: a table opened here plays by the one picked, or by none.
	/** @type {string[]} */
	let ruleSetNames = $state([]);
	/** The name people are shown for each, by name (`title`). @type {Record<string, string>} */
	let ruleSetTitles = $state({});
	let ruleSet = $state('');
	/** Who may create a table here (GET /portal). */
	let whoMayOpen = $state('anyone');
	// A person signed in at this Portal (accounts, docs/accounts.md) is not asked for a name: the table is theirs, under their own.
	// Set again when the Portal below mounts again, which clears it. Never cleared here: a site's own sign-in (`config.auth`) sets it too.
	$effect(() => {
		if ($me && !$signedIn) signedIn.set(true);
	});
	// A visitor who may not create a table is told what to do in the form's place: the hub would refuse what they send.
	const mayNotCreate = $derived(
		!inSession && !turnedAway && !$rejoining && $sessionMode !== 'join' && (whoMayOpen === 'sites' || (whoMayOpen === 'people' && $me === null))
	);
	// Keep the address bar in step with the session: the invite link while in one, the bare path otherwise.
	let ready = $state(false);
	// replaceState throws until the router is up, which is after the first paint.
	onMount(() => {
		call('GET', '/portal').then((portal) => {
			const sets = /** @type {{ name: string, title: string }[]} */ (portal.ruleSets ?? []);
			ruleSetNames = [...new Set(sets.map((r) => r.name))];
			ruleSetTitles = Object.fromEntries(sets.map((r) => [r.name, r.title]));
			whoMayOpen = portal.whoMayOpen ?? 'anyone';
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
		}
		if (target !== current) replaceState(target, page.state);
	});
</script>

<svelte:head>
	<!-- At a table, the tab is named by the table -->
	<title>{inSession && $sessionName ? `${$sessionName} · Dimm City Portal` : 'Dimm City Portal'}</title>
</svelte:head>
<main class:in-session={inSession}>
	{#if inSession}
		<!-- The table's name is the page's heading: read out, never drawn over the board -->
		<h1 class="table-name">{$sessionName}</h1>
	{:else}
		<h1><small>Welcome to the</small>Dimm City Portal</h1>
	{/if}
	<div class:home={!inSession}>
		{#if ready && !inSession && !$rejoining}<YourTables />{/if}
		<div>
			{#if !inSession}
				{#if turnedAway}
					<div class="turned-away">
						<Card title="You need an invite link" headingLevel={2}><p>Ask your host for the link to their table and open it.</p></Card>
					</div>
				{/if}
				{#if mayNotCreate}
					<div class="turned-away">
						<Card title="Create a table" headingLevel={2}>
							{#if $notice}<p role="status">{$notice}</p>{/if}
							{#if whoMayOpen === 'sites'}
								<p>Tables here are created by sites and the operator.</p>
							{:else}
								<p>Sign in to create a table here.</p>
								<SignInLinks providers={$providers} next="/" />
							{/if}
							<p class="or-join"><small>Or <button data-dc-focus type="button" onclick={() => ($sessionMode = 'join')}>join a table</button></small></p>
						</Card>
					</div>
				{/if}
				{#if ruleSetNames.length && $sessionMode !== 'join' && !turnedAway && !mayNotCreate}
					<div class="rule-set">
						<Field
							control="select"
							label="Rule set for a new table"
							hint="A rule set gives the table its dice. Character sheets and gifts are put on a table by a site that runs it or by the operator, not here."
							bind:value={ruleSet}
						>
							<option value="">No rule set (plain dice)</option>
							{#each ruleSetNames as name (name)}<option value={name}>{ruleSetTitles[name]}</option>{/each}
						</Field>
					</div>
				{/if}
			{/if}
			<!-- The Portal reads its config when it mounts: a new pick mounts it again with that rule set. -->
			<div hidden={turnedAway || mayNotCreate}>
				{#key ruleSet}
					<Portal config={{ ...data.portalConfig, ruleSet: ruleSet || undefined }} player={data.player} />
				{/key}
			</div>
		</div>
	</div>
</main>
{#if $sharing}<Dialog bind:open={lettingIn} title="Invite your friends"><Sharing /></Dialog>{/if}

<style>
	h1 {
		text-align: center;
		margin-block: var(--dc-space-lg);
	}

	/* Your tables beside the form, where there are any and there is room; above it in a narrower window. The form alone is centred. */
	.home {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 27rem), 1fr));
		align-items: start;
		gap: var(--dc-space-md) 0;
		inline-size: min(100%, 64rem);
		margin-inline: auto;
	}

	.turned-away {
		inline-size: min(100% - 2 * var(--dc-space-md), 34rem);
		margin: 0 auto var(--dc-space-md);
	}

	/* As the form's own switch between creating and joining */
	.or-join {
		text-align: center;
	}
	.or-join button {
		min-height: 44px;
		color: var(--dc-accent);
	}

	/* As wide as the card under it, edge to edge (the card is min(100%, 34rem) inside the form's side room) */
	.rule-set {
		inline-size: min(100% - 2 * var(--dc-space-md), 34rem);
		margin-inline: auto;
		margin-block-end: var(--dc-space-md);
	}
	@media (max-width: 19.5em) {
		.rule-set {
			inline-size: min(100% - 2 * var(--dc-space-xs), 34rem);
		}
	}

	main {
		position: relative;
	}
	main.in-session {
		min-height: 100dvh;
	}
	.table-name {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
		margin: 0;
	}
</style>
