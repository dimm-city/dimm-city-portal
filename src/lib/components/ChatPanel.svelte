<script>
	import { onMount, tick } from 'svelte';
	import { Field } from '@dimm-city/ui';
	import { attach } from './attach.js';
	import { assetUrl } from './assets.js';
	import { chatAnnouncement, chatMessages, chatOpen, chatUnread, connectionStatus, playStopped, player, sendChat, sittingEnded } from './PortalStore.js';

	const MAX_LENGTH = 500;

	let text = $state('');
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	/** @type {HTMLElement | undefined} */
	let log = $state();
	const offline = $derived($connectionStatus !== 'connected');
	/** Why nothing can be sent now, '' when it can. */
	const closed = $derived(
		offline
			? 'You are offline. Messages cannot be sent until the connection is back.'
			: $playStopped
				? `Messages cannot be sent until the session ${$sittingEnded ? 'starts again' : 'is resumed'}.`
				: ''
	);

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
	async function submit(event) {
		event.preventDefault();
		if (closed || !text.trim()) return;
		const sent = text;
		text = '';
		input?.focus();
		// A message the hub refuses (sent too fast, the sitting paused) comes back to the box to send again, after what is there:
		// nothing typed is lost.
		if (!(await sendChat(sent))) text = text ? `${text} ${sent}` : sent;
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
	<!-- A log the keyboard can scroll (it takes the focus), holding a list of the messages -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="messages" role="log" aria-label="Chat messages" tabindex="0" data-dc-focus bind:this={log}>
		<ol>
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
	</div>
	<form onsubmit={submit}>
		<Field
			label="Message"
			id="chat-text"
			autocomplete="off"
			maxlength={MAX_LENGTH}
			bind:value={text}
			disabled={!!closed}
			placeholder={offline ? 'Offline: reconnecting' : ''}
			{...attach((/** @type {HTMLInputElement} */ el) => {
				input = el;
			})}
		>
			{#snippet beside()}
				<button data-dc-focus type="submit" class="send" aria-label="Send" disabled={!!closed}>
					<svg class="bi" width="1em" height="1em" fill="currentColor" aria-hidden="true"
						><use href="{assetUrl('/assets/bootstrap-icons.svg')}#send" /></svg
					>
				</button>
			{/snippet}
		</Field>
		{#if closed}<small role="status">{closed}</small>{/if}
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
		background: var(--dc-surface-raised);
		border: 1px solid var(--dc-text-strong);
		border-radius: var(--dc-card-radius);
		color: var(--dc-text-body);
	}
	@container (max-width: 37.5em) {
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
		padding: var(--dc-space-xs) var(--dc-space-sm);
		border-bottom: 1px solid var(--dc-text-strong);
	}
	/* Close and Send are 44 px targets */
	.close,
	.send {
		display: inline-grid;
		place-items: center;
		min-width: 44px;
		min-height: 44px;
	}
	.close {
		color: var(--dc-link);
		font-size: 1.25rem;
	}
	.messages {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--dc-space-sm);
	}
	.messages ol {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	.messages li {
		margin-bottom: var(--dc-space-sm);
	}
	.who {
		overflow-wrap: anywhere;
		font-weight: 600;
		color: var(--dc-accent);
	}
	.own .who {
		color: var(--dc-link);
	}
	time {
		margin-left: var(--dc-space-sm);
		font: var(--dc-type-small);
		color: var(--dc-text-muted);
	}
	.messages p {
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.empty {
		color: var(--dc-text-muted);
	}
	form {
		padding: var(--dc-space-sm);
		border-top: 1px solid var(--dc-text-strong);
	}
	.send {
		color: var(--dc-link);
		font-size: 1.25rem;
	}
	button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	small {
		display: block;
		margin-top: var(--dc-space-xs);
	}
	/* In forced colours decorative layers behind text go, so text sits on Canvas with no backplates:
	   the panel is see-through over the drawing */
	@media (forced-colors: active) {
		.chat-panel {
			background: Canvas;
		}
	}
</style>
