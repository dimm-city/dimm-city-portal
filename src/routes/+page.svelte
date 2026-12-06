<script>
	import Portal from '$lib/components/Portal.svelte';
	import { page } from '$app/stores';
	import { SvelteToast } from '@zerodevx/svelte-toast';
	import { replaceState } from '$app/navigation';
	import { inSession, invitedPortalId, sessionId, sessionMode } from '$lib/components/PortalStore';

	/** @type {{data: any}} */
	let { data } = $props();

	data.portalConfig.portalId = $page.url.searchParams?.get('session') ?? null;
	sessionMode.set($page.url.searchParams?.get('mode') ?? 'create');
	/** @type {import('@zerodevx/svelte-toast').SvelteToastOptions}*/
	const options = {
		classes: ['alert']
	};

	// Keep the address bar in step with the session: the invite link while in one, the bare path otherwise.
	$effect(() => {
		const id = $sessionId;
		const invited = $invitedPortalId;
		// $page.url does not follow replaceState, so read the real address.
		const current = window.location.pathname + window.location.search;
		let target = current;
		if (id) target = `${$page.url.pathname}?mode=join&session=${id}`;
		else if (!invited) target = $page.url.pathname;
		if (target !== current) replaceState(target, $page.state);
	});

	import '$lib/components/styles.css';
	import DiceRoller from '$lib/components/DiceRoller.svelte';
	import { roller } from '$lib/components/DiceStore.js';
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
