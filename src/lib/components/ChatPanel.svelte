<script>
	import { tick } from 'svelte';
	import { Field } from '@dimm-city/ui';
	import { IconButton } from '@dimm-city/ui/game';
	import { attach } from './attach.js';
	import SidePanel from './SidePanel.svelte';
	import SpriteIcon from './SpriteIcon.svelte';
	import { timeOf } from './time.js';
	import { chatAnnouncement, chatMessages, chatUnread, connectionStatus, panel, playStopped, player, sendChat, sittingEnded } from './PortalStore.js';

	const MAX_LENGTH = 500;

	let text = $state('');
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	/** @type {HTMLElement | undefined} */
	let list = $state();
	/** Why the last message was refused, until the text is changed. */
	let refused = $state('');
	/** Nothing can be sent now: the table's own notice says why while the connection is out, the hint below while play stands still. */
	const closed = $derived($connectionStatus !== 'connected' || $playStopped);
	const waits = $derived($playStopped ? `Messages wait until the session ${$sittingEnded ? 'starts again' : 'is resumed'}.` : undefined);

	// Opening the panel reads what came in while it was closed.
	$effect(() => {
		if ($panel !== 'chat') return;
		chatUnread.set(0);
		chatAnnouncement.set('');
		input?.focus();
	});

	// The newest message is in view.
	$effect(() => {
		$chatMessages;
		$panel;
		tick().then(() => list?.lastElementChild?.scrollIntoView({ block: 'nearest' }));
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
</script>

<SidePanel name="chat" title="Chat" log>
	<ol bind:this={list}>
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
	{#snippet foot()}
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
					{#if closed}<IconButton label="Send" none><SpriteIcon name="send" /></IconButton>
					{:else}<IconButton label="Send" type="submit"><SpriteIcon name="send" /></IconButton>{/if}
				{/snippet}
			</Field>
		</form>
	{/snippet}
</SidePanel>

<style>
	ol {
		list-style: none;
		padding: 0;
	}
	li + li {
		margin-block-start: var(--dc-space-sm);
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
		margin-inline-start: var(--dc-space-sm);
		font: var(--dc-type-small);
		color: var(--dc-text-muted);
	}
	p {
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.empty {
		color: var(--dc-text-muted);
	}
</style>
