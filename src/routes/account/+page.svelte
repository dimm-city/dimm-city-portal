<script>
	// The account page: who is signed in, their name, and sign-out; for a guest, the ways to sign in the operator has turned on.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { Button, Card, Field } from '@dimm-city/ui';
	import Shell from '../manage/Shell.svelte';
	import { click } from '../../lib/components/attach.js';
	import SignInLinks from '../manage/SignInLinks.svelte';
	import { call } from '../manage/api.js';
	import { claimHeld, heldCount, me, providers, setMe, signOut, whoAmI } from '../manage/account.js';

	let name = $state('');
	let error = $state('');
	let notice = $state('');
	let busy = $state(false);
	/** Whether this page's own question who is signed in is answered: a name typed before that would be written over. */
	let asked = $state(false);
	/** How many tables and seats this browser holds that could be kept. */
	let held = $state(0);
	let keeping = $state(false);
	/** Why a sign-in did not end signed in: set by the address the Portal sent the browser back to. */
	const outcome = $derived(page.url.searchParams.get('signin'));

	onMount(async () => {
		// Asked for on its own: a person stays signed in when their provider is turned off
		const who = await whoAmI();
		if (who) {
			name = who.name;
			held = heldCount();
		}
		asked = true;
	});

	/** Only on this press: what the browser holds becomes the signed-in person's, whose name is shown beside the button. */
	async function keep() {
		keeping = true;
		const claimed = await claimHeld();
		keeping = false;
		held = 0;
		notice = claimed === 0 ? 'Nothing here could be kept: those tables are gone, or already someone\u2019s.' : claimed === 1 ? 'A table from this browser is now yours.' : `${claimed} tables and seats from this browser are now yours.`;
	}

	/** @param {SubmitEvent} event */
	async function rename(event) {
		event.preventDefault();
		busy = true;
		error = '';
		const answer = await call('PATCH', '/accounts/me', { name });
		busy = false;
		if (answer.ok && $me) {
			setMe({ ...$me, name: answer.name });
			name = answer.name;
			notice = 'Your name is saved.';
		} else error = answer.error;
	}

	async function leave() {
		await signOut();
		notice = '';
	}
</script>

<svelte:head>
	<title>Your account · Dimm City Portal</title>
</svelte:head>

<Shell title="Your account">
	{#if !asked}
		<p role="status">Loading…</p>
	{:else if $me}
		{#if notice}<p class="notice" role="status">{notice}</p>{/if}
		<Card title="You" headingLevel={2}>
			<p>Signed in with {$me.provider}.</p>
			<form onsubmit={rename}>
				<Field label="Name" hint="What the other people at your tables see. 1 to 60 characters." maxlength={60} autocomplete="off" bind:value={name} {error} required />
				<Button type="submit" {busy}>{busy ? 'Saving…' : 'Save name'}</Button>
			</form>
			<p><Button variant="outline" {...click(leave)}>Sign out</Button></p>
		</Card>
		{#if held > 0}
			<Card title={"Keep this browser\u2019s tables"} headingLevel={2}>
				<p>This browser holds {held === 1 ? 'a table or seat' : `${held} tables and seats`} you joined as a guest. Keep {held === 1 ? 'it' : 'them'} as <strong>{$me.name}</strong>, signed in with {$me.provider}, to find {held === 1 ? 'it' : 'them'} on any device. Nobody else can then take {held === 1 ? 'it' : 'them'} with the same link.</p>
				<Button variant="primary" busy={keeping} {...click(keep)}>{keeping ? 'Keeping…' : `Keep as ${$me.name}`}</Button>
			</Card>
		{/if}
	{:else}
		{#if outcome === 'failed'}<p class="refusal" role="alert">That sign-in did not work. Try again.</p>{/if}
		{#if outcome === 'off'}<p class="refusal" role="alert">That way of signing in is not turned on here.</p>{/if}
		<Card title="Sign in" headingLevel={2}>
			{#if $providers.length > 0}
				<p>Sign in to find your tables and your seats on any device. You can always play as a guest, with links.</p>
				<SignInLinks providers={$providers} next="/account" />
			{:else}
				<p>Signing in is not turned on at this Portal. You can play as a guest, with links.</p>
			{/if}
		</Card>
	{/if}
</Shell>

<style>
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
		margin-block: var(--dc-space-md);
	}
	.refusal {
		color: var(--dc-danger, var(--dc-accent));
	}
	.notice {
		color: var(--dc-accent);
	}
</style>
