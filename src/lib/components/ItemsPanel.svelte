<script>
	import { Field } from '@dimm-city/ui';
	import { deleteItem, hideItem, isHost, items, putItem, players, ruleSet, showItem } from './PortalStore.js';
	import Picture from './Picture.svelte';
	import PortalGive from './PortalGive.svelte';
	import { itemParts } from './participationView.js';
	import { toast } from './toast.js';

	let title = $state('');
	let text = $state('');
	/** The seat each item's "Show to a seat" picks, by item id. @type {Record<string, string>} */
	let picked = $state({});

	/** Show a refusal; the panel changes only when the hub's answer arrives. @param {Promise<{ ok: boolean, error?: string }>} change */
	async function done(change) {
		const result = await change;
		if (!result.ok) toast.push(result.error ?? '', { classes: ['warning'] });
		return result.ok;
	}

	/** @param {SubmitEvent} event */
	async function add(event) {
		event.preventDefault();
		if (!title.trim() || !(await done(putItem({ id: crypto.randomUUID(), type: 'note', data: { title: title.trim(), text } })))) return;
		title = '';
		text = '';
	}

	// An item's data is the site's or the host's: it is drawn as text, never as markup, through its type's view when the rule set
	// gives one (labels and fields by path, a picture by file id, a safe link) and as a plain entry when it does not.
	/** @param {any} item */
	const partsOf = (item) => itemParts($ruleSet?.views?.items?.[item.type], item);
	/** @param {any} item */
	const sharedWith = (item) =>
		item.audience === 'everyone'
			? 'everyone'
			: Array.isArray(item.audience)
				? item.audience.map((/** @type {string} */ id) => $players.find((p) => p.id === id)?.name ?? 'a seat').join(', ')
				: 'only you';
</script>

{#if $isHost || $items.length}
	<details class="items-panel">
		<summary>{$isHost ? 'Items' : 'Shown to you'}</summary>
		<ul>
			{#each $items as item (item.id)}
				{@const parts = partsOf(item)}
				<li data-item={item.id}>
					<strong>{parts.title}</strong>
					{#if $isHost}<small>Shown to {sharedWith(item)}</small>{/if}
					{#if parts.picture}<Picture id={parts.picture.file} alt={parts.picture.alt} />{/if}
					{#if parts.fields.length}
						<dl class="fields">
							{#each parts.fields as f, i (i)}<div><dt>{f.label}</dt><dd>{f.value}</dd></div>{/each}
						</dl>
					{/if}
					{#if parts.text}<p>{parts.text}</p>{/if}
					{#if parts.link}<a href={parts.link.href} target="_blank" rel="noopener noreferrer">{parts.link.label}</a>{/if}
					{#if $isHost}
						<div class="actions">
							{#if $ruleSet?.views?.items?.[item.type]?.give}
								<PortalGive id={item.id} title={parts.title} />
							{:else}
								<button type="button" onclick={() => done(showItem(item.id, 'everyone'))}>Show to everyone</button>
								<select aria-label="Seat for {parts.title}" bind:value={picked[item.id]}>
									<option value="">Choose a seat</option>
									{#each $players as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
								</select>
								<button type="button" disabled={!picked[item.id]} onclick={() => done(showItem(item.id, [picked[item.id]]))}>Show to a seat</button>
								<button type="button" onclick={() => done(hideItem(item.id))}>Hide</button>
								<button type="button" onclick={() => done(deleteItem(item.id))}>Delete</button>
							{/if}
						</div>
					{/if}
				</li>
			{:else}
				<li class="empty">Nothing yet.</li>
			{/each}
		</ul>
		{#if $isHost}
			<form onsubmit={add}>
				<Field label="Item title" id="item-title" autocomplete="off" maxlength={100} bind:value={title} />
				<Field label="Item text" id="item-text" autocomplete="off" maxlength={2000} bind:value={text} />
				<button type="submit">Add item</button>
			</form>
		{/if}
	</details>
{/if}

<style>
	/* In the column over the lower left of the canvas (Portal.svelte); closed it is one line. */
	.items-panel {
		padding: var(--dc-space-xs) var(--dc-space-sm);
		background: var(--dc-surface-raised);
		border: 1px solid var(--dc-text-strong);
		border-radius: var(--dc-card-radius);
		color: var(--dc-text-body);
	}
	summary {
		cursor: pointer;
	}
	ul {
		list-style: none;
		padding: 0;
	}
	li {
		margin-bottom: var(--dc-space-sm);
		overflow-wrap: anywhere;
	}
	p {
		white-space: pre-wrap;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-xs);
	}
	.empty {
		color: var(--dc-text-muted);
	}
	@media (forced-colors: active) {
		.items-panel {
			background: Canvas;
		}
	}
	.fields {
		margin: 0;
	}
	.fields div {
		display: flex;
		gap: 0.5rem;
	}
	.fields dt {
		opacity: 0.75;
	}
	.fields dd {
		margin: 0;
	}
</style>
