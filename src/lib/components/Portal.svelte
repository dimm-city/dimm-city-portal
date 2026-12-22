<script>
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { Button } from '@dimm-city/ui';
	import { ConfirmDialog, Dialog, Notice, ToastRegion } from '@dimm-city/ui/game';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/game/theme.css';
	import SessionManager from './SessionManager.svelte';
	import ItemsPanel from './ItemsPanel.svelte';
	import GiftsPanel from './GiftsPanel.svelte';
	import ParticipationsPanel from './ParticipationsPanel.svelte';

	import {
		connectionStatus,
		connectPortal,
		copySessionUrl,
		disconnectPortal,
		fog,
		host,
		inSession,
		isHost,
		apiTable,
		player as playerStore,
		players,
		rejoining,
		removeSeat,
		showPlayerList,
		sessionId,
		sessionName,
		sittingEnded,
		sittingPaused
	} from './PortalStore.js';
	import { roller } from './DiceStore.js';
	import { answer, ask, cancelQuestions, question } from './confirm.js';
	import { clearErrors, toast, toasts } from './toast.js';
	import './styles.css';

	/**
	 * @type {{ config?: Partial<import('../types.js').PortalConfig>, player?: any }}
	 */
	let { config = {}, player = undefined } = $props();

	// An embedding site passes its user in; a session already underway keeps its server fields.
	// The prop is read once, at setup, on purpose: it seeds the store, which owns the player from then on.
	untrack(() => {
		if (player && !get(sessionId)) playerStore.set({ ...player });
	});

	// The editor (js-draw) and the 3D dice touch `window` when they are imported, so they are loaded
	// here, in the browser, and the server renders a placeholder.
	let mounted = $state(false);
	/** @type {import('svelte').Component<any> | null} */
	let Editor = $state(null);
	/** @type {import('svelte').Component<any> | null} */
	let DiceRoller = $state(null);

	/** @type {HTMLUListElement | undefined} */
	let roster = $state();

	/**
	 * The host takes a player's seat away, once they have said yes: the hub tells the player why. A table opened in the
	 * browser keeps its invite link, which lets them back in. The keyboard then goes to the next row's Remove, else the
	 * one before, else the dialog, which its heading names.
	 * @param {{ id: string, name: string }} p
	 */
	async function remove(p) {
		const back = get(apiTable) ? '' : ' The invite link still lets them back in.';
		if (!(await ask(`Remove ${p.name} from the table? They leave it at once.${back}`, 'Remove', 'Cancel'))) return;
		const row = get(players).findIndex((q) => q.id === p.id);
		const done = await removeSeat(p.id);
		toast.push(done.ok ? `${p.name} was removed.` : done.error, done.ok ? {} : { classes: ['warning'] });
		if (!done.ok) return;
		// The roster drops the row when the hub's next roster comes, which may be after the answer. The wait ends too when the
		// dialog closes or the session ends (that roster may never come), and then the keyboard is left where it is.
		const gone = await new Promise((/** @type {(v: boolean) => void} */ resolve) => {
			/** @type {(() => void)[]} */
			const stops = [];
			let over = false;
			const check = () => {
				if (over) return;
				const left = !get(players).some((q) => q.id === p.id);
				if (!left && get(inSession) && get(showPlayerList)) return;
				over = true;
				resolve(left && !!get(inSession) && get(showPlayerList));
				queueMicrotask(() => stops.forEach((stop) => stop()));
			};
			for (const store of [players, inSession, showPlayerList]) stops.push(store.subscribe(check));
		});
		if (!gone) return;
		await tick();
		// The question's dialog may still be fading out over this one, which takes no focus until it has closed.
		const own = roster?.closest('dialog');
		const over = [...document.querySelectorAll('dialog[open]')].find((d) => d !== own);
		if (over) await new Promise((resolve) => over.addEventListener('close', resolve, { once: true }));
		const left = [...(roster?.querySelectorAll('button') ?? [])];
		(left[row] ?? left.at(-1) ?? own)?.focus();
	}

	/** @param {unknown} e */
	function loadFailed(e) {
		console.error('The portal could not load a part of itself', e);
		toast.push('Part of the table could not be loaded. Reload the page to try again.', { classes: ['error'] });
	}

	onMount(() => {
		connectPortal(config); // Sets assetsBase, which the parts loaded below read.
		mounted = true;
		import('./editor/Editor.svelte').then((m) => (Editor = m.default), loadFailed);
		import('./DiceRoller.svelte').then((m) => (DiceRoller = m.default), loadFailed);
	});
	onDestroy(() => disconnectPortal());

	// A question belongs to the session it was asked in.
	$effect(() => {
		$inSession;
		$sessionId;
		cancelQuestions();
	});
	// Going between the form and the table leaves the error toasts of the screen left behind
	/** @type {boolean | undefined} */
	let screen;
	$effect(() => {
		const now = $inSession;
		if (screen !== undefined && now !== screen) untrack(clearErrors);
		screen = now;
	});
	let asking = $state(false);
	// The question stays on the dialog while it fades out, after the store has let go of it
	/** @type {{ text: string, yes: string, no: string, also?: string, title?: string } | null} */
	let asked = $state(null);
	$effect(() => {
		asking = !!$question;
		if ($question) asked = $question;
	});
