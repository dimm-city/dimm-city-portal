<script>
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { Button } from '@dimm-city/ui';
	import { ConfirmDialog, Notice, ToastRegion } from '@dimm-city/ui/game';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/game/theme.css';
	import SessionManager from './SessionManager.svelte';
	import ItemsPanel from './ItemsPanel.svelte';
	import GiftsPanel from './GiftsPanel.svelte';
	import ParticipationsPanel from './ParticipationsPanel.svelte';
	import PanelTabs from './PanelTabs.svelte';
	import PlayersDialog from './PlayersDialog.svelte';
	import DiceMenu from './editor/DiceMenu.svelte';

	import {
		chatOpen,
		connectionStatus,
		connectPortal,
		copySessionUrl,
		disconnectPortal,
		fog,
		hostPageLink,
		inSession,
		inviteCopied,
		isHost,
		items,
		player as playerStore,
		players,
		rejoining,
		ruleSet,
		sessionId,
		playStopped,
		sittingEnded,
		targets
	} from './PortalStore.js';
	import { roller } from './DiceStore.js';
	import { answer, cancelQuestions, question } from './confirm.js';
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

	// On a phone one panel is open at a time, from the bar at the bottom (PanelTabs). Wider, Items and Characters are folds that
	// open by themselves, chat and dice open from the toolbar, and only the folds' own state is read.
	/** @type {'' | 'items' | 'characters' | 'dice'} */
	let tab = $state('');
	let itemsOpen = $state(false);
	let charactersOpen = $state(false);
	const current = $derived($chatOpen ? 'chat' : tab === 'characters' && !charactersOpen ? '' : tab);
	const tabs = $derived(
		/** @type {('items' | 'characters' | 'chat' | 'dice')[]} */ ([
			...($isHost || $items.length ? ['items'] : []),
			...($ruleSet?.views?.participation && $targets.length ? ['characters'] : []),
			'chat',
			'dice'
		])
	);
	/** @type {HTMLElement | undefined} */
	let root = $state();
	/** @param {'items' | 'characters' | 'chat' | 'dice'} name */
	function pressTab(name) {
		const opens = current !== name;
		// A tool's menu stands where the panels do: it closes
		/** @type {HTMLElement | null | undefined} */ (root?.querySelector(".toolbar-edgemenu-container:not([style*='display: none']) .toolbar-edgemenu > button.drag-elem"))?.click();
		tab = opens && name !== 'chat' ? name : '';
		chatOpen.set(opens && name === 'chat');
		if (tab === 'items') itemsOpen = true;
		if (tab === 'characters') charactersOpen = true;
	}
	/** The keyboard goes back to a tab whose panel closed under it. @param {string} name */
	const focusTab = (name) => /** @type {HTMLElement | null | undefined} */ (root?.querySelector(`[data-tab='${name}']`))?.focus();
	/** The dice are thrown on the board: the panel makes way for them. */
	async function closeDice() {
		tab = '';
		await tick();
		focusTab('dice');
	}
	let chatWasOpen = false;
	$effect(() => {
		if (chatWasOpen && !$chatOpen && document.activeElement === document.body) focusTab('chat');
		chatWasOpen = $chatOpen;
	});

	// A question belongs to the session it was asked in, and so do the panels left open.
	$effect(() => {
		$inSession;
		$sessionId;
		cancelQuestions();
		tab = '';
		itemsOpen = charactersOpen = false;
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
	/** @type {import('./confirm.js').Question | null} */
	let asked = $state(null);
	$effect(() => {
		asking = !!$question;
		if ($question) asked = $question;
	});
</script>

<div class="portal-container" data-dc-theme="system" class:in-session={$inSession} class:host={$isHost} bind:this={root}>
	<ToastRegion {toasts} placement="top" max={2} />
	<ConfirmDialog
		bind:open={asking}
		title={asked?.title ?? ''}
		message={asked?.message}
		confirmLabel={asked?.yes}
		alternateLabel={asked?.also}
		destructive={!asked?.undoable}
		onconfirm={() => answer(true)}
		onalternate={() => answer('also')}
		oncancel={() => answer(false)}
	/>
	{#if !mounted || ($inSession ? !Editor : $rejoining)}
		<p class="portal-loading" role="status">Opening the table…</p>
	{:else if !$inSession}
		<SessionManager ruleSets={config.ruleSets} />
	{:else}
		<PlayersDialog />
		<!-- What stands between the seat and the board is said on the board, whatever panel or menu is open -->
		<Editor backgroundImageUrl={config.backgroundImageUrl}>
			<!-- Standing while the connection is out: a toast that faded left no sign of it -->
			{#if $connectionStatus === 'offline'}<Notice tone="warning" role="status">You are offline. Reconnecting…</Notice>{/if}
			{#if $playStopped}
				{@const table = hostPageLink()}
				<Notice tone="warning" role="status">
					{$sittingEnded ? 'The session has ended.' : 'The session is paused. Nothing can be drawn, said or rolled until it is resumed.'}
					{#if table}<a href={table} target="_blank" rel="noopener">{$sittingEnded ? 'Start a session' : 'Resume it'} on the table’s page</a>{/if}
				</Notice>
			{/if}
			<!-- A player whose whole board the host has covered is told why it is blank -->
			{#if !$isHost && $fog.at(-1)?.op === 'cover'}<Notice role="status">The host has hidden the map.</Notice>{/if}
		</Editor>
		<!-- Before the panels, which stand above it: the next Tab stop after a tab is its panel -->
		<div class="tab-bar"><PanelTabs names={tabs} {current} onpress={pressTab} /></div>
		<div class="table-panels">
			<!-- Until the invite link was first copied: after that it is in the Session menu -->
			{#if $isHost && $players.length === 0 && $inviteCopied !== $sessionId}
				<div class="first-step" data-panel="">
					<strong>Invite your players</strong>
					<Button variant="primary" onclick={copySessionUrl}>Copy invite link</Button>
				</div>
			{/if}
			<!-- Read, not used, while play stands still: every control in the panels is off -->
			<fieldset disabled={$playStopped}>
				<div class="tab" class:current={current === 'items'}>
					<ItemsPanel bind:open={itemsOpen} onshown={() => (tab ||= 'items')} />
					<GiftsPanel />
				</div>
				<div class="tab" class:current={current === 'characters'}><ParticipationsPanel bind:open={charactersOpen} /></div>
				{#if current === 'dice'}<div class="tab dice current" data-panel=""><DiceMenu hideDropdown={closeDice} /></div>{/if}
			</fieldset>
		</div>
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
	fieldset {
		display: contents;
	}
	.first-step {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--dc-space-sm);
		padding: var(--dc-space-sm) var(--dc-space-md) var(--dc-space-md);
	}
	.portal-loading {
		text-align: center;
		margin-block: var(--dc-space-xl);
	}
	/* The panels over the lower left of the canvas, one above the other: the chat has the lower right. They scroll inside
	   the window, with their scrollbar showing. */
	.table-panels {
		/* To the lines of the board's row: without its end, an absolute box runs on over the bar */
		grid-area: 1 / 1 / 2 / 2;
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
	.tab {
		display: contents;
	}
	.tab-bar,
	.dice {
		display: none;
	}
	/* A phone: the bar of tabs under the board, and one panel at a time over the board's lower half, so the rest of the board
	   stays in view (more of it with large text or in a short window). In em, as the toolbar's More (Editor.css). */
	@container portal (max-width: 37.5em) {
		.tab-bar {
			display: block;
			grid-area: 2 / 1;
		}
		.table-panels {
			width: 100%;
			scrollbar-gutter: auto;
			max-height: max(50%, min(18rem, 100% - var(--portal-toolbar-window-bottom, 0px)));
		}
		.tab:not(.current) {
			display: none;
		}
		.dice {
			display: block;
			/* In line with the other panels: the dice menu brings the room for its focus marks */
			padding: var(--dc-space-md) calc(var(--dc-space-md) - var(--dc-focus-room));
			/* The panels scroll as one */
			--portal-dice-height: none;
		}
		/* A tool's menu and the chat stand where the panels do: they give way while either is open */
		.portal-container:has(:global(.toolbar-edgemenu-container:not([style*='display: none']))) .table-panels,
		.portal-container:has(:global(.chat-panel)) .table-panels {
			visibility: hidden;
		}
	}
	.portal-container.in-session {
		display: grid;
		grid-template: minmax(0, 1fr) auto / minmax(0, 1fr);
		width: 100%;
		height: 100dvh;
		container: portal / inline-size;
	}
</style>
