<script>
	// The host's scenes, from the bar's first button, which names the one this page shows: a press on another opens it, for the host alone
	// until they show it to the players (Portal.svelte).
	import { tick } from 'svelte';
	import { on } from 'svelte/events';
	import { Button, Field } from '@dimm-city/ui';
	import { ChevronDown, X } from '@dimm-city/ui/icons';
	import { IconButton, Menu } from '@dimm-city/ui/game';
	import { addScene, deleteScene, openScene, playStopped, renameScene, sceneId, scenes, sessionName, setSceneNotes, tableScene } from './PortalStore.js';
	import { attach, click } from './attach.js';
	import { ask } from './confirm.js';
	import { danger } from './DangerMark.svelte';
	import SpriteIcon from './SpriteIcon.svelte';
	import { toast } from './toast.js';

	/**
	 * @type {{ board: ReturnType<typeof import('./editor/Editor.js').createPortalEditor>, openSceneFile: () => void, openMap: () => void }}
	 *   `board`: the scene this page shows; `openSceneFile`: open a scene file; `openMap`: open the map's options, or add a map
	 */
	let { board, openSceneFile, openMap } = $props();
	const { map } = $derived(board.controls);
	const { squares } = $derived(map);

	let open = $state(false);
	let busy = $state(false);
	/** The scene being renamed. */
	let renaming = $state('');
	/** That scene was just made. */
	let made = $state(false);
	let name = $state('');
	/** What the notes box holds: the notes of the scene this page shows, until they are saved. */
	let notes = $state('');
	/** @type {HTMLElement | undefined} */
	let root = $state();
	const current = $derived($scenes.find((s) => s.id === $sceneId));

	// The box follows the scene it is for, and the notes the hub keeps for it
	// (keyed on the scene and its saved notes alone: another change to the list does not take what is typed)
	const savedNotes = $derived(current?.notes ?? '');
	const notesOf = $derived(current?.id);
	$effect(() => {
		notesOf;
		notes = savedNotes;
	});

	/** The answer to a change that was made; a refusal is said, and null. @param {Promise<{ ok: boolean, error?: string, sceneId?: string }>} change */
	async function done(change) {
		busy = true;
		const answer = await change;
		busy = false;
		if (answer.ok) return answer;
		toast.push(answer.error ?? '', { classes: ['warning'] });
		return null;
	}
	/** @param {string} what */
	const focus = (what) => tick().then(() => /** @type {HTMLElement | null | undefined} */ (root?.querySelector(what))?.focus());

	/** What a scene with no colour of its own stands on. */
	const pageColour = () => (root ? getComputedStyle(root).getPropertyValue('--dc-surface-page').trim() : '');

	function close() {
		open = false;
		renaming = '';
		focus('.current');
	}
	/** @param {string} id */
	async function go(id) {
		if (id === $sceneId || (await done(openScene(id)))) close();
	}
	/** @param {{ id: string, name: string }} scene @param {boolean} [isNew] */
	function rename(scene, isNew = false) {
		renaming = scene.id;
		made = isNew;
		name = scene.name;
	}
	/** Named by its place until the host names it, which the field that opens is for. */
	async function add() {
		const taken = new Set($scenes.map((s) => s.name));
		let n = $scenes.length + 1;
		while (taken.has(`Scene ${n}`)) n++;
		const { sceneId: id } = (await done(addScene(`Scene ${n}`))) ?? {};
		if (!id || !(await done(openScene(id)))) return;
		// An empty scene says how to start while nothing to draw with is in hand
		board.controls.choose('select');
		const scene = $scenes.find((s) => s.id === id);
		if (scene) rename(scene, true);
	}
	/** @param {SubmitEvent} event */
	async function named(event) {
		event.preventDefault();
		const id = renaming;
		const typed = name.trim();
		if (!typed || typed === $scenes.find((s) => s.id === id)?.name || (await done(renameScene(id, typed)))) {
			// The board it was made for is next
			if (made) return close();
			renaming = '';
			focus(`[data-scene='${id}'] .go`);
		}
	}
	/** @param {SubmitEvent} event */
	async function saveNotes(event) {
		event.preventDefault();
		if (current && (await done(setSceneNotes(current.id, notes)))) toast.push('Notes saved.');
	}
	/** @param {{ id: string, name: string }} scene */
	async function remove(scene) {
		if (!(await ask({ title: `Delete ${scene.name}?`, message: 'Its map, drawings and fog go with it. This can’t be undone.', yes: 'Delete scene' }))) return;
		if (await done(deleteScene(scene.id))) focus('.new button');
	}
	/** What the menu beside a scene offers: the one on the table cannot be deleted. @param {{ id: string, name: string }} scene */
	const actions = (scene) => [
		{ label: 'Rename', onselect: () => rename(scene) },
		...(scene.id === $tableScene ? [] : [{ label: 'Delete', icon: danger, onselect: () => remove(scene) }])
	];
	/** @param {KeyboardEvent} event */
	function keydown(event) {
		if (event.key !== 'Escape' || !open || event.defaultPrevented) return;
		event.stopPropagation();
		if (renaming) {
			const id = renaming;
			renaming = '';
			focus(`[data-scene='${id}'] .go`);
		} else close();
	}
	// A press elsewhere closes it; one in a question it asked does not
	$effect(() => {
		if (!open) return;
		return on(window, 'pointerdown', ({ target }) => {
			if (target instanceof Element && !root?.contains(target) && !target.closest('dialog')) open = false;
		});
	});
	$effect(() => {
		if (!open) renaming = '';
		// The press that closes the list takes the colour's field away before the browser says what was picked
		else return () => board.keepBackground();
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="scenes" bind:this={root} onkeydown={keydown}>
	<button type="button" class="current" aria-expanded={open} aria-controls="scene-list" aria-label="Scenes: {current?.name ?? ''}" data-dc-focus onclick={() => (open = !open)}>
		<SpriteIcon name="map" />
		<span class="names"><small>{$sessionName}</small><span>{current?.name ?? ''}</span></span>
		<ChevronDown />
	</button>
	{#if open}
		<section id="scene-list" class="plate lit" aria-label="Scenes">
			<div class="in" data-dc-focus-room>
				<header>
					<h2 class="panel-title">Scenes</h2>
					<IconButton label="Close scenes" {...click(close)}><X /></IconButton>
				</header>
				<ul>
					{#each $scenes as scene (scene.id)}
						<li data-scene={scene.id} class:on={scene.id === $sceneId}>
							{#if renaming === scene.id}
								<form onsubmit={named}>
									<Field
										label="Scene name"
										autocomplete="off"
										maxlength={60}
										bind:value={name}
										{...attach((/** @type {HTMLInputElement} */ input) => {
											input.focus();
											input.select();
										})}
									/>
									<IconButton label="Save the name" type="submit"><SpriteIcon name="check-lg" /></IconButton>
								</form>
							{:else}
								<button type="button" class="go" aria-current={scene.id === $sceneId ? 'true' : undefined} disabled={busy} data-dc-focus onclick={() => go(scene.id)}>
									<span>{scene.name}</span>
									{#if scene.id === $tableScene}<small>On the table</small>{/if}
								</button>
								<Menu label={scene.name} items={actions(scene)} />
							{/if}
						</li>
					{/each}
				</ul>
				{#if current && !$playStopped}
					<form class="notes" onsubmit={saveNotes}>
						<Field label="Notes (only you see them)" control="textarea" rows={4} maxlength={20000} bind:value={notes} />
						<Button type="submit" variant="outline" {busy}>Save notes</Button>
					</form>
				{/if}
				{#if !$playStopped}<div class="new"><Button variant="outline" {busy} {...click(add)}>New scene</Button></div>{/if}
				<div class="this">
					{#if !$playStopped}
						<button type="button" data-dc-focus onclick={() => ((open = false), openMap())}><SpriteIcon name="grid-3x3" />{$squares || map.pictures().length ? 'Map and squares' : 'Add a map'}</button>
						<label data-dc-focus="within">
							<input type="color" value={board.background() ?? pageColour()} oninput={(event) => board.tryBackground(event.currentTarget.value)} onchange={board.keepBackground} />
							Background colour
						</label>
						<button type="button" data-dc-focus onclick={() => (close(), openSceneFile())}><SpriteIcon name="folder2-open" />Open a scene file</button>
					{/if}
					<button type="button" data-dc-focus onclick={() => (close(), board.saveScene())}><SpriteIcon name="download" />Save this scene to a file</button>
				</div>
			</div>
		</section>
	{/if}
</div>

<style>
	.scenes {
		position: relative;
		min-width: 0;
	}
	.current {
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--dc-space-sm);
		max-width: 100%;
		min-height: var(--dc-target-min);
		padding-inline: var(--dc-space-sm);
		color: var(--dc-text-strong);
	}
	.current > :global(svg) {
		flex: none;
	}
	.names {
		display: grid;
		min-width: 0;
		text-align: start;
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	/* The table's name over the scene's */
	.names small {
		font: var(--dcg-type-mono-small);
		letter-spacing: var(--dcg-tracking-mono);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.names span,
	.go span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.current[aria-expanded='true'] {
		background: var(--portal-on);
		box-shadow: inset 0 calc(-1 * var(--dc-pick-edge)) var(--portal-on-edge);
	}
	@media (hover: hover) {
		.current[aria-expanded='false']:hover,
		.go:not(:disabled):hover,
		.this > :is(button, label):hover {
			background: color-mix(in srgb, var(--dc-text-strong) 10%, transparent);
		}
	}
	section {
		position: absolute;
		inset-block-start: calc(100% + var(--dc-space-sm) + var(--dc-space-xs));
		inset-inline-start: 0;
		z-index: 4;
		width: min(22rem, 100cqi - 2 * var(--dc-space-sm));
	}
	/* Beside the tools, and as high as they start */
	:global(.free) section {
		inset-block-start: calc(100% + var(--dc-space-sm) + var(--dc-space-xs) + 1px);
		inset-inline-start: calc(var(--floats) - var(--dc-space-sm) - 1px);
	}
	.in {
		max-height: calc(100dvh - 9rem);
		overflow-y: auto;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-block-size: 3.5rem;
		padding-inline: var(--dc-space-md) var(--dc-space-xs);
	}
	ul {
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		padding-inline-end: var(--dc-space-xs);
		border-block-start: var(--dc-hairline-width) solid var(--dc-border);
		/* The one shown here has its mark at the edge; the others keep the room */
		border-inline-start: var(--dc-pick-edge) solid transparent;
	}
	li.on {
		border-inline-start-color: var(--portal-on-edge);
		background: var(--portal-on);
	}
	.go {
		position: relative;
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		display: flex;
		flex: 1;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--dc-space-sm);
		min-width: 0;
		min-height: var(--dc-target-min);
		padding: var(--dc-space-sm) calc(var(--dc-space-md) - var(--dc-pick-edge));
		color: inherit;
		text-align: start;
	}
	.on .go {
		color: var(--dc-text-strong);
		font-weight: bold;
		cursor: default;
	}
	small {
		flex: none;
		color: var(--dc-text-muted);
		font-weight: normal;
	}
	form {
		display: grid;
		flex: 1;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: end;
		gap: var(--dc-space-xs);
		padding: var(--dc-space-sm) 0 var(--dc-space-md) calc(var(--dc-space-md) - var(--dc-pick-edge));
	}
	.notes {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-xs);
		padding: var(--dc-space-md);
		border-block-start: var(--dc-hairline-width) solid var(--dc-border);
	}
	.new {
		padding: var(--dc-space-md);
		border-block-start: var(--dc-hairline-width) solid var(--dc-border);
	}
	.this {
		display: grid;
		padding-block: var(--dc-space-xs);
		border-block-start: var(--dc-hairline-width) solid var(--dc-border);
	}
	.this > :is(button, label) {
		--dc-focus-host-edge: calc(-1 * (var(--dc-focus-room) + var(--dc-focus-offset)));
		position: relative;
		display: flex;
		align-items: center;
		gap: var(--dc-space-sm);
		min-height: var(--dc-target-min);
		padding-inline: var(--dc-space-md);
		color: inherit;
		cursor: pointer;
	}
	.this input {
		width: 1.25rem;
		height: 1.25rem;
		padding: 0;
		border: var(--dc-hairline-width) solid var(--dc-border-strong);
		background: none;
	}
	.this input::-webkit-color-swatch-wrapper {
		padding: 0;
	}
	.this input::-webkit-color-swatch {
		border: 0;
	}
</style>
