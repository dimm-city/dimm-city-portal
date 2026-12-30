<script>
	// Something a person is given to pass on (a link, a key), with the button that copies it.
	import { Button, Field } from '@dimm-city/ui';
	import { click } from '../../lib/components/attach.js';

	/** `main`: copying it is what the page or the dialog is for; `action` is the button's words, such as "Copy key"; `name` the field's accessible name, where the label alone does not tell it from another. @type {{ label: string, value: string, action: string, name?: string, hint?: string, main?: boolean }} */
	let { label, value, action, name, hint, main = false } = $props();
	/** What the last press did, and with which value: a new value has not been copied. @type {{ value: string, ok: boolean }|null} */
	let told = $state(null);
	const copied = $derived(told?.value === value && told.ok);
	const failed = $derived(told?.value === value && !told.ok);
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;

	async function copy() {
		const copying = value;
		clearTimeout(timer);
		try {
			await navigator.clipboard.writeText(copying);
			told = { value: copying, ok: true };
			timer = setTimeout(() => (told = null), 2000);
		} catch {
			// Without a secure context (plain http) there is no clipboard
			told = { value: copying, ok: false };
		}
	}
</script>

<div class="copy">
	<Field {label} aria-label={name} {hint} {value} readonly autocomplete="off">
		<!-- The button itself says it is copied, so nothing under the field moves -->
		{#snippet beside()}<Button variant={main ? 'primary' : 'outline'} crossfade={copied ? 'Copied' : action} {...click(copy)}>{copied ? 'Copied' : action}</Button>{/snippet}
	</Field>
	<small role="status" class:unseen={!failed}>{copied ? 'Copied.' : failed ? 'It could not be copied. Select it and copy it by hand.' : ''}</small>
</div>

<style>
	div {
		/* The button is as wide with either word */
		--dc-button-min-width: 7rem;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-sm);
	}
	.unseen {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
