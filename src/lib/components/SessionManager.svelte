<script>
	import {
		player,
		sessionMode,
		handleCreateSession,
		handleJoinSession,
		invitedPortalId,
		notice,
		connectionStatus,
		refusal,
		signedIn
	} from './PortalStore.js';
	import { toast } from './toast.js';

	let portalId = $state('');
	// The invite link is only known once the connection is set up.
	$effect(() => {
		if ($invitedPortalId) portalId = $invitedPortalId;
	});
	let portalName = $state('');

	function createSession() {
		const playerName = ($player?.name ?? '').trim();
		if (!playerName && !$signedIn) {
			toast.push(`You must provide your name to create a portal.`, { classes: ['error'] });
			return;
		}
		if (!portalName.trim()) {
			toast.push(`You must provide a name to create a portal.`, { classes: ['error'] });
			return;
		}
		handleCreateSession({ name: portalName.trim(), player: { name: playerName } });
	}

	function joinSession() {
		const playerName = ($player?.name ?? '').trim();
		if (!portalId || portalId.trim().length < 1) {
			toast.push(`You must provide an ID to enter a portal.`, { classes: ['error'] });
			return;
		}
		if (!playerName && !$signedIn) {
			toast.push(`You must provide your name to enter a portal.`, { classes: ['error'] });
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
		<div class="session-form" data-augmented-ui="tl-clip tr-clip bl-clip br-clip both">
			<div>
				{#if $sessionMode === 'join'}
					<h3>Portal Connection</h3>
				{:else}
					<h3>Portal Creation</h3>
				{/if}
			</div>
			{#if $notice}
				<p class="notice" role="status">{$notice}</p>
			{/if}
			{#if $connectionStatus === 'refused'}
				<p class="notice" role="status">
					The portal hub refused the connection{$refusal ? `: ${$refusal}` : ''}.
				</p>
			{:else if !$notice && $connectionStatus === 'offline'}
				<p class="notice" role="status">Cannot reach the portal hub. Retrying...</p>
			{/if}
			<form onsubmit={submit}>
				{#if !$signedIn}
					<label>
						Your Name
						<input
							name="player-name"
							type="text"
							bind:value={$player.name}
							placeholder="Enter your name"
							maxlength="60"
							required
						/>
					</label>
				{/if}
				{#if $sessionMode === 'join'}
					<label>
						Portal ID
						<input
							name="portal-id"
							type="text"
							bind:value={portalId}
							placeholder="Enter Portal ID"
							required
						/>
					</label>
				{:else}
					<label>
						Portal Name
						<input
							name="portal-name"
							type="text"
							bind:value={portalName}
							placeholder="Enter a portal name"
							maxlength="60"
							required
						/>
					</label>
				{/if}

				<footer>
					{#if $sessionMode === 'join'}
						<button class="connect-button" type="submit">Connect</button><small>
							Switch to
							<button class="switch-mode" type="button" onclick={() => ($sessionMode = 'create')}>
								create mode
							</button>
						</small>
					{:else}
						<button class="connect-button" type="submit">Create</button>
						<small>
							Switch to <button
								class="switch-mode"
								type="button"
								onclick={() => ($sessionMode = 'join')}>connect mode</button
							>
						</small>
					{/if}
				</footer>
			</form>
		</div>
	</div>
</div>

<style>
	[data-augmented-ui] {
		--aug-border-bg: var(--color-accent-one);
	}
	/* The form cannot be narrower than the longest word of its heading, "Connection": about 13.9
	   times the font size wide, inside 98px of margin, padding and border at a phone's width. Below
	   360px that is more than the screen, so the heading takes the size that fits; from 362px it is
	   the usual size. cqi is the width of the page's container, or of the screen when the page has none. */
	h3 {
		font-size: clamp(0.8rem, (100cqi - 100px) / 14, 1.17em);
	}
	label {
		width: 100%;
	}
	input {
		width: 100%;
		margin-bottom: 1rem;
	}
	.session-manager-container {
		justify-items: center;
		padding-inline: 1rem;
		position: relative;
	}
	.session-manager-container::before {
		position: absolute;
		inset: 0.25rem;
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
		width: min(100%, 34rem);
		margin-inline: auto;
		height: 100%;

		background: var(--color-bg-secondary-transparent);
		border: 1px solid var(--color-primary-overlay);
		backdrop-filter: var(--filter-backdrop);
		box-shadow: var(--shadow-accent-two);
		border-radius: 15px;
		padding: 1rem;
		transition:
			background var(--transition-speed),
			box-shadow var(--transition-speed);
	}

	.session-form {
		width: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: space-between;
		margin: auto;
		gap: 0.5rem;
		padding: 2rem;
	}
	@media (max-width: 480px) {
		/* The heading "Portal Connection" needs the room at 375 px. */
		.session-form {
			padding-inline: 1rem;
		}
	}
	.session-form > * {
		margin: auto;
		width: 100%;
	}
	/* A tap target 44 px high */
	.switch-mode {
		appearance: none;
		min-height: 44px;
		color: var(--color-accent-one-text);
		transition: color var(--transition-speed) ease-in-out;
		&:hover{
			color: var(--color-accent-two);
		}
	}
	.notice {
		text-align: center;
		color: var(--color-accent-one-text);
	}
	form footer {
		width: 100%;
	}
	form {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: space-between;
	}

	/* The label is a dark shade of the theme's second accent, 4.5 to 1 or more on the button in
	   both themes. The button shows the page through its background at rest, not through its
	   label. */
	footer button.connect-button {
		font-family: var(--font-header);
		width: 100%;
		padding-block: 0.7rem;
		color: color-mix(in srgb, var(--color-accent-two) 30%, black);
		background-color: color-mix(in srgb, var(--color-accent-one) 80%, transparent);
		border-radius: var(--border-radius);
		transition:
			background-color var(--transition-speed) ease-in-out,
			box-shadow var(--transition-speed) ease-in-out;
		&:hover {
			box-shadow: var(--show-accent-one);
			background-color: var(--color-accent-one);
		}
	}

	footer small {
		padding-inline: 0.25rem;
	}
</style>
