<script>
	import { Button } from '@dimm-city/ui';

	import { commandFence, giveItem, ruleSet, targets } from './PortalStore.js';
	import { valueAt } from './participationView.js';

	/** @type {{ id: string, title: string }} */
	let { id, title } = $props();
	let target = $state('');
	let busy = $state(false);
	let notice = $state('');
	const present = $derived($targets.filter((t) => t.state === 'present'));
	const recipient = $derived(present.find((t) => t.id === target));

	const view = $derived($ruleSet?.views?.participation);
	/** @param {any} t */
	const nameOf = (t) => {
		const name = valueAt(t.basics, view?.basics?.[0]?.field ?? 'name');
		return typeof name === 'string' && name ? name : t.id;
	};

	/** Use the same order and first displayed value as the Characters list to disambiguate names. @param {any} t */
	function label(t) {
		const name = nameOf(t);
		if (!present.some((other) => other.id !== t.id && nameOf(other) === name)) return name;
		const field = view?.values?.[0];
		const value = field && t.values?.[field.field];
		return `${name} (character ${$targets.indexOf(t) + 1}${typeof value === 'number' ? `, ${value} ${field.label}` : ''})`;
	}

	/** @param {SubmitEvent} event */
	async function give(event) {
		event.preventDefault();
		if (busy || !recipient) return;
		notice = '';
		const name = label(recipient);
		const { sitting, generation } = commandFence();
		// Keep the operation ID until a definite answer, including across reloads.
		const key = JSON.stringify(['give', sitting, generation, id, target]);
		let op;
		try {
			op = sessionStorage.getItem(key) ?? crypto.randomUUID();
			sessionStorage.setItem(key, op);
		} catch {
			notice = 'Allow session storage to give items and retry safely.';
			return;
		}
		busy = true;
		try {
			const answer = await giveItem({ id, target, op });
			if (!answer) throw new Error('Offline');
			sessionStorage.removeItem(key);
			if (!answer.ok) {
				notice = answer.error ?? 'The Portal did not accept this gift.';
				return;
			}
			notice = `Given to ${name}. Recorded for this sitting.`;
			target = '';
		} catch {
			notice = 'Gift unconfirmed. Retry in this tab to avoid giving it twice.';
		} finally {
			busy = false;
		}
	}
</script>

<form onsubmit={give}>
	<select
		aria-label="Give {title} to"
		disabled={busy}
		bind:value={target}
		onchange={() => (notice = '')}
	>
		<option value="">Choose a character</option>
		{#each present as t (t.id)}
			<option value={t.id}>{label(t)}</option>
		{/each}
	</select>
	<Button type="submit" variant="secondary" disabled={busy || !recipient}>Give</Button>
	{#if notice}<p role="status">{notice}</p>{/if}
</form>
