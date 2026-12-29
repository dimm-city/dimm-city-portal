<script>
	// Something a person is given to pass on (a link, a key), with the button that copies it.
	import { Button, Field } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';

	/** `action` is the button's words, such as "Copy key"; `name` the field's accessible name, where the label alone does not tell it from another. @type {{ label: string, value: string, action: string, name?: string, hint?: string }} */
	let { label, value, action, name, hint } = $props();
	/** What the last press did, and with which value: a new value has not been copied. */
	let told = $state({ value: '', text: '' });

	async function copy() {
		const copying = value;
		try {
			await navigator.clipboard.writeText(copying);
			told = { value: copying, text: 'Copied.' };
		} catch {
			// Without a secure context (plain http) there is no clipboard
			told = { value: copying, text: 'It could not be copied. Select it and copy it by hand.' };
		}
	}
</script>

<div class="copy">
	<Field {label} aria-label={name} {hint} {value} readonly autocomplete="off">
		{#snippet beside()}<Button variant="outline" {...click(copy)}>{action}</Button>{/snippet}
	</Field>
	<small role="status">{told.value === value ? told.text : ''}</small>
</div>

<style>
	div {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-sm);
	}
</style>
