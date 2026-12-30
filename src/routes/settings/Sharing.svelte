<script>
	// How friends reach a Portal on the host's own computer: two services to pick from, what the picked one still needs, and the
	// address. In the settings, and where an invite link is asked for before there is an address.
	import { tick } from 'svelte';
	import { Button, ButtonRow } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { click } from '../../lib/components/attach.js';
	import { copySessionUrl, inSession } from '../../lib/components/PortalStore.js';
	import Mark from '../manage/Mark.svelte';
	import { share, sharing } from '../sharing.js';

	let refusal = $state('');
	/** The pick being sent, '' for none: a second press does not send it again. */
	let busy = $state('');
	/** Whether the person is asked before the address closes, in the buttons' place: this may stand in a dialog already. */
	let stopping = $state(false);
	/** @type {HTMLElement | undefined} */
	let root = $state();
	/** Ask, or take the question back: the keyboard goes to the button that stands there then. @param {boolean} asking */
	function askToStop(asking) {
		stopping = asking;
		tick().then(() => /** @type {HTMLElement | null | undefined} */ (root?.querySelector('[data-stop]'))?.focus());
	}
	/** @param {'cloudflare'|'tailscale'|null} service */
	async function pick(service) {
		if (busy) return;
		busy = service ?? 'off';
		refusal = await share(service);
		busy = '';
		stopping = false;
	}

	const now = $derived($sharing?.state);
	const failed = $derived(refusal || $sharing?.error);
</script>

<div class="sharing" data-sharing={now} bind:this={root}>
	{#if failed}<Notice tone="warning" role="status">{failed}</Notice>{/if}
	{#if now === 'off'}
		<p>Choose how your friends reach you.</p>
		<ul>
			<li>
				<h3>Quick link</h3>
				<p>Ready within a minute or so. The address changes when the Portal restarts.</p>
				<p class="by"><Mark of="cloudflare" /> By Cloudflare</p>
				<Button variant="outline" busy={busy === 'cloudflare'} {...click(() => pick('cloudflare'))}>Use a quick link</Button>
			</li>
			<li>
				<h3>Permanent address</h3>
				<p>The same address every time. Needs a free account.</p>
				<p class="by"><Mark of="tailscale" /> By Tailscale</p>
				<Button variant="outline" busy={busy === 'tailscale'} {...click(() => pick('tailscale'))}>Get an address</Button>
			</li>
		</ul>
	{:else if now === 'on' && stopping}
		<div class="sharing" role="group" aria-labelledby="stop-sharing">
			<p id="stop-sharing">Stop sharing? Everyone who came by your address loses the connection.</p>
			<ButtonRow>
				<Button variant="outline" data-stop="" {...click(() => askToStop(false))}>Cancel</Button>
				<Button tone="danger" busy={busy === 'off'} {...click(() => pick(null))}>Stop sharing</Button>
			</ButtonRow>
		</div>
	{:else if now === 'on'}
		<p>{$inSession ? 'Send your friends the invite link.' : 'Create a table and send its invite link.'} Your friends can join while this computer is on.</p>
		<p>Your address: <strong class="address">{$sharing?.url}</strong></p>
		<ButtonRow>
			{#if $inSession}<Button variant="primary" {...click(copySessionUrl)}>Copy invite link</Button>{:else}<Button variant="primary" href="/">Create a table</Button>{/if}
			<Button variant="outline" tone="danger" data-stop="" {...click(() => askToStop(true))}>Stop sharing</Button>
		</ButtonRow>
	{:else if now}
		{#if !failed}
			<div class="sharing" role="status">
				{#if now === 'sign-in'}
					<h3>Step 1 of 2: sign in to Tailscale</h3>
					<p>Make a free account or use the one you have, then press Connect there. This page goes on by itself.</p>
				{:else if now === 'approve'}
					<h3>Step 2 of 2: allow the address</h3>
					<p>Tailscale asks whether this computer may have a public address. Allow it there. This page goes on by itself.</p>
				{:else}
					{#if $sharing?.url}
						<h3 class="waits">Your address is almost ready…</h3>
						<p><strong class="address">{$sharing.url}</strong> is yours. It can take a few minutes until it works everywhere.</p>
					{:else}
						<h3 class="waits">Getting your address…</h3>
						<p>This can take a minute.</p>
					{/if}
				{/if}
			</div>
		{/if}
		<ButtonRow>
			{#if $sharing?.link}<Button variant="primary" href={$sharing.link} external>{now === 'sign-in' ? 'Sign in to Tailscale' : 'Allow it at Tailscale'}</Button>{/if}
			<Button variant="outline" busy={busy === 'off'} {...click(() => pick(null))}>Cancel</Button>
		</ButtonRow>
	{/if}
</div>

<style>
	.sharing {
		/* The buttons stand as far from the words as the words from each other */
		--dc-gap-actions: 0px;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	/* Something goes on, on this computer: a ring that fades and comes back, as the library's own (Loading) */
	.waits::before {
		content: '';
		display: inline-block;
		box-sizing: border-box;
		inline-size: 0.75em;
		block-size: 0.75em;
		margin-inline-end: var(--dc-space-xs);
		border: var(--dcg-loading-ring-width) solid var(--dc-link);
		border-radius: 50%;
		animation: wait var(--dcg-dur-pulse) ease-in-out infinite;
	}
	@keyframes wait {
		50% {
			opacity: 0.25;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.waits::before {
			animation: none;
		}
	}
	ul {
		list-style: none;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
		gap: var(--dc-space-lg);
	}
	/* The two choices level with each other: each part in a row of its own */
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: subgrid;
		grid-row: span 4;
		justify-items: start;
		gap: var(--dc-space-sm);
	}
	@media (max-width: 30rem) {
		li {
			justify-items: stretch;
		}
	}
	.by {
		font: var(--dc-type-small);
	}
	/* On a line of its own where it does not fit beside the words, broken only where that is too narrow for it as well */
	.address {
		display: inline-block;
		overflow-wrap: anywhere;
	}
</style>
