<script>
	import Portal from '../lib/components/Portal.svelte';
	import { page } from '$app/state';
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		inSession,
		invitedPortalId,
		sessionId,
		sessionMode
	} from '../lib/components/PortalStore';

	/** @type {{data: any}} */
	let { data } = $props();

	// Read once, at setup, on purpose: the invite link in the address bar at page load decides the session to join.
	untrack(() => {
		data.portalConfig.portalId = page.url.searchParams?.get('session') ?? null;
		sessionMode.set(page.url.searchParams?.get('mode') ?? 'create');
	});
	// Keep the address bar in step with the session: the invite link while in one, the bare path otherwise.
	let ready = $state(false);
	// A shallow navigation throws until the router is up, which is after the first paint.
	onMount(() => {
		const timer = setTimeout(() => (ready = true), 0);
		return () => clearTimeout(timer);
	});
	let wasInSession = false;
	$effect(() => {
		if (!ready) return;
		const id = $sessionId;
		const invited = $invitedPortalId;
		// page.url does not follow a shallow navigation, so read the real address.
		const current = window.location.pathname + window.location.search;
		let target = current;
		if (id) {
			target = `${page.url.pathname}?mode=join&session=${id}`;
			wasInSession = true;
		} else if (wasInSession && !invited) {
			target = page.url.pathname; // left or ended: back to the bare path
			wasInSession = false;
		}
		// The target is this page's own address (page.url.pathname already has the base path).
		// eslint-disable-next-line svelte/no-navigation-without-resolve
		if (target !== current) goto(target, { state: page.state, shallow: true, replace: true });
	});

	import '../lib/components/styles.css';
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

<style>
	small {
		display: block;
		font-size: 0.5rem;
	}
	h1 {
		text-align: center;
		margin-block: 1.5rem;
	}

	/* Positioned only in a session: the portal's dice layer fills its nearest positioned ancestor,
	   and on the form that has to stay the page, as it was when the dice were mounted beside it. */
	section.in-session {
		position: relative;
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
