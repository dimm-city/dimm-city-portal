<script>
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { Button, Switch } from '@dimm-city/ui';
	import { ConfirmDialog, Dialog, Notice, ToastRegion } from '@dimm-city/ui/game';
	import '@dimm-city/ui/fonts.css';
	import '@dimm-city/ui/game/theme.css';
	import SessionManager from './SessionManager.svelte';
	import ItemsPanel from './ItemsPanel.svelte';
	import GiftsPanel from './GiftsPanel.svelte';
	import ParticipationsPanel from './ParticipationsPanel.svelte';
	import PanelTabs from './PanelTabs.svelte';
	import DiceMenu from './editor/DiceMenu.svelte';

	import {
		chatOpen,
		connectionStatus,
		connectPortal,
		copySessionUrl,
		disconnectPortal,
		fog,
		host,
		hostPageLink,
		inSession,
		isHost,
		items,
		apiTable,
		player as playerStore,
		players,
		rejoining,
		ruleSet,
		removeSeat,
		letBackIn,
		lockTable,
		tableLocked,
		removedPeople,
		showPlayerList,
		sessionId,
		sessionName,
		playStopped,
		sittingEnded,
		targets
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
	/** @type {HTMLUListElement | undefined} */
	let removedList = $state();

	/**
	 * Wait until `gone()` is true, or the Players dialog closes, or the session ends: answers whether it came true. Every
	 * subscription ends with it, so an answer that never comes (the connection dropped) leaves nothing behind.
	 * @param {() => boolean} gone
	 */
	function waitFor(gone) {
		return new Promise((/** @type {(v: boolean) => void} */ resolve) => {
			/** @type {(() => void)[]} */
			const stops = [];
			let over = false;
			const check = () => {
				if (over) return;
				const done = gone();
				if (!done && get(inSession) && get(showPlayerList)) return;
				over = true;
				resolve(done && !!get(inSession) && get(showPlayerList));
				queueMicrotask(() => stops.forEach((stop) => stop()));
			};
			for (const store of [players, removedPeople, inSession, showPlayerList]) stops.push(store.subscribe(check));
		});
	}

	/**
	 * After a row of `list` went, the keyboard goes to the button that took its place, else the one before, else `fallback`.
	 * @param {HTMLUListElement | undefined} list @param {number} row @param {() => HTMLElement | null | undefined} fallback
	 */
	async function focusAfter(list, row, fallback) {
		await tick();
		// The question's dialog may still be fading out over this one, which takes no focus until it has closed.
		const own = roster?.closest('dialog');
		const over = [...document.querySelectorAll('dialog[open]')].find((d) => d !== own);
		if (over) await new Promise((resolve) => over.addEventListener('close', resolve, { once: true }));
		const left = [...(list?.querySelectorAll('button') ?? [])];
		(left[row] ?? left.at(-1) ?? fallback())?.focus();
	}

	/**
	 * The host takes a player's seat away, once they have said yes: the hub tells the player why. Who may come back is the
	 * question's to say: a site decides on its tables; on a table opened in the browser a signed-in person's account stays out until
	 * let back in, and anyone else, a guest or the same person signed out or with another account, stays out only while the table is
	 * locked, which the question offers while it is not.
	 * @param {{ id: string, name: string, guest?: boolean }} p
	 */
	async function remove(p) {
		const left = `Remove ${p.name} from the table? They leave it at once.`;
		const offerLock = !get(apiTable) && !get(tableLocked);
		const account = `${left} With this account they cannot come back until you let them back in.`;
		const text = get(apiTable)
			? `${left} The site that runs this table decides whether they return.`
			: !p.guest
				? offerLock
					? `${account} As a guest or with another account they can come back by the invite link unless you lock the table.`
					: `${account} The table is locked, so nobody new can join by the invite link.`
				: offerLock
					? `${left} As a guest they can come back by the invite link unless you lock the table. While it is locked, nobody new can join.`
					: `${left} The table is locked, so they cannot come back by the invite link.`;
		const said = await ask(text, 'Remove', 'Cancel', { title: `Remove ${p.name}`, ...(offerLock ? { also: 'Remove and lock' } : {}) });
		if (!said) return;
		const row = get(players).findIndex((q) => q.id === p.id);
		const done = await removeSeat(p.id);
		if (!done.ok) return void toast.push(done.error, { classes: ['warning'] });
		// The table is locked only once the Remove is done: a refused Remove changes nothing.
		const locked = said === 'also' ? await lockTable(true) : { ok: true };
		toast.push(
			locked.ok ? `${p.name} was removed.` : `${p.name} was removed, but the table was not locked: ${locked.error}`,
			locked.ok ? {} : { classes: ['warning'] }
		);
		// The roster drops the row when the hub's next roster comes, which may be after the answer.
		if (await waitFor(() => !get(players).some((q) => q.id === p.id))) await focusAfter(roster, row, () => roster?.closest('dialog'));
	}

	/**
	 * The host lets a person they removed back in: they may join again by the link, with a new seat. The keyboard then goes to
	 * the next Let back in, else the one before, else the last Remove, else the dialog.
	 * @param {{ seat: string, name: string }} r
	 */
	async function letIn(r) {
		const row = get(removedPeople).findIndex((q) => q.seat === r.seat);
		const done = await letBackIn(r.seat);
		toast.push(done.ok ? `${r.name} can join again.` : done.error, done.ok ? {} : { classes: ['warning'] });
		if (!done.ok) return;
		if (await waitFor(() => !get(removedPeople).some((q) => q.seat === r.seat))) {
			await focusAfter(removedList, row, () => [...(roster?.querySelectorAll('button') ?? [])].at(-1) ?? roster?.closest('dialog'));
		}
	}

	// The switch shows the hub's state: a refused change goes back to it.
	let lockShown = $state(false);
	$effect(() => {
		lockShown = $tableLocked;
	});
	/** @param {boolean} on */
	async function setLock(on) {
		const done = await lockTable(on);
		if (!done.ok) {
			lockShown = get(tableLocked);
			toast.push(done.error, { classes: ['warning'] });
		}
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
	/** @type {{ text: string, yes: string, no: string, also?: string, title?: string } | null} */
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
			{#if $isHost && !$apiTable}
				{#if $removedPeople.length}
					<h3 class="removed-heading" id="removed-heading">Removed</h3>
					<ul class="roster" aria-labelledby="removed-heading" bind:this={removedList}>
						{#each $removedPeople as r (r.seat)}
							<li>
								{r.name}
								<Button variant="secondary" aria-label="Let {r.name} back in" onclick={() => letIn(r)}>Let back in</Button>
							</li>
						{/each}
					</ul>
				{/if}
				<Switch label="Lock the table" hint="Nobody new can join by the invite link. Everyone seated can still come back." bind:checked={lockShown} onchange={setLock} />
			{:else if $tableLocked}
				<p>The host has locked this table: nobody new can join.</p>
			{/if}
		</Dialog>
		{#if Editor}
			<Editor backgroundImageUrl={config.backgroundImageUrl}>
				{#if $playStopped}
					{@const table = hostPageLink()}
					<Notice tone="warning" role="status">
						{#if $sittingEnded}The session has ended. Nothing more can be played at this table until a new one starts.{:else}The session is paused.
							Nothing can be drawn, said or rolled until it is resumed.{/if}
						{#if table}<a href={table} target="_blank" rel="noopener">{$sittingEnded ? 'Start the next session' : 'Resume it'} on the table’s page</a>{/if}
					</Notice>
				{/if}
			</Editor>
			<!-- Before the panels, which stand above it: the next Tab stop after a tab is its panel -->
			<div class="tab-bar"><PanelTabs names={tabs} {current} onpress={pressTab} /></div>
			<div class="table-panels">
				<!-- Standing while the connection is out: a toast that faded left no sign of it -->
				{#if $connectionStatus === 'offline'}<Notice tone="warning" role="status">You are offline. Reconnecting...</Notice>{/if}
				<!-- A player whose whole board the host has covered is told why it is blank -->
				{#if !$isHost && $fog.at(-1)?.op === 'cover'}<Notice role="status">The host has hidden the map.</Notice>{/if}
				<!-- Until someone else is at the table, the host is told the first step -->
				{#if $isHost && $players.length === 0}
					<div class="first-step">
						<Notice>{$sessionName}: no one else is here yet. Invite players with the link.</Notice>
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
	fieldset {
		display: contents;
	}
	.first-step {
		display: grid;
		gap: var(--dc-space-xs);
		justify-items: start;
		/* The button's focus marks inside the panels' edge, which clips */
		padding: 0 var(--dc-focus-room) var(--dc-focus-room);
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
			max-height: max(50%, min(18rem, 100% - var(--portal-toolbar-window-bottom, 0px)));
		}
		.tab:not(.current) {
			display: none;
		}
		.dice {
			display: block;
			padding: var(--dc-space-md);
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
