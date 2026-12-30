<script>
	import { onMount } from 'svelte';
	import { Button, Field } from '@dimm-city/ui';
	import { List, ListRow, Notice } from '@dimm-city/ui/game';
	import { inviteOrigin } from '../../lib/components/PortalStore.js';
	import { click } from '../../lib/components/attach.js';
	import CopyField from '../manage/CopyField.svelte';
	import { call } from '../manage/api.js';

	/** @type {{ id: string, name: string }[]} */
	let hosts = $state([]);
	let canInvite = $state(null);
	let name = $state('');
	/** @type {{ id: string, name: string, credential: string, origin: string } | null} */
	let invitation = $state(null);
	const invitationUrl = $derived(
		invitation ? new URL('/creator#' + encodeURIComponent(invitation.credential), $inviteOrigin || invitation.origin).href : ''
	);
	let busy = $state(false);
	let error = $state('');

	onMount(async () => {
		const answer = await call('GET', '/creators');
		if (answer.ok) {
			hosts = answer.creators;
			canInvite = answer.canCreateLink;
		} else error = answer.error;
	});

	/** @param {SubmitEvent} event */
	async function invite(event) {
		event.preventDefault();
		if (busy) return;
		busy = true;
		error = '';
		const answer = await call('POST', '/creators', { name });
		busy = false;
		if (!answer.ok) {
			error = answer.error;
			return;
		}
		const { id, name: hostName, credential } = answer;
		invitation = { id, name: hostName, credential, origin: location.origin };
		hosts = [...hosts, { id, name: hostName }];
		name = '';
	}

	/** @param {string} id */
	async function removeAccess(id) {
		if (busy) return;
		busy = true;
		error = '';
		const answer = await call('DELETE', `/creators/${id}`);
		busy = false;
		if (answer.ok) {
			hosts = hosts.filter((host) => host.id !== id);
			if (invitation?.id === id) invitation = null;
		} else error = answer.error;
	}
</script>

<div class="hosts">
	{#if canInvite}
		<p>Invite someone to create and run their own tables on this Portal.</p>
		<form class="invite" onsubmit={invite}>
			<div class="name">
				<Field label="Host’s name" maxlength={60} autocomplete="off" bind:value={name} required disabled={busy} />
			</div>
			<Button variant="outline" type="submit" {busy}>Make invitation</Button>
		</form>
	{:else if canInvite === false}
		<p>Host invitations are unavailable with this Portal’s settings.</p>
	{/if}
	{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
	{#if invitation}
		<CopyField label={`Invitation for ${invitation.name}`} value={invitationUrl} action="Copy invitation" hint="Send it privately. This is the link they’ll use to sign in." main />
	{/if}
	{#if hosts.length}
		<List label="People with host access">
			{#each hosts as host (host.id)}
				<ListRow title={host.name}>
					{#snippet trail()}
						<Button variant="outline" disabled={busy} aria-label={`Remove host access for ${host.name}`} {...click(() => removeAccess(host.id))}>Remove access</Button>
					{/snippet}
				</ListRow>
			{/each}
		</List>
	{/if}
</div>

<style>
	.hosts {
		display: grid;
		gap: var(--dc-space-md);
	}
	.hosts > p {
		margin: 0;
	}
	.invite {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--dc-space-sm);
	}
	.name {
		flex: 0 1 17rem;
		min-inline-size: 0;
		max-inline-size: 100%;
	}
</style>
