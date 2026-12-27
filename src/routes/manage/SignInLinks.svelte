<script>
	// The ways to sign in that the operator has turned on: each a link that starts the provider's own flow and returns to `next`.
	import { Button, ButtonRow, GoogleSignIn } from '@dimm-city/ui';
	import { PROVIDERS } from './account.js';
	import { BASE } from './api.js';
	import Mark from './Mark.svelte';

	/** @type {{ providers: string[], next: string }} */
	let { providers, next } = $props();
	/** @param {string} provider */
	const start = (provider) => `${BASE}/accounts/${provider}/start?next=${encodeURIComponent(next)}`;
</script>

{#if providers.length > 0}
	<ButtonRow>
		{#if providers.includes('google')}<GoogleSignIn href={start('google')} data-sveltekit-reload="" />{/if}
		{#if providers.includes('itch')}<Button variant="secondary" href={start('itch')} data-sveltekit-reload=""><Mark of="itch" /> Sign in with {PROVIDERS.itch}</Button>{/if}
	</ButtonRow>
{/if}
