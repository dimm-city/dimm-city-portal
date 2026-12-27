<script>
	import { onMount, tick } from 'svelte';
	import { Field } from '@dimm-city/ui';
	import { X } from '@dimm-city/ui/icons';
	import { IconButton } from '@dimm-city/ui/game';
	import { attach, click } from './attach.js';
	import { assetUrl } from './assets.js';
	import { timeOf } from './time.js';
	import { chatAnnouncement, chatMessages, chatOpen, chatUnread, connectionStatus, playStopped, player, sendChat, sittingEnded } from './PortalStore.js';

	const MAX_LENGTH = 500;

	let text = $state('');
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	/** @type {HTMLElement | undefined} */
	let log = $state();
	/** Why the last message was refused, until the text is changed. */
	let refused = $state('');
	/** Nothing can be sent now: the table's own notice says why while the connection is out, the hint below while play stands still. */
	const closed = $derived($connectionStatus !== 'connected' || $playStopped);
	const waits = $derived($playStopped ? `Messages wait until the session ${$sittingEnded ? 'starts again' : 'is resumed'}.` : undefined);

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
		text = refused = '';
		input?.focus();
		// A message the hub refuses (sent too fast, the sitting paused) comes back to the box to send again, after what is there:
		// nothing typed is lost.
		const answer = await sendChat(sent);
		if (answer.ok) return;
		text = text ? `${text} ${sent}` : sent;
		refused = answer.error ?? '';
	}

	/** @param {KeyboardEvent} event */
	function keydown(event) {
		if (event.key === 'Escape') chatOpen.set(false);
	}
</script>

{#snippet plane()}<svg fill="currentColor"><use href="{assetUrl('/assets/bootstrap-icons.svg')}#send" /></svg>{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="chat-panel" aria-label="Chat" onkeydown={keydown}>
	<header>
		<h2>Chat</h2>
		<IconButton label="Close chat" {...click(() => chatOpen.set(false))}><X /></IconButton>
	</header>
	<!-- A log the keyboard can scroll (it takes the focus), holding a list of the messages -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="messages" role="log" aria-label="Chat messages" tabindex="0" data-dc-focus bind:this={log}>
		<ol>
			{#each $chatMessages as message (message.id)}
				<li class:own={message.playerId === $player?.id}>
					<span class="who">{message.playerName}</span>
					<time datetime={new Date(message.at).toISOString()}>{timeOf(message.at)}</time>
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
			disabled={closed}
			hint={waits}
			error={refused}
			oninput={() => (refused = '')}
			{...attach((/** @type {HTMLInputElement} */ el) => {
				input = el;
			})}
		>
			{#snippet beside()}
				{#if closed}<IconButton label="Send" none>{@render plane()}</IconButton>
				{:else}<IconButton label="Send" type="submit">{@render plane()}</IconButton>{/if}
			{/snippet}
		</Field>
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
		background: var(--dcg-surface-panel);
		border: var(--dc-hairline-width) solid var(--dcg-line);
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
		padding: var(--dc-space-xs) var(--dc-space-md);
		border-bottom: var(--dc-hairline-width) solid var(--dcg-line);
	}
	h2 {
		font: var(--dc-type-subheading);
	}
	.messages {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--dc-space-sm) var(--dc-space-md);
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
		font-weight: bold;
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
		padding: var(--dc-space-sm) var(--dc-space-md);
		border-top: var(--dc-hairline-width) solid var(--dcg-line);
	}
	/* In forced colours decorative layers behind text go, so text sits on Canvas with no backplates:
	   the panel is see-through over the drawing */
	@media (forced-colors: active) {
		.chat-panel {
			background: Canvas;
		}
	}
</style>
