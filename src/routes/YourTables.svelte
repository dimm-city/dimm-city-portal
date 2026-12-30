<script>
	// "Your tables" on the front page: the tables this browser holds a seat at, and a signed-in person's on any device.
	// The browser already keeps each seat it was given (the Portal page keeps them to rejoin); each is asked about with the API's
	// own `GET /rooms/{table}`, as that seat, and ended with the same command a site sends. The Portal decides; this only lists
	// what it answers, and with nothing to list it is not there.
	import { Button } from '@dimm-city/ui';
	import { GameCard, QuietLink } from '@dimm-city/ui/game';
	import { click } from '../lib/components/attach.js';
	import { heldSeats } from '../lib/components/PortalStore.js';
	import { tellNews, toast } from '../lib/components/toast.js';
	import Ask from './manage/Ask.svelte';
	import { askAs, call, hostPage, opId } from './manage/api.js';
	import { me } from './manage/account.js';
	import { deleting } from '../lib/components/confirm.js';
	import { endMessage, keptWords, stateWords } from './manage/words.js';

	/** `as` is the browser-held seat that proves it (none for a table that is a signed-in person's); `manage` the host's page, for its host alone. @type {{ room: string, name: string, state: string, sitting: string|null, generation: string|null, managed: boolean, kept: boolean, stored: boolean, deletes: string|null, used: number, seats: { name: string, host: boolean, connected: boolean }[], as?: string, manage?: string }[]} */
	let tables = $state([]);
	/** `count`: how many tables there are to list, for the page round them; `null` until that is known. @type {{ count?: number|null }} */
	let { count = $bindable(null) } = $props();
	/** The command under way, '' for none: a second press does nothing. */
	let busy = $state('');
	const PAGE = 6;
	let shown = $state(PAGE);
	/** @type {Ask} */
	let ask;

	$effect(() => {
		if ($me !== undefined) read();
	});

	/**
	 * What the list needs of one table. `used`: when it was last used, and after every such moment while anybody is there.
	 * @param {string} room @param {Record<string, any>} answer
	 */
	const listing = (room, { name, state, sitting, generation, managed, kept, stored, deletes, active, seats }) => ({
		room, name, state, sitting, generation, managed, kept, stored, deletes, seats,
		used: seats?.some((/** @type {{ connected: boolean }} */ s) => s.connected) ? Infinity : (Date.parse(active) || 0)
	});

	async function read() {
		const person = $me;
		const answers = await Promise.all(
			heldSeats().map(async (seat) => {
				const { as, table, host } = await askAs(seat);
				return table.ok ? { ...listing(seat.room, table), as, ...(host ? { manage: hostPage(seat.room) } : {}) } : null;
			})
		);
		const held = answers.filter((t) => t !== null);
		// A signed-in person's tables, on any device: each read as the person, and none twice.
		const listed = person ? ((await call('GET', '/accounts/rooms')).rooms ?? []) : [];
		const theirs = (
			await Promise.all(
				listed.map(async (/** @type {{ room: string, role: string }} */ r) => {
					const answer = await call('GET', `/rooms/${encodeURIComponent(r.room)}`);
					return answer.ok && !held.some((h) => h.room === r.room) ? { ...listing(r.room, answer), ...(r.role === 'host' ? { manage: hostPage(r.room) } : {}) } : null;
				})
			)
		).filter((t) => t !== null);
		// Those with somebody at them first, by name, then the last used
		tables = [...held, ...theirs].sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
		count = tables.length;
	}

	/**
	 * One command for a table, then the list again. @param {string} what @param {(typeof tables)[number]} table
	 * @param {() => Promise<Record<string, any>>} send @param {string} done
	 */
	async function act(what, table, send, done) {
		if (busy) return;
		busy = what + table.room;
		tellNews('');
		const answer = await send();
		if (answer.ok) {
			await read();
			tellNews(done);
		} else toast.push(answer.error, { classes: ['warning'] });
		busy = '';
	}

	/** @param {(typeof tables)[number]} table */
	const start = (table) => act('start', table, () => call('POST', `/rooms/${encodeURIComponent(table.room)}/sittings`, { op: opId() }, table.as), `The session at ${table.name} has started.`);

	/** @param {(typeof tables)[number]} table */
	const ended = (table) => table.state === 'none' || table.state === 'ended';
	/** Whose table it is. @param {(typeof tables)[number]} table */
	const whose = (table) => [table.manage ? 'You are the host.' : `Hosted by ${table.seats.find((s) => s.host)?.name ?? 'somebody else'}.`, table.manage ? keptWords(table, 30) : ''].join(' ').trim();

	/** Ends the session, which deletes a table opened in the browser. @param {(typeof tables)[number]} table */
	async function end(table) {
		const yes = await ask.confirm(table.kept ? { title: 'End session?', message: endMessage(table), yes: 'End session' } : deleting(table.name));
		if (!yes) return;
		const { room, sitting, generation } = table;
		await act('end', table, () => call('PATCH', `/rooms/${encodeURIComponent(room)}/sittings/${sitting}`, { op: opId(), sitting, generation, state: 'ended' }, table.as), table.kept ? `The session at ${table.name} has ended.` : `${table.name} is deleted.`);
	}
