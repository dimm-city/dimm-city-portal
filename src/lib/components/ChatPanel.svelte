<script>
	import { onMount, tick } from 'svelte';
	import { assetUrl } from './assets.js';
	import { chatAnnouncement, chatMessages, chatOpen, chatUnread, connectionStatus, player, sendChat } from './PortalStore.js';

	const MAX_LENGTH = 500;

	let text = $state('');
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	/** @type {HTMLElement | undefined} */
	let log = $state();
	const offline = $derived($connectionStatus !== 'connected');

	// Opening the panel reads what came in while it was closed.
	onMount(() => {
		chatUnread.set(0);
		chatAnnouncement.set('');
		input?.focus();
	});

	// The newest message is in view.
	$effect(() => {
		$chatMessages;
		tick().then(() => {
			if (log) log.scrollTop = log.scrollHeight;
		});
	});

	/** @param {SubmitEvent} event */
	function submit(event) {
		event.preventDefault();
		if (offline || !text.trim()) return;
		sendChat(text);
		text = '';
		input?.focus();
	}

	/** @param {KeyboardEvent} event */
	function keydown(event) {
		if (event.key === 'Escape') chatOpen.set(false);
	}

	/** @param {number} at */
	const time = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="chat-panel" aria-label="Chat" onkeydown={keydown}>
	<header>
		<h4>Chat</h4>
		<button data-dc-focus type="button" class="close" aria-label="Close chat" onclick={() => chatOpen.set(false)}>
			<svg class="bi" width="1em" height="1em" fill="currentColor" aria-hidden="true"
				><use href="{assetUrl('/assets/bootstrap-icons.svg')}#x" /></svg
			>
		</button>
	</header>
	<ol class="messages" role="log" aria-label="Chat messages" bind:this={log}>
		{#each $chatMessages as message (message.id)}
			<li class:own={message.playerId === $player?.id}>
				<span class="who">{message.playerName}</span>
				<time datetime={new Date(message.at).toISOString()}>{time(message.at)}</time>
				<p>{message.text}</p>
			</li>
		{:else}
			<li class="empty">No messages yet.</li>
		{/each}
	</ol>
	<form onsubmit={submit}>
		<label for="chat-text">Message</label>
		<div class="row">
			<span class="field" data-dc-focus="within"><input
				id="chat-text"
				type="text"
				autocomplete="off"
				maxlength={MAX_LENGTH}
				bind:this={input}
				bind:value={text}
				disabled={offline}
				placeholder={offline ? 'Offline: reconnecting' : ''}
			/></span>
			<button data-dc-focus type="submit" class="send" aria-label="Send" disabled={offline}>
				<svg class="bi" width="1em" height="1em" fill="currentColor" aria-hidden="true"
					><use href="{assetUrl('/assets/bootstrap-icons.svg')}#send" /></svg
				>
			</button>
		</div>
		{#if offline}<small role="status">You are offline. Messages cannot be sent until the connection is back.</small>{/if}
	</form>
</section>

<style>
	/* Over the lower part of the canvas, never over the toolbar at the top: a column at the right on
	   a wide screen, the full width on a narrow one. The dice menu opens in the middle of the
	   screen, clear of the column, and above the panel on a narrow one. */
	.chat-panel {
		position: absolute;
		right: 0;
		bottom: 0;
		z-index: 1;
		width: min(22rem, 100%);
		height: min(28rem, calc(100% - 4rem));
		display: flex;
		flex-direction: column;
		background: var(--color-primary-overlay);
		border: 1px solid var(--color-secondary);
		border-radius: var(--border-radius);
		box-shadow: var(--shadow-accent-two);
		color: var(--color-primary-text);
	}
	@container (max-width: 600px) {
		.chat-panel {
			width: 100%;
			/* With large text the header and the form grow: the panel grows too (up to 70% of the screen,
			   still clear of the toolbar), so the messages keep room */
			height: max(min(45%, 18rem), min(14rem, 70%));
		}
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.25rem 0.5rem;
		border-bottom: 1px solid var(--color-secondary);
	}
	.close {
		color: var(--color-accent-two);
		font-size: 1.25rem;
	}
	.messages {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		list-style: none;
		padding: 0.5rem;
	}
	.messages li {
		margin-bottom: 0.5rem;
	}
	.who {
		overflow-wrap: anywhere;
		font-weight: 600;
		color: var(--color-accent-one-text);
	}
	.own .who {
		color: var(--color-accent-two);
	}
	time {
		margin-left: 0.5rem;
		font-size: 0.75rem;
		color: var(--color-primary-text-muted);
	}
	.messages p {
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.empty {
		color: var(--color-primary-text-muted);
	}
	form {
		padding: 0.5rem;
		border-top: 1px solid var(--color-secondary);
	}
	label {
		display: block;
		font-size: 0.8rem;
	}
	.row {
		display: flex;
		gap: 0.5rem;
	}
	/* The input's frame for the focus marks */
	.field {
		display: flex;
		flex: 1;
		min-width: 0;
	}
	input {
		flex: 1;
		min-width: 0;
	}
	.send {
		color: var(--color-accent-two);
		font-size: 1.25rem;
	}
	button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	small {
		display: block;
		margin-top: 0.25rem;
	}
	/* In forced colours decorative layers behind text go, so text sits on Canvas with no backplates:
	   the panel is see-through over the drawing */
	@media (forced-colors: active) {
		.chat-panel {
			background: Canvas;
		}
	}
</style>
