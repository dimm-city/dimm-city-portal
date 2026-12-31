<script>
	// The sheet of a character this seat may read, to play from: its values, changed where they stand, its lists, open, with what can be
	// used, added and removed at each, and under them the rule set's other forms. What it says and sends is the rule set's (docs/rulesets.md).
	import { Button, Field } from '@dimm-city/ui';
	import { IconButton, Notice } from '@dimm-city/ui/game';
	import { apiTable, correctValues, gifts, isHost, ruleSet, takeAction, targets } from './PortalStore.js';
	import { toast } from './toast.js';
	import { ask } from './confirm.js';
	import { changeInWords, entriesAt, fileIdOf, optionsOf, refOf, removalOf, sheetHref, stepOf, valueAt } from './participationView.js';
	import Picture from './Picture.svelte';
	import SheetForm from './SheetForm.svelte';
	import SheetPart from './SheetPart.svelte';
	import SpriteIcon from './SpriteIcon.svelte';
	import ValueStrip from './ValueStrip.svelte';
	import WhilePlaying from './WhilePlaying.svelte';
	import { timeOf } from './time.js';
	import { click } from './attach.js';

	/** `name`: the character's; `writes`: this seat may write the character, at a table no site runs; `children` stand over the values. @type {{ target: any, name: string, writes: boolean, children: import('svelte').Snippet }} */
	let { target, name, writes, children } = $props();

	const view = $derived($ruleSet?.views?.participation ?? {});
	const valueLabels = $derived(Object.fromEntries((view.values ?? []).map((/** @type {any} */ v) => [v.field, v.label])));
	/** Its values are its owner's to set by hand; at a table no site runs, the host's too. */
	const corrects = $derived(target.mine === true || writes);

	/** What the last command changed. */
	let notice = $state({ text: '', undo: /** @type {(() => void) | null} */ (null) });
	/** Which of the other forms is shown, by its label. */
	let picked = $state('');
	/** An entry's removal that was refused, said in its list. */
	let refused = $state({ path: '', error: '' });
	let removing = false;
	/** Where the keyboard goes once a removed entry has left its list. @type {{ path: string, index: number, count: number } | null} */
	let focusAfter = $state(null);
	/** @type {HTMLElement | undefined} */
	let root = $state();
	// The status line is about the last command: once the sheet has changed again (the hub replaces the target in `targets`), it is no longer current
	$effect(() => {
		void $targets;
		notice = { text: '', undo: null };
	});
	// A removed entry's button is gone: the keyboard goes to the entry that took its place, else the one before, else the character
	$effect(() => {
		if (!focusAfter || entriesAt(target.sheet?.data, focusAfter.path).length >= focusAfter.count) return;
		const { path, index } = focusAfter;
		focusAfter = null;
		const buttons = [...(root?.querySelectorAll(`[data-list="${CSS.escape(path)}"] [data-remove]`) ?? [])];
		/** @type {HTMLElement | null | undefined} */ (buttons[Math.min(index, buttons.length - 1)] ?? named())?.focus();
	});
	const named = () => /** @type {HTMLElement | null | undefined} */ (root?.closest('li')?.querySelector('[data-name]'));

	/** @param {any} item @param {string} field */
	const textAt = (item, field) => {
		const v = valueAt(item, field);
		return typeof v === 'string' || typeof v === 'number' ? String(v) : '';
	};
	/** Whether the seat may take an action: the rule set says who (`owner`, `host`). @param {string} action */
	const may = (action) => {
		const who = $ruleSet?.who?.[action] ?? [];
		return (who.includes('owner') && target.mine === true) || (who.includes('host') && $isHost);
	};
	/** The link to the site's own page for the character: only a web address or a path of the site (`sheetHref`). */
	const link = $derived(view.link && target.sheet ? sheetHref(valueAt(target.sheet.data, view.link.field)) : '');
	/**
	 * A cost the sheet carries, in words: a number or a range for each value, or "no set cost" for none. A range the seat is asked
	 * for is said once, by its field, and left out here.
	 * @param {any} cost @param {boolean} asked
	 */
	const costText = (cost, asked) => {
		if (cost === null) return 'No set cost';
		if (typeof cost !== 'object' || Array.isArray(cost)) return '';
		return Object.entries(cost)
			.filter(([, c]) => !(asked && c && typeof c === 'object'))
			.map(([field, c]) => `${typeof c === 'number' ? c : c && typeof c === 'object' ? `${/** @type {any} */ (c).min} to ${/** @type {any} */ (c).max}` : ''} ${valueLabels[field] ?? field}`)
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
			used: textAt(a, list.actions.label),
			ref: refOf(list, entry, a),
			inputs: ranged.map(([field, c]) => ({ name: field, label: valueLabels[field] ?? field, kind: 'whole', min: /** @type {any} */ (c).min, max: /** @type {any} */ (c).max })),
			actions: [{ action: list.actions.use, label: 'Use', name: `Use ${textAt(a, list.actions.label)}` }]
		};
	};
	/** Whether a form has something to choose from: a sheet with no cards has none to use at another cost, and only a site prepares gifts. @param {any} form */
	const offers = (form) =>
		(form.inputs ?? []).every((/** @type {any} */ i) => (i.kind === 'entry' ? optionsOf(i, { sheet: target.sheet, lists: view.lists }).length : i.from !== 'gifts' || $apiTable));
	/** The rule set's forms this seat may use on the character, each with the actions the seat may take. */
	const forms = $derived(
		(view.forms ?? []).map((/** @type {any} */ f) => ({ ...f, actions: f.actions.filter((/** @type {any} */ a) => may(a.action)) })).filter((/** @type {any} */ f) => f.actions.length && offers(f))
	);
	/** The one that adds to a list, at the list. @param {any} list */
	const adderOf = (list) => forms.find((/** @type {any} */ f) => f.list === list.path);
	/** The others, and the Portal's own correction: several values set at once, by hand. */
	const others = $derived([
		...forms.filter((/** @type {any} */ f) => !f.list),
		...(corrects && view.values?.length
			? [
					{
						label: 'Correct the values',
						inputs: view.values.map((/** @type {any} */ v) => ({ name: v.field, label: `${v.label}, now ${target.values[v.field] ?? 0}`, kind: 'whole', ...(v.min === undefined ? {} : { min: v.min }), ...(v.max === undefined ? {} : { max: v.max }) })),
						actions: [{ action: 'correct', label: 'Correct' }],
						correct: true
					}
				]
			: [])
	]);
	/** The options of a form's choices and entries, from the character's sheet and the sitting's prepared gifts. @param {any} form */
	const optionsFor = (form) => Object.fromEntries((form.inputs ?? []).map((/** @type {any} */ i) => [i.name, optionsOf(i, { sheet: target.sheet, gifts: $gifts, lists: view.lists })]));

	/**
	 * Send a form's command for the character, the rule set's action or a correction of its values, and say what it changed.
	 * @param {{ correct?: boolean, ref?: Record<string, unknown>, used?: string }} form - `used`: the card's action it uses, by name
	 * @returns {(command: { action: string, input: Record<string, any>, ref?: Record<string, unknown> }) => Promise<{ ok: boolean, error?: string, values?: Record<string, number> }>}
	 */
	const sender = (form) => async (command) => {
		notice = { text: '', undo: null };
		const { id, rev, values } = target; // as it is now: by the answer the store has the change
		if (form.correct && !Object.keys(command.input).length) return { ok: false, error: 'Enter the value to set.' };
		const ref = command.ref ?? form.ref;
		const result = form.correct ? await correctValues(id, rev, command.input) : await takeAction(id, command.action, { ...(ref ? { ref } : {}), input: command.input });
		if (result.ok) {
			const now = result.values ?? values;
			// What it changed can be put back, by whoever may set the values
			const was = Object.fromEntries(Object.entries(values).filter(([k, v]) => now[k] !== v));
			const undo = corrects && Object.keys(was).length ? () => putBack(result.rev ?? rev, was) : null;
			// What a card's use costs is said with it; what went on the sheet is seen there
			const changed = Object.keys(was).length ? changeInWords(view.values, values, now) : '';
			notice = { text: [form.used ? `Used ${form.used}.` : '', changed].filter(Boolean).join(' '), undo };
		}
		return result;
	};
	/** @param {number} rev @param {Record<string, number>} was */
	async function putBack(rev, was) {
		const result = await correctValues(target.id, rev, was);
		if (!result.ok) return void toast.push(result.error ?? '', { classes: ['warning'] });
		notice = { text: 'Undone.', undo: null };
		named()?.focus();
	}
	/** Lower or raise a value where it stands: by the rule set's own action where the seat may take it, else by a correction. @param {any} value @param {number} by */
	const change = (value, by) => {
		const step = by < 0 ? value.less : value.more;
		return step && may(step.action)
			? sender({})(stepOf(step, Math.abs(by)))
			: sender({ correct: true })({ action: 'correct', input: { [value.field]: Math.max(0, (target.values[value.field] ?? 0) + by) } });
	};

	/**
	 * Remove an entry from the sheet, after the question: the list's `remove` says what is sent.
	 * @param {any} list @param {any} entry @param {number} index
	 */
	async function remove(list, entry, index) {
		const sent = removalOf(list.remove, entry);
		if (!sent || removing) return;
		if (!(await ask({ title: `Remove ${textAt(entry, list.label)}?`, message: `It is taken off ${name}\u2019s sheet.`, yes: 'Remove' }))) return;
		// The question's dialog fades out and then gives the focus back to the Remove pressed: the keyboard is moved after that
		const question = document.querySelector('dialog[open]');
		const closed = question ? new Promise((done) => question.addEventListener('close', done, { once: true })) : null;
		removing = true;
		refused = { path: '', error: '' };
		const count = entriesAt(target.sheet?.data, list.path).length;
		const result = await takeAction(target.id, sent.action, { input: sent.input });
		removing = false;
		if (!result.ok) return void (refused = { path: list.path, error: result.error ?? '' });
		await closed;
		focusAfter = { path: list.path, index, count };
	}
