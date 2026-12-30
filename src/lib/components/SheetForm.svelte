<script>
	// One form of a character's sheet, drawn from the rule set's declaration (docs/rulesets.md, "Forms"): its sentence, its inputs
	// with the library's controls, a choice of its actions when it has more than one, and the button that sends. What it sends is
	// `commandOf`'s, so the record line is the action's as it always was. It knows no game word. The panel's `main` form has the filled
	// button; the others are outlined.
	import { Button, Field, PickOne } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { tick, untrack } from 'svelte';
	import { click } from './attach.js';
	import { commandOf, offeredOf, rangeOf } from './participationView.js';
	import WhilePlaying from './WhilePlaying.svelte';

	/**
	 * @type {{
	 *   form: { label: string, about?: string, inputs?: any[], actions: { action: string, label: string, name?: string }[] },
	 *   options?: Record<string, { value: string, label: string }[]>,
	 *   gifts?: { id: string, data: unknown }[],
	 *   send: (command: { action: string, input: Record<string, any>, ref?: Record<string, unknown> }) => Promise<{ ok: boolean, error?: string, field?: string }>,
	 *   main?: boolean,
	 *   start?: Record<string, string>,
	 *   cancel?: () => void
	 * }} - an action's `name`: its button's whole name, where `label` is short; `start`: what its inputs hold at first, by name; `cancel`: closes a form that was opened with a press
	 */
	let { form, options = {}, gifts = [], send, main = false, start = {}, cancel } = $props();

	const uid = $props.id();
	/** What was typed or chosen, by input name. @type {Record<string, string>} */
	let typed = $state(untrack(() => ({ ...start })));
	/** The words for each input the Portal can tell is wrong, by input name. @type {Record<string, string>} */
	let errors = $state({});
	/** The action's own refusal that names no input, said in the form. */
	let refusal = $state('');
	/** @type {HTMLFormElement | undefined} */
	let element = $state();
	let busy = $state(false);
	/** Which of the form's actions is chosen, by its index. */
	let chosen = $state('0');
	/** The chosen action; the first while the form being replaced still has the choice of another. */
	const chosenAction = $derived(form.actions[Number(chosen)] ?? form.actions[0]);

	/** What an input offers: a choice from the gifts narrowed by the input its `match` names, else its options. @param {any} input */
	const shownOf = (input) => offeredOf(input, options[input.name] ?? [], gifts, input.match ? valueOf((form.inputs ?? []).find((i) => i.name === input.match.input)) : '');
	/** A choice starts on its first option, so what is shown is what is sent. @param {any} input @returns {string} */
	const valueOf = (input) => typed[input.name] ?? (input.kind === 'choice' || input.kind === 'entry' ? (shownOf(input).options[0]?.value ?? '') : '');
	/** A choice changed: what was picked from a choice it narrows is picked no longer. @param {string} name @param {string} v */
	function choose(name, v) {
		typed[name] = v;
		for (const i of form.inputs ?? []) if (i.match?.input === name) delete typed[i.name];
	}
	/** A whole number's label says its range when it has both ends ("AP (1 to 4)"). @param {any} input */
	const labelOf = (input) => (input.kind === 'whole' && input.min !== undefined && input.max !== undefined ? `${input.label} (${rangeOf(input)})` : input.label);

	/** Numbers stand two to a line, and the last of an odd number has the line to itself. @param {any} input */
	const alone = (input) => {
		const numbers = (form.inputs ?? []).filter((i) => i.kind === 'whole');
		return numbers.length % 2 === 1 && numbers.at(-1) === input;
	};

	/** Say what is wrong at each field, and put the keyboard in the first. @param {Record<string, string>} wrong */
	function refuse(wrong) {
		errors = wrong;
		tick().then(() => element?.querySelector('[aria-invalid="true"]')?.focus());
	}

	async function submit() {
		refusal = '';
		const values = Object.fromEntries((form.inputs ?? []).map((i) => [i.name, valueOf(i)]));
		const shown = Object.fromEntries((form.inputs ?? []).map((i) => [i.name, shownOf(i)]));
		const action = chosenAction;
		const command = commandOf(form, form.actions.indexOf(action), values, Object.fromEntries(Object.entries(shown).map(([k, s]) => [k, s.options])));
		// A narrowed choice with nothing to offer says so in the rule set's words
		if ('errors' in command) return refuse(Object.fromEntries(Object.entries(command.errors).map(([k, e]) => [k, shown[k]?.options.length === 0 && shown[k].none ? shown[k].none : e])));
		errors = {};
		busy = true;
		const result = await send(command);
		busy = false;
		if (!result.ok) {
			// A refusal that names an input (by the path the action is sent it at) is said at that input's field.
			const input = result.field && (form.inputs ?? []).find((i) => (action.input?.[i.name] ?? i.name) === result.field);
			if (input) return refuse({ [input.name]: result.error ?? '' });
			refusal = result.error ?? '';
			await tick();
			return void element?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest' });
		}
		typed = {};
	}
</script>

<WhilePlaying>
	<form
		bind:this={element}
		data-form={form.label}
		onsubmit={(event) => {
			event.preventDefault();
			submit();
		}}
	>
		{#if form.about}<p>{form.about}</p>{/if}
		{#if form.actions.length > 1}
			<PickOne legend={form.label} options={form.actions.map((a, i) => ({ value: String(i), label: a.label }))} bind:value={chosen} />
		{/if}
		{#each form.inputs ?? [] as input (input.name)}
			{#if input.kind === 'choice' || input.kind === 'entry'}
				{@const shown = shownOf(input)}
				<Field
					id="{uid}-{input.name}"
					label={input.label}
					control="select"
					hint={shown.options.length ? input.hint : shown.none || 'There is none to choose.'}
					error={errors[input.name] ?? ''}
					value={valueOf(input)}
					onchange={(v) => choose(input.name, v)}
				>
					{#each shown.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
				</Field>
			{:else}
				<div class={{ number: input.kind === 'whole' && !alone(input) }}>
					<Field
						id="{uid}-{input.name}"
						label={labelOf(input)}
						hint={input.hint}
						inputmode={input.kind === 'whole' ? 'numeric' : undefined}
						autocomplete="off"
						error={errors[input.name] ?? ''}
						value={valueOf(input)}
						oninput={(v) => (typed[input.name] = v)}
					/>
				</div>
			{/if}
		{/each}
		<div class="actions">
			<Button type="submit" variant={main ? 'primary' : 'outline'} aria-label={chosenAction.name} {busy}>{chosenAction.label}</Button>
			{#if cancel}<Button variant="outline" {...click(cancel)}>Cancel</Button>{/if}
		</div>
		{#if refusal}<Notice tone="warning" role="alert">{refusal}</Notice>{/if}
	</form>
</WhilePlaying>

<style>
	form {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		align-items: start;
		gap: var(--dc-space-md);
	}
	form > :global(*) {
		grid-column: 1 / -1;
	}
	form > .number {
		grid-column: auto;
	}
	/* The library takes nearly all of a narrow field's inner space away, for large text on a phone */
	.number :global(.dc-field__host) {
		--dc-field-padding-inline: var(--dc-space-sm);
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-sm);
	}
	p {
		margin: 0;
	}
</style>
