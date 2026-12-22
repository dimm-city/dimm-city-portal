<script>
	// How friends reach a Portal on the host's own computer: two services to pick from, what the picked one still needs, and the
	// address. In the settings, and where an invite link is asked for before there is an address.
	import { Button, ButtonRow } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { click } from '../../lib/components/attach.js';
	import { copySessionUrl, inSession } from '../../lib/components/PortalStore.js';
	import { share, sharing } from '../sharing.js';

	let refusal = $state('');
	/** @param {'cloudflare'|'tailscale'|null} service */
	const pick = async (service) => (refusal = await share(service));

	const now = $derived($sharing?.state);
</script>

<div data-sharing={now}>
	{#if refusal || $sharing?.error}<Notice tone="warning" role="status">{refusal || $sharing?.error}</Notice>{/if}
	{#if now === 'off'}
		<p>Only this computer can open the Portal so far. Pick how your friends reach it. They need a browser and nothing else.</p>
		<ul>
			<li>
				<h3>Quick link</h3>
				<p>No account, ready in seconds. Best for one evening: the address changes when the Portal restarts, and everyone then joins anew. By Cloudflare.</p>
				<Button variant="primary" {...click(() => pick('cloudflare'))}>Use a quick link</Button>
			</li>
			<li>
				<h3>Permanent address</h3>
				<p>For a game that goes on: the same address every time, and players find their seat again. Needs a free account and a few minutes, once. By Tailscale.</p>
				<Button variant="secondary" {...click(() => pick('tailscale'))}>Get a permanent address</Button>
			</li>
		</ul>
	{:else if now === 'on'}
		<p><strong>Your friends can join</strong></p>
		<p>{$inSession ? 'Send your friends the invite link.' : 'Open a table and send its invite link.'} Everyone who has the link can join, for as long as this computer is on.</p>
		<p>Your address: <strong class="address">{$sharing?.url}</strong></p>
		<ButtonRow>
			{#if $inSession}<Button variant="primary" {...click(copySessionUrl)}>Copy invite link</Button>{:else}<Button variant="primary" href="/">Open a table</Button>{/if}
			<Button variant="outline" {...click(() => pick(null))}>Stop sharing</Button>
		</ButtonRow>
	{:else if now}
		<div role="status">
			{#if now === 'sign-in'}
				<p><strong>Step 1 of 2: sign in to Tailscale</strong></p>
				<p>Make a free account or use the one you have, then press Connect there. This page goes on by itself.</p>
			{:else if now === 'approve'}
				<p><strong>Step 2 of 2: allow the address</strong></p>
				<p>Tailscale asks whether this computer may have a public address. Allow it there. This page goes on by itself.</p>
			{:else}
				<p><strong>Getting your address…</strong></p>
				{#if $sharing?.url}
					<p><strong class="address">{$sharing.url}</strong> is yours. A new address can take a few minutes until it works everywhere.</p>
				{:else}
					<p>This takes a few seconds.</p>
				{/if}
			{/if}
		</div>
		<ButtonRow>
			{#if $sharing?.link}<Button variant="primary" href={$sharing.link} external>{now === 'sign-in' ? 'Sign in to Tailscale' : 'Allow it at Tailscale'}</Button>{/if}
			<Button variant="outline" {...click(() => pick(null))}>Cancel</Button>
		</ButtonRow>
	{/if}
</div>

<style>
	p {
		margin-block: var(--dc-space-sm);
	}
	ul {
		list-style: none;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
		gap: var(--dc-space-lg);
		margin-top: var(--dc-space-md);
	}
	.address {
		overflow-wrap: anywhere;
	}
</style>
