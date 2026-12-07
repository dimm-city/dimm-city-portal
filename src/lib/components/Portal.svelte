<script>
	import { onDestroy, onMount, untrack } from 'svelte';
	import { get } from 'svelte/store';
	import { SvelteToast } from '@zerodevx/svelte-toast';
	import Dialog from './Dialog.svelte';
	import DiceRoller from './DiceRoller.svelte';
	import SessionManager from './SessionManager.svelte';
	import { roller } from './DiceStore.js';

	import {
		connectPortal,
		disconnectPortal,
		getInviteUrl,
		// Used as the $host store; the linter takes $host for the rune of that name.
		// eslint-disable-next-line no-unused-vars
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
	import Editor from './editor/Editor.svelte';
	import './theme.css';
	// The icon font for the toolbar and dialog icons, served by the bundler.
	import 'bootstrap-icons/font/bootstrap-icons.min.css';

	/**
	 * @type {{ config?: Partial<import('../types.js').PortalConfig>, player?: any }}
	 */
	let { config = {}, player = undefined } = $props();

	// An embedding site passes its user in; a session already underway keeps its server fields.
	// The prop is read once, at setup, on purpose: it seeds the store, which owns the player from then on.
	untrack(() => {
		if (player && !get(sessionId)) playerStore.set({ ...player });
	});

	/** @type {import('@zerodevx/svelte-toast').SvelteToastOptions} */
	const toastOptions = {
		classes: ['alert']
	};

	onMount(() => connectPortal(config));
	onDestroy(() => disconnectPortal());
</script>

<div class="portal-container" class:in-session={$inSession} class:host={$isHost}>
	{#if $inSession == false}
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
		<Editor backgroundImageUrl={config.backgroundImageUrl} />
	{/if}
</div>
<!-- The 3D dice and the messages. The dice layer covers the nearest positioned ancestor. -->
<DiceRoller bind:this={$roller} />
<SvelteToast options={toastOptions} />

<style>
	.portal-container {
		--dc-dialog-backdrop-color: transparent;
	}
	.rejoining {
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
