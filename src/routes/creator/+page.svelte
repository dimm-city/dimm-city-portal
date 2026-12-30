<script>
	import { onMount } from 'svelte';
	import { Button } from '@dimm-city/ui';
	import { Notice, Panel } from '@dimm-city/ui/game';
	import { click } from '../../lib/components/attach.js';
	import Shell from '../manage/Shell.svelte';
	import { call } from '../manage/api.js';

	let credential = $state('');
	let error = $state('');
	let busy = $state(false);

	onMount(() => {
		credential = location.hash.slice(1);
		history.replaceState(history.state, '', location.pathname);
		if (!credential) error = 'Open the host invitation from your Portal administrator.';
	});

	async function enter() {
		if (busy || !credential) return;
		busy = true;
		const answer = await call('POST', '/session', { credential });
		if (answer.role === 'creator') location.replace('/');
		else {
			error = answer.error;
			busy = false;
		}
	}
</script>

<svelte:head><title>Sign in to host · Dimm City Portal</title></svelte:head>

<Shell title="Sign in to host" narrow>
	<Panel>
		<p>Sign in to create and manage your own tables.</p>
		{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
		{#if credential}<Button {busy} {...click(enter)}>Sign in</Button>{/if}
	</Panel>
</Shell>
