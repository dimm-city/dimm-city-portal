<script>
	// How this person's dice look, for everyone they roll in front of: a ready-made look or their own colours, and the size.
	import { DICE_LOOKS, DICE_SIZES, FINISHES, OWN } from './diceLooks.js';
	import { roller, selectedDiceTheme } from './DiceStore.js';

	const uid = $props.id();
	const own = $derived($selectedDiceTheme.name === OWN);
	const looks = $derived([...DICE_LOOKS, { ...$selectedDiceTheme, name: OWN }]);
	const finish = $derived(FINISHES.find((f) => f.texture === $selectedDiceTheme.texture && f.material === $selectedDiceTheme.material) ?? FINISHES[1]);

	/** A d20 in each look, by the look's name. @type {Record<string, string>} */
	const pictures = $state({});
	$effect(() => {
		if (!$roller) return;
		for (const look of looks)
			$roller.picture('d20', look).then(
				(src) => (pictures[look.name] = src),
				() => {}
			);
	});

	/** Their own look starts from the one they had. @param {string} key */
	function pick(key) {
		$selectedDiceTheme = { ...$selectedDiceTheme, ...DICE_LOOKS.find((look) => look.name === key), name: key };
	}
	/** @param {Partial<import('./diceLooks.js').DiceTheme>} part */
	const change = (part) => ($selectedDiceTheme = { ...$selectedDiceTheme, ...part });
	/** @param {string} label */
	function finishAs(label) {
		const { texture, material } = FINISHES.find((f) => f.label === label) ?? finish;
		change({ texture, material });
	}
</script>

<div class="look">
	<div class="looks" role="radiogroup" aria-label="Look">
		{#each looks as { name } (name)}
			<label class:own={name === OWN} title={name === OWN ? undefined : name} data-dc-focus="within">
				<input type="radio" name="{uid}-look" value={name} aria-label={name === OWN ? undefined : name} checked={name === $selectedDiceTheme.name} onchange={() => pick(name)} />
				<img src={pictures[name]} alt="" />
				{#if name === OWN}My own colours{/if}
			</label>
		{/each}
	</div>
	<div class={['settings', { own }]}>
		{#if own}
			<label class="line">Dice <span data-dc-focus="within"><input type="color" value={$selectedDiceTheme.background} onchange={(event) => change({ background: event.currentTarget.value })} /></span></label>
			<label class="line">Numbers <span data-dc-focus="within"><input type="color" value={$selectedDiceTheme.foreground} onchange={(event) => change({ foreground: event.currentTarget.value })} /></span></label>
			<label class="line">
				Finish
				<span data-dc-focus="within"><span class="pick">
					<select aria-label="Finish" value={finish.label} onchange={(event) => finishAs(event.currentTarget.value)}>
						{#each FINISHES as { label } (label)}<option>{label}</option>{/each}
					</select>
				</span></span>
			</label>
		{/if}
		<label class="line">
			Size
			<span data-dc-focus="within"><span class="pick">
				<select aria-label="Size" value={$selectedDiceTheme.size} onchange={(event) => change({ size: event.currentTarget.value })}>
					{#each Object.entries(DICE_SIZES) as [size, { label }] (size)}<option value={size}>{label}</option>{/each}
				</select>
			</span></span>
		</label>
	</div>
</div>

<style>
	.look {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
	}
	.looks {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--dc-space-xs);
	}
	.looks label {
		--dc-focus-host-edge: 0px;
		position: relative;
		display: grid;
		place-items: center;
		min-height: 4.5rem;
		border: 2px solid transparent;
		cursor: pointer;
	}
	.looks .own {
		grid-column: 1 / -1;
		/* The first as wide as the columns over it, whose lines have an edge each */
		grid-template-columns: calc(25% - 0.75 * var(--dc-space-xs) - 3px) 1fr;
		justify-items: start;
	}
	.own img {
		justify-self: center;
	}
	.looks label:has(:checked) {
		border-color: var(--portal-on-edge);
		background: var(--portal-on);
	}
	@media (hover: hover) {
		.looks label:hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
		}
	}
	.looks input {
		position: absolute;
		opacity: 0;
	}
	.settings.own {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(9.5rem, 100%), 1fr));
		gap: var(--dc-space-sm) var(--dc-space-lg);
	}
	.own .line {
		flex-wrap: nowrap;
	}
	.own .line > :has(select) {
		flex: 0 1 8rem;
		min-inline-size: 0;
	}
	/* With the arrow of the library's own */
	.pick {
		position: relative;
		display: block;
	}
	.pick::after {
		content: '';
		position: absolute;
		inset: 0 var(--dc-space-sm) 0 auto;
		margin-block: auto;
		inline-size: var(--dc-field-chevron-size);
		block-size: calc(var(--dc-field-chevron-size) * 0.6);
		background: var(--dc-text-body);
		clip-path: var(--dc-field-chevron-shape);
		pointer-events: none;
	}
	select {
		appearance: none;
		max-inline-size: 100%;
		font: var(--dc-type-body);
	}
	.own select {
		inline-size: 100%;
	}
	/* The picture has its room before it is there */
	img {
		width: 3.75rem;
		height: 3.75rem;
	}
	img:not([src]) {
		visibility: hidden;
	}
</style>
