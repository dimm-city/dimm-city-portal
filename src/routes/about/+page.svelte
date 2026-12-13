<svelte:head>
	<title>Dimm City Portal</title>
</svelte:head>
<h1><small>About the</small>Dimm City Portal</h1>
<section>
	<p>
		Welcome to the <strong>Dimm City Portal</strong>, an innovative, open-source platform designed
		for enthusiasts and players of tabletop roleplaying games (TTRPGs). The portal makes it easy to
		play your favorite TTRPG adventures directly in your web browser—no complicated setups or
		subscriptions required.
	</p>

	<h3>Check out the demo</h3>
	<ul>
		<li>
			<strong>Web-Based Gameplay:</strong> Enjoy your favorite TTRPGs directly in your web browser, eliminating
			the need for additional software or installations.
		</li>
		<li>
			<strong>Seamless Multiplayer:</strong> Invite friends to join your gaming sessions with effortless
			multiplayer support for an engaging, collaborative experience.
		</li>
		<li>
			<strong>User-Friendly Interface:</strong> Navigate through an intuitive interface designed to keep
			the focus on the adventure, not the technology.
		</li>
	</ul>

	<h3>Join the Adventure</h3>
	<p>
		Dive into a new realm of TTRPG experiences with Dimm City Portal. Whether you're a seasoned
		player or new to the world of roleplaying games, our platform offers a seamless and enjoyable
		way to embark on your next adventure.
	</p>

	<h3>Get Involved</h3>
	<p>
		Dimm City Portal is an open-source project driven by a passionate community. We're always
		looking for new contributors to help improve and expand the platform. Whether you're a
		developer, designer, or simply a TTRPG enthusiast with ideas, we'd love to hear from you!
	</p>
	<h3>Meet Our Contributors ✨</h3>
	<p>We are proud to showcase the amazing people who make Dimm City Portal possible:</p>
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

	<h3>License</h3>
	<p>
		Dimm City Portal is licensed under the <a
			href="https://creativecommons.org/licenses/by-sa/4.0/?ref=chooser-v1"
			target="_blank"
			rel="license noopener noreferrer"
			>Creative Commons Attribution-ShareAlike 4.0 International License (CC BY-SA 4.0)</a
		>. This means you are free to use, share, and adapt this work as long as you attribute the
		original authors. See the
		<a
			href="https://raw.githubusercontent.com/dimm-city/dimm-city-portal/refs/heads/main/LICENSE"
			target="_blank">LICENSE</a
		> file for details.
	</p>
</section>

<style>
	/* The body font, for this page: it has no portal to register it. The portal's page must not declare it too,
	   or the library's own faces and these would both be there and the font would not count as loaded. */
	@font-face {
		font-family: 'Titillium Web';
		font-style: normal;
		font-weight: 400;
		font-display: swap;
		src: url('/assets/titillium-web-latin-400-normal.woff2') format('woff2');
		unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
	}
	@font-face {
		font-family: 'Titillium Web';
		font-style: normal;
		font-weight: 400;
		font-display: swap;
		src: url('/assets/titillium-web-latin-ext-400-normal.woff2') format('woff2');
		unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
	}
	@font-face {
		font-family: 'Titillium Web';
		font-style: normal;
		font-weight: 600;
		font-display: swap;
		src: url('/assets/titillium-web-latin-600-normal.woff2') format('woff2');
		unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
	}
	@font-face {
		font-family: 'Titillium Web';
		font-style: normal;
		font-weight: 600;
		font-display: swap;
		src: url('/assets/titillium-web-latin-ext-600-normal.woff2') format('woff2');
		unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
	}
	@font-face {
		font-family: 'Titillium Web';
		font-style: normal;
		font-weight: 700;
		font-display: swap;
		src: url('/assets/titillium-web-latin-700-normal.woff2') format('woff2');
		unicode-range: U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD;
	}
	@font-face {
		font-family: 'Titillium Web';
		font-style: normal;
		font-weight: 700;
		font-display: swap;
		src: url('/assets/titillium-web-latin-ext-700-normal.woff2') format('woff2');
		unicode-range: U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF;
	}

	section {
		min-height: 100dvh;
		margin-inline: var(--dc-space-md);
		margin-block-end: var(--dc-space-md);
		position: relative;
		background: rgba(255, 255, 255, 0.1);
	}

	small {
		display: block;
		font-size: 0.5rem;
	}
	h1 {
		text-align: center;
		margin-block: var(--dc-space-lg);
	}
	h3 {
		margin-block: var(--dc-space-md);
	}

	section {
		min-height: 50svh;
		place-self: center;
		margin-top: var(--dc-space-md);
		padding: var(--dc-space-md);
		display: grid;
		/* The window's width, not the widest word's: text wraps inside it at any text size */
		grid-template-columns: minmax(0, 1fr);
		overflow-wrap: break-word;

		background: var(--color-bg-transparent);
		border: 1px solid var(--dc-surface-raised);
		backdrop-filter: var(--filter-backdrop);
		box-shadow: var(--shadow-accent-two);
		border-radius: var(--dc-card-radius);
		transition:
			background var(--transition-speed),
			box-shadow var(--transition-speed);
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
	li {
		margin-left: var(--dc-space-md);
	}

	@container (max-width: 400px) {
		h3 {
			font-size: min(0.8rem, 4.75cqi);
		}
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
			backdrop-filter: none;
		}
	}
</style>
