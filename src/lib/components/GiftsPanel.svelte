<script>
	// The sitting's prepared gifts, for the host alone: Give puts one on a present character's sheet. The hub checks the caller and
	// the character; the rule set decides how the gift goes on the sheet.
	import { Button, Field } from '@dimm-city/ui';
	import { Fold } from '@dimm-city/ui/game';
	import { giveGift, gifts, isHost, ruleSet, targets } from './PortalStore.js';
	import { nameOf as visibleName } from './participationView.js';
	import { toast } from './toast.js';

	/** The character each gift's Give picks, by gift id. @type {Record<string, string>} */
	let picked = $state({});
	let busy = $state('');
	const present = $derived($targets.filter((t) => t.state === 'present'));
	const view = $derived($ruleSet?.views?.participation);
	/** @param {any} t */
	const nameOf = (t) => visibleName(view, t.basics) || t.id;
	/** Who a gift was given to, as the hub says (`givenTo`): said at the gift. @param {{ givenTo?: string[] }} gift */
	const givenTo = (gift) =>
		(gift.givenTo ?? []).map((id) => {
			const t = $targets.find((x) => x.id === id);
			return t ? nameOf(t) : id;
		});

	/** @param {SubmitEvent} event @param {{ id: string, name: string }} gift */
	async function give(event, gift) {
		event.preventDefault();
		const recipient = present.find((t) => t.id === picked[gift.id]);
		if (busy || !recipient) return;
		busy = gift.id;
		const answer = await giveGift(gift.id, recipient.id);
		busy = '';
		if (!answer.ok) return toast.push(answer.error ?? '', { classes: ['warning'] });
		picked[gift.id] = '';
	}
</script>

{#if $isHost && $gifts.length}
	<Fold title="Gifts ({$gifts.length})" data-panel="">
		<ul>
			{#each $gifts as gift (gift.id)}
				<li data-gift={gift.id}>
					<form onsubmit={(event) => give(event, gift)}>
						<strong>{gift.name}</strong>
						<small role="status">{givenTo(gift).length ? `Given to ${givenTo(gift).join(', ')}.` : ''}</small>
						<Field label="Give {gift.name} to" control="select" disabled={busy === gift.id} value={picked[gift.id] ?? ''} onchange={(v) => (picked[gift.id] = v)}>
							<option value="">Choose a character</option>
							{#each present as t (t.id)}
								<option value={t.id}>{nameOf(t)}</option>
							{/each}
						</Field>
						<Button type="submit" variant="secondary" busy={busy === gift.id} disabled={!picked[gift.id]}>Give</Button>
					</form>
				</li>
			{/each}
		</ul>
	</Fold>
{/if}

<style>
	ul {
		list-style: none;
		padding: 0;
	}
	li {
		margin-bottom: var(--dc-space-sm);
		overflow-wrap: anywhere;
	}
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
	}
</style>
