<script>
	// The account page: who is signed in, their name, and sign-out; for a guest, the ways to sign in the operator has turned on.
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { Button, ButtonRow, Card, Field } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import Shell from '../manage/Shell.svelte';
	import { click } from '../../lib/components/attach.js';
	import { NAME_MAX, nameHint } from '../../lib/components/names.js';
	import SignInLinks from '../manage/SignInLinks.svelte';
	import { call } from '../manage/api.js';
	import { claimHeld, heldCount, me, providers, PROVIDERS, setMe, signOut, whoAmI } from '../manage/account.js';

	let name = $state('');
	let error = $state('');
	/** What the last press did. @type {{ text: string, tone: 'success' | 'info' }} */
	let notice = $state({ text: '', tone: 'success' });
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
			held = await heldCount();
		}
		asked = true;
	});

	/** Only on this press: what the browser holds becomes the signed-in person's, whose name is shown beside the button. */
	async function keep() {
		if (keeping) return;
		keeping = true;
		const claimed = await claimHeld();
		keeping = false;
		held = 0;
		if (claimed === 0) notice = { text: 'Nothing here could be added: those tables are gone, or already someone’s.', tone: 'info' };
		else notice = { text: claimed === 1 ? 'A table from this browser is now yours.' : `${claimed} tables from this browser are now yours.`, tone: 'success' };
	}

	/** @param {SubmitEvent} event */
	async function rename(event) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = notice.text = '';
		const answer = await call('PATCH', '/accounts/me', { name });
		busy = false;
		if (answer.ok && $me) {
			setMe({ ...$me, name: answer.name });
			name = answer.name;
			notice = { text: 'Your name is saved.', tone: 'success' };
		} else error = answer.error;
	}

	async function leave() {
		await signOut();
		notice.text = '';
	}
</script>

<svelte:head>
	<title>Your account · Dimm City Portal</title>
</svelte:head>

<Shell title="Your account">
	{#if !asked}
		<p class="loading" role="status">Loading…</p>
	{:else if $me}
		{#if notice.text}<Notice tone={notice.tone} role="status">{notice.text}</Notice>{/if}
		<Card title="Signed in with {PROVIDERS[$me.provider] ?? $me.provider}" headingLevel={2}>
			<form onsubmit={rename}>
				<Field label="Name" hint={nameHint(name) ?? 'Shown to everyone at your tables.'} maxlength={NAME_MAX} autocomplete="off" bind:value={name} {error} oninput={() => (error = '')} required />
				<div class="do">
					<Button type="submit" variant="outline" {busy} disabled={!busy && name.trim() === $me.name}>{busy ? 'Saving…' : 'Save name'}</Button>
					<Button variant="outline" {...click(leave)}>Sign out</Button>
				</div>
			</form>
		</Card>
		{#if held > 0}
			<Card title="Tables in this browser" headingLevel={2}>
				<p>You joined {held === 1 ? 'a table' : `${held} tables`} here as a guest. Add {held === 1 ? 'it' : 'them'} to the account of <strong>{$me.name}</strong>?</p>
				<ButtonRow><Button variant="primary" busy={keeping} {...click(keep)}>{keeping ? 'Adding…' : 'Add to my account'}</Button></ButtonRow>
			</Card>
		{/if}
	{:else}
		{#if outcome === 'failed'}<Notice tone="danger" role="alert">That sign-in did not work. Try again.</Notice>{/if}
		{#if outcome === 'off'}<Notice tone="danger" role="alert">That way of signing in is not turned on here.</Notice>{/if}
		<Card title="Sign in" headingLevel={2}>
			{#if $providers.length > 0}
				<p>Sign in to see your tables on any device. You can always play as a guest.</p>
				<SignInLinks providers={$providers} next="/account" />
			{:else}
				<p>Signing in is not turned on here. You can play as a guest.</p>
			{/if}
		</Card>
	{/if}
</Shell>

<style>
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
</style>
