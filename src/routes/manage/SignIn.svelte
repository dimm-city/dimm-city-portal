<script>
	import { Button, Card, Field } from '@dimm-city/ui';
	import { call } from './api.js';

	/** `children`: another way in, under the form. @type {{ title: string, label: string, hint: string, normalize?: (typed: string) => string, onsignin: (who: { role: string, room?: string }) => void, children?: import('svelte').Snippet }} */
	let { title, label, hint, normalize = (typed) => typed, onsignin, children } = $props();

	let credential = $state('');
	let error = $state('');
	let busy = $state(false);

	/** @param {SubmitEvent} event */
	async function submit(event) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		const answer = await call('POST', '/session', { credential: normalize(credential.trim()) });
		busy = false;
		if (answer.ok) onsignin({ role: answer.role, room: answer.room });
		else error = answer.status === 401 ? `That ${label.toLowerCase()} doesn’t work. Copy it again and check that nothing is missing.` : answer.error;
	}
</script>

<div class="sign-in">
	<Card {title} headingLevel={2}>
		<form onsubmit={submit}>
			<Field {label} {hint} type="password" name="credential" autocomplete="off" spellcheck={false} bind:value={credential} {error} oninput={() => (error = '')} required />
			<Button type="submit" {busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
		</form>
		{@render children?.()}
	</Card>
</div>

<style>
	.sign-in {
		width: min(100%, 34rem);
		margin-inline: auto;
	}
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
</style>
