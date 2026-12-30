<script>
	// The turn order in the Players panel, over who is at the table (`children`) while there is one. The host starts one with who is at the
	// table, writes what each rolled, adds whoever else takes turns, and ends it; everybody reads it, the highest roll first.
	import { tick } from 'svelte';
	import { Button, Field } from '@dimm-city/ui';
	import { Menu } from '@dimm-city/ui/game';
	import { randomId } from '../id.js';
	import { isHost, players, playStopped, ruleSet, setTurns, targets, turns } from './PortalStore.js';
	import { click } from './attach.js';
	import { ask } from './confirm.js';
	import { NAME_MAX, nameHint } from './names.js';
	import { nameOf } from './participationView.js';
	import { toast } from './toast.js';
	import { withoutTurn, withTurn } from './turns.js';

	/** @typedef {import('./turns.js').Turn} Turn */

	/** @type {{ children: import('svelte').Snippet }} */
	let { children } = $props();

	const uid = $props.id();
	/** @type {HTMLElement | undefined} */
	let root = $state();
	/** Whose roll is no whole number, by the id of their turn. */
	let wrong = $state('');
	let name = $state('');
	let nameError = $state('');

	/** While rolls are typed the lines stay where they are, by the ids of the turns: they are put in order when that is done. @type {string[] | null} */
	let still = $state(null);
	const lines = $derived.by(() => {
		const order = $turns?.order ?? [];
		if (!still) return order;
		const at = (/** @type {Turn} */ { id }) => (still?.indexOf(id) ?? 0) >>> 0;
		return [...order].sort((a, b) => at(a) - at(b));
	});

	/** @param {(turns: import('./turns.js').Turns | null) => import('./turns.js').Turns | null} change */
	async function set(change) {
		const { ok, error } = await setTurns(change);
		if (!ok) toast.push(error ?? '', { classes: ['warning'] });
		return ok;
	}
	/** @param {string} what */
	const focus = (what) => tick().then(() => /** @type {HTMLElement | null | undefined} */ (root?.querySelector(what))?.focus());

	/** Everybody at the table: a player's characters by name, or the player who has none. @returns {Turn[]} */
	function everybody() {
		const view = $ruleSet?.views?.participation;
		return $players.flatMap((p) => {
			const names = $targets.filter((t) => t.seat === p.id && t.state === 'present').map((t) => nameOf(view, t.basics));
			return (names.filter(Boolean).length ? names.filter(Boolean) : [p.name]).map((name) => ({ id: randomId(), name, roll: null, seat: p.id }));
		});
	}
	async function start() {
		const order = everybody();
		if (await set(() => ({ round: 0, now: '', order }))) goOn();
	}
	async function end() {
		if (!(await ask({ title: 'End the turn order?', message: 'The order and its rolls are deleted. This can’t be undone.', yes: 'End turn order' }))) return;
		if (await set(() => null)) focus('[data-start]');
	}

	/** To who has no roll yet, else to adding another. */
	const goOn = () => {
		const waiting = lines.find((t) => t.roll === null);
		focus(waiting ? `[data-turn="${CSS.escape(waiting.id)}"] input` : 'form input');
	};
	/** Take a roll as it was typed. @param {Turn} turn @param {HTMLInputElement} input @param {boolean} [entered] - with Enter: the keyboard goes on */
	async function writeRoll(turn, input, entered = false) {
		const said = input.value.trim();
		wrong = /^([-+]?\d{1,4})?$/.test(said) ? '' : turn.id;
		if (wrong) return;
		const roll = said === '' ? null : Number(said);
		if (roll !== turn.roll && !(await set((turns) => turns && withTurn(turns, { ...turn, roll })))) return void (input.value = String(turn.roll ?? ''));
		if (entered) goOn();
	}

	/** @param {SubmitEvent} event */
	async function add(event) {
		event.preventDefault();
		nameError = name.trim() ? '' : 'Enter a name.';
		if (nameError) return focus('form input');
		// Somebody who came later is told when it is their turn, as those who were there are
		const named = everybody().find((turn) => turn.name.toLowerCase() === name.trim().toLowerCase());
		const { id } = named ?? { id: randomId() };
		if (!(await set((turns) => turns && withTurn(turns, named ?? { id, name: name.trim(), roll: null })))) return;
		name = '';
		focus(`[data-turn="${id}"] input`);
	}

	/** @param {Turn} turn */
	const actions = (turn) => [
		...($turns?.round && $turns.now !== turn.id ? [{ label: 'Make it their turn', onselect: () => set((turns) => turns && { ...turns, now: turn.id }) }] : []),
		{
			label: 'Take out of the order',
			onselect: async () => {
				if (await set((turns) => turns && withoutTurn(turns, turn.id))) focus('form input');
			}
		}
	];
