<script>
	// Whose turn it is, said on the board to everybody; the host goes on to the next from here.
	import { isHost, player, playStopped, setTurns, turns } from './PortalStore.js';
	import BoardNote from './BoardNote.svelte';
	import { toast } from './toast.js';
	import { atTurn, nextTurn } from './turns.js';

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
	const actions = $derived($isHost && !$playStopped && $turns?.order.length ? [{ label: $turns.round ? 'Next turn' : 'First turn', main: true, onpress: goOn }] : []);
</script>

<BoardNote label="Turn order" {actions} {busy}>
	{#if now}
		Round {$turns?.round}: <strong>{mine(now) ? 'your turn' : `${now.name}’s turn`}</strong>{#if next}, then {mine(next) ? 'yours' : next.name}{/if}
	{:else}
		{$isHost ? 'Set the turn order in Players.' : 'The host is setting the turn order.'}
	{/if}
</BoardNote>
