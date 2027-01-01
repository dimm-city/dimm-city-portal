<script>
	import 'js-draw/bundledStyles';
	import './Editor.css';
	import { onMount, tick } from 'svelte';
	import { get } from 'svelte/store';
	import { Button } from '@dimm-city/ui';
	import { Rect2 } from 'js-draw';
	import { addScene, alone, beginCommandSync, canvasCurrent, chatAnnouncement, copySessionUrl, diceTray, fog, isHost, openScene, panel, players, playStopped, preparing, renameScene, sceneId, scenes, sessionId, turns } from '../PortalStore.js';
	import { attach, click } from '../attach.js';
	import { toast } from '../toast.js';
	import BoardNote from '../BoardNote.svelte';
	import BarButton from './BarButton.svelte';
	import BoardBar from './BoardBar.svelte';
	import Steps from './Steps.svelte';
	import RollNotes from '../RollNotes.svelte';
	import ToolOptions from './ToolOptions.svelte';
	import { createPortalEditor } from './Editor.js';
	import { picturesComing } from './SafeImageComponent.js';
	import { pickScene } from './scene.js';
	import { pickFile } from '../pickFile.js';
	import { numbered } from './tokens.js';
	import { createToolSettings, keysToBoard } from './tools.js';
	import { forgetSteps, keepSteps, keptSteps } from './keptHistory.js';

	/**
	 * `children` stand on the board, under the bar: what the table says on it, told whether fog hides all of the board, and whether there is nothing on it.
	 * `onsave` is for a board on its own (`startBoard`): it is given `{ board, files }`, the board in the table's shape, when Save is pressed.
	 * @type {{ backgroundImageUrl?: string, children?: import('svelte').Snippet<[boolean, boolean]>, onsave?: (saved: { board: any, files: any[] }) => void }}
	 */
	let { backgroundImageUrl, children, onsave } = $props();
	/** @type {HTMLElement} */
	let editorElement = $state();
	/** @type {HTMLElement} */
	let onBoard = $state();
	/** @type {HTMLElement} */
	let row = $state();
	/** @type {HTMLElement} */
	let notices = $state();

	/** @type {ReturnType<typeof createPortalEditor> | null} */
	let board = $state.raw(null);
	/** The board holds nothing yet. */
	let empty = $state(false);
	let hidden = $state(false);
	/** Pictures of this board are on their way, for longer than a moment: a name without its token, or no map, is told why. */
	let waiting = $state(false);
	const coming = $derived($picturesComing > 0);
	$effect(() => {
		const timer = coming && setTimeout(() => (waiting = true), 800);
		return () => {
			clearTimeout(timer || undefined);
			waiting = false;
		};
	});
	let [wide, high, rowHigh] = $state([0, 0, 0]);
	/** The options that are open in place of the tool's: a token's, or the map's. @type {'' | 'token' | 'map'} */
	let strip = $state('');
	/** @type {ReturnType<typeof ToolOptions> | undefined} */
	let options = $state();
	// The role is the seat's for as long as this stands
	const hosting = get(isHost);
	/** What the host's options take of a line, in rem: a tool's, and the map's. */
	const OPTIONS = 45;
	const OF_MAP = 55;
	/** From this wide the options stand between the scene and the panels, on their line. */
	const ROOMY = 80;
	const PHONE = 37.5;
	/** A board this low, as a phone's on its side, has no room for the options beside the dice (below). */
	const LOW = 24;
	/** From this wide the card of an empty board stands beside the dice tray; on a narrower one it has what the tray leaves over it. */
	const BESIDE = 50;
	/** The room that card needs, with all that can be done on it and with the first thing alone; and what the buttons in the corner take when they stand over the tray. */
	const CARD = 18;
	const SHORT_CARD = 11;
	const CORNER = 3.5;
	/** What the dice tray takes of a board too narrow for both, and what is left, in rem. */
	const left = $derived.by(() => {
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		// With the room it stands from the board's foot
		const tray = wide < BESIDE * rem && $diceTray ? $diceTray + rem / 2 : 0;
		const room = (high - tray) / rem;
		return { tray, card: room >= SHORT_CARD, short: !!hosting && room < CARD + (tray ? CORNER : 0) };
	});
	const settings = createToolSettings(!!hosting);
	const { tool, fog: brush } = settings;
	/** The scene this board is of. */
	let shown = '';
	const table = String(get(sessionId));

	// One editor per scene: it is built here, from the hub's log, and taken down when another scene is on the table or the session
	// ends. When the canvas has to be rebuilt the editor asks for a fresh one, with the view it had.
	/** @param {import('js-draw').Mat33} [viewport] @param {boolean} [fitted] - that view shows all of the board */
	function start(viewport, fitted) {
		// A canvas that is rebuilt is not what its steps left
		if (viewport) forgetSteps(table, shown);
		else keep();
		board?.destroy();
		empty = false;
		strip = '';
		shown = $sceneId;
		board = createPortalEditor(editorElement, {
			backgroundImageUrl,
			isHost: !!hosting,
			settings,
			over,
			viewport,
			fitted,
			kept: hosting ? keptSteps(table, shown) : [],
			onempty: (nothing) => (empty = nothing),
			onhidden: (all) => (hidden = all),
			// A press on the map opens its options, and one beside it closes them
			onmap: (map) => (strip = map ? 'map' : strip === 'map' ? '' : strip),
			rebuild: start
		});
		markBoard();
		beginCommandSync();
	}

	/** What the host can undo on this board waits for them to come back to it. */
	function keep() {
		if (!hosting || !board) return;
		const { editor, steps } = board.history();
		keepSteps(table, shown, editor, steps);
	}

	async function addPicture() {
		const file = await pickFile('image/*');
		if (file) board?.controls.addPicture(file);
	}
	/** A picture dropped anywhere over the board is put on it, whatever has the keyboard. @param {DragEvent} event */
	function drop(event) {
		const file = [...(event.dataTransfer?.files ?? [])].find(({ type }) => type.startsWith('image/'));
		if (!file) return;
		event.preventDefault();
		event.stopPropagation();
		if (hosting && !$playStopped) board?.controls.addPicture(file);
	}
	/** The first map of an empty board fills the view, and its squares are asked for. */
	async function addMap() {
		const file = await pickFile('image/*');
		const bare = empty;
		if (!file || !(await board?.controls.map.put(file))) return;
		if (bare) board?.controls.fit();
		options?.askSquares();
	}
	/** What there is to set of the scene's map; a scene with no picture gets its map first. */
	function openMap() {
		if (!board) return;
		const { map, clearSelection } = board.controls;
		if (!get(map.squares) && !map.pictures().length) return addMap();
		clearSelection();
		options?.askSquares();
	}
	// A tool that is taken up has its own options
	$effect(() => {
		if ($tool) strip = '';
	});
	// On a phone the panel is under the board, and the options that are asked for on the board, or come with a tool, take its place. It
	// stays open over a map that has the whole window (`free`), and beside the board
	$effect(() => {
		const root = editorElement.closest('.portal-container');
		if ((strip || !['select', 'pan'].includes($tool)) && !root?.classList.contains('free') && editorElement.offsetWidth === root?.clientWidth) panel.set('');
	});
	// The dice tray takes the foot of a narrow board, or gives it back, and the map's options, whose turn it is and a scene that is being
	// prepared a line of it: a board that is seen whole stays so
	$effect(() => {
		$diceTray;
		$panel;
		$preparing;
		!!$turns;
		if (strip === 'map') rowHigh;
		tick().then(() => board?.refit());
	});

	/** Open a scene file: on this board when nothing is on it, else in a new scene, which the host sees first. */
	async function openSceneFile() {
		const scene = await pickScene();
		if (!scene) return;
		if (!empty) {
			const added = await addScene(scene.name);
			const answer = added.sceneId ? await openScene(added.sceneId) : added;
			if (!answer.ok) return void toast.push(answer.error ?? '', { classes: ['warning'] });
			await tick();
		} else if (/^Scene \d+$/.test($scenes.find((s) => s.id === $sceneId)?.name ?? '')) {
			// Two scenes cannot have one name: the file of a scene that is here gets the next number, as an added one does
			renameScene($sceneId, numbered(scene.name, new Set($scenes.filter((s) => s.id !== $sceneId).map((s) => s.name))));
		}
		const on = board;
		await new Promise((/** @type {(v?: any) => void} */ resolve) => {
			const stop = canvasCurrent.subscribe((current) => current && resolve(queueMicrotask(() => stop())));
		});
		await on?.loadScene(scene);
	}

	// js-draw's own controls (a selection's handles, the text box) take the library's focus marks (focus.css) in place of the
	// browser's outline
	function markBoard() {
		// The canvas was two Tab stops: itself, then its hidden keyboard field (which a screen reader
		// announces with js-draw's instructions). The field is the one stop; its keys reach the canvas's
		// listeners all the same, and the canvas shows the marks round it. A click still focuses the canvas.
		const canvas = editorElement.querySelector('.imageEditorRenderArea:not([data-dc-focus])');
		if (canvas instanceof HTMLElement) {
			canvas.setAttribute('data-dc-focus', 'within');
			canvas.setAttribute('data-dc-focus-backing', '');
			canvas.tabIndex = -1;
		}
		for (const control of editorElement.querySelectorAll(':is(button, [role="button"], [role="menuitem"]):not([data-dc-focus], [aria-hidden])')) {
			control.setAttribute('data-dc-focus', '');
		}
		// The text tool's "Text to insert" box sits in its own overlay, outside the canvas: the overlay
		// is its host
		const textBox = editorElement.querySelector('.textEditorOverlay:not([data-dc-focus])');
		if (textBox) {
			textBox.setAttribute('data-dc-focus', 'within');
			textBox.setAttribute('data-dc-focus-backing', '');
		}
	}

	// js-draw lifts the "Text to insert" box by the font's ascent (a transform), so the box's overlay,
	// the marks' host, sits a line lower than the text: the marks go round the box where it is drawn
	/** @param {Event} event */
	function frameTextBox(event) {
		const box = /** @type {HTMLElement} */ (event.target);
		if (!(box instanceof HTMLTextAreaElement) || !box.parentElement?.matches('.textEditorOverlay')) return;
		const host = box.parentElement;
		requestAnimationFrame(() => {
			// The box goes when it is typed out (Enter, Escape, a click elsewhere)
			if (!box.isConnected) return;
			const lift = new DOMMatrix(getComputedStyle(box).transform).m42;
			host.style.setProperty('--text-box-top', `${box.offsetTop + lift}px`);
			host.style.setProperty('--text-box-left', `${box.offsetLeft}px`);
			host.style.setProperty('--text-box-width', `${box.offsetWidth}px`);
			host.style.setProperty('--text-box-height', `${box.offsetHeight}px`);
		});
	}

	/**
	 * What stands over the board, in its own pixels: how far down the options and the notices reach, the lines that are theirs (the host's
	 * options go under the notices where the board is too narrow for both, a low board has room for one, and none are kept where a panel or the
	 * dice are in their place), the notices, the dice tray, and the buttons in the board's corner.
	 */
	function over() {
		const { top, left } = editorElement.getBoundingClientRect();
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		/** @param {Element | null | undefined} element */
		const boxOf = (element) => {
			const { x, y, width, height } = element?.getBoundingClientRect() ?? new DOMRect();
			return width ? new Rect2(x - left, y - top, width, height) : null;
		};
		const tray = boxOf(editorElement.closest('.portal-container')?.querySelector('.dice-tray:not([hidden])'));
		const { clientWidth: wide, clientHeight: high } = editorElement;
		const phone = wide <= PHONE * rem;
		const low = high <= LOW * rem;
		const options = (strip === 'map' ? OF_MAP : OPTIONS) * rem;
		const root = editorElement.closest('.portal-container');
		const side = boxOf(root?.querySelector('.side.open'));
		if (root?.classList.contains('free')) {
			// The scene and the panels have the first line, with the options between them where it is long enough, and the tools the start
			const dock = boxOf(root.querySelector('.bar :is(.tools, .mine)'));
			const lines = (wide >= ROOMY * rem ? 1 : 2) + (hosting && notices.offsetHeight ? 1 : 0);
			return { top: row.getBoundingClientRect().bottom - top, lines, under: true, start: dock ? dock.x + dock.w : 0, end: side ? wide - side.x : 0, said: boxOf(notices), tray, corner: boxOf(editorElement.parentElement?.querySelector('.corner')) };
		}
		const lines = (phone && get(panel)) || (tray && (phone || low)) ? 0 : !low && hosting && notices.offsetHeight && wide < options + notices.offsetWidth ? 2 : 1;
		return { top: row.getBoundingClientRect().bottom - top, lines, under: false, start: 0, end: 0, said: boxOf(notices), tray, corner: boxOf(editorElement.parentElement?.querySelector('.corner')) };
	}

	/** What was pressed last. @type {Element | null} */
	let pressed = null;
	/** A row gives way to another as its button is pressed: the second click of a double one is not for what stands there now. @param {MouseEvent} event */
	function once(event) {
		const button = /** @type {Element} */ (event.target).closest('button, a, label');
		if (event.detail > 1 && button !== pressed) {
			event.preventDefault();
			event.stopPropagation();
		} else pressed = button;
	}

	// The toasts are in the browser's top layer, so they stand against the window: under what is said on the board there
	function placeToasts() {
		const bottom = Math.max(0, Math.round(onBoard.getBoundingClientRect().bottom));
		/** @type {HTMLElement | null} */ (editorElement.closest('.portal-container'))?.style.setProperty('--portal-toast-top', `${bottom}px`);
	}

	onMount(() => {
		start();
		// The host put another scene on the table
		const stopScenes = sceneId.subscribe((id) => {
			if (id && id !== shown) start();
		});
		// js-draw sets the box's size and lift when it opens and as it is typed in
		editorElement.addEventListener('focusin', frameTextBox);
		editorElement.addEventListener('input', frameTextBox);
		const observer = new MutationObserver(markBoard);
		observer.observe(editorElement, { childList: true, subtree: true });
		placeToasts();
		const sizes = new ResizeObserver(placeToasts);
		sizes.observe(editorElement);
		sizes.observe(onBoard);
		// A board that is seen whole stays so under a notice that came, or that has gone
		const said = new ResizeObserver(() => board?.refit());
		said.observe(notices);
		// Any scroll that moves the board in the window (the page around the portal, or a scroller in it)
		addEventListener('scroll', placeToasts, { capture: true, passive: true });
		addEventListener('resize', placeToasts);
		addEventListener('pagehide', keep);
		const root = /** @type {HTMLElement | null} */ (editorElement.closest('.portal-container'));
		return () => {
			stopScenes();
			observer.disconnect();
			sizes.disconnect();
			said.disconnect();
			removeEventListener('scroll', placeToasts, { capture: true });
			removeEventListener('resize', placeToasts);
			removeEventListener('pagehide', keep);
			keep();
			board?.destroy();
			root?.style.removeProperty('--portal-toast-top');
		};
	});
	/** Save a board on its own; a picture the board names that was not given to the editor is said, not skipped. */
	async function saveAlone() {
		try {
			onsave?.(await board?.tableBoard());
		} catch (error) {
			toast.push(error instanceof Error ? error.message : String(error), { classes: ['warning'] });
		}
	}
