<script>
	// The sitting's prepared gifts, for the host alone: Give puts one on a present character's sheet. The hub checks the caller and
	// the character; the rule set decides how the gift goes on the sheet.
	import { Button } from '@dimm-city/ui';
	import { commandFence, giveGift, gifts, isHost, ruleSet, targets } from './PortalStore.js';
	import { valueAt } from './participationView.js';

	/** The character each gift's Give picks, by gift id. @type {Record<string, string>} */
	let picked = $state({});
	let busy = $state('');
	let notice = $state('');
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
		const target = picked[gift.id];
		const recipient = present.find((t) => t.id === target);
		if (busy || !recipient) return;
		notice = '';
		const { sitting, generation } = commandFence();
		// The operation id is kept until a definite answer, also across a reload, so a retry never gives twice.
		const key = JSON.stringify(['give', sitting, generation, gift.id, target]);
		let op;
		try {
			op = sessionStorage.getItem(key) ?? crypto.randomUUID();
			sessionStorage.setItem(key, op);
		} catch {
			notice = 'Allow session storage to give gifts and retry safely.';
			return;
		}
		busy = gift.id;
		try {
			const answer = await giveGift({ gift: gift.id, target, op });
			if (!answer) throw new Error('Offline');
			sessionStorage.removeItem(key);
			notice = answer.ok ? `${gift.name} given to ${nameOf(recipient)}.` : (answer.error ?? 'The Portal did not accept this gift.');
			if (answer.ok) picked[gift.id] = '';
		} catch {
			notice = 'Gift unconfirmed. Give it again in this tab: it will not be given twice.';
		} finally {
			busy = '';
		}
	}
</script>

{#if $isHost && $gifts.length}
	<details class="gifts-panel">
		<summary>Gifts</summary>
		{#if notice}<p role="status">{notice}</p>{/if}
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