</script>

<div class="portal-container" data-dc-theme="system" class:in-session={$inSession} class:host={$isHost}>
	<ToastRegion {toasts} placement="top" max={2} />
	<ConfirmDialog
		bind:open={asking}
		title={asked?.title ?? asked?.yes ?? ''}
		message={asked?.text ?? ''}
		confirmLabel={asked?.yes}
		cancelLabel={asked?.no}
		alternateLabel={asked?.also}
		onconfirm={() => answer(true)}
		onalternate={() => answer('also')}
		oncancel={() => answer(false)}
	/>
	{#if !mounted}
		<p class="portal-loading" role="status">Loading...</p>
	{:else if $inSession == false}
		{#if $rejoining}
			<p class="rejoining" role="status">Rejoining your table...</p>
		{:else}
			<SessionManager />
		{/if}
	{:else if $inSession}
		<Dialog bind:open={$showPlayerList} title="Players">
			<ul class="roster" bind:this={roster}>
				<li class:offline={$host && !$host.connected}>
					{$host?.name} (host)
					{#if $host && !$host.connected}<small>not connected</small>{/if}
				</li>
				{#each $players as p (p.id)}
					<li class:offline={!p.connected}>
						{p.name}
						{#if !p.connected}<small>not connected</small>{/if}
						{#if $isHost}<Button variant="secondary" aria-label="Remove {p.name}" onclick={() => remove(p)}>Remove</Button>{/if}
					</li>
				{/each}
			</ul>
		</Dialog>
		{#if Editor}
			<Editor backgroundImageUrl={config.backgroundImageUrl} />
			<div class="table-panels">
				<!-- Standing while the connection is out: a toast that faded left no sign of it -->
				{#if $connectionStatus === 'offline'}<Notice tone="warning" role="status">You are offline. Reconnecting...</Notice>{/if}
				{#if $sittingEnded}<Notice tone="warning" role="status">The session has ended. Nothing more can be played at this table until a new one starts.</Notice>
				{:else if $sittingPaused}<Notice tone="warning" role="status">The session is paused.</Notice>{/if}
				<!-- A player whose whole board the host has covered is told why it is blank -->
				{#if !$isHost && $fog.at(-1)?.op === 'cover'}<Notice role="status">The host has hidden the map.</Notice>{/if}
				<!-- Until someone else is at the table, the host is told the first step -->
				{#if $isHost && $players.length === 0}
					<div class="first-step">
						<Notice>{$sessionName}: no one else is here yet. Invite players with the link.</Notice>
						<Button variant="primary" onclick={copySessionUrl}>Copy invite link</Button>
					</div>
				{/if}
				<ItemsPanel />
				<GiftsPanel />
				<ParticipationsPanel />
			</div>
		{:else}
			<p class="portal-loading" role="status">Loading the canvas...</p>
		{/if}
	{/if}
	<!-- One dice box for the portal's life; away from a table its layer is hidden and cleared -->
	{#if DiceRoller}<DiceRoller bind:this={$roller} shown={!!$inSession} />{/if}
</div>

<style>
	.portal-container {
		/* The dice are positioned against the portal, and stay inside it. */
		position: relative;
		isolation: isolate;
	}
	/* The toasts stand under the toolbar (its bottom in the window, measured by the editor), clear of the footer and the chat */
	.portal-container {
		--dcg-toast-inset: calc(var(--portal-toolbar-window-bottom, 1rem) + 1rem);
	}
	.first-step {
		display: grid;
		gap: var(--dc-space-xs);
		justify-items: start;
	}
	.rejoining,
	.portal-loading {
		text-align: center;
		margin-block: var(--dc-space-xl);
	}
	/* A name can be 60 characters with no space */
	.roster {
		list-style: none;
	}
	.roster li {
		overflow-wrap: break-word;
	}
	.roster li.offline {
		opacity: 0.6;
	}
	.roster small {
		font-style: italic;
	}
	/* The panels over the lower left of the canvas, one above the other: the chat has the lower right. They scroll inside
	   the window, with their scrollbar showing; on a phone they take less of it, so the board stays usable. */
	.table-panels {
		position: absolute;
		left: 0;
		bottom: 0;
		z-index: 1;
		display: grid;
		gap: var(--dc-space-xs);
		/* A fixed width: the kit's Fold sizes by its container, which a shrink-to-fit column would collapse */
		width: min(24rem, 100%);
		max-height: 60%;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-gutter: stable;
		scrollbar-width: thin;
		scrollbar-color: var(--dc-accent) transparent;
	}
	@media (max-width: 40em) {
		.table-panels {
			max-height: 40%;
		}
		/* An open character sheet takes the height under the toolbar: it is read and used, not glanced at */
		.table-panels:has(:global(details[open] [data-target])) {
			max-height: calc(100% - var(--portal-toolbar-window-bottom, 0px));
		}
		/* A tool's menu (the dice tray) and the chat stand where the panels do: they give way while either is open */
		.portal-container:has(:global(.toolbar-edgemenu-container:not([style*='display: none']))) .table-panels,
		.portal-container:has(:global(.chat-panel)) .table-panels {
			visibility: hidden;
		}
	}
	.portal-container.in-session {
		width: 100%;
		height: 100dvh;
	}
</style>
