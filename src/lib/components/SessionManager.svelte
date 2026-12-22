<script>
	import { Button, Card, Field } from '@dimm-city/ui';
	import {
		player,
		sessionMode,
		handleCreateSession,
		handleJoinSession,
		invitedPortalId,
		notice,
		connectionStatus,
		refusal,
		joinRefusal,
		signedIn
	} from './PortalStore.js';
	import { toast } from './toast.js';

	let portalId = $state('');
	// The invite link is only known once the connection is set up.
	$effect(() => {
		if ($invitedPortalId) portalId = $invitedPortalId;
	});
	let portalName = $state('');
	// An invite link names the table: while nothing has gone wrong, the person is asked only for a name
	const invitedView = $derived(!!$invitedPortalId && !$joinRefusal && $connectionStatus !== 'refused');

	function createSession() {
		const playerName = ($player?.name ?? '').trim();
		if (!playerName && !$signedIn) {
			toast.push(`You must provide your name to open a table.`, { classes: ['error'] });
			return;
		}
		if (!portalName.trim()) {
			toast.push(`You must provide a name to open a table.`, { classes: ['error'] });
			return;
		}
		handleCreateSession({ name: portalName.trim(), player: { name: playerName } });
	}

	function joinSession() {
		const playerName = ($player?.name ?? '').trim();
		if (!portalId || portalId.trim().length < 1) {
			toast.push(`You must provide a table ID to join a table.`, { classes: ['error'] });
			return;
		}
		if (!playerName && !$signedIn) {
			toast.push(`You must provide your name to join a table.`, { classes: ['error'] });
			return;
		}
		handleJoinSession({ sessionId: portalId.trim(), player: { name: playerName } });
	}

	/** @param {SubmitEvent} event */
	function submit(event) {
		event.preventDefault();
		if ($sessionMode === 'join') joinSession();
		else createSession();
	}
</script>

<div class="session-manager-container">
	<div class="session-form-container">
		<Card title={$sessionMode === 'join' ? 'Join a table' : 'Open a table'} headingLevel={3}>
			{#if $notice}
				<p class="notice" role="status">{$notice}</p>
			{/if}
			{#if $connectionStatus === 'refused'}
				<p class="notice" role="status">
					The server refused the connection{$refusal ? `: ${$refusal}` : ''}.
				</p>
			{:else if !$notice && $connectionStatus === 'offline'}
				<p class="notice" role="status">Cannot reach the server. Retrying...</p>
			{/if}
			<form onsubmit={submit}>
				{#if !$signedIn}
					<Field
						label="Your Name"
						name="player-name"
						bind:value={$player.name}
						placeholder="Enter your name"
						maxlength={60}
						required
					/>
				{/if}
				{#if $sessionMode === 'join' && invitedView}
					<p class="invited">You are invited to this table.</p>
				{:else if $sessionMode === 'join'}
					<Field
						label="Table ID"
						name="portal-id"
						bind:value={portalId}
						placeholder="Enter the table ID"
						error={$joinRefusal}
						oninput={() => ($joinRefusal = '')}
						required
					/>
				{:else}
					<Field
						label="Table Name"
						name="portal-name"
						bind:value={portalName}
						placeholder="Enter a table name"
						maxlength={60}
						required
					/>
				{/if}

				<footer>
					<Button type="submit" --dc-button-min-width="100%">{$sessionMode === 'join' ? 'Join' : 'Create'}</Button>
					{#if !invitedView}<small>
						Or
						<button
							data-dc-focus
							class="switch-mode"
							type="button"
							onclick={() => {
								$joinRefusal = '';
								$sessionMode = $sessionMode === 'join' ? 'create' : 'join';
							}}
						>
							{$sessionMode === 'join' ? 'open a table' : 'join a table'}
						</button>
					</small>{/if}
				</footer>
			</form>
		</Card>
	</div>
</div>

<style>
	.session-manager-container {
		justify-items: center;
		padding-inline: var(--dc-space-md);
		position: relative;
	}
	.session-manager-container::before {
		position: absolute;
		inset: var(--dc-space-xs);
		background-size: contain;
		/* place-self: center; */
		opacity: 0.04;
		/* background-image: url('/assets/the-dark.jpg'); */
		background-position: center;
		background-repeat: no-repeat;

		content: '';
	}
	/* One width in both modes, as wide as the join form's heading needs, and no wider than the screen */
	.session-form-container {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		width: min(100%, 34rem);
		margin-inline: auto;
	}
	/* A narrow window with large text (up to 312 px at the browser's default text size, 624 px at twice
	   it): the page's side room goes to the card */
	@media (max-width: 19.5em) {
		.session-manager-container {
			padding-inline: var(--dc-space-xs);
		}
	}
	form {
		display: flex;
		flex-direction: column;
		gap: var(--dc-space-md);
		margin-top: var(--dc-space-md);
	}
	form footer {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--dc-space-sm);
	}
	/* A tap target 44 px high */
	.switch-mode {
		appearance: none;
		min-height: 44px;
		color: var(--dc-accent);
		transition: color var(--dc-dur-state) ease-in-out;
		&:hover {
			color: var(--dc-link-hover);
		}
	}
	.notice {
		text-align: center;
		color: var(--dc-accent);
	}
	.invited {
		text-align: center;
	}
	footer small {
		padding-inline: var(--dc-space-xs);
	}
	/* In forced colours decorative layers behind text go */
	@media (forced-colors: active) {
		.session-manager-container::before {
			display: none;
		}
	}
</style>
