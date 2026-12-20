<script>
	// The sitting's prepared gifts, for the host alone: Give puts one on a present character's sheet. The hub checks the caller and
	// the character; the rule set decides how the gift goes on the sheet.
	import { Button } from '@dimm-city/ui';
	import { giveGift, gifts, isHost, ruleSet, targets } from './PortalStore.js';
	import { valueAt } from './participationView.js';
	import { toast } from './toast.js';

	/** The character each gift's Give picks, by gift id. @type {Record<string, string>} */
	let picked = $state({});
	let busy = $state('');
	const present = $derived($targets.filter((t) => t.state === 'present'));
	const view = $derived($ruleSet?.views?.participation);
	/** @param {any} t */
	const nameOf = (t) => {
		const name = valueAt(t.basics, view?.basics?.[0]?.field ?? 'name');
		return typeof name === 'string' && name ? name : t.id;
	};

	/** @param {SubmitEvent} event @param {{ id: string, name: string }} gift */
	async function give(event, gift) {
		event.preventDefault();
		const recipient = present.find((t) => t.id === picked[gift.id]);
		if (busy || !recipient) return;
		busy = gift.id;
		const answer = await giveGift(gift.id, recipient.id);
		busy = '';
		if (!answer.ok) return toast.push(answer.error ?? '', { classes: ['warning'] });
		toast.push(`${gift.name} given to ${nameOf(recipient)}.`, {});
		picked[gift.id] = '';
	}
</script>

{#if $isHost && $gifts.length}
	<details class="gifts-panel">
		<summary>Gifts</summary>
		<ul>
			{#each $gifts as gift (gift.id)}
				<li data-gift={gift.id}>
					<form onsubmit={(event) => give(event, gift)}>
						<strong>{gift.name}</strong>
						<select aria-label="Give {gift.name} to" disabled={busy === gift.id} bind:value={picked[gift.id]}>
							<option value="">Choose a character</option>
							{#each present as t (t.id)}
								<option value={t.id}>{nameOf(t)}</option>
							{/each}
						</select>
						<Button type="submit" variant="secondary" busy={busy === gift.id} disabled={!picked[gift.id]}>Give</Button>
					</form>
				</li>
			{/each}
		</ul>
	</details>
{/if}

<style>
	/* In the column over the lower left of the canvas (Portal.svelte), with the items; closed it is one line. */
	.gifts-panel {
		padding: var(--dc-space-xs) var(--dc-space-sm);
		background: var(--dc-surface-raised);
		border: 1px solid var(--dc-text-strong);
		border-radius: var(--dc-card-radius);
		color: var(--dc-text-body);
	}
	summary {
		cursor: pointer;
		min-height: 44px;
		display: flex;
		align-items: center;
	}
	ul {
		list-style: none;
		padding: 0;
		max-height: 50vh;
		overflow-y: auto;
	}
	li {
		margin-bottom: var(--dc-space-sm);
		overflow-wrap: anywhere;
	}
	form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--dc-space-xs);
	}
	select {
		min-height: 44px;
	}
	@media (forced-colors: active) {
		.gifts-panel {
			background: Canvas;
		}
	}
</style>