</script>

{#if board}
	<BoardBar {settings} {board} {openSceneFile} {openMap} {addPicture} save={onsave && saveAlone} bind:strip />
{/if}
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="editor-container" bind:clientWidth={wide} bind:clientHeight={high} ondragover={(event) => event.preventDefault()} ondropcapture={drop}>
	<div class="canvas" bind:this={editorElement}></div>
	<div class="on-board" bind:this={onBoard} onclickcapture={once} {...attach(keysToBoard)}>
		<div class="row" class:hosting bind:this={row} bind:clientHeight={rowHigh}>
			{#if board}<ToolOptions bind:this={options} {settings} {board} {addMap} bind:strip />{/if}
			<div class="notices" bind:this={notices}>
				{@render children?.(hidden, empty)}
				{#if waiting}<BoardNote label="Pictures">Loading the pictures…</BoardNote>{/if}
				<!-- With the brush in hand its options say so -->
				{#if $brush.hidden && $tool !== 'fog' && $fog.length}
					<BoardNote label="Fog of war" actions={[{ label: 'Show fog', onpress: () => ($brush.hidden = false) }]}>You are looking under the fog.</BoardNote>
				{/if}
			</div>
		</div>
		<RollNotes />
	</div>
	<!-- With something to draw with in hand the board is left clear -->
	{#if empty && left.card && !$playStopped && ($tool === 'select' || $tool === 'pan')}
		<div class="empty plate lit" class:short={left.short} style:--over="{left.tray}px">
			{#if $isHost}
				<p>Nothing is on this scene yet.</p>
				<Button {...click(addMap)}>Add a map</Button>
				{#if !$alone}<Button variant="outline" {...click(openSceneFile)}>Open a scene file</Button>{/if}
				{#if !$players.length && !$preparing && !$alone}<Button variant="outline" {...click(copySessionUrl)}>Invite players</Button>{/if}
			{:else}
				<p>The host has put nothing on the board yet.</p>
			{/if}
		</div>
	{/if}
	{#if board}
		{@const { controls } = board}
		<div class="corner plate" style:--tray={$diceTray ? `calc(${$diceTray}px + var(--dc-space-sm))` : '0px'} {...attach(keysToBoard)}>
			{#if $isHost}<Steps {controls} />{/if}
			<div role="group" aria-label="View">
				<BarButton name="Zoom out" key="S" also="Wheel" icon="dash-lg" onclick={controls.zoomOut} />
				<BarButton name="Zoom in" key="W" also="Wheel" icon="plus-lg" onclick={controls.zoomIn} />
				<BarButton name="Fit to window" icon="arrows-fullscreen" onclick={controls.fit} />
			</div>
		</div>
	{/if}
	<div class="chat-announcement" aria-live="polite">{$chatAnnouncement}</div>
</div>

<style>
	.editor-container {
		container: board / size;
		position: relative;
		min-width: 0;
		min-height: 0;
		overflow: clip;
		/* Round the scene is the library's void, with its two lights */
		background:
			radial-gradient(60rem 36rem at 0 100%, color-mix(in srgb, var(--dc-accent-alt) 12%, transparent), transparent 70%),
			radial-gradient(60rem 36rem at 100% 0, color-mix(in srgb, var(--dc-link) 10%, transparent), transparent 70%),
			var(--dc-surface-page);
	}
	.canvas {
		position: relative;
		height: 100%;
	}
	/* The tool's options and what the table says, and under them what was thrown */
	.on-board {
		position: absolute;
		inset-block-start: 0;
		inset-inline: 0;
		/* Over the dice (DiceRoller.svelte): what they came to is said here */
		z-index: 3;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		/* Words over the board: what is drawn under them is not lost */
		pointer-events: none;
	}
	/* What the table says has one place, whatever is in hand: for a player in the middle, over the options, which are under the buttons
	   at the bar's end */
	.row {
		display: flex;
		flex-direction: column-reverse;
		align-items: center;
	}
	.row > :global(.players) {
		align-self: end;
		margin-inline-start: var(--dc-space-sm);
	}
	/* For the host at the end of the line whose start is the options', under the tools; where that is too short it is the line over them */
	.row.hosting {
		--from: 44rem;
		flex-flow: row wrap-reverse;
		align-items: flex-end;
		> .notices {
			justify-content: flex-start;
			max-inline-size: calc(100% - 2 * var(--dc-space-sm));
			margin-inline-start: auto;
		}
		&:has(> .notices > :global(*)) {
			--from: 79rem;
		}
	}
	/* As far to the left as a row of them needs, where a panel has made the board narrow */
	.hosting > :global(.options) {
		margin-inline-start: min(var(--portal-tools-start), max(var(--dc-space-sm), 100cqi - var(--from)));
	}
	/* The map's are the scene's, whose menu is at the start of the bar */
	.hosting > :global(.of-scene) {
		margin-inline-start: var(--dc-space-sm);
	}
	/* Side by side where there is room, the first of them at the end */
	.notices {
		display: flex;
		flex-flow: row-reverse wrap;
		justify-content: center;
		gap: var(--dc-space-sm);
		margin: var(--dc-space-sm) var(--dc-space-sm) 0;
	}
	.notices:not(:has(> :global(*))) {
		display: none;
	}
	/* On a phone each is a line from edge to edge */
	@container board (max-width: 37.5em) {
		.row[class] > .notices {
			align-self: stretch;
			flex: 1 1 calc(100% - 2 * var(--dc-space-sm));
			min-inline-size: 0;
			margin-inline-start: var(--dc-space-sm);
			gap: var(--dc-space-xs);
			> :global(*) {
				inline-size: 100%;
			}
		}
	}
	.notices :global(:is(a, button)) {
		pointer-events: auto;
	}
	.empty {
		position: absolute;
		inset: calc(50% - var(--over) / 2) auto auto 50%;
		translate: -50% -50%;
		display: grid;
		gap: var(--dc-space-md);
		width: 22rem;
		max-width: calc(100% - 2 * var(--dc-space-md));
		text-align: center;
		--dc-button-min-width: 100%;
	}
	.editor-container > .empty {
		padding: var(--dc-space-lg);
	}
	/* In the middle too, or as far down as leaves what is said on the board its line. The buttons in the corner give their room: there is
	   nothing to look at closer, or to undo */
	.editor-container > .empty.short {
		--room: calc(100% - var(--over));
		inset-block: auto calc(var(--over) + max(var(--dc-space-sm), min(var(--room) / 2 - 4.25rem, var(--room) - 12.5rem)));
		translate: -50%;
		padding-block: var(--dc-space-md);
		& > :global(.dc-button--outline),
		& ~ .corner {
			display: none;
		}
	}
	/* Beside the dice tray, 26rem wide in the lower corner, where a panel has made the board narrow */
	@container board (min-width: 50em) and (max-height: 48em) {
		:global(.in-session:has(.dice-tray:not([hidden]))) .empty {
			inset-inline-start: max(50%, 38rem);
		}
	}
	.empty > p {
		color: var(--dc-text-strong);
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
		text-wrap: balance;
	}
	.corner {
		position: absolute;
		inset: auto var(--dc-space-sm) var(--dc-space-sm) auto;
		z-index: 1;
		display: flex;
	}
	.corner > :global(div) {
		display: flex;
	}
	/* The dice tray is as low, from the other side: where the board has no room for both beside each other the buttons go over it */
	@container board (max-width: 41.4em) {
		.corner {
			inset-block-end: calc(var(--tray) + var(--dc-space-sm));
		}
	}
	/* and where it is not high enough for that either they, and the tool's options, come back when the tray is put away */
	@container board (max-width: 41.4em) and (max-height: 19.5em) {
		:global(.in-session:has(.dice-tray:not([hidden]))) .corner {
			display: none;
		}
	}
	@container board (max-width: 41.4em) and (max-height: 42em) {
		:global(.in-session:has(.dice-tray:not([hidden]) [aria-expanded='true'])) .corner {
			display: none;
		}
	}
	@container board ((max-width: 37.5em) and (max-height: 42em)) or (max-height: 24em) {
		:global(.in-session:has(.dice-tray:not([hidden]))) .row > :global(.options) {
			display: none;
		}
	}
	/* Over a phone's keyboard what is left of the board is left clear */
	@media (max-height: 30rem) {
		@container portal (max-width: 37.5em) {
			:global(.in-session:has(> .side.open)) .corner {
				display: none;
			}
		}
	}
	.corner > :global(div + div) {
		border-inline-start: var(--dc-hairline-width) solid var(--dcg-line);
	}
	/* The names stand over the buttons: under them is the window's edge */
	.corner :global(.name) {
		inset: auto auto calc(100% + var(--dc-space-sm));
	}
	.corner > :global(:last-child .name) {
		inset-inline-end: 0;
	}
	/* Large text on a phone: how to start has the room, and there is nothing yet to bring nearer */
	@container portal (max-width: 18em) {
		.empty ~ .corner {
			display: none;
		}
	}
	/* The names of the options' buttons stand over what is under them */
	.row > :global(.options) {
		z-index: 1;
	}
	/* The map has the whole window: what is said stands in the middle, between the scene and the panels where they leave the room, and
	   keeps its place as the options of the tool in hand come and go under it */
	:global(.free) > .editor-container {
		.on-board {
			inset: var(--floats) var(--panel) auto var(--floats);
		}
		.row {
			flex-flow: column-reverse;
			align-items: center;
			> .notices {
				align-self: center;
				justify-content: center;
				max-inline-size: calc(100% - 2 * var(--dc-space-sm));
				margin-inline: var(--dc-space-sm);
			}
			> :global(.options) {
				align-self: center;
				margin-inline: var(--dc-space-sm);
			}
		}
		.corner {
			inset-inline-end: calc(var(--panel) + var(--dc-space-sm));
		}
		> .empty {
			inset-inline-start: calc(50% + (var(--floats) - var(--panel)) / 2);
		}
	}
	@container board (min-width: 80em) {
		:global(.free) .on-board[class] {
			inset: 0 15rem auto 17rem;
		}
		/* A panel is wider than the buttons over it: what is on the line under those keeps clear of it */
		:global(.free) .row > :global(.options[class]) {
			margin-inline: 0;
		}
		:global(.free) .row > .notices[class],
		:global(.free) .row:has(> .notices > :global(*)) > :global(.options[class]) {
			margin-inline-end: max(var(--dc-space-sm), var(--panel) - 15rem + var(--dc-space-sm));
		}
	}
	/* A second line of the options would go under the panel */
	@container board (min-width: 80em) and (max-width: 89em) {
		:global(.free:has(> .side.open)) .row > :global(.options[class]) {
			margin-inline-end: calc(var(--panel) - 15rem + var(--dc-space-sm));
		}
	}
	/* The view's buttons go over the dice tray where the window has no room for both beside each other */
	@container board (max-width: 47em) {
		:global(.free) .corner[class] {
			inset-block-end: calc(var(--tray) + var(--dc-space-sm));
		}
	}
	@container board (max-width: 70em) {
		:global(.free:has(> .side.open)) .corner[class] {
			inset-block-end: calc(var(--tray) + var(--dc-space-sm));
		}
	}
	/* Read out, never seen, and out of the layout. */
	.chat-announcement {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
