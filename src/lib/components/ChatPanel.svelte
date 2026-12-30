<script>
	// What is said at the table, to everyone or to one person, what was thrown and what happened to its characters.
	import { tick } from 'svelte';
	import { on } from 'svelte/events';
	import { Field } from '@dimm-city/ui';
	import { IconButton } from '@dimm-city/ui/game';
	import { attach, click } from './attach.js';
	import { ask } from './confirm.js';
	import { linked } from './links.js';
	import { toast } from './toast.js';
	import SeatDisc from './SeatDisc.svelte';
	import SidePanel from './SidePanel.svelte';
	import SpriteIcon from './SpriteIcon.svelte';
	import Throw from './Throw.svelte';
	import { timeOf } from './time.js';
	import { rollWords } from './rolls.js';
	import { chatAnnouncement, chatMessages, chatUnread, connectionStatus, deleteMessage, diceRolls, host, isHost, panel, playStopped, player, players, sendChat, sittingEnded } from './PortalStore.js';

	const MAX_LENGTH = 500;

	let text = $state('');
	/** @type {HTMLTextAreaElement | undefined} */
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
		if (!rest.length) return 'Only you see this';
		return `To ${rest.map((id) => (id === $player?.id ? 'you' : nameOf(id))).join(', ')} only`;
	};
	/** Nothing can be sent now: the table's own notice says why while the connection is out, the hint below while play stands still. */
	const closed = $derived($connectionStatus !== 'connected' || $playStopped);
	const left = $derived(MAX_LENGTH - text.length);
	const hint = $derived(
		$playStopped ? `Messages wait until ${$sittingEnded ? 'the next session' : 'the table is resumed'}.` : left <= 100 ? `${left} ${left === 1 ? 'character' : 'characters'} left.` : undefined
	);

	// Opening the panel reads what came in while it was closed.
	$effect(() => {
		if ($panel !== 'chat') return;
		chatUnread.set(0);
		chatAnnouncement.set('');
		// Under a finger the keyboard would cover what there is to read
		if (matchMedia('(pointer: fine)').matches) input?.focus();
	});

	/** From how many changes one person makes to a character's sheet on end, all but the last are folded away. */
	const RUN = 3;

	/** What was said and what was thrown, in the order it came. */
	const lines = $derived.by(() => {
		/** @type {any[]} */
		const all = [
			...$chatMessages.map((/** @type {any} */ m) =>
				m.note
					? // What happened at the table reads from who did it; what happened to a character is signed with their name
						{ key: m.id, at: m.at, by: m.playerId, name: '', ...(m.note === 'sheet' ? { text: m.text, sign: m.playerName, whose: m.text.split(': ', 1)[0], only: '' } : { text: `${m.playerName} ${m.text}`, sign: '', only: only(m) }), id: undefined, kind: 'note' }
					: { key: m.id, at: m.at, by: m.playerId, name: m.playerName, text: m.text, only: only(m), id: m.id, kind: '' }
			),
			...$diceRolls.map((/** @type {any} */ r) => ({ key: r.key, at: r.at ?? 0, by: r.playerId, name: r.playerName, text: rollWords(r), roll: r, only: only(r), id: undefined, kind: 'roll' })).reverse()
		].sort((a, b) => a.at - b.at);
		// What somebody goes on to say to the same people stands under their name and time
		return all.map((line, i) => {
			const before = all[i - 1];
			const more = !!before && line.kind !== 'note' && before.kind !== 'note' && before.by === line.by && before.only === line.only && line.at - before.at < 300_000;
			// and what is for one person, in the same frame
			return { ...line, more, joined: more && !!line.only };
		});
	});
	/** The lines as they stand in the panel: one, or the earlier changes of a run, which are read on demand. @type {{ key: any, run?: any[], line?: any }[]} */
	const shown = $derived.by(() => {
		/** @type {any[][]} */
		const runs = [];
		for (const line of lines) {
			const last = runs.at(-1)?.[0];
			if (line.whose && last?.whose === line.whose && last.by === line.by) runs.at(-1)?.push(line);
			else runs.push([line]);
		}
		return runs.flatMap((run) => (run.length < RUN ? run.map((line) => ({ key: line.key, line })) : [{ key: `run-${run[0].key}`, run: run.slice(0, -1) }, { key: run.at(-1).key, line: run.at(-1) }]));
	});

	/** Lines came while somebody read earlier ones. */
	let missed = $state(false);
	const toEnd = () => list?.parentElement?.scrollTo(0, list.parentElement.scrollHeight);
	/** The button goes as it is pressed: the keyboard that pressed it goes on to the message, and a mouse leaves the focus where it was. @param {MouseEvent} event */
	function goToEnd({ detail }) {
		toEnd();
		if (!detail) document.getElementById('chat-text')?.focus();
	}
	const atEnd = () => {
		const box = list?.parentElement;
		return !box || box.scrollHeight - box.scrollTop - box.clientHeight <= 40;
	};
	/** The line that was the last one. @type {any} */
	let newest;
	// The newest line is in view, unless somebody has gone back to an earlier one: only their own line takes them on from there
	$effect.pre(() => {
		$panel;
		const last = lines.at(-1);
		const came = last?.key !== newest;
		newest = last?.key;
		if (last?.by !== $player?.id && !atEnd()) return void (missed ||= came);
		tick().then(toEnd);
	});
	// It stays in view as the box under it grows with what is written in it, or with why that was refused
	$effect.pre(() => {
		text;
		refused;
		if (atEnd()) tick().then(toEnd);
	});
	// Scrolling back to the end reads them
	$effect(() => list?.parentElement && on(list.parentElement, 'scroll', () => (missed &&= !atEnd()), { passive: true }));

	/** A message goes for everyone who was sent it. @param {{ id?: number | string, name: string, text: string }} line */
	async function remove(line) {
		if (!(await ask({ title: 'Delete message?', message: `“${line.text.length > 80 ? `${line.text.slice(0, 80)}…` : line.text}” goes for everyone. This can’t be undone.`, yes: 'Delete message' }))) return;
		const gone = await deleteMessage(/** @type {number | string} */ (line.id));
		if (!gone.ok) toast.push(gone.error ?? '', { classes: ['warning'] });
	}

	/** Enter sends, and with Shift it goes to the next line. @param {KeyboardEvent & { currentTarget: HTMLTextAreaElement }} event */
	function keydown(event) {
		if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		event.currentTarget.form?.requestSubmit();
	}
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
		const why = answer.error ?? '';
		refused = why;
		// Until it may be sent
		if (answer.retryAfterMs) setTimeout(() => (refused = refused === why ? '' : refused), answer.retryAfterMs);
	}
