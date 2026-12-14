<script>
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { ToastRegion } from '@dimm-city/ui/game';
	import '@dimm-city/ui/game/theme.css';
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
	import { toast, toasts } from './toast.js';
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
	<ToastRegion {toasts} placement="top" max={2} />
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
		/* The dice are positioned against the portal, and stay inside it. */
		position: relative;
		isolation: isolate;
	}
	/* The toasts stand under the toolbar (its bottom in the window, measured by the editor), clear of the footer and the chat */
	.portal-container {
		--dcg-toast-inset: calc(var(--portal-toolbar-window-bottom, 1rem) + 1rem);
	}
	.confirm-text {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.confirm-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-sm);
	}
	.confirm-buttons button {
		flex: 1 1 8rem;
		padding: var(--dc-space-xs);
		font-family: var(--font-header);
		letter-spacing: var(--spacing-letter);
		/* The label shrinks with a narrow screen at large text (unchanged at the default text size) */
		font-size: min(1em, 6cqi);
		color: var(--dc-text-on-accent);
		background-color: var(--dc-link);
		border-radius: var(--dc-card-radius);
		transition:
			background-color var(--dc-dur-state) ease-in,
			color var(--dc-dur-state) ease-in;
	}
	/* Every Portal question's yes ends or removes something: the danger colour */
	.confirm-buttons button:first-child {
		background-color: var(--dc-danger);
	}
	/* The library button's hover: its fill and its label */
	@media (hover: hover) {
		.confirm-buttons button:hover {
			background-color: var(--dc-button-fill-hover);
			color: var(--dc-button-text-hover);
		}
	}
	.rejoining,
	.portal-loading {
		text-align: center;
		margin-block: var(--dc-space-xl);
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