</script>

<Ask bind:this={ask} />
{#if tables.length}
	<div class="cards">
		{#each tables.slice(0, shown) as table, index (table.room)}
			<GameCard title={table.name} headingLevel={2} description={whose(table)} meta={stateWords(table)} {index}>
				{#snippet actions(id)}
					<!-- The first is the table last played at: opening it is the page's one filled button -->
					<!-- The page is loaded anew: the Portal reads the table to join when it loads, and this is that page already -->
					<Button variant={index ? 'outline' : 'primary'} href="/?mode=join&session={encodeURIComponent(table.room)}" aria-describedby={id} data-sveltekit-reload="">Open</Button>
				{/snippet}
				{#snippet secondary(id)}
					{#if table.manage}
						<QuietLink href={table.manage} aria-describedby={id}>Manage</QuietLink>
						{#if ended(table) && !table.managed}<Button variant="outline" aria-describedby={id} {...click(() => start(table))}>Start a session</Button>{/if}
						{#if !table.kept || !ended(table)}<button type="button" class="dcg-game-card__link" data-dc-focus aria-describedby={id} {...click(() => end(table))}>{table.kept ? 'End session' : 'Delete table'}</button>{/if}
					{/if}
				{/snippet}
			</GameCard>
		{/each}
	</div>
	{#if tables.length > shown}<div class="do"><Button variant="outline" {...click(() => (shown += PAGE))}>Show more</Button></div>{/if}
{/if}

<style>
	.cards {
		/* A name somebody typed is set in the label face: the brush face has only capitals and few letters of other languages */
		--dcg-type-gamecard-title: 700 var(--dc-size-5) / 1.25 var(--dc-font-label);
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--dc-space-lg);
	}
	/* Two or three to a line, and never one alone on the last: what is left over shares a line or two evenly */
	@media (42rem <= width < 62rem) {
		.cards {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			> :global(:last-child:nth-child(odd)) {
				grid-column: 1 / -1;
			}
		}
	}
	@media (min-width: 62rem) {
		.cards {
			grid-template-columns: repeat(6, minmax(0, 1fr));
			> :global(*) {
				grid-column: span 2;
			}
			> :global(:nth-child(3n + 1):is(:nth-last-child(2), :nth-last-child(4))),
			> :global(:nth-child(3n + 1):is(:nth-last-child(2), :nth-last-child(4)) ~ *) {
				grid-column: span 3;
			}
			> :global(:only-child) {
				grid-column: 1 / -1;
			}
		}
	}
	/* The library's inset on a phone is as deep as the frame's notch: a name would touch it */
	.cards :global(.dcg-game-card__body) {
		padding: var(--dc-space-lg);
	}
	/* The filled button is a little higher than an outline: the line under the buttons is the same in every card of a row */
	.cards :global(.dcg-game-card__actions) {
		align-self: stretch;
		justify-content: space-between;
	}
	/* Its words end where the button over them does */
	.cards :global(button.dcg-game-card__link) {
		margin-inline-end: calc(-1 * var(--dc-space-xs));
	}
	/* As every link that stands alone (styles.css): underlined under the pointer */
	.cards :global(.dcg-game-card__link:not(:hover)) {
		text-decoration: none;
	}
</style>