</script>

{#snippet noted(/** @type {any} */ line)}
	{line.text}{#if line.sign}{' '}<span class="sign">{line.sign}</span>{/if}
	<time datetime={new Date(line.at).toISOString()}>{timeOf(line.at)}</time>
{/snippet}

<SidePanel name="chat" title="Chat" log>
	<ol bind:this={list}>
		{#each shown as { key, run, line } (key)}
			{#if run}
				<li class="note">
					<details>
						<summary data-dc-focus>{run[0].whose}: {run.length} earlier changes <SpriteIcon name="chevron-right" /></summary>
						<ul>
							{#each run as line (line.key)}<li>{@render noted(line)}</li>{/each}
						</ul>
					</details>
				</li>
			{:else}
				<li class={[line.kind, { more: line.more, private: line.only && line.kind !== 'note', joined: line.joined }]}>
					{#if line.kind === 'note'}
						{@render noted(line)}
						{#if line.only}<small>{line.only}</small>{/if}
					{:else}
						{#if !line.more}<SeatDisc id={line.by} name={line.name} />{/if}
						<div class="said">
							<span class={['who', { unseen: line.more }]}>{line.name}</span>
							<time class={{ unseen: line.more }} datetime={new Date(line.at).toISOString()}>{timeOf(line.at)}</time>
							{#if line.only}<small class={{ unseen: line.joined }}>{line.only}</small>{/if}
							{#if line.roll}
								<!-- Read out as the sentence it is -->
								<span class="unseen">{line.text}</span>
								<div class="throw"><Throw roll={line.roll} /></div>
							{:else}
								<p>{#each linked(line.text) as part, i (i)}{#if part.href}<a href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>{:else}{part.text}{/if}{/each}</p>
							{/if}
						</div>
					{/if}
					{#if line.id !== undefined && ($isHost || line.by === $player?.id) && !closed}
						<span class="delete"><IconButton label="Delete message from {line.name}" {...click(() => remove(line))}><SpriteIcon name="trash" /></IconButton></span>
					{/if}
				</li>
			{/if}
		{:else}
			<li class="empty">No messages or rolls yet.</li>
		{/each}
	</ol>
	{#if missed}<div class="missed"><div class="plate"><button type="button" data-dc-focus onmousedown={(event) => event.preventDefault()} onclick={goToEnd}>New messages <SpriteIcon name="arrow-down" /></button></div></div>{/if}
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
				placeholder={to ? `Message to ${nameOf(to)}` : 'Message'}
				id="chat-text"
				control="textarea"
				rows={1}
				enterkeyhint="send"
				autocomplete="off"
				maxlength={MAX_LENGTH}
				bind:value={text}
				disabled={closed}
				{hint}
				error={refused}
				oninput={() => (refused = '')}
				{...attach((/** @type {HTMLTextAreaElement} */ el) => {
					input = el;
					return on(el, 'keydown', /** @type {any} */ (keydown));
				})}
			>
				{#snippet beside()}
					<IconButton label="Send" type="submit" aria-disabled={closed ? 'true' : undefined}><SpriteIcon name="send" /></IconButton>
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
	li {
		position: relative;
	}
	ol > li + li {
		margin-block-start: var(--dc-space-md);
	}
	ol > li + .more,
	ol > .note + .note {
		margin-block-start: var(--dc-space-sm);
	}
	/* A disc for who it is, and beside it who, when and what */
	ol > li:not(.note, .empty) {
		display: grid;
		grid-template-columns: 2rem minmax(0, 1fr);
		column-gap: var(--dc-space-sm);
	}
	.said {
		grid-column: 2;
	}
	/* What happened, in one line and quieter than what was said */
	.note,
	.empty {
		overflow-wrap: anywhere;
		font: var(--dc-type-small);
		color: var(--dc-text-muted);
	}
	.note {
		padding-inline-start: calc(2rem + var(--dc-space-sm));
	}
	/* The earlier changes of a run, folded away */
	summary {
		display: inline-flex;
		align-items: center;
		gap: var(--dc-space-xs);
		position: relative;
		list-style: none;
		cursor: pointer;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary > :global(svg) {
		inline-size: 0.875rem;
		block-size: 0.875rem;
	}
	details[open] > summary > :global(svg) {
		rotate: 90deg;
	}
	@media (hover: hover) {
		summary:hover {
			color: var(--dc-text-strong);
		}
	}
	@media (pointer: coarse) {
		summary {
			min-block-size: var(--dc-target-min);
		}
	}
	details ul {
		list-style: none;
		padding: 0;
	}
	details li {
		margin-block-start: var(--dc-space-xs);
		padding-inline-start: var(--dc-space-md);
		border-inline-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
	/* Back to the end: at the foot of the list as it is scrolled, taking no room in it */
	.missed {
		position: sticky;
		inset-block-end: var(--dc-space-sm);
		z-index: 2;
		display: grid;
		align-content: end;
		justify-content: center;
		block-size: 0;
		button {
			display: flex;
			align-items: center;
			gap: var(--dc-space-sm);
			min-block-size: 2.25rem;
			padding-inline: var(--dc-space-md);
			color: var(--dc-link);
			font: var(--dcg-type-tab);
			letter-spacing: var(--dcg-tracking-caps);
			text-transform: uppercase;
			white-space: nowrap;
		}
	}
	.missed > .plate {
		position: relative;
		--plate-edge: var(--dc-link);
	}
	@media (pointer: coarse) {
		.missed button {
			min-block-size: var(--dc-target-min);
		}
	}
	/* At the end of the message's first line: in view under the pointer or with the keyboard, and always on a touch screen */
	.delete {
		position: absolute;
		/* Under the panel's Close */
		inset: -0.5rem calc(var(--dc-space-xs) - var(--dc-space-md)) auto auto;
		color: var(--dc-text-muted);
	}
	@media (hover: hover) {
		.delete {
			opacity: 0;
		}
		/* Over the end of the line, which it hides whole */
		li:hover > .delete,
		.delete:focus-within {
			opacity: 1;
			background: var(--portal-panel);
		}
	}
	/* Where it always stands the words end before it */
	@media (hover: none) {
		li:has(> .delete) {
			padding-inline-end: calc(var(--dc-target-min) + var(--dc-space-xs) - var(--dc-space-md));
		}
	}
	.who {
		overflow-wrap: anywhere;
		font-weight: bold;
		color: var(--dc-text-strong);
	}
	small {
		color: var(--dc-link);
		font: var(--dc-type-small);
	}
	.note small {
		color: inherit;
	}
	.sign::after {
		content: ',';
	}
	.who + time {
		margin-inline-start: var(--dc-space-xs);
	}
	time {
		white-space: nowrap;
		font: var(--dc-type-small);
		color: var(--dc-text-muted);
	}
	p {
		overflow-wrap: anywhere;
		white-space: pre-wrap;
	}
	.throw {
		margin-block-start: var(--dc-space-xs);
		padding: var(--dc-space-sm) var(--dc-space-md);
		border: var(--dc-hairline-width) solid var(--dcg-line);
		background: var(--portal-panel-head);
	}
	/* What not everyone sees: its frame stands round the line, whose words and bin are where the others' are */
	ol > li.private {
		margin-block: var(--dc-space-md);
		&::before {
			content: '';
			position: absolute;
			inset: calc(-1 * var(--dc-space-sm));
			border: 1px dashed var(--dc-link);
			background: color-mix(in srgb, var(--dc-link) 8%, transparent);
			pointer-events: none;
		}
	}
	ol > .private + .private:not(.joined) {
		margin-block-start: var(--dc-space-lg);
	}
	ol > li.joined {
		margin-block-start: var(--dc-space-sm);
		&::before {
			inset-block-start: 0;
			border-block-start: 0;
		}
	}
	ol > .private:has(+ .joined) {
		margin-block-end: var(--dc-space-sm);
		&::before {
			border-block-end: 0;
		}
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
	/* On a phone, either way up, it is on the line that is written in: the messages have the room */
	@media (max-width: 37.5em), (max-height: 30rem) {
		form:has(> :global(.dc-field--row)) {
			grid-template-columns: minmax(0, 6.75rem) minmax(0, 1fr);
			align-items: end;
		}
		form > :global(.dc-field--row) {
			display: block;
		}
		form > :global(:last-child .dc-field__line) {
			flex-wrap: nowrap;
		}
		form > :global(* .dc-field__host[class]) {
			--dc-field-padding-inline: var(--dc-space-sm);
		}
		form > :global(* select[class]) {
			text-overflow: ellipsis;
		}
		form > :global(.dc-field--row .dc-field__label) {
			position: absolute;
			inline-size: 1px;
			block-size: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
	}
	/* As high as what is written, up to five lines */
	form :global(textarea[class]) {
		field-sizing: content;
		max-block-size: calc(5lh + 2 * var(--dc-field-padding-block) + 2px);
		resize: none;
	}
	/* What it asks for has one line, cut where a name is longer */
	form :global(textarea[class]:placeholder-shown) {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	@supports not (field-sizing: content) {
		form :global(textarea) {
			block-size: calc(2lh + 2 * var(--dc-field-padding-block) + 2px);
		}
	}
	/* The field says in itself whom the message goes to */
	form > :global(:last-child .dc-field__label) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
