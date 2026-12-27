<script>
	// The Portal's settings: how friends reach a Portal on the host's own computer, and the ways to sign in, which are the operator's.
	import { onMount } from 'svelte';
	import { Button, ButtonRow, Card } from '@dimm-city/ui';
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
	{#if operator === null}
		<p class="loading" role="status">Loading…</p>
	{:else if operator}
		<ProvidersCard />
	{:else if askingKey}
		<SignIn title="Operator sign-in" label="Operator key" hint="The key the Portal made on its first start, kept in its data folder." onsignin={(who) => (operator = who.role === 'operator')} />
	{:else}
		<Card title="Sign-in" headingLevel={2}>
			<p>Let people sign in with Google or itch.io. You need the operator key.</p>
			<ButtonRow><Button variant="outline" {...click(() => (askingKey = true))}>Set up sign-in</Button></ButtonRow>
		</Card>
	{/if}
</Shell>
