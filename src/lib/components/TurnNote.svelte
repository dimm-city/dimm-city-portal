<script>
	// Whose turn it is, said on the board to everybody; the host goes on to the next from here.
	import { isHost, player, playStopped, preparing, setTurns, turns } from './PortalStore.js';
	import BoardNote from './BoardNote.svelte';
	import { toast } from './toast.js';
	import { atTurn, nextTurn } from './turns.js';

	/** `empty`: there is nothing on the board, and what is to be done about that comes first. @type {{ empty: boolean }} */
	let { empty } = $props();

	const { now, next } = $derived($turns ? atTurn($turns) : {});
	const mine = (/** @type {import('./turns.js').Turn | undefined} */ turn) => !!turn?.seat && turn.seat === $player?.id;

	let busy = $state(false);
	async function goOn() {
		busy = true;
		const { ok, error } = await setTurns((turns) => turns && nextTurn(turns));
		busy = false;
		if (!ok) toast.push(error ?? '', { classes: ['warning'] });
	}
	const actions = $derived($isHost && !$playStopped && $turns?.order.length ? [{ label: $turns.round ? 'Next turn' : 'First turn', main: !$preparing && !empty, onpress: goOn }] : []);
</script>

<BoardNote label="Turn order" {actions} {busy} yours={mine(now) && !$playStopped} steady={actions.length > 0}>
	{#if now}
		<span class="turn">{#if mine(now)}<strong class="mine">Your turn</strong>{:else}<strong>{now.name}’s turn</strong>{/if}
		<small class={{ more: next }}>Round {$turns?.round}{#if next}. Next: {mine(next) ? 'you' : next.name}{/if}</small></span>
	{:else}
		{$isHost ? 'Set the turn order in Players.' : 'The host is setting the turn order.'}
	{/if}
</BoardNote>

<style>
	/* On one line, long names cut; on a narrow board what comes next is under whose turn it is */
	.turn {
		display: flex;
		align-items: baseline;
		gap: var(--dc-space-sm);
	}
	strong,
	small {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* Whose turn it is keeps the room it needs, and what comes next has the rest, but some at the least */
	small {
		flex-shrink: 0;
	}
	.more {
		flex-shrink: 1000;
		min-inline-size: 7.5rem;
	}
	@container board (max-width: 37.5em) {
		.turn {
			display: block;
		}
		strong,
		small {
			display: block;
			line-height: 1.3;
		}
	}
	.mine {
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
</style>
