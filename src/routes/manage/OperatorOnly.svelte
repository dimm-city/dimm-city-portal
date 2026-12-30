<script>
	import { Button, Field } from '@dimm-city/ui';
	import { Notice, Panel } from '@dimm-city/ui/game';
	import { call } from './api.js';

	let credential = $state('');
	let error = $state('');
	let busy = $state(false);

	/** @param {SubmitEvent} event */
	async function signIn(event) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		const pending = call('POST', '/session', { credential });
		credential = '';
		const answer = await pending;
		busy = false;
		if (answer.role === 'operator') location.reload();
		else error = answer.error ?? 'Enter the Portal operator key.';
	}
</script>

<Panel title="Administrator sign-in">
	<form class="fields" onsubmit={signIn}>
		<Field label="Operator key" type="password" autocomplete="current-password" bind:value={credential} required />
		{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
		<Button type="submit" {busy}>Sign in</Button>
	</form>
</Panel>
