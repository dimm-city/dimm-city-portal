<script>
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { SvelteToast } from '@zerodevx/svelte-toast';
	import Dialog from './Dialog.svelte';
	import SessionManager from './SessionManager.svelte';

	import {
		connectPortal,
		disconnectPortal,
		getInviteUrl,
		host,
		inSession,
		isHost,
		player as playerStore,
		players,
		rejoining,
		showPlayerList,
		sessionId,
		sessionName,
		showSessionDetails
	} from './PortalStore.js';
	import { roller } from './DiceStore.js';
	import { answer, cancelQuestions, question } from './confirm.js';
	import { registerFonts } from './assets.js';
	import { TOAST_TARGET, toast } from './toast.js';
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
	/** @type {import('@zerodevx/svelte-toast').SvelteToastOptions} */
	const toastOptions = { classes: ['alert'] };

	/** @param {unknown} e */
	function loadFailed(e) {
		console.error('The portal could not load a part of itself', e);
		toast.push('Part of the portal could not be loaded. Reload the page to try again.', { classes: ['error'] });
	}

	onMount(() => {
		connectPortal(config); // Sets assetsBase, which the parts loaded below read.
		registerFonts();
		mounted = true;
		import('./editor/Editor.svelte').then((m) => (Editor = m.default), loadFailed);
		import('./DiceRoller.svelte').then((m) => (DiceRoller = m.default), loadFailed);
	});
	onDestroy(() => disconnectPortal());

	/**
	 * The toast library's close button (a div with role=button) has no focus mark of its own, and its
	 * box draws the ✕: each toast is the host instead, marked while its close button has focus.
	 * @param {HTMLElement} node
	 */
	function markToasts(node) {
		const mark = () => {
			for (const item of node.querySelectorAll('._toastContainer > li:not([data-dc-focus])'))
				item.setAttribute('data-dc-focus', 'within');
		};
		const observer = new MutationObserver(mark);
		observer.observe(node, { childList: true, subtree: true });
		return { destroy: () => observer.disconnect() };
	}

	// A question belongs to the session it was asked in.
	$effect(() => {
		$inSession;
		$sessionId;
		cancelQuestions();
	});
	let asking = $state(false);
	/** @type {HTMLButtonElement | undefined} */
	let noButton = $state();
	$effect(() => {
		asking = !!$question;
		if ($question) tick().then(() => noButton?.focus());
	});
</script>

<div class="portal-container" data-dc-theme="system" class:in-session={$inSession} class:host={$isHost}>
	<!-- Zero height and sticky: the toasts stay inside the portal's box and, when its top has scrolled
		out of the window, inside the window. -->
	<div class="portal-toasts" use:markToasts><SvelteToast target={TOAST_TARGET} options={toastOptions} /></div>
	<Dialog bind:show={asking} fit labelledby="portal-question" onclose={() => answer(false)}>
		{#snippet header()}<span></span>{/snippet}
		{#key $question}
			{#if $question}<p id="portal-question" class="confirm-text">{$question.text}</p>{/if}
		{/key}
		{#snippet footer()}
			<div class="confirm-buttons">
				<button data-dc-focus type="button" onclick={() => answer(true)}>{$question?.yes}</button>
				<button data-dc-focus type="button" bind:this={noButton} onclick={() => answer(false)}>{$question?.no}</button>
			</div>
		{/snippet}
	</Dialog>
	{#if !mounted}
		<p class="portal-loading" role="status">Loading the portal...</p>
	{:else if $inSession == false}
		{#if $rejoining}
			<p class="rejoining" role="status">Rejoining your session...</p>
		{:else}
			<SessionManager />
		{/if}
	{:else if $inSession}
		<Dialog bind:show={$showPlayerList}>
			<div>
				<h4>Players in Session</h4>
				<ul class="roster">
					<li class:offline={$host && !$host.connected}>
						{$host?.name} (Dream Master)
						{#if $host && !$host.connected}<small>not connected</small>{/if}
					</li>
					{#each $players as p (p.id)}
						<li class:offline={!p.connected}>
							{p.name}
							{#if !p.connected}<small>not connected</small>{/if}
						</li>
					{/each}
				</ul>
			</div>
		</Dialog>
		<Dialog bind:show={$showSessionDetails}>
			<div>
				<h2>{$sessionName}</h2>
				<p>
					Invite link:
					<a class="invite-link" href={getInviteUrl($sessionId)}>{getInviteUrl($sessionId)}</a>
				</p>
			</div>
		</Dialog>
		{#if Editor}
			<Editor backgroundImageUrl={config.backgroundImageUrl} />
		{:else}
			<p class="portal-loading" role="status">Loading the canvas...</p>
		{/if}
	{/if}
	{#if DiceRoller}<DiceRoller bind:this={$roller} />{/if}
</div>

<style>
	.portal-container {
		--dc-dialog-backdrop-color: transparent;
		/* The dice are positioned against the portal, and stay inside it. */
		position: relative;
		isolation: isolate;
	}
	/* The toasts stay inside the portal's box, so host chrome outside it cannot cover them. */
	.portal-toasts {
		position: sticky;
		top: 0;
		height: 0;
		z-index: var(--toastContainerZIndex, 9999);
	}
	.portal-toasts :global(._toastContainer) {
		position: absolute;
	}
	/* A toast never runs past the window's bottom (the invite link a player copies by hand is long at a
	   large text size): it scrolls. Its toast item scrolls, not the item round it, which hosts the
	   close button's focus marks */
	.portal-toasts :global(._toastContainer ._toastItem) {
		max-height: calc(100svh - var(--toastContainerTop) - 16px);
		overflow-y: auto;
	}
	.confirm-text {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.confirm-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.confirm-buttons button {
		flex: 1 1 8rem;
		padding: 0.25rem;
		font-family: var(--font-header);
		/* The label shrinks with a narrow screen at large text (unchanged at the default text size) */
		font-size: min(1em, 6cqi);
		color: var(--dc-text-on-accent);
		background-color: var(--color-accent-two);
		border-radius: var(--border-radius);
		transition: box-shadow var(--transition-speed) ease-in;
	}
	/* Every Portal question's yes ends or removes something: the danger colour */
	.confirm-buttons button:first-child {
		background-color: var(--color-error-accent);
	}
	/* Hover only: focus shows the marks, never a glow */
	.confirm-buttons button:hover {
		box-shadow: var(--shadow-accent-two);
	}
	.rejoining,
	.portal-loading {
		text-align: center;
		margin-block: 2rem;
	}
	/* A name can be 60 characters with no space */
	.roster li {
		overflow-wrap: break-word;
	}
	.roster li.offline {
		opacity: 0.6;
	}
	.roster small {
		font-style: italic;
	}
	.invite-link {
		word-break: break-all;
	}
	.portal-container.in-session {
		width: 100%;
		height: 100dvh;
	}
</style>