</script>

<div class="sheet" bind:this={root}>
	<!-- The character's name and values stay in view while the sheet scrolls under them -->
	<div class="head">
		{@render children()}
		<WhilePlaying>
			<ValueStrip
				{name}
				values={view.values ?? []}
				now={target.values}
				less={(v) => corrects || !!(v.less && may(v.less.action))}
				more={(v) => corrects || !!(v.more && may(v.more.action))}
				{change}
			/>
		</WhilePlaying>
	</div>
	{#if target.shownToTable}<small role="status">Shown to the table as it was at {timeOf(target.shownToTable)}.</small>{/if}
	{#if target.shown}<small>Shown by {target.shown.by} at {timeOf(target.shown.at)}.</small>{/if}
	{#if link}<a class="link" href={link} target="_blank" rel="noopener noreferrer">{view.link.label}</a>{/if}

	{#each view.lists ?? [] as list (list.path)}
		{@const entries = entriesAt(target.sheet?.data, list.path)}
		{@const adder = adderOf(list)}
		{#snippet add(/** @type {() => void} */ close)}
			<SheetForm
				form={adder}
				options={optionsFor(adder)}
				gifts={$gifts}
				send={async (command) => {
					const answer = await sender(adder)(command);
					if (answer.ok) close();
					return answer;
				}}
				main
				cancel={close}
			/>
		{/snippet}
		{#if entries.length || adder}
			<div data-list={list.path}>
				<SheetPart title={list.title} count={entries.length} id="{target.mine ? 'own' : 'other'}.{list.path}" opened={target.mine === true} add={adder ? add : undefined}>
					{#if refused.path === list.path && refused.error}<Notice tone="warning" role="alert">{refused.error}</Notice>{/if}
					<ul>
						{#each entries as entry, i (i)}
							{@const uses = list.actions ? entriesAt(entry, list.actions.path) : []}
							<!-- An ability that is one action is one row: its name, its cost under it, Use -->
							{@const single = uses.length === 1 && textAt(uses[0], list.actions.label) === textAt(entry, list.label)}
							<li>
								{#if list.picture && fileIdOf(valueAt(entry, list.picture.field))}<Picture id={fileIdOf(valueAt(entry, list.picture.field))} alt={list.picture.alt ? textAt(entry, list.picture.alt) : ''} />{/if}
								{#snippet use(/** @type {any} */ a)}
									{#if may(list.actions.use)}
										{@const form = useForm(list, entry, a)}
										<div class={form.inputs.length ? 'asks' : 'use'}><SheetForm {form} send={sender(form)} /></div>
									{/if}
								{/snippet}
								<div class="row" data-action={single ? textAt(uses[0], list.actions.key) : undefined}>
									<div class="what">
										<strong>{textAt(entry, list.label)}</strong>
										{#if single && costText(uses[0][list.actions.cost], may(list.actions.use))}<small>{costText(uses[0][list.actions.cost], may(list.actions.use))}</small>{/if}
									</div>
									{#if list.remove && may(list.remove.action) && removalOf(list.remove, entry)}
										<span class="remove"><WhilePlaying><IconButton data-remove="" label="Remove {textAt(entry, list.label)}" {...click(() => remove(list, entry, i))}><SpriteIcon name="trash3" /></IconButton></WhilePlaying></span>
									{/if}
									{#if single}{@render use(uses[0])}{/if}
								</div>
								{#if !single}
									{#each uses as a, j (j)}
										<div class="row" data-action={textAt(a, list.actions.key)}>
											<div class="what">
												<span>{textAt(a, list.actions.label)}</span>
												{#if costText(a[list.actions.cost], may(list.actions.use))}<small>{costText(a[list.actions.cost], may(list.actions.use))}</small>{/if}
											</div>
											{@render use(a)}
										</div>
									{/each}
								{/if}
							</li>
						{/each}
					</ul>
				</SheetPart>
			</div>
		{/if}
	{/each}

	{#if others.length}
		{@const form = others.find((f) => f.label === picked) ?? others[0]}
		<SheetPart title="More actions" id="more" opened={false}>
			<div class="forms">
				{#if others.length > 1}
					<Field label="What to do" control="select" value={form.label} onchange={(v) => (picked = v)}>
						{#each others as f (f.label)}<option value={f.label}>{f.label}</option>{/each}
					</Field>
				{/if}
				{#key form.label}
					<SheetForm {form} options={optionsFor(form)} gifts={$gifts} send={sender(form)} main />
				{/key}
			</div>
		</SheetPart>
	{/if}

	{#if notice.text}
		<div class="done">
			<Notice tone="success" role="status">{notice.text}</Notice>
			{#if notice.undo}<WhilePlaying><Button variant="outline" aria-label="Undo: {notice.text}" {...click(notice.undo)}>Undo</Button></WhilePlaying>{/if}
		</div>
	{/if}
</div>

<style>
	.sheet,
	.forms {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-md);
	}
	/* One list ends where the next begins */
	.sheet {
		gap: 0;
	}
	.sheet > :is(small, .link) {
		margin-block-start: var(--dc-space-sm);
	}
	.head {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
		padding-block: var(--dc-space-sm);
		margin-block-end: var(--dc-focus-room);
		/* The panel's own surface, so what scrolls under it does not show through */
		background: var(--portal-panel);
	}
	/* In view as the sheet scrolls, where the panel is high enough to show more than this. In em: large text needs more. */
	@media (min-height: 34em) {
		.head {
			position: sticky;
			/* The panel's edge, over its own inset */
			top: calc(-1px - var(--dc-space-md));
			/* Over the focus marks of what scrolls under it */
			z-index: calc(var(--dc-focus-layer) + 1);
		}
		/* What the keyboard goes to stops clear of it */
		.sheet :global(:is([data-dc-focus], [data-dc-focus] *)) {
			scroll-margin-block-start: 8.5rem;
		}
	}
	@media (forced-colors: active) {
		.head {
			background: Canvas;
		}
	}
	/* What was done, and Undo beside it: at the foot, so that nothing moves from under the pointer */
	.done {
		position: sticky;
		inset-block-end: calc(-1 * var(--dc-space-md));
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--dc-space-sm);
		padding-block: var(--dc-space-sm);
		border-block-start: var(--dc-hairline-width) solid var(--dc-border);
		background: var(--portal-panel);
	}
	ul {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		padding: 0 0 var(--dc-space-sm);
		list-style: none;
	}
	li {
		overflow-wrap: anywhere;
	}
	li + li {
		border-block-start: var(--dc-hairline-width) dotted var(--dcg-line);
	}
	/* The name has the line, and what can be done with it stands at the end */
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--dc-space-sm);
		min-block-size: var(--dc-target-min);
	}
	.what {
		display: grid;
		flex: 1 1 0;
		gap: 2px;
		min-inline-size: 0;
		padding-block: var(--dc-space-sm);
	}
	.what strong {
		color: var(--dc-text-strong);
	}
	.what small {
		color: var(--dc-text-muted);
		font: var(--dcg-type-mono-small);
		letter-spacing: var(--dcg-tracking-mono);
		text-transform: uppercase;
	}
	/* What Use asks for has the line under it */
	.asks {
		order: 1;
		flex: 1 0 100%;
		padding-block: var(--dc-space-xs);
	}
	/* Use alone keeps its place in the line, and the answer to it has the line under */
	.use,
	.use :global(:is(form, :has(> form))) {
		display: contents;
	}
	.use :global([data-dc='notice'][class]) {
		order: 1;
		flex: 1 0 100%;
		margin-block-end: var(--dc-space-sm);
	}
	.remove {
		color: var(--dc-text-muted);
	}
	/* The glyph ends where the lines do, not the room around it */
	.remove:last-child {
		margin-inline-end: -0.75rem;
	}
	/* In view under the pointer or with the keyboard, and always on a touch screen */
	@media (hover: hover) {
		.remove {
			opacity: 0;
		}
		.row:hover > .remove,
		.remove:focus-within {
			opacity: 1;
		}
	}
	.forms {
		padding-block: var(--dc-space-xs) var(--dc-space-md);
	}
	.link {
		justify-self: start;
	}
</style>
