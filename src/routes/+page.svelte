<script>
	import Portal from '../lib/components/Portal.svelte';
	import { page } from '$app/state';
	import { SvelteToast } from '@zerodevx/svelte-toast';
	import { onMount, untrack } from 'svelte';
	import { replaceState } from '$app/navigation';
	import { inSession, invitedPortalId, sessionId, sessionMode } from '../lib/components/PortalStore.js';

	/** @type {{data: any}} */
	let { data } = $props();

	// Read once, at setup, on purpose: the invite link in the address bar at page load decides the session to join.
	untrack(() => {
		data.portalConfig.portalId = page.url.searchParams?.get('session') ?? null;
		sessionMode.set(page.url.searchParams?.get('mode') ?? 'create');
	});
	/** @type {import('@zerodevx/svelte-toast').SvelteToastOptions}*/
	const options = {
		classes: ['alert']
	};

	// Keep the address bar in step with the session: the invite link while in one, the bare path otherwise.
	let ready = $state(false);
	// replaceState throws until the router is up, which is after the first paint.
	onMount(() => {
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

	import '../lib/components/styles.css';
	import DiceRoller from '../lib/components/DiceRoller.svelte';
	import { roller } from '../lib/components/DiceStore.js';
</script>

<svelte:head>
	<title>Dimm City Portal</title>
</svelte:head>
<section class:in-session={$inSession}>
	{#if $inSession == false}
		<h1><small>Welcome to the</small>Dimm City Portal</h1>
	{/if}
	<Portal config={data.portalConfig} player={data.player} />
</section>
<DiceRoller bind:this={$roller} />
<SvelteToast {options} />

<style>
	small {
		display: block;
		font-size: 0.5rem;
	}
	h1 {
		text-align: center;
		margin-block: 1.5rem;
	}

	section {
		position: relative;
	}
	section.in-session {
		min-height: 100dvh;
	}
	section.in-session::before {
		position: absolute;
		inset: 0;
		content: '';
		background-image: url('/assets/dc-banner-orange.png');
		background-repeat: no-repeat;
		background-position: bottom;
		background-size: 300px auto;
		background-color: rgba(255, 255, 255);
		z-index: -90000;
	}
	@media (prefers-color-scheme: dark) {
		section.in-session::before {
			background-image: url('/assets/dc-banner-yellow.png');
			background-color: rgb(0, 0, 0);
		}
	}
</style>
