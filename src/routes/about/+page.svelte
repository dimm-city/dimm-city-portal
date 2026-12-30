<script>
	import { Panel } from '@dimm-city/ui/game';
	import Shell from '../manage/Shell.svelte';
</script>

<svelte:head>
	<title>About · Dimm City Portal</title>
</svelte:head>

<Shell title="About Dimm City Portal">
	<p>
		A shared table in the browser for any tabletop roleplaying game. The host creates a table and sends the players its link.
		There is nothing to install.
	</p>
	<div class="parts">
		<Panel title="At the table">
			<ul>
				<li>A shared board: the host’s map with its squares, tokens for the players and for everyone they meet, drawings and notes.</li>
				<li>Pointing at a place and measuring a distance, seen by everyone.</li>
				<li>Fog of war, which the host paints over the board and takes away again.</li>
				<li>Dice for everyone to see, or rolled in secret.</li>
				<li>A turn order that says whose turn it is and who is next.</li>
				<li>Characters, with the values, abilities and gear of the rule set the table plays by.</li>
				<li>Chat, with everyone or with one person, and handouts the host shows to everyone or to some.</li>
				<li>Scenes: a board for each place, prepared by the host alone and shown when it is ready.</li>
			</ul>
		</Panel>
		<Panel title="Made by">
			<ul>
				<li><a href="https://github.com/itlackey" target="_blank" rel="noopener noreferrer">IT Lackey</a>: code and documentation</li>
				<li><a href="https://github.com/Scotto1980" target="_blank" rel="noopener noreferrer">Scotto1980</a>: design</li>
			</ul>
			<p>
				Open source, under the <a href="https://github.com/dimm-city/dimm-city-portal/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT licence</a>.
				Ideas and bug reports are welcome on <a href="https://github.com/dimm-city/dimm-city-portal/issues" target="_blank" rel="noopener noreferrer">GitHub</a>.
			</p>
			<p>
				<a href="https://github.com/dimm-city/dimm-city-portal" target="_blank" rel="noopener noreferrer">Source code</a>
				· <a href="https://dimm.city" target="_blank" rel="noopener noreferrer">Dimm City</a>
			</p>
		</Panel>
	</div>
</Shell>

<style>
	.parts {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		gap: var(--dc-space-lg);
	}
	@media (min-width: 56rem) {
		.parts {
			grid-template-columns: minmax(0, 1fr) 22rem;
		}
	}
	ul {
		display: grid;
		gap: var(--dc-space-sm);
		padding-inline-start: var(--dc-space-lg);
	}
</style>
