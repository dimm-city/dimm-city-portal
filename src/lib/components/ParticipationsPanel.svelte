<script>
	// The characters at the table, drawn from the table's rule set: DATA it gives (labels, fields, the buttons of actions), never
	// markup. The hub decides what each seat is sent and what it may do; this only offers what the seat may try.
	import { Button, ButtonRow, Field } from '@dimm-city/ui';
	import { Fold, Notice } from '@dimm-city/ui/game';
	import { correctValues, hideSheet, isHost, ruleSet, showSheet, takeAction, targets } from './PortalStore.js';
	import { toast } from './toast.js';
	import { entriesAt, fileIdOf, sheetHref, valueAt } from './participationView.js';
	import Picture from './Picture.svelte';
	import { click } from './attach.js';

	const view = $derived($ruleSet?.views?.participation);
	const valueLabels = $derived(Object.fromEntries((view?.values ?? []).map((/** @type {any} */ v) => [v.field, v.label])));

	/** What a seat typed, by form and field. @type {Record<string, string>} */
	let typed = $state({});
	let busy = $state('');
	let notice = $state('');
	// The status line is about the last command: when the hub's `targetChanged` arrives (it replaces the target in `targets`), it is no longer current.
	$effect(() => {
		void $targets;
		notice = '';
	});

	/** Show or hide this seat's own sheet to the table. @param {string} id @param {boolean} on */
	async function show(id, on = true) {
		busy = `${id}|show`;
		const result = await (on ? showSheet(id) : hideSheet(id));
		busy = '';
		if (!result.ok) return void toast.push(result.error ?? '', { classes: ['warning'] });
	}

	/** @param {unknown} v */
	const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
	/** @param {any} item @param {string} field */
	const textAt = (item, field) => text(valueAt(item, field));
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
	/** The names a range cost leaves to the seat to choose, with their bounds. @param {any} cost */
	const ranges = (cost) =>
		cost && typeof cost === 'object' && !Array.isArray(cost) ? Object.entries(cost).filter(([, c]) => c && typeof c === 'object').map(([name, c]) => ({ name, ...(/** @type {any} */ (c)) })) : [];

	/** An input from the fields a form holds: a number field that is empty is left out, a text field too. @param {string} form @param {{ name: string, kind: string }[]} fields */
	function inputOf(form, fields) {
		/** @type {Record<string, any>} */
		const input = {};
		for (const f of fields) {
			const value = (typed[`${form}|${f.name}`] ?? '').trim();
			if (value === '') continue;
			const keys = f.name.split('.');
			const last = /** @type {string} */ (keys.pop());
			const holder = keys.reduce((o, k) => (o[k] ??= {}), input);
			holder[last] = f.kind === 'number' ? (/^\d+$/.test(value) ? Number(value) : NaN) : value;
		}
		return input;
	}

	/**
	 * Send one command, and say what came of it: the live values change when the hub's `targetChanged` arrives.
	 * @param {string} form @param {string} what @param {() => Promise<{ ok: boolean, error?: string }>} send
	 */
	async function run(form, what, send) {
		busy = form;
		notice = '';
		const result = await send();
		busy = '';
		if (!result.ok) return void toast.push(result.error ?? '', { classes: ['warning'] });
		notice = `${what}: done.`;
		for (const key of Object.keys(typed)) if (key.startsWith(`${form}|`)) delete typed[key];
	}
</script>

