<script>
	import { Button, Card, Field } from '@dimm-city/ui';
	import { call } from './api.js';

	/** @type {{ title: string, label: string, hint: string, normalize?: (typed: string) => string, onsignin: (who: { role: string, room?: string }) => void }} */
	let { title, label, hint, normalize = (typed) => typed, onsignin } = $props();

	let credential = $state('');
	let error = $state('');
	let busy = $state(false);

	/** @param {SubmitEvent} event */
	async function submit(event) {
		event.preventDefault();
		busy = true;
		error = '';
		const answer = await call('POST', '/session', { credential: normalize(credential.trim()) });
		busy = false;
		credential = '';
		if (answer.ok) onsignin({ role: answer.role, room: answer.room });
		else error = answer.status === 401 ? 'That is not accepted. Check it and try again.' : answer.error;
	}
</script>

<div class="sign-in">
	<Card {title} headingLevel={2}>
		<form onsubmit={submit}>
			<Field {label} {hint} type="password" name="credential" autocomplete="off" spellcheck={false} bind:value={credential} {error} required />
			<Button type="submit" busy={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
		</form>
	</Card>
</div>

<style>
	.sign-in {
		width: min(100%, 34rem);
		margin-inline: auto;
	}
	form {
		display: flex;
		flex-direction: column;
		gap: var(--dc-space-md);
		margin-top: var(--dc-space-md);
	}
</style>
