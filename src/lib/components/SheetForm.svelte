<script>
	// One form of a character's sheet, drawn from the rule set's declaration (docs/rulesets.md, "Forms"): its sentence, its inputs
	// with the library's controls, a choice of its actions when it has more than one, and the button that sends. What it sends is
	// `commandOf`'s, so the record line is the action's as it always was. It knows no game word.
	import { Button, Field, PickOne } from '@dimm-city/ui';
	import { Notice } from '@dimm-city/ui/game';
	import { tick } from 'svelte';
	import { commandOf, rangeOf } from './participationView.js';

	/**
	 * @type {{
	 *   form: { label: string, about?: string, inputs?: any[], actions: { action: string, label: string }[] },
	 *   options?: Record<string, { value: string, label: string }[]>,
	 *   send: (command: { action: string, input: Record<string, any>, ref?: Record<string, unknown> }) => Promise<{ ok: boolean, error?: string, field?: string }>,
	 *   ondone?: (what: string) => void
	 * }}
	 */
	let { form, options = {}, send, ondone } = $props();

	const uid = $props.id();
	/** What was typed or chosen, by input name. @type {Record<string, string>} */
	let typed = $state({});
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

	/** A choice starts on its first option, so what is shown is what is sent. @param {any} input */
	const valueOf = (input) => typed[input.name] ?? (input.kind === 'choice' || input.kind === 'entry' ? (options[input.name]?.[0]?.value ?? '') : '');
	/** A whole number's label says its range when it has both ends ("AP (1 to 4)"). @param {any} input */
	const labelOf = (input) => (input.kind === 'whole' && input.min !== undefined && input.max !== undefined ? `${input.label} (${rangeOf(input)})` : input.label);

	/** Say what is wrong at each field, and put the keyboard in the first. @param {Record<string, string>} wrong */
	function refuse(wrong) {
		errors = wrong;
		tick().then(() => element?.querySelector('[aria-invalid="true"]')?.focus());
	}

	async function submit() {
		refusal = '';
		const values = Object.fromEntries((form.inputs ?? []).map((i) => [i.name, valueOf(i)]));
		const action = chosenAction;
		const command = commandOf(form, form.actions.indexOf(action), values, options);
		if ('errors' in command) return refuse(command.errors);
		errors = {};
		busy = true;
		const result = await send(command);
		busy = false;
		if (!result.ok) {
			// A refusal that names an input (by the path the action is sent it at) is said at that input's field.
			const input = result.field && (form.inputs ?? []).find((i) => (action.input?.[i.name] ?? i.name) === result.field);
			if (input) return refuse({ [input.name]: result.error ?? '' });
			return void (refusal = result.error ?? '');
		}
		typed = {};
		ondone?.(action.label);
	}
</script>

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
			<Field
				id="{uid}-{input.name}"
				label={input.label}
				control="select"
				hint={options[input.name]?.length ? undefined : 'There is none to choose.'}
				error={errors[input.name] ?? ''}
				value={valueOf(input)}
				onchange={(v) => (typed[input.name] = v)}
			>
				{#each options[input.name] ?? [] as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
			</Field>
		{:else}
			<Field
				id="{uid}-{input.name}"
				label={labelOf(input)}
				inputmode={input.kind === 'whole' ? 'numeric' : undefined}
				autocomplete="off"
				error={errors[input.name] ?? ''}
				value={valueOf(input)}
				oninput={(v) => (typed[input.name] = v)}
			/>
		{/if}
	{/each}
	<Button type="submit" variant="secondary" {busy}>{chosenAction.label}</Button>
	{#if refusal}<Notice tone="warning" role="alert">{refusal}</Notice>{/if}
</form>

<style>
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-sm);
		margin-top: var(--dc-space-xs);
	}
	p {
		margin: 0;
	}
</style>
