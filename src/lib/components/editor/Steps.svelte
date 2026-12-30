<script>
	// One step back or forward in what the host did on this board.
	import { playStopped } from '../PortalStore.js';
	import BarButton from './BarButton.svelte';

	/** @type {{ controls: ReturnType<typeof import('./Editor.js').createPortalEditor>['controls'] }} */
	let { controls } = $props();
	const { canUndo, canRedo } = $derived(controls);
</script>

<div role="group" aria-label="Your steps">
	<BarButton name="Undo" icon="arrow-counterclockwise" disabled={$playStopped || !$canUndo} onclick={controls.undo} />
	<BarButton name="Redo" icon="arrow-clockwise" disabled={$playStopped || !$canRedo} onclick={controls.redo} />
</div>
