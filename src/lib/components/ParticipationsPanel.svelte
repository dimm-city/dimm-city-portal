<script>
	// The characters at the table, drawn from the table's rule set: DATA it gives (labels, lists, the forms of its actions), never
	// markup. The hub decides what each seat is sent and what it may do; this only offers what the seat may try. Each form is a
	// SheetForm, which sends exactly what the declaration says (docs/rulesets.md, "Forms").
	// At a table opened in the browser its people write the characters too: a player their own, the host anyone's.
	import { tick } from 'svelte';
	import { Button, Field } from '@dimm-city/ui';
	import { Fold, IconButton, Menu, Notice } from '@dimm-city/ui/game';
	import { randomId } from '../id.js';
	import { apiTable, copySessionUrl, correctValues, gifts, hideSheet, isHost, players, putCharacter, removeCharacter, ruleSet, showSheet, takeAction, targets } from './PortalStore.js';
	import { toast } from './toast.js';
	import { ask } from './confirm.js';
	import { changeInWords, entriesAt, fileIdOf, optionsOf, refOf, removalOf, sheetHref, valueAt } from './participationView.js';
	import Picture from './Picture.svelte';
	import SheetForm from './SheetForm.svelte';
	import SpriteIcon from './SpriteIcon.svelte';
	import { timeOf } from './time.js';
	import { click } from './attach.js';

	const view = $derived($ruleSet?.views?.participation);
	const valueLabels = $derived(Object.fromEntries((view?.values ?? []).map((/** @type {any} */ v) => [v.field, v.label])));

	let busy = $state('');
	/** What the last command changed, said under the name of its character. */
	let notice = $state({ target: '', text: '', undo: /** @type {(() => void) | null} */ (null) });
	/** What is being written: `new`, the id of the character being renamed, or nothing. */
	let writing = $state('');
	/** @type {HTMLElement | undefined} */
	let root = $state();
	/** Which form each character shows, by its label. @type {Record<string, string>} */
	let picked = $state({});
	/** An entry's removal that was refused, said in its list: `<target>|<path>` and the words. */
	let removal = $state({ at: '', error: '' });
	/** Where the keyboard goes once a removed entry has left its list. @type {{ target: string, path: string, index: number, count: number } | null} */
	let focusAfter = $state(null);
	// The status line is about the last command: when the hub's `targetChanged` arrives (it replaces the target in `targets`), it is no longer current.
	$effect(() => {
		void $targets;
		notice = { target: '', text: '', undo: null };
	});
	// A removed entry's button is gone: the keyboard goes to the entry that took its place, else the one before, else the character.
	$effect(() => {
		const after = focusAfter;
		const target = $targets.find((t) => t.id === after?.target);
		if (!after || !target) return;
		if (entriesAt(target.sheet?.data, after.path).length >= after.count) return;
		focusAfter = null;
		const li = document.querySelector(`[data-target="${CSS.escape(after.target)}"]`);
		const buttons = [...(li?.querySelectorAll(`[data-list="${CSS.escape(after.path)}"] [data-remove]`) ?? [])];
		/** @type {HTMLElement | null | undefined} */ (buttons[Math.min(after.index, buttons.length - 1)] ?? li?.querySelector('[data-name]'))?.focus();
	});

	/** Show or hide this seat's own sheet to the table. @param {string} id @param {boolean} on */
	async function show(id, on = true) {
		const result = await (on ? showSheet(id) : hideSheet(id));
		if (!result.ok) return void toast.push(result.error ?? '', { classes: ['warning'] });
	}

	/** @param {unknown} v */
	const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
	/** @param {any} item @param {string} field */
	const textAt = (item, field) => text(valueAt(item, field));
	/** A character's name, as every seat sees it. @param {any} target */
	const nameOf = (target) => textAt(target.basics, view?.basics?.[0]?.field ?? '') || target.id;
	/** Whether the seat may try an action: the rule set says who (`owner`, `host`). @param {string} action @param {any} target */
	const may = (action, target) => {
		const who = $ruleSet?.who?.[action] ?? [];
		return (who.includes('owner') && target.mine === true) || (who.includes('host') && $isHost);
	};
	/** The link to the site's own page for the character: only a web address or a path of the site (`sheetHref`). @param {any} target */
	const sheetLink = (target) => (view?.link && target.sheet ? sheetHref(valueAt(target.sheet.data, view.link.field)) : '');
	/**
	 * A cost the sheet carries, in words: a number or a range for each value, or "no set cost" for none. A range the seat is asked
	 * for is said once, by its field, and left out here.
	 * @param {any} cost @param {boolean} asked
	 */
	const costText = (cost, asked) => {
		if (cost === null) return 'no set cost';
		if (typeof cost !== 'object' || Array.isArray(cost)) return '';
		return Object.entries(cost)
			.filter(([, c]) => !(asked && c && typeof c === 'object'))
			.map(([name, c]) => `${valueLabels[name] ?? name} ${typeof c === 'number' ? c : c && typeof c === 'object' ? `${/** @type {any} */ (c).min} to ${/** @type {any} */ (c).max}` : ''}`)
			.join(', ');
	};
	/**
	 * A card's action as a form: Use, with a whole number for each value its cost leaves to the seat (a `{ min, max }` range).
	 * @param {any} list @param {any} entry @param {any} a
	 */
	const useForm = (list, entry, a) => {
		const cost = a[list.actions.cost];
		const ranged = cost && typeof cost === 'object' && !Array.isArray(cost) ? Object.entries(cost).filter(([, c]) => c && typeof c === 'object') : [];
		return {
			label: textAt(a, list.actions.label),
			ref: refOf(list, entry, a),
			inputs: ranged.map(([name, c]) => ({ name, label: valueLabels[name] ?? name, kind: 'whole', min: /** @type {any} */ (c).min, max: /** @type {any} */ (c).max })),
			actions: [{ action: list.actions.use, label: 'Use', name: `Use ${textAt(a, list.actions.label)}` }]
		};
	};
	/** Whether a form has something to choose from: a sheet with no cards has none to use at another cost, and only a site prepares gifts. @param {any} form @param {any} target */
	const offers = (form, target) =>
		(form.inputs ?? []).every((/** @type {any} */ i) => (i.kind === 'entry' ? optionsOf(i, { sheet: target.sheet, lists: view.lists }).length : i.from !== 'gifts' || $apiTable));
	/** The forms a seat may use on a character: the rule set's, each with the actions the seat may take, and the Portal's own correction. @param {any} target */
	const formsOf = (target) => [
		...(view?.forms ?? [])
			.map((/** @type {any} */ f) => ({ ...f, actions: f.actions.filter((/** @type {any} */ a) => may(a.action, target)) }))
			.filter((/** @type {any} */ f) => f.actions.length && offers(f, target)),
		...(mayCorrect(target) && view?.values?.length ? [correction(target)] : [])
	];

	/** At a table opened in the browser a character is its player's and the host's to change; elsewhere the site's. */
	const mayWrite = (/** @type {any} */ target) => !$apiTable && ($isHost || target.mine === true);
	/** Its values are its owner's to set by hand; there, the host's too. */
	const mayCorrect = (/** @type {any} */ target) => target.mine === true || mayWrite(target);
	const texts = $derived((view?.basics ?? []).map((/** @type {any} */ b) => ({ name: `basics.${b.field}`, label: b.label, kind: 'text', max: 60 })));
	/** A new character: who plays it, asked of the host, its name and what its values start at. */
	const blank = $derived({
		label: 'New character',
		inputs: [
			...($isHost ? [{ name: 'seat', label: 'Played by', kind: 'choice', options: $players.map((p) => ({ value: p.id, label: p.name })) }] : []),
			...texts,
			...(view?.values ?? []).map((/** @type {any} */ v) => ({ name: `values.${v.field}`, label: v.label, kind: 'whole' }))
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
		if (result.ok) close(`[data-target="${CSS.escape(id)}"] [data-name]`);
		return result;
	}
	/** What the menu beside a character's name offers this seat. @param {any} target */
	const menuOf = (target) => [
		...(target.mine
			? target.shownToTable
				? [{ label: 'Show the sheet again', onselect: () => show(target.id) }, { label: 'Hide the sheet', onselect: () => show(target.id, false) }]
				: [{ label: 'Show the sheet to the table', onselect: () => show(target.id) }]
			: []),
		...(mayWrite(target) ? [{ label: 'Rename', onselect: () => write(target.id) }, { label: 'Remove character', onselect: () => takeAway(target) }] : [])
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
	/** The owner's Correct a value (the Portal's own `values.correct`). @param {any} target */
	const correction = (target) => ({
		label: 'Correct a value',
		inputs: view.values.map((/** @type {any} */ v) => ({ name: v.field, label: `${v.label}, now ${target.values[v.field] ?? 0}`, kind: 'whole' })),
		actions: [{ action: 'correct', label: 'Correct' }],
		correct: true
	});
	/** The options of a form's choices and entries, from the character's sheet and the sitting's prepared gifts. @param {any} form @param {any} target */
	const optionsFor = (form, target) => Object.fromEntries((form.inputs ?? []).map((/** @type {any} */ i) => [i.name, optionsOf(i, { sheet: target.sheet, gifts: $gifts, lists: view.lists })]));

	/**
	 * Send a form's command for a character, the rule set's action or a correction of the owner's values, and say what it changed.
	 * @param {any} target @param {{ correct?: boolean, ref?: Record<string, unknown> }} form
	 * @returns {(command: { action: string, input: Record<string, any>, ref?: Record<string, unknown> }) => Promise<{ ok: boolean, error?: string, values?: Record<string, number> }>}
	 */
	const sender = (target, form) => async (command) => {
		notice = { target: '', text: '', undo: null };
		const { id, rev, values } = target; // as it is now: by the answer the store has the change
		if (form.correct && !Object.keys(command.input).length) return { ok: false, error: 'Enter the value to set.' };
		const ref = command.ref ?? form.ref;
		const result = form.correct ? await correctValues(id, rev, command.input) : await takeAction(id, command.action, { ...(ref ? { ref } : {}), input: command.input });
		if (result.ok) {
			const now = result.values ?? values;
			// What it changed can be put back, by whoever may set the values
			const was = Object.fromEntries(Object.entries(values).filter(([k, v]) => now[k] !== v));
			const undo = mayCorrect(target) && Object.keys(was).length ? () => putBack(target, result.rev ?? rev, was) : null;
			notice = { target: id, text: changeInWords(view.values, values, now), undo };
		}
		return result;
	};
	/** @param {any} target @param {number} rev @param {Record<string, number>} was */
	async function putBack(target, rev, was) {
		const result = await correctValues(target.id, rev, was);
		if (!result.ok) return void toast.push(result.error ?? '', { classes: ['warning'] });
		notice = { target: target.id, text: 'Undone.', undo: null };
		focus(`[data-target="${CSS.escape(target.id)}"] [data-name]`);
	}

	/**
	 * Remove an entry from a character's sheet, after the confirm: the list's `remove` says what is sent.
	 * @param {any} target @param {any} list @param {any} entry @param {number} index
	 */
	async function remove(target, list, entry, index) {
		const sent = removalOf(list.remove, entry);
		if (!sent || busy) return;
		const name = textAt(entry, list.label);
		if (!(await ask({ title: `Remove ${name}?`, message: `It is taken off ${nameOf(target)}\u2019s sheet.`, yes: 'Remove' }))) return;
		// The question's dialog fades out and then gives the focus back to the Remove pressed: the keyboard is moved after that
		const question = document.querySelector('dialog[open]');
		const closed = question ? new Promise((done) => question.addEventListener('close', done, { once: true })) : null;
		const at = `${target.id}|${list.path}`;
		busy = `${at}|${index}`;
		removal = { at: '', error: '' };
		const count = entriesAt(target.sheet?.data, list.path).length;
		const result = await takeAction(target.id, sent.action, { input: sent.input });
		busy = '';
		if (!result.ok) return void (removal = { at, error: result.error ?? '' });
		await closed;
		focusAfter = { target: target.id, path: list.path, index, count };
	}
</script>

<div class="characters" bind:this={root}>
	{#if view && $targets.length}
		<ul>
			{#each $targets as target (target.id)}
				{@const reads = !!target.values}
				<li data-target={target.id}>
					<!-- The character's name and values stay in view while its sheet scrolls under them -->
					<div class="sheet-head">
						<div class="name">
							<div>
								{#if $isHost}<small>Played by {$players.find((p) => p.id === target.seat)?.name ?? 'a player who left'}</small>{/if}
								<strong data-name tabindex="-1">{nameOf(target)}</strong>
							</div>
							{#if menuOf(target).length}<Menu label={nameOf(target)} items={menuOf(target)} />{/if}
						</div>
						{#each (view.basics ?? []).slice(1) as field (field.field)}
							{#if textAt(target.basics, field.field)}<small>{field.label}: {textAt(target.basics, field.field)}</small>{/if}
						{/each}
						{#if reads}
							<dl aria-label="Values of {nameOf(target)}">
								{#each view.values as v (v.field)}
									<div><dt>{v.label}</dt><dd data-value={v.field}>{target.values[v.field] ?? 0}</dd></div>
								{/each}
							</dl>
							<!-- Another seat's character whose sheet this seat is not sent: said, not left as a bare name -->
						{:else}<small>Its sheet is not shown to you.</small>{/if}
						{#if target.shownToTable}<small role="status">Shown to the table as it was at {timeOf(target.shownToTable)}.</small>{/if}
						{#if notice.target === target.id}
							<div class="done">
								<Notice tone="success" role="status">{notice.text}</Notice>
								{#if notice.undo}<Button variant="outline" aria-label="Undo: {notice.text}" {...click(notice.undo)}>Undo</Button>{/if}
							</div>
						{/if}
					</div>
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
					{#if reads}
						{#if target.shown}<small>Shown by {target.shown.by} at {timeOf(target.shown.at)}.</small>{/if}
						{#if sheetLink(target)}<a class="link" href={sheetLink(target)} target="_blank" rel="noopener noreferrer">{view.link.label}</a>{/if}

						{#each view.lists ?? [] as list (list.path)}
							{@const entries = entriesAt(target.sheet?.data, list.path)}
							{#if entries.length}
								<div data-list={list.path}>
									<Fold title="{list.title} ({entries.length})">
										{#if removal.at === `${target.id}|${list.path}` && removal.error}<Notice tone="warning" role="alert">{removal.error}</Notice>{/if}
										<ul class="entries">
											{#each entries as entry, i (i)}
												{@const uses = list.actions ? entriesAt(entry, list.actions.path) : []}
												<!-- An ability that is one action is one line: its name, its cost, Use -->
												{@const single = uses.length === 1 && textAt(uses[0], list.actions.label) === textAt(entry, list.label)}
												<li>
													{#if list.picture && fileIdOf(valueAt(entry, list.picture.field))}<Picture id={fileIdOf(valueAt(entry, list.picture.field))} alt={list.picture.alt ? textAt(entry, list.picture.alt) : ''} />{/if}
													{#snippet actions()}
														{#each uses as a, j (j)}
															{@const cost = costText(a[list.actions.cost], may(list.actions.use, target))}
															<div class="action" data-action={textAt(a, list.actions.key)}>
																{#if !single}<span>{textAt(a, list.actions.label)}</span>{/if}
																{#if cost}<small>{cost}</small>{/if}
																{#if may(list.actions.use, target)}
																	{@const form = useForm(list, entry, a)}
																	<SheetForm {form} send={sender(target, form)} />
																{/if}
															</div>
														{/each}
													{/snippet}
													<div class="entry-head">
														<strong>{textAt(entry, list.label)}</strong>
														{#if single}{@render actions()}{/if}
														{#if list.remove && may(list.remove.action, target) && removalOf(list.remove, entry)}
															<IconButton data-remove="" label="Remove {textAt(entry, list.label)}" {...click(() => remove(target, list, entry, i))}><SpriteIcon name="trash3" /></IconButton>
														{/if}
													</div>
													{#if !single}{@render actions()}{/if}
												</li>
											{/each}
										</ul>
									</Fold>
								</div>
							{/if}
						{/each}

						{@const forms = formsOf(target)}
						{#if forms.length}
							{@const form = forms.find((/** @type {any} */ f) => f.label === picked[target.id]) ?? forms[0]}
							<Fold title="Actions">
								<div class="forms">
									{#if forms.length > 1}
										<Field label="Action" control="select" value={form.label} onchange={(v) => (picked[target.id] = v)}>
											{#each forms as f (f.label)}<option value={f.label}>{f.label}</option>{/each}
										</Field>
									{/if}
									{#key `${target.id}|${form.label}`}
										<SheetForm {form} options={optionsFor(form, target)} gifts={$gifts} send={sender(target, form)} main />
									{/key}
								</div>
							</Fold>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	{#if view && !$apiTable}
		{#if writing === 'new'}
			<div class="new" data-writing>
				<h3>New character</h3>
				<SheetForm form={blank} options={optionsFor(blank, {})} send={save} main cancel={() => close('[data-add]')} />
			</div>
		{:else if $isHost && !$players.length}
			<p class="empty">Each character is played by one of your players, and nobody has joined yet.</p>
			<div><Button variant="outline" {...click(copySessionUrl)}>Invite players</Button></div>
		{:else if !writing}
			{#if !$targets.some((t) => $isHost || t.mine)}<p class="empty">{$isHost ? 'No characters yet. Your players can add their own, or you add one for them.' : 'You have no character here yet.'}</p>{/if}
			<div><Button variant="outline" data-add="" {...click(() => write('new'))}>Add a character</Button></div>
		{/if}
	{/if}
</div>

<style>
	.characters {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	.name {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--dc-space-md);
	}
	/* What was done, and Undo beside it */
	.done {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--dc-space-sm);
		margin-block-start: var(--dc-space-xs);
	}
	.new {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	.empty {
		margin: 0;
		color: var(--dc-text-muted);
	}
	ul {
		list-style: none;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	li {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
		overflow-wrap: anywhere;
	}
	/* The first name stands as high in the panel as any other first line: the menu beside it is taller */
	li:first-child > .sheet-head {
		margin-block-start: calc(-1 * var(--dc-space-sm));
	}
	.sheet-head {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
		padding-block: var(--dc-space-xs);
		/* The panel's own surface, so what scrolls under it does not show through */
		background: var(--portal-panel);
	}
	/* In view as the sheet scrolls, where the panel is high enough to show more than this. In em: large text needs more. */
	@media (min-height: 34em) {
		.sheet-head {
			position: sticky;
			/* The panel's edge, over its own inset */
			top: calc(-1px - var(--dc-space-md));
			z-index: 1;
		}
	}
	@media (forced-colors: active) {
		.sheet-head {
			background: Canvas;
		}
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
		color: var(--dc-text-strong);
		font: 700 var(--dc-size-4) / 1.2 var(--dc-font-label);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	/* Each value in a cell with its label, so that no two are read together; a line between one cell and the next */
	dl {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(4.5rem, 1fr));
		gap: 1px;
		border: var(--dc-hairline-width) solid var(--dcg-line);
		background: var(--dcg-line);
	}
	dl div {
		display: grid;
		justify-items: center;
		gap: 2px;
		padding: var(--dc-space-sm) var(--dc-space-xs);
		background: var(--portal-panel-head);
		text-align: center;
	}
	dt {
		color: var(--dc-text-muted);
		font: var(--dcg-type-mono-small);
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}
	dd {
		margin: 0;
		color: var(--dc-text-strong);
		font: 700 var(--dc-size-5) / 1 var(--dc-font-label);
	}
	/* An entry's name with its Remove at the end of the line, each of its actions with its cost and Use at the end of its own */
	.entry-head,
	.action {
		display: flex;
		align-items: center;
		gap: var(--dc-space-xs) var(--dc-space-md);
	}
	.entry-head > strong,
	.action > span {
		flex: 1;
	}
	/* The glyph ends where the lines and the fields do, not the room around it */
	.entry-head > :global([data-remove]) {
		margin-inline: -0.75rem;
	}
	/* What Use asks for has the lines under it */
	.entry-head:has(:global(input)) {
		flex-wrap: wrap;
	}
	.action:has(:global(input)) {
		display: grid;
		flex: 1 0 100%;
	}
	.forms {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	.link {
		justify-self: start;
	}
</style>
