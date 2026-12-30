<script>
	import { onDestroy, onMount, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { ConfirmDialog, ToastRegion } from '@dimm-city/ui/game';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/game/fonts.css';
	import '@dimm-city/ui/game/theme.css';
	import BoardNote from './BoardNote.svelte';
	import SessionManager from './SessionManager.svelte';
	import ItemsPanel from './ItemsPanel.svelte';
	import GiftsPanel from './GiftsPanel.svelte';
	import ParticipationsPanel from './ParticipationsPanel.svelte';
	import PanelTabs from './PanelTabs.svelte';
	import PlayersPanel from './PlayersPanel.svelte';
	import PreparedScene from './PreparedScene.svelte';
	import ChatPanel from './ChatPanel.svelte';
	import DiceTray from './DiceTray.svelte';
	import SidePanel from './SidePanel.svelte';
	import TurnNote from './TurnNote.svelte';
	import TurnOrder from './TurnOrder.svelte';
	import WhilePlaying from './WhilePlaying.svelte';

	import {
		connectionStatus,
		connectPortal,
		diceOpen,
		disconnectPortal,
		hostPageLink,
		inSession,
		isHost,
		managed,
		panel,
		player as playerStore,
		preparing,
		rejoining,
		resumeSession,
		sessionId,
		playStopped,
		sittingEnded,
		turns
	} from './PortalStore.js';
	import { roller } from './DiceStore.js';
	import { answer, cancelQuestions, question } from './confirm.js';
	import { clearErrors, clearTable, toast, toasts } from './toast.js';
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

	/** @type {HTMLElement | undefined} */
	let tabs = $state();
	/** The dice are thrown on the board: on a phone, where the tray covers much of it, it makes way. */
	function rolled() {
		if (tabs?.checkVisibility()) $diceOpen = false;
	}
	// Nor do the dice and a panel stand open together there: what is opened last stays
	$effect(() => {
		if ($panel && tabs?.checkVisibility()) $diceOpen = false;
	});
	$effect(() => {
		if ($diceOpen && tabs?.checkVisibility()) $panel = '';
	});

	// A question belongs to the session it was asked in
	$effect(() => {
		$inSession;
		$sessionId;
		cancelQuestions();
	});
	// Going to the table leaves the form's error toasts behind, and leaving it what was said there
	/** @type {boolean | undefined} */
	let screen;
	$effect(() => {
		const now = $inSession;
		if (screen !== undefined && now !== screen) untrack(now ? clearErrors : clearTable);
		screen = now;
	});
	/** What the host can do about a session that stands still, where no site runs the table. @param {boolean} over */
	function goOn(over) {
		if (!$isHost || $managed) return [];
		if (!over) return [{ label: 'Resume', main: true, onpress: resumeSession }];
		const table = hostPageLink();
		return table ? [{ label: 'Start the next one', main: true, href: table }] : [];
	}
	/** With the room for it the map has the whole window, and all else floats over it: the tools at the left, the panels at the right. */
	let [wide, high] = $state([0, 0]);
	const free = $derived.by(() => {
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		return wide >= 48 * rem && high >= 34 * rem;
	});
	let asking = $state(false);
	// The question stays on the dialog while it fades out, after the store has let go of it
	/** @type {import('./confirm.js').Question | null} */
	let asked = $state(null);
	$effect(() => {
		asking = !!$question;
		if ($question) asked = $question;
	});
</script>

<div class="portal-container" data-dc-theme="system" class:in-session={$inSession} class:host={$isHost} class:free={mounted && $inSession && free} bind:clientWidth={wide} bind:clientHeight={high}>
	<!-- Over the board under its bar; on a page at the foot of the window, as on the Portal's other pages -->
	<ToastRegion {toasts} placement={$inSession ? 'top' : 'bottom'} max={2} />
	<ConfirmDialog
		bind:open={asking}
		title={asked?.title ?? ''}
		message={asked?.message}
		confirmLabel={asked?.yes}
		destructive={!asked?.undoable}
		onconfirm={() => answer(true)}
		oncancel={() => answer(false)}
	/>
	{#if !mounted || ($inSession ? !Editor : $rejoining)}
		<p class="portal-loading" role="status">Opening the table…</p>
	{:else if !$inSession}
		<SessionManager ruleSets={config.ruleSets} />
	{:else}
		<!-- The bar and the board. What stands between the seat and the board is said on it, whatever panel is open -->
		<Editor backgroundImageUrl={config.backgroundImageUrl}>
			{#snippet children(/** @type {boolean} */ hidden, /** @type {boolean} */ empty)}
				<!-- First, so that it keeps its place whatever else is said -->
				{#if $turns && !$sittingEnded}<TurnNote {empty} />{/if}
				<!-- Standing while the connection is out: a toast that faded left no sign of it -->
				{#if $connectionStatus === 'offline'}<BoardNote label="Connection">You are offline. Reconnecting…</BoardNote>{/if}
				{#if $playStopped}
					<BoardNote label="Table" actions={goOn($sittingEnded)}>
						{$sittingEnded ? 'The session has ended.' : 'The table is paused.'}
						{#if $isHost && $managed}The site that runs this table {$sittingEnded ? 'starts the next one' : 'resumes it'}.{/if}
					</BoardNote>
				{/if}
				<!-- The host prepares a scene that is not on the table -->
				{#if $preparing}<PreparedScene {empty} />{/if}
				<!-- A player whose whole board the host has covered is told why it is blank -->
				{#if !$isHost && hidden}<BoardNote label="Map">The host has hidden the map.</BoardNote>{/if}
			{/snippet}
		</Editor>
		<WhilePlaying><DiceTray onroll={rolled} /></WhilePlaying>
		<!-- Before the panels: the next Tab stop after a tab is its panel -->
		<div class="tab-bar" bind:this={tabs}><PanelTabs named /></div>
		<div class="side" class:open={$panel}>
			<SidePanel name="items" title="Handouts">
				<ItemsPanel />
				<WhilePlaying><GiftsPanel /></WhilePlaying>
			</SidePanel>
			<SidePanel name="characters" title="Characters"><ParticipationsPanel /></SidePanel>
			<ChatPanel />
			<SidePanel name="players" title="Players">
				<TurnOrder><PlayersPanel /></TurnOrder>
			</SidePanel>
		</div>
	{/if}
	<!-- One dice box for the portal's life; away from a table its layer is hidden and cleared -->
	{#if DiceRoller}<DiceRoller bind:this={$roller} shown={!!$inSession} />{/if}
</div>

<style>
	.portal-container {
		position: relative;
		isolation: isolate;
		/* The toasts stand under the bar and what is said on the board (measured by the editor) */
		--dcg-toast-inset: calc(var(--portal-toast-top, 0px) + 1rem);
		--dcg-toast-padding-block: 2px;
	}
	.portal-container :global(.dcg-toast--dismissable) {
		padding-inline-start: var(--dc-space-sm);
	}
	.portal-loading {
		display: grid;
		max-inline-size: none;
		min-block-size: 60dvh;
		place-items: center;
		color: var(--dc-text-strong);
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	/* At a table: the bar, the board with a panel beside it, and on a phone the panels' tabs */
	.portal-container.in-session {
		display: grid;
		grid-template: auto minmax(0, 1fr) minmax(0, auto) auto / minmax(0, 1fr) auto;
		width: 100%;
		height: 100dvh;
		container: portal / inline-size;
	}
	/* Where the tools start in the bar, in the middle of it, and their options under them */
	.in-session > :global(*) {
		--portal-tools-start: calc(50cqi - 14.25rem);
	}
	@container portal (max-width: 61.5em) {
		.in-session > :global(*) {
			--portal-tools-start: var(--dc-space-sm);
		}
	}
	/* All in one place, over the map */
	.in-session.free {
		--floats: calc(var(--dc-target-min) + 2 * var(--dc-space-sm) + 2px);
		--panel: 0px;
		&:has(> .side.open) {
			--panel: calc(22rem + var(--dc-space-sm));
		}
		> :global(:is(.bar, .editor-container, .dice-container)),
		:global(.dice-tray),
		> .side {
			grid-area: 1 / 1 / -1 / -1;
		}
		> :global(.dice-container[id]) {
			inset: var(--floats) var(--panel) 0 var(--floats);
		}
		/* Beside the button that opens it */
		:global(.dice-tray[class]) {
			max-width: calc(100% - var(--floats) - var(--panel) - var(--dc-space-sm));
			margin-inline-start: var(--floats);
		}
		> .side {
			z-index: 3;
			justify-self: end;
			margin: var(--floats) var(--dc-space-sm) var(--dc-space-sm) 0;
		}
		> :global(.dcg-toasts) {
			inset-inline-end: var(--panel);
		}
	}
	.in-session > .portal-loading {
		grid-area: 1 / 1 / -1 / -1;
	}
	.in-session > :global(.bar) {
		grid-area: 1 / 1 / 2 / -1;
	}
	.in-session > :global(:is(.editor-container, .dice-container)) {
		grid-area: 2 / 1 / 3 / 2;
	}
	.in-session :global(.dice-tray) {
		z-index: 2;
		grid-area: 2 / 1 / 3 / 2;
		place-self: end start;
	}
	.side {
		grid-area: 2 / 2 / 3 / 3;
		min-height: 0;
	}
	.side.open {
		width: 22rem;
	}
	@container portal (min-width: 37.51em) {
		.in-session:has(> .side.open) > :global(.dcg-toasts) {
			inset-inline-end: 22rem;
		}
	}
	.tab-bar {
		display: none;
	}
	/* A phone: the panel under the board, over the tabs */
	@container portal (max-width: 37.5em) {
		.tab-bar {
			display: block;
			grid-area: 4 / 1 / 5 / -1;
		}
		.in-session :global(.dice-tray) {
			grid-column: 1 / -1;
			place-self: end stretch;
		}
		.side {
			grid-area: 3 / 1 / 4 / -1;
			width: auto;
		}
		.side.open {
			width: auto;
			/* More than half the screen where that leaves the board enough to see a map on, and more of it with large text or in a short window */
			height: max(min(55dvh, 100dvh - 22rem), min(18rem, 60dvh));
			/* and no more than the bar and the tabs leave */
			max-height: 100%;
			overflow: clip;
		}
		/* What is left of the screen beside a panel is the board's: its options come back when the panel closes */
		.in-session:has(> .side.open) :global(.options) {
			display: none;
		}
	}
	/* Over a phone's keyboard the tabs give their room to the board: the panel has its own Close */
	@media (max-height: 30rem) {
		@container portal (max-width: 37.5em) {
			.tab-bar:has(~ .side.open) {
				display: none;
			}
		}
	}
</style>
