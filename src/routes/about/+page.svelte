<svelte:head>
	<title>About · Dimm City Portal</title>
</svelte:head>
<main>
<h1><small>About the</small>Dimm City Portal</h1>
<section>
	<p>
		The <strong>Dimm City Portal</strong> is a shared table in the browser for any tabletop roleplaying game. The host opens
		a table and sends the players its link; there is nothing to install.
	</p>

	<h2>At the table</h2>
	<ul>
		<li>A shared board: the host draws, writes and puts pictures on it, and each player moves their own token.</li>
		<li>Fog of war, which the host paints over the board and takes away again.</li>
		<li>Dice, and the recent rolls for everyone to see.</li>
		<li>Chat, and handouts the host shows to everyone or to one player.</li>
		<li>Save scene and Load scene, which keep the host's preparation between sessions.</li>
	</ul>

	<h2>Get involved</h2>
	<p>
		The Portal is open source. Ideas, bug reports and changes are welcome on
		<a href="https://github.com/dimm-city/dimm-city-portal" target="_blank" rel="noopener noreferrer">GitHub</a>.
	</p>
	<h2>Contributors</h2>
	<!-- ALL-CONTRIBUTORS-LIST:START - Do not remove or modify this section -->
	<table>
		<tbody>
			<tr>
				<td align="center" valign="top" width="14.28%">
					<a href="https://github.com/itlackey">
						<img
							src="https://avatars.githubusercontent.com/u/6414031?v=4?s=100"
							width="100px;"
							alt="IT Lackey"
						/><br />
						<sub><b>IT Lackey</b></sub>
					</a>
					<br />
					<a
						href="https://github.com/dimm-city/dimm-city-portal/commits?author=itlackey"
						title="Code">💻</a
					>
					<a
						href="https://github.com/dimm-city/dimm-city-portal/commits?author=itlackey"
						title="Documentation">📖</a
					>
				</td>
				<td align="center" valign="top" width="14.28%">
					<a href="https://github.com/Scotto1980">
						<img
							src="https://avatars.githubusercontent.com/u/99844122?v=4?s=100"
							width="100px;"
							alt="Scotto1980"
						/><br />
						<sub><b>Scotto1980</b></sub>
					</a>
					<br />
					<a href="#design-Scotto1980" title="Design">🎨</a>
				</td>
			</tr>
		</tbody>
	</table>
	<!-- ALL-CONTRIBUTORS-LIST:END -->
	<p>
		This project follows the <a href="https://github.com/all-contributors/all-contributors"
			>all-contributors</a
		> specification. Contributions of any kind are welcome!
	</p>

	<h2>License</h2>
	<p>
		Dimm City Portal is licensed under the MIT License. See the
		<a
			href="https://raw.githubusercontent.com/dimm-city/dimm-city-portal/refs/heads/main/LICENSE"
			target="_blank">LICENSE</a
		> file for details.
	</p>
</section>
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}
	section {
		margin-inline: var(--dc-space-md);
		margin-block-end: var(--dc-space-md);
		position: relative;
	}

	h1 {
		text-align: center;
		margin-block: var(--dc-space-lg);
	}
	h2 {
		margin-block: var(--dc-space-md);
	}

	section {
		min-height: 50svh;
		place-self: center;
		margin-top: var(--dc-space-md);
		padding: var(--dc-card-padding);
		display: grid;
		/* The window's width, not the widest word's: text wraps inside it at any text size */
		grid-template-columns: minmax(0, 1fr);
		overflow-wrap: break-word;

		/* The library card's look, from its tokens: a raised fill and the accent edge at the start */
		background: var(--dc-card-fill);
		border: var(--dc-card-border);
		border-inline-start: var(--dc-card-edge);
		border-radius: var(--dc-card-radius);
	}
	p {
		padding-left: var(--dc-space-sm);
		padding-bottom: var(--dc-space-md);
	}
	p:first-of-type {
		padding: 0;
	}
	ul {
		margin-left: var(--dc-space-xl);
	}
	/* A link in running text is told by its line too, not by its colour alone */
	p a {
		text-decoration: underline;
	}
	li {
		margin-left: var(--dc-space-md);
	}

	/* A narrow window with large text (up to 312 px at the browser's default text size, 624 px at twice
	   it): the frame and the list indents give their room to the text */
	@media (max-width: 19.5em) {
		section {
			margin-inline: var(--dc-space-xs);
			padding: var(--dc-space-sm);
		}
		ul {
			margin-left: var(--dc-space-md);
		}
		li {
			margin-left: var(--dc-space-sm);
		}
	}
	/* In forced colours decorative layers behind text go, so text sits on Canvas with no backplates */
	@media (forced-colors: active) {
		section {
			background: Canvas;
			/* A line all round, as the library card draws it in forced colours (its edge is only at the start) */
			outline: var(--dc-hairline-width) solid CanvasText;
			outline-offset: calc(-1 * var(--dc-hairline-width));
		}
	}
</style>
