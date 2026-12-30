<script>
	// What is said at the table, to everyone or to one person, and what was thrown.
	import { tick } from 'svelte';
	import { Field } from '@dimm-city/ui';
	import { IconButton } from '@dimm-city/ui/game';
	import { attach } from './attach.js';
	import SidePanel from './SidePanel.svelte';
	import SpriteIcon from './SpriteIcon.svelte';
	import { timeOf } from './time.js';
	import { rollWords } from './rolls.js';
	import { chatAnnouncement, chatMessages, chatUnread, connectionStatus, diceRolls, host, panel, playStopped, player, players, sendChat, sittingEnded } from './PortalStore.js';

	const MAX_LENGTH = 500;

	let text = $state('');
	/** @type {HTMLInputElement | undefined} */
	let input = $state();
	/** @type {HTMLElement | undefined} */
	let list = $state();
	/** Why the last message was refused, until the text is changed. */
	let refused = $state('');
	/** Who the next message is for: a seat's id, or everyone. */
	let to = $state('');
	/** Everyone else at the table. */
	const others = $derived([$host, ...$players].filter((p) => p && p.id !== $player?.id));
	const nameOf = (/** @type {string} */ id) => others.find((p) => p.id === id)?.name ?? 'someone who left';
	/** Who saw a private line, for the ones who did. @param {{ playerId: string, to?: string[] }} m */
	const only = (m) => {
		if (!m.to) return '';
		const rest = m.to.filter((id) => id !== m.playerId);
		if (!rest.length) return 'only you see this';
		return `to ${rest.map((id) => (id === $player?.id ? 'you' : nameOf(id))).join(', ')} only`;
	};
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

	/** What was said and what was thrown, in the order it came. */
	const lines = $derived(
		[
			...$chatMessages.map((/** @type {any} */ m) => ({ key: m.id, at: m.at, by: m.playerId, name: m.playerName, text: m.text, only: only(m), roll: false })),
			...$diceRolls.map((/** @type {any} */ r) => ({ key: r.key, at: r.at ?? 0, by: r.playerId, name: r.playerName, text: rollWords(r), only: only(r), roll: true })).reverse()
		].sort((a, b) => a.at - b.at)
	);

	// The newest line is in view.
	$effect(() => {
		lines;
		$panel;
		tick().then(() => list?.lastElementChild?.scrollIntoView({ block: 'nearest' }));
	});

	/** @param {SubmitEvent} event */
	async function submit(event) {
		event.preventDefault();
		if (closed || !text.trim()) return;
		// A private word is never said to everyone because the one it was for has gone
		if (to && !others.some((p) => p.id === to)) {
			to = '';
			refused = 'They have left the table. Choose who this is for.';
			return;
		}
		const sent = text;
		text = refused = '';
		input?.focus();
		// A message the hub refuses (sent too fast, the sitting paused) comes back to the box to send again, after what is there:
		// nothing typed is lost.
		const answer = await sendChat(sent, to);
		if (answer.ok) return;
		text = text ? `${text} ${sent}` : sent;
		refused = answer.error ?? '';
	}
</script>

<SidePanel name="chat" title="Chat" log>
	<ol bind:this={list}>
		{#each lines as line (line.key)}
			<li class:own={line.by === $player?.id} class:roll={line.roll} class:private={line.only}>
				<span class="who">{line.name}</span>
				<time datetime={new Date(line.at).toISOString()}>{timeOf(line.at)}</time>
				{#if line.only}<small>{line.only}</small>{/if}
				<p>{line.text}</p>
			</li>
		{:else}
			<li class="empty">No messages or rolls yet.</li>
		{/each}
	</ol>
	{#snippet foot()}
		<form onsubmit={submit}>
			{#if others.length}
				<Field label="To" control="select" layout="row" disabled={closed} bind:value={to}>
					<option value="">Everyone</option>
					{#each others as p (p.id)}<option value={p.id}>{p.name} only</option>{/each}
				</Field>
			{/if}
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
	small {
		color: var(--dc-text-muted);
		font-style: italic;
	}
	form {
		display: grid;
		gap: var(--dc-space-sm);
	}
	/* Who it is for stands on one line, on a phone too: the messages have the room */
	form > :global(.dc-field--row) {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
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
	/* A throw stands out from what is said */
	.roll {
		padding-inline-start: var(--dc-space-sm);
		border-inline-start: 3px solid var(--dc-accent);
	}
	/* and so does what not everyone sees */
	.private {
		padding: var(--dc-space-xs) var(--dc-space-sm);
		border-inline-start: 3px dashed var(--dc-link);
		background: color-mix(in srgb, var(--dc-link) 10%, transparent);
	}
	.empty {
		color: var(--dc-text-muted);
	}
</style>
