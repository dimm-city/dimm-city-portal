<script>
	import { Button, Field } from '@dimm-city/ui';
	import { randomId } from '../id.js';
	import { Fold } from '@dimm-city/ui/game';
	import { deleteItem, hideItem, isHost, items, putItem, players, ruleSet, showItem } from './PortalStore.js';
	import Picture from './Picture.svelte';
	import { itemParts } from './participationView.js';
	import { toast } from './toast.js';
	import { click } from './attach.js';
	import { ask } from './confirm.js';
	import { tick } from 'svelte';

	/** `open`: the panel's fold. `onshown`: the host has just shown this player something. @type {{ open?: boolean, onshown?: () => void }} */
	let { open = $bindable(false), onshown } = $props();

	let title = $state('');
	let text = $state('');
	// An item needs a title: an empty one is told at the field
	let titleError = $state('');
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
		if (!title.trim()) {
			titleError = 'Enter a title for the item.';
			tick().then(() => document.getElementById('item-title')?.focus());
			return;
		}
		if (!(await done(putItem({ id: randomId(), type: 'note', data: { title: title.trim(), text } })))) return;
		title = '';
		text = '';
	}

	// An item's data is the site's or the host's: it is drawn as text, never as markup, through its type's view when the rule set
	// gives one (labels and fields by path, a picture by file id, a safe link) and as a plain entry when it does not.
	/** @param {any} item */
	const partsOf = (item) => itemParts($ruleSet?.views?.items?.[item.type], item);
	// A player is told when the host shows them an item or takes one back, and the fold opens on a new one. What is there when
	// the panel is drawn (a reload, a rejoin) is not news.
	/** @type {Map<string, string> | null} */
	let seen = null;
	$effect(() => {
		const now = new Map($items.map((item) => [item.id, partsOf(item).title]));
		const before = seen;
		seen = now;
		if (!before || $isHost) return;
		const added = [...now].filter(([id]) => !before.has(id));
		for (const [, title] of added) toast.push(`${title} was shown to you: it is under Shown to you.`, {});
		for (const [id, title] of before) if (!now.has(id)) toast.push(`${title} is no longer shown to you.`, {});
		if (!added.length) return;
		open = true;
		onshown?.();
	});
	/** Deleting cannot be undone: ask first. @param {any} item @param {string} itemTitle */
	const remove = (item, itemTitle) =>
		ask(`Delete ${itemTitle}? It cannot be undone, and no one it was shown to keeps it.`, 'Delete', 'Cancel').then(
			(yes) => yes && done(deleteItem(item.id))
		);
	/** @param {any} item */
	const sharedWith = (item) =>
		item.audience === 'everyone'
			? 'everyone'
			: Array.isArray(item.audience)
				? item.audience.map((/** @type {string} */ id) => $players.find((p) => p.id === id)?.name ?? 'a seat').join(', ')
				: 'only you';
</script>

{#if $isHost || $items.length}
	<Fold title="{$isHost ? 'Items' : 'Shown to you'} ({$items.length})" bind:open data-panel="">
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
							<Button variant="outline" {...click(() => done(showItem(item.id, 'everyone')))}>Show to everyone</Button>
							<Field label="Seat for {parts.title}" value={picked[item.id] ?? ''} onchange={(v) => (picked[item.id] = v)} control="select">
								<option value="">Choose a seat</option>
								{#each $players as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
							</Field>
							<Button variant="outline" disabled={!picked[item.id]} {...click(() => done(showItem(item.id, [picked[item.id]])))}>Show to a seat</Button>
							<Button variant="outline" {...click(() => done(hideItem(item.id)))}>Hide</Button>
							<Button variant="outline" {...click(() => remove(item, parts.title))}>Delete</Button>
						</div>
					{/if}
				</li>
			{:else}
				<li class="empty">Nothing yet.</li>
			{/each}
		</ul>
		{#if $isHost}
			<form novalidate onsubmit={add}>
				<Field
					label="Item title"
					id="item-title"
					autocomplete="off"
					maxlength={100}
					required
					bind:value={title}
					error={titleError}
					oninput={() => (titleError = '')}
				/>
				<Field label="Item text" id="item-text" control="textarea" rows={4} maxlength={2000} bind:value={text} />
				<Button type="submit" variant="secondary">Add item</Button>
			</form>
		{/if}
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
	p {
		white-space: pre-wrap;
	}
	/* One control a line, as the Gifts panel's: the seat select has the panel's width, so the seat's name can be read */
	.actions {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
	}
	.empty {
		color: var(--dc-text-muted);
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