</script>

<div class="turns" bind:this={root}>
	{#if $turns}
		<section>
			<h3 id="turns-heading">Turn order</h3>
			{#if $turns.order.length}
				<ol
					aria-labelledby="turns-heading"
					onfocusin={() => (still ??= lines.map((t) => t.id))}
					onfocusout={({ currentTarget, relatedTarget, target }) => {
						// Not when the whole window loses the focus: it comes back to the field
						if (target !== document.activeElement && !currentTarget.contains(/** @type {Node | null} */ (relatedTarget))) still = null;
					}}
				>
					{#each lines as turn (turn.id)}
						{@const now = turn.id === $turns.now}
						<li class:now aria-current={now ? 'step' : undefined} data-turn={turn.id}>
							{#if $isHost}
								<label for="{uid}-{turn.id}">{turn.name}</label>
								<!-- Enter or leaving the field writes the roll -->
								<span class="box" data-dc-focus="within">
									<input
										id="{uid}-{turn.id}"
										class="short"
										type="text"
										inputmode="numeric"
										autocomplete="off"
										placeholder="Roll"
										aria-label="What {turn.name} rolled"
										aria-invalid={wrong === turn.id || undefined}
										aria-describedby={wrong === turn.id ? `${uid}-wrong` : undefined}
										disabled={$playStopped}
										value={turn.roll ?? ''}
										onchange={(event) => writeRoll(turn, event.currentTarget)}
										onkeydown={(event) => {
											if (event.key !== 'Enter') return;
											event.preventDefault();
											writeRoll(turn, event.currentTarget, true);
										}}
									/>
								</span>
								{#if !$playStopped}<Menu label={turn.name} items={actions(turn)} />{/if}
								{#if wrong === turn.id}<small id="{uid}-wrong" role="alert">Enter a whole number, up to 9999.</small>{/if}
							{:else}
								<span>{turn.name}</span><span>{turn.roll ?? ''}</span>
							{/if}
						</li>
					{/each}
				</ol>
			{/if}
			{#if $isHost && !$playStopped}
				<form novalidate onsubmit={add}>
					<Field label="Add to the order" hint={nameHint(name)} maxlength={NAME_MAX} autocomplete="off" bind:value={name} error={nameError} oninput={() => (nameError = '')}>
						{#snippet beside()}<Button type="submit" variant="outline">Add</Button>{/snippet}
					</Field>
				</form>
				<div><Button variant="outline" {...click(end)}>End the turn order</Button></div>
			{/if}
		</section>
	{/if}
	{#if $turns}<h3>At the table</h3>{/if}
	{@render children()}
	{#if !$turns && $isHost}
		<section>
			<h3>Turn order</h3>
			<div><Button variant="outline" disabled={$playStopped} data-start="" {...click(start)}>Start a turn order</Button></div>
		</section>
	{/if}
</div>

<style>
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
		/* The mark of whose turn it is stands behind its line */
		isolation: isolate;
	}
	.turns > :global(* + :is(section, h3)) {
		margin-block-start: var(--dc-space-lg);
	}
	.turns > h3 {
		margin-block-end: var(--dc-space-sm);
	}
	ol {
		list-style: none;
		padding: 0;
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) repeat(2, auto);
		align-items: center;
		column-gap: var(--dc-space-md);
		position: relative;
		min-height: 3rem;
		padding-block: 0.25rem;
		overflow-wrap: anywhere;
	}
	li + li {
		border-block-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
	.box {
		position: relative;
	}
	li > span:last-child:not(.box) {
		grid-column: 2 / -1;
		text-align: end;
	}
	/* Whose turn it is: from one edge of the panel to the other, as the library draws the current one of a list */
	li.now {
		color: var(--dc-text-strong);
		font-weight: bold;
	}
	li.now::before {
		content: '';
		position: absolute;
		inset: 0 calc(-1 * var(--dc-space-md));
		z-index: -1;
		background: var(--portal-on);
		box-shadow: inset var(--dc-pick-edge) 0 var(--portal-on-edge);
	}
	small {
		grid-column: 1 / -1;
		padding-block-end: var(--dc-space-xs);
		color: var(--dc-danger);
	}
</style>
