<script>
	// The Portal's settings: how friends reach a Portal on the host's own computer, and the ways to sign in, which are the operator's.
	import { onMount } from 'svelte';
	import { Button, Card } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';
	import Shell from '../manage/Shell.svelte';
	import SignIn from '../manage/SignIn.svelte';
	import { call } from '../manage/api.js';
	import { sharing } from '../sharing.js';
	import ProvidersCard from './ProvidersCard.svelte';
	import Sharing from './Sharing.svelte';

	/** `null` while it is not known. @type {boolean|null} */
	let operator = $state(null);
	/** The key is asked for on a press: most hosts have no use for it. */
	let askingKey = $state(false);
	let error = $state('');

	onMount(async () => {
		const answer = await call('GET', '/session');
		operator = answer.ok && answer.role === 'operator';
	});

	async function signOut() {
		await call('DELETE', '/session');
		operator = false;
	}
</script>

<svelte:head>
	<title>Settings · Dimm City Portal</title>
</svelte:head>

<Shell title="Settings" signedIn={operator === true} onsignout={signOut}>
	{#if $sharing?.state}<div class="online"><Card title="Playing online" headingLevel={2}><Sharing /></Card></div>{/if}
	{#if error}<p class="refusal" role="alert">{error}</p>{/if}
	{#if operator}
		<ProvidersCard onerror={(message) => (error = message)} />
	{:else if askingKey}
		<SignIn title="Operator sign-in" label="Operator key" hint="The key the Portal made on its first start, kept in its data folder." onsignin={(who) => (operator = who.role === 'operator')} />
	{:else if operator === false}
		<Card title="Sign-in providers" headingLevel={2}>
			<p>Optional: people sign in with Google or itch.io to find their tables on any device. Nobody has to. Setting it up needs the operator key.</p>
			<Button variant="outline" {...click(() => (askingKey = true))}>Set up sign-in</Button>
		</Card>
	{/if}
</Shell>

<style>
	/* The two choices stand beside each other: the card's text is not held at the measure of running text. */
	.online {
		--dc-measure: none;
	}
	.refusal {
		color: var(--dc-danger, var(--dc-accent));
	}
</style>
