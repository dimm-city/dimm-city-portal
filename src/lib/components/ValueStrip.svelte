<script>
	// A character's tracked values, side by side. One that this seat may change is pressed for it: how much, and Lose or Gain, right under it.
	import { tick } from 'svelte';
	import { Button } from '@dimm-city/ui';
	import { click } from './attach.js';
	import SpriteIcon from './SpriteIcon.svelte';

	/**
	 * `less`, `more`: whether this seat may lower or raise a value; `change` does it, by an amount, and answers as the hub does, with the values as they are then.
	 * @type {{
	 *   name: string, values: { field: string, label: string }[], now: Record<string, number>,
	 *   less: (value: any) => boolean, more: (value: any) => boolean,
	 *   change: (value: any, by: number) => Promise<{ ok: boolean, error?: string, values?: Record<string, number> }>
	 * }}
	 */
	let { name, values, now, less, more, change } = $props();

	const uid = $props.id();
	/** The value that is being changed, by its field. */
	let open = $state('');
	let amount = $state('1');
	let error = $state('');
	let busy = $state(false);
	/** @type {HTMLElement | undefined} */
	let root = $state();
	const picked = $derived(values.find((v) => v.field === open));

	/** @param {string} field */
	function press(field) {
		open = open === field ? '' : field;
		amount = '1';
		error = '';
		// Under a finger the amount is there to press Lose or Gain at once: the keyboard would cover the board
		if (open && matchMedia('(pointer: fine)').matches) tick().then(() => /** @type {HTMLInputElement | null | undefined} */ (root?.querySelector('input'))?.select());
	}
	/** @param {1 | -1} way */
	async function go(way) {
		const by = /^\d+$/.test(amount.trim()) ? Number(amount) : 0;
		if (!by || !Number.isSafeInteger(by)) return void (error = 'Enter 1 or more.');
		busy = true;
		const { field, label } = /** @type {{ field: string, label: string }} */ (picked);
		const was = now[field] ?? 0;
		const answer = await change(picked, way * by);
		busy = false;
		// At its end a value goes no further
		error = !answer.ok ? (answer.error ?? '') : answer.values && (answer.values[field] ?? 0) === was ? `${label} is ${was} already.` : '';
	}
	/** @param {KeyboardEvent} event */
	function closeOnEscape(event) {
		if (event.key !== 'Escape') return;
		event.stopPropagation();
		const was = open;
		open = '';
		tick().then(() => /** @type {HTMLElement | null | undefined} */ (root?.querySelector(`[data-field="${was}"]`))?.focus());
	}
</script>

{#snippet cell(/** @type {{ field: string, label: string }} */ v)}
	<span>{v.label}</span>
	<b data-value={v.field}>{now[v.field] ?? 0}</b>
{/snippet}

<!-- Which of them Enter in the amount is -->
{#snippet enter()}<span class="enter"><SpriteIcon name="arrow-return-left" /></span>{/snippet}

<div class="strip" role="group" aria-label="Values of {name}" bind:this={root}>
	<div class="values">
		{#each values as v (v.field)}
			{#if less(v) || more(v)}
				<button type="button" data-field={v.field} data-dc-focus title="Change {v.label}" aria-expanded={open === v.field} onclick={() => press(v.field)}>{@render cell(v)}</button>
			{:else}<div>{@render cell(v)}</div>{/if}
		{/each}
	</div>
	{#if picked}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<form
			aria-label="Change {picked.label}"
			onkeydown={closeOnEscape}
			onsubmit={(event) => {
				event.preventDefault();
				go(less(picked) ? -1 : 1);
			}}
		>
			<span data-dc-focus="within"><input class="short" inputmode="numeric" autocomplete="off" aria-label="{picked.label}: how much" aria-invalid={!!error || undefined} aria-describedby="{uid}-error" bind:value={amount} oninput={() => (error = '')} /></span>
			{#if less(picked)}<Button type="submit" variant="outline" {busy}>Lose{@render enter()}</Button>{/if}
			{#if more(picked)}<Button type={less(picked) ? 'button' : 'submit'} variant="outline" {busy} {...click(() => less(picked) && go(1))}>Gain{#if !less(picked)}{@render enter()}{/if}</Button>{/if}
			<small id="{uid}-error" class="error" role="alert">{error}</small>
		</form>
	{/if}
</div>

<style>
	.values {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(4.5rem, 1fr));
		/* Each in a cell with its label, a line between one and the next */
		gap: 1px;
		border: var(--dc-hairline-width) solid var(--dcg-line);
		background: var(--dcg-line);
	}
	.values > * {
		display: grid;
		justify-items: center;
		align-content: start;
		gap: var(--dc-space-xs);
		padding: var(--dc-space-sm) var(--dc-space-xs);
		background: var(--portal-panel-head);
		text-align: center;
	}
	.values span {
		color: var(--dc-text-muted);
		font: var(--dcg-type-mono-small);
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	b {
		color: var(--dc-text-strong);
		font: 700 var(--dc-size-6) / 1.1 var(--dc-font-label);
	}
	/* What can be pressed has the line of a link under it */
	button {
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
	}
	button b {
		border-block-end: 2px dotted var(--dc-link);
	}
	/* While play stands still they are read like the others */
	button:disabled {
		cursor: default;
	}
	button:disabled b {
		border-color: transparent;
	}
	@media (hover: hover) {
		button:not(:disabled):hover {
			background: color-mix(in srgb, var(--dc-link) 14%, var(--portal-panel-head));
		}
	}
	button[aria-expanded='true'] {
		background: color-mix(in srgb, var(--dc-accent-alt) var(--dc-pick-tint), var(--portal-panel-head));
		box-shadow: inset 0 calc(-1 * var(--dc-pick-edge)) var(--portal-on-edge);
	}
	form {
		display: grid;
		grid-template-columns: 4rem repeat(2, minmax(0, 1fr));
		align-items: center;
		gap: 0 var(--dc-space-sm);
		padding: var(--dc-space-sm);
		border: var(--dc-hairline-width) solid var(--dcg-line);
		border-block-start: 0;
	}
	form > span {
		position: relative;
	}
	form input {
		inline-size: 100%;
		block-size: var(--dc-button-height);
	}
	form :global(.dc-button) {
		inline-size: 100%;
	}
	/* In the line of the word, which it does not move */
	.enter {
		display: none;
		align-items: center;
		block-size: 1lh;
		vertical-align: top;
		margin-inline-start: var(--dc-space-sm);
	}
	@media (pointer: fine) {
		form:has(input:focus) .enter {
			display: inline-flex;
		}
	}
	form .error {
		grid-column: 1 / -1;
	}
	form .error:not(:empty) {
		margin-block-start: var(--dc-space-xs);
	}
</style>