{#if view && $targets.length}
	<Fold title="Characters" data-panel="">
		{#if notice}<Notice tone="success" role="status">{notice}</Notice>{/if}
		<ul>
			{#each $targets as target (target.id)}
				{@const reads = !!target.values}
				<li data-target={target.id}>
					<!-- The character's name and values stay in view while its sheet scrolls under them -->
					<div class="sheet-head">
						<strong>{textAt(target.basics, view.basics?.[0]?.field ?? '') || target.id}</strong>
						{#each (view.basics ?? []).slice(1) as field (field.field)}
							{#if textAt(target.basics, field.field)}<small>{field.label}: {textAt(target.basics, field.field)}</small>{/if}
						{/each}
						<!-- Another seat's character whose sheet this seat is not sent: said, not left as a bare name -->
						{#if !reads}<small>Its sheet is not shown to you.</small>{/if}
						{#if reads}
							<dl class="values" aria-label="Values of {textAt(target.basics, view.basics?.[0]?.field ?? '') || target.id}">
								{#each view.values as v (v.field)}
									<div><dt>{v.label}</dt><dd data-value={v.field}>{target.values[v.field] ?? 0}</dd></div>
								{/each}
							</dl>
						{/if}
					</div>
					{#if reads}
						{#if sheetLink(target)}<a href={sheetLink(target)} target="_blank" rel="noopener noreferrer">{view.link.label}</a>{/if}

						{#each view.lists ?? [] as list (list.path)}
							{@const entries = entriesAt(target.sheet?.data, list.path)}
							{#if entries.length}
								<Fold title="{list.title} ({entries.length})">
									<ul class="entries">
										{#each entries as entry, i (i)}
											<li>
												{#if list.picture && fileIdOf(valueAt(entry, list.picture.field))}<Picture id={fileIdOf(valueAt(entry, list.picture.field))} alt={list.picture.alt ? textAt(entry, list.picture.alt) : ''} />{/if}
												<span>{textAt(entry, list.label)}</span>
												{#each list.actions ? entriesAt(entry, list.actions.path) : [] as a, j (j)}
													{@const form = `${target.id}|${textAt(entry, list.key)}|${textAt(a, list.actions.key)}`}
													{@const ref = { abilityId: entry[list.key], revision: entry[list.revision], actionId: a[list.actions.key] }}
													{@const cost = costText(a[list.actions.cost], may(list.actions.use, target))}
													<div class="action" data-action={textAt(a, list.actions.key)}>
														<span>{textAt(a, list.actions.label)}</span>
														{#if cost}<small>{cost}</small>{/if}
														{#if may(list.actions.use, target)}
															<form
																onsubmit={(event) => {
																	event.preventDefault();
																	const fields = ranges(a[list.actions.cost]).map((r) => ({ name: r.name, kind: 'number' }));
																	run(form, textAt(a, list.actions.label), () => takeAction(target.id, list.actions.use, { ref, input: inputOf(form, fields) }));
																}}
															>
																{#each ranges(a[list.actions.cost]) as r (r.name)}
																	<Field label="{valueLabels[r.name] ?? r.name} ({r.min} to {r.max})" inputmode="numeric" autocomplete="off" required value={typed[`${form}|${r.name}`] ?? ''} oninput={(v) => (typed[`${form}|${r.name}`] = v)} />
																{/each}
																<Button type="submit" variant="secondary" busy={busy === form}>Use {textAt(a, list.actions.label)}</Button>
															</form>
														{/if}
														{#if list.actions.adjust && may(list.actions.adjust.action, target)}
															{@const adjustForm = `${form}|adjust`}
															<Fold title="{list.actions.adjust.label}: {textAt(a, list.actions.label)}">
																<form
																	onsubmit={(event) => {
																		event.preventDefault();
																		run(adjustForm, list.actions.adjust.label, () => takeAction(target.id, list.actions.adjust.action, { ref, input: inputOf(adjustForm, list.actions.adjust.fields) }));
																	}}
																>
																	{#each list.actions.adjust.fields as f (f.name)}
																		<Field label={f.label} inputmode={f.kind === 'number' ? 'numeric' : undefined} autocomplete="off" value={typed[`${adjustForm}|${f.name}`] ?? ''} oninput={(v) => (typed[`${adjustForm}|${f.name}`] = v)} />
																	{/each}
																	<Button type="submit" variant="secondary" busy={busy === adjustForm}>{list.actions.adjust.label}</Button>
																</form>
															</Fold>
														{/if}
													</div>
												{/each}
											</li>
										{/each}
									</ul>
								</Fold>
							{/if}
						{/each}

						{#each view.actions ?? [] as act (act.action)}
							{#if may(act.action, target)}
								{@const form = `${target.id}|${act.action}`}
								<Fold title={act.label}>
									<form
										onsubmit={(event) => {
											event.preventDefault();
											run(form, act.label, () => takeAction(target.id, act.action, { input: inputOf(form, act.fields) }));
										}}
									>
										{#each act.fields as f (f.name)}
											<Field label={f.label} inputmode={f.kind === 'number' ? 'numeric' : undefined} autocomplete="off" value={typed[`${form}|${f.name}`] ?? ''} oninput={(v) => (typed[`${form}|${f.name}`] = v)} />
										{/each}
										<Button type="submit" variant="secondary" busy={busy === form}>{act.label}</Button>
									</form>
								</Fold>
							{/if}
						{/each}

						{#if target.shown}<small>Shown to you by its player, as it was then. It stays here until you reload or leave.</small>{/if}
						{#if target.mine}
							{#if target.shownToTable}
								<small role="status">Shown to the table: the seats here then see it as it was. A seat that joins later does not; show it again for them or after a change.</small>
								<ButtonRow>
									<Button type="button" variant="secondary" busy={busy === `${target.id}|show`} {...click(() => show(target.id))}>Show again</Button>
									<Button type="button" variant="outline" {...click(() => show(target.id, false))}>Hide my sheet</Button>
								</ButtonRow>
							{:else}
								<Button type="button" variant="secondary" busy={busy === `${target.id}|show`} {...click(() => show(target.id))}>Show my sheet to the table</Button>
							{/if}
						{/if}
						{#if target.mine}
							{@const form = `${target.id}|correct`}
							<Fold title="Correct a value">
								<form
									onsubmit={(event) => {
										event.preventDefault();
										const set = inputOf(form, view.values.map((/** @type {any} */ v) => ({ name: v.field, kind: 'number' })));
										if (!Object.keys(set).length) return void toast.push('Type the value to set.', { classes: ['warning'] });
										run(form, 'Correct', () => correctValues(target.id, /** @type {number} */ (target.rev), set));
									}}
								>
									{#each view.values as v (v.field)}
										<Field label="{v.label}, now {target.values[v.field] ?? 0}" inputmode="numeric" autocomplete="off" value={typed[`${form}|${v.field}`] ?? ''} oninput={(t) => (typed[`${form}|${v.field}`] = t)} />
									{/each}
									<Button type="submit" variant="secondary" busy={busy === form}>Correct</Button>
								</form>
							</Fold>
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	</Fold>
{/if}

<style>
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
	.sheet-head {
		position: sticky;
		top: 0;
		z-index: 1;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
		padding-block: var(--dc-space-xs);
		/* The panel's own surface, so what scrolls under it does not show through */
		background: var(--dcg-surface-panel);
	}
	@media (forced-colors: active) {
		.sheet-head {
			background: Canvas;
		}
	}
	.values {
		display: flex;
		flex-wrap: wrap;
		gap: var(--dc-space-xs) var(--dc-space-md);
	}
	/* Each label beside its number, "HP 9": over a row of numbers they were read apart */
	.values div {
		display: flex;
		align-items: baseline;
		gap: var(--dc-space-xs);
	}
	.values dd {
		font-weight: bold;
		margin: 0;
	}
	.action {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
	}
	form {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-sm);
		margin-top: var(--dc-space-xs);
	}
	a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>
