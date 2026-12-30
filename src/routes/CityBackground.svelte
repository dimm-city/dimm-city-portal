<script>
	// What every page but the board stands in: the library's void (its grid and its motes), with the city moving in it. Two lights wander,
	// and signals run along the grid's lines. It stands still under reduced motion and while a dialog is open, as the library's motes do.
	import { AmbientBackground } from '@dimm-city/ui/game';

	/**
	 * Each runs along the grid's line nearest to `at` (of the window, from the top or the start), down it or across, in `time` seconds.
	 * The `wide` ones are for a window with room beside the words.
	 */
	const SIGNALS = [
		{ at: '30%', time: 11, since: 2, wide: true },
		{ at: '52%', time: 15, since: 9, magenta: true },
		{ at: '71%', time: 9, since: 5, back: true },
		{ at: '90%', time: 13, since: 11 },
		{ at: '4%', time: 10, since: 4, down: true, magenta: true },
		{ at: '62%', time: 14, since: 12, down: true, back: true, wide: true },
		{ at: '78%', time: 12, since: 1, down: true, wide: true },
		{ at: '95%', time: 8, since: 6, down: true, magenta: true }
	];
</script>

<div class="city" aria-hidden="true">
	<div class="light"></div>
	<div class="light magenta"></div>
	<AmbientBackground />
	<div class="signals">
		{#each SIGNALS as { at, time, since, down, back, magenta, wide } (at)}
			<i class:down class:back class:magenta class:wide style:--at={at} style:--time="{time}s" style:--since="-{since}s"></i>
		{/each}
	</div>
</div>

<style>
	.city {
		/* The library's grid: its cells, by the window's width */
		--cell: 40px;
		--colour: var(--dc-link);
		position: fixed;
		inset: 0;
		z-index: -1;
		overflow: hidden;
	}
	.magenta {
		--colour: var(--dc-accent-alt);
	}
	.light {
		position: absolute;
		inset-block-start: -25vh;
		inset-inline-start: 25vw;
		width: 90rem;
		height: 54rem;
		background: radial-gradient(closest-side, color-mix(in srgb, var(--colour) 12%, transparent), transparent);
		animation: wander 26s ease-in-out infinite alternate;
	}
	.light.magenta {
		inset-block: auto -20vh;
		inset-inline-start: -30rem;
		background: radial-gradient(closest-side, color-mix(in srgb, var(--colour) 17%, transparent), transparent);
		animation-duration: 21s;
		animation-direction: alternate-reverse;
	}
	@keyframes wander {
		from {
			transform: translate(-22vw, -6vh);
		}
		to {
			transform: translate(24vw, 14vh);
		}
	}
	/* Bright beside the page's column (page.css), and faint behind its words, which a line would strike out or underline */
	.signals {
		--beside: calc(50% - 34rem);
		--faint: rgb(0 0 0 / 0.12);
		position: absolute;
		inset: 0;
		mask: linear-gradient(to right, black calc(var(--beside) - 4rem), var(--faint) var(--beside), var(--faint) calc(100% - var(--beside)), black calc(100% - var(--beside) + 4rem));
	}
	/* A bright head with a trail behind it, drawn across and turned for one that runs down */
	i {
		--trail: 11rem;
		position: absolute;
		/* On the line, where the browser can find it: the lines are the last pixel of each row and the first of each column */
		inset-block-start: var(--at);
		inset-block-start: calc(round(down, var(--at), var(--cell)) - 1px);
		inset-inline-start: 0;
		width: var(--trail);
		height: 1px;
		background: linear-gradient(to right, transparent, color-mix(in srgb, var(--colour) 65%, transparent));
		animation: across var(--time) linear var(--since) infinite;
	}
	i::after {
		content: '';
		position: absolute;
		inset-block-start: -2px;
		inset-inline-end: -2px;
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--colour);
		box-shadow: 0 0 10px 2px color-mix(in srgb, var(--colour) 60%, transparent);
	}
	i.down {
		inset-block-start: 0;
		inset-inline-start: var(--at);
		inset-inline-start: round(down, var(--at), var(--cell));
		transform-origin: 0 0;
		animation-name: down;
	}
	i.back {
		animation-name: back;
	}
	i.down.back {
		animation-name: up;
	}
	@keyframes across {
		from {
			transform: translateX(calc(-1 * var(--trail)));
		}
		to {
			transform: translateX(calc(100vw + var(--trail)));
		}
	}
	@keyframes back {
		from {
			transform: translateX(100vw) scaleX(-1);
		}
		to {
			transform: translateX(calc(-2 * var(--trail))) scaleX(-1);
		}
	}
	@keyframes down {
		from {
			transform: translateY(calc(-1 * var(--trail))) rotate(90deg);
		}
		to {
			transform: translateY(100vh) rotate(90deg);
		}
	}
	@keyframes up {
		from {
			transform: translateY(calc(100vh + var(--trail))) rotate(-90deg);
		}
		to {
			transform: translateY(0) rotate(-90deg);
		}
	}
	@media (max-width: 768px) {
		.city {
			--cell: 30px;
		}
		i {
			--trail: 7rem;
		}
		.wide {
			display: none;
		}
	}
	@media (max-width: 450px) {
		.city {
			--cell: 25px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.light {
			animation: none;
		}
		i {
			display: none;
		}
	}
	@media (forced-colors: active) {
		.light,
		i {
			display: none;
		}
	}
	:global(:root:has(dialog:modal)) :is(.light, i) {
		animation-play-state: paused;
	}
</style>
