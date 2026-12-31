<script>
	// The characters at the table, drawn from the table's rule set: DATA it gives (labels, lists, the forms of its actions), never
	// markup. The hub decides what each seat is sent and what it may do; this only offers what the seat may try. Each form is a
	// SheetForm, which sends exactly what the declaration says (docs/rulesets.md, "Forms").
	// At a table opened in the browser its people write the characters too: a player their own, the host anyone's.
	import { tick } from 'svelte';
	import { Button } from '@dimm-city/ui';
	import { Menu } from '@dimm-city/ui/game';
	import { randomId } from '../id.js';
	import { apiTable, copySessionUrl, hideSheet, isHost, players, putCharacter, removeCharacter, ruleSet, showSheet, targets } from './PortalStore.js';
	import { toast } from './toast.js';
	import { ask } from './confirm.js';
	import { optionsOf, valueAt } from './participationView.js';
	import CharacterSheet from './CharacterSheet.svelte';
	import SheetForm from './SheetForm.svelte';
	import { click } from './attach.js';
	import { danger } from './DangerMark.svelte';
	import WhilePlaying from './WhilePlaying.svelte';

	const view = $derived($ruleSet?.views?.participation);

	/** What is being written: `new`, the id of the character being renamed, or nothing. */
	let writing = $state('');
	/** @type {HTMLElement | undefined} */
	let root = $state();

	/** Show or hide this seat's own sheet to the table. @param {string} id @param {boolean} on */
	async function show(id, on = true) {
		const result = await (on ? showSheet(id) : hideSheet(id));
		if (!result.ok) return void toast.push(result.error ?? '', { classes: ['warning'] });
	}

	/** @param {any} item @param {string} field */
	const textAt = (item, field) => {
		const v = valueAt(item, field);
		return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
	};
	/** A character's name, as every seat sees it. @param {any} target */
	const nameOf = (target) => textAt(target.basics, view?.basics?.[0]?.field ?? '') || target.id;

	/** At a table opened in the browser a character is its player's and the host's to change; elsewhere the site's. */
	const mayWrite = (/** @type {any} */ target) => !$apiTable && ($isHost || target.mine === true);
	const texts = $derived((view?.basics ?? []).map((/** @type {any} */ b, /** @type {number} */ i) => ({ name: `basics.${b.field}`, label: b.label, kind: 'text', max: 60, required: i === 0 })));
	/** A new character: who plays it, asked of the host, its name and what its values start at. */
	const blank = $derived({
		label: 'New character',
		inputs: [
			...($isHost ? [{ name: 'seat', label: 'Played by', kind: 'choice', options: $players.map((p) => ({ value: p.id, label: p.name })) }] : []),
			...texts,
			...(view?.values ?? []).map((/** @type {any} */ v) => ({ name: `values.${v.field}`, label: v.label, kind: 'whole', ...(v.min === undefined ? {} : { min: v.min }), ...(v.max === undefined ? {} : { max: v.max }) }))
		],
		actions: [{ action: 'put', label: 'Add character' }]
	});
	/** @param {string} what */
	const focus = (what) => tick().then(() => /** @type {HTMLElement | null | undefined} */ (root?.querySelector(what))?.focus());
	/** Open the form, on a new character or a name. @param {string} id */
	function write(id) {
		writing = id;
		focus('[data-writing] :is(input, select)');
	}
	/** @param {string} back - where the keyboard goes */
	function close(back) {
		writing = '';
		focus(back);
	}
	/** Send what was written of a character, a new one or one that is there. @param {{ input: Record<string, any> }} command */
	async function save({ input }) {
		const id = writing === 'new' ? randomId() : writing;
		const result = await putCharacter(id, { basics: {}, .../** @type {any} */ (input) });
		if (result.ok) {
			close(`[data-target="${CSS.escape(id)}"] [data-name]`);
			// All of its sheet, not where the form was
			tick().then(() => root?.querySelector(`[data-target="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' }));
		}
		return result;
	}
	/** What the menu beside a character's name offers this seat. @param {any} target */
	const menuOf = (target) => [
		...(target.mine
			? target.shownToTable
				? [{ label: 'Show the sheet again', onselect: () => show(target.id) }, { label: 'Hide the sheet', onselect: () => show(target.id, false) }]
				: [{ label: 'Show the sheet to the table', onselect: () => show(target.id) }]
			: []),
		...(mayWrite(target) ? [{ label: 'Rename', onselect: () => write(target.id) }, { label: 'Remove character', icon: danger, onselect: () => takeAway(target) }] : [])
	];
	/** @param {any} target */
	async function takeAway(target) {
		if (!(await ask({ title: `Remove ${nameOf(target)}?`, message: 'The character and its sheet are deleted. This can’t be undone.', yes: 'Remove' }))) return;
		const question = document.querySelector('dialog[open]');
		if (question) await new Promise((done) => question.addEventListener('close', done, { once: true }));
		const result = await removeCharacter(target.id);
		if (!result.ok) return void toast.push(result.error ?? '', { classes: ['warning'] });
		root?.closest('section')?.focus();
	}
</script>

{#snippet head(/** @type {any} */ target)}
	<div class="name">
		<div>
			{#if $isHost}<small>Played by {$players.find((p) => p.id === target.seat)?.name ?? 'a player who left'}</small>{/if}
			<strong data-name tabindex="-1" data-dc-focus>{nameOf(target)}</strong>
		</div>
		{#if menuOf(target).length}<WhilePlaying><Menu label={nameOf(target)} items={menuOf(target)} /></WhilePlaying>{/if}
	</div>
	{#each (view.basics ?? []).slice(1) as field (field.field)}
		{#if textAt(target.basics, field.field)}<small>{field.label}: {textAt(target.basics, field.field)}</small>{/if}
	{/each}
	{#if writing === target.id}
		<div data-writing>
			<SheetForm
				form={{ label: 'Rename', inputs: texts, actions: [{ action: 'put', label: 'Save' }] }}
				start={Object.fromEntries((view.basics ?? []).map((/** @type {any} */ b) => [`basics.${b.field}`, textAt(target.basics, b.field)]))}
				send={save}
				cancel={() => close(`[data-target="${CSS.escape(target.id)}"] [data-name]`)}
			/>
		</div>
	{/if}
{/snippet}

<div class="characters" bind:this={root}>
	{#if view && $targets.length}
		<ul>
			{#each $targets as target (target.id)}
				<li data-target={target.id}>
					{#if target.values}
						<CharacterSheet {target} name={nameOf(target)} writes={mayWrite(target)}>{#snippet children()}{@render head(target)}{/snippet}</CharacterSheet>
					{:else}
						<!-- Another seat's character whose sheet this seat is not sent: said, not left as a bare name -->
						{@render head(target)}
						<small>This sheet is not shown to you.</small>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if view && !$apiTable}
		{#if writing === 'new'}
			<div class="new" data-writing>
				<h3>New character</h3>
				<SheetForm form={blank} options={Object.fromEntries(blank.inputs.map((i) => [i.name, optionsOf(i, {})]))} send={save} main cancel={() => close('[data-add]')} />
			</div>
		{:else if $isHost && !$players.length}
			<p class="empty">Each character is played by one of your players, and nobody has joined yet.</p>
			<div><Button variant="outline" {...click(copySessionUrl)}>Invite players</Button></div>
		{:else if !writing}
			{#if !$targets.some((t) => $isHost || t.mine)}<p class="empty">{$isHost ? 'No characters yet. Your players can add their own, or you add one for them.' : 'You have no character here yet.'}</p>{/if}
			<WhilePlaying><div><Button variant="outline" data-add="" {...click(() => write('new'))}>Add a character</Button></div></WhilePlaying>
		{/if}
	{/if}
</div>

<style>
	.characters,
	.new,
	ul,
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	ul {
		list-style: none;
		padding: 0;
		gap: var(--dc-space-lg);
	}
	li {
		gap: var(--dc-space-xs);
		overflow-wrap: anywhere;
	}
	.name {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--dc-space-md);
	}
	.name small {
		display: block;
		color: var(--dc-text-muted);
		font: var(--dcg-type-mono-small);
		letter-spacing: var(--dcg-tracking-mono);
		text-transform: uppercase;
	}
	/* The name as the library sets one that somebody typed */
	.name strong {
		position: relative;
		justify-self: start;
		color: var(--dc-text-strong);
		font: 700 var(--dc-size-4) / 1.2 var(--dc-font-label);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	/* The first name stands as high in the panel as any other first line: the menu beside it is taller */
	li:first-child .name {
		margin-block-start: calc(-1 * var(--dc-space-sm));
	}
	.empty {
		margin: 0;
		color: var(--dc-text-muted);
	}
</style>
