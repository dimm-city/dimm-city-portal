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
		if (!$turns) return;
		busy = true;
		const { ok, error } = await setTurns(nextTurn($turns));
		busy = false;
		if (!ok) toast.push(error ?? '', { classes: ['warning'] });
	}
	const actions = $derived($isHost && !$playStopped && $turns?.order.length ? [{ label: $turns.round ? 'Next turn' : 'First turn', main: !$preparing && !empty, onpress: goOn }] : []);
</script>

<BoardNote label="Turn order" {actions} {busy} yours={mine(now) && !$playStopped}>
	{#if now}
		{#if mine(now)}<strong class="mine">Your turn</strong>{:else}<strong>{now.name}’s turn</strong>{/if}
		<small>Round {$turns?.round}{#if next}. Next: {mine(next) ? 'you' : next.name}{/if}</small>
	{:else}
		{$isHost ? 'Set the turn order in Players.' : 'The host is setting the turn order.'}
	{/if}
</BoardNote>

<style>
	small {
		margin-inline-start: var(--dc-space-sm);
	}
	/* On a narrow board what comes next is under whose turn it is, each on one line */
	@container board (max-width: 37.5em) {
		strong,
		small {
			display: block;
			margin: 0;
			overflow: hidden;
			line-height: 1.3;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
	}
	.mine {
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
</style>
