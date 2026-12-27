<script>
	import Shell from '../manage/Shell.svelte';
</script>

<svelte:head>
	<title>About · Dimm City Portal</title>
</svelte:head>

<Shell title="About Dimm City Portal">
	<section>
		<p>
			A shared table in the browser for any tabletop roleplaying game. The host creates a table and sends the players its
			link. There is nothing to install.
		</p>

		<h2>At the table</h2>
		<ul>
			<li>A shared board: the host draws, writes and adds pictures, and each player moves their own token.</li>
			<li>Fog of war, which the host paints over the board and takes away again.</li>
			<li>Dice, and the recent rolls for everyone to see.</li>
			<li>Chat, and items the host shows to everyone or to one player.</li>
			<li>Scenes: the host saves a board and loads it again for the next session.</li>
		</ul>

		<h2>Made by</h2>
		<ul>
			<li><a href="https://github.com/itlackey" target="_blank" rel="noopener noreferrer">IT Lackey</a>: code and documentation</li>
			<li><a href="https://github.com/Scotto1980" target="_blank" rel="noopener noreferrer">Scotto1980</a>: design</li>
		</ul>
		<p>
			Open source, under the <a href="https://github.com/dimm-city/dimm-city-portal/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT licence</a>.
			Ideas and bug reports are welcome on <a href="https://github.com/dimm-city/dimm-city-portal/issues" target="_blank" rel="noopener noreferrer">GitHub</a>.
		</p>
	</section>
</Shell>

<style>
	section {
		display: grid;
		grid-template-columns: minmax(0, 70ch);
		justify-content: center;
		gap: var(--dc-space-md);
		overflow-wrap: break-word;
	}
	h2 {
		margin-block-start: var(--dc-space-md);
	}
	ul {
		display: grid;
		gap: var(--dc-space-sm);
		padding-inline-start: var(--dc-space-lg);
	}
</style>
