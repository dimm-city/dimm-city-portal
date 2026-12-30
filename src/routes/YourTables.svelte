<script>
	// "Your tables" on the front page: the tables this browser holds a seat at, and a signed-in person's on any device.
	// The browser already keeps each seat it was given (the Portal page keeps them to rejoin); each is asked about with the API's
	// own `GET /rooms/{table}`, as that seat, and ended with the same command a site sends. The Portal decides; this only lists
	// what it answers, and with nothing to list it is not there.
	import { Button } from '@dimm-city/ui';
	import { List, ListRow, Menu, Panel } from '@dimm-city/ui/game';
	import { danger } from '../lib/components/DangerMark.svelte';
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

	/** What its host does with a table, besides playing at it. @param {(typeof tables)[number]} table */
	const more = (table) => [
		{ label: 'Manage table', onselect: () => window.location.assign(/** @type {string} */ (table.manage)) },
		...(ended(table) && !table.managed ? [{ label: 'Start a session', onselect: () => start(table) }] : []),
		...(!table.kept || !ended(table) ? [{ label: table.kept ? 'End session' : 'Delete table', icon: danger, onselect: () => end(table) }] : [])
	];
</script>

<Ask bind:this={ask} />
{#if tables.length}
	<div class="tables">
		<Panel labelledby="your-tables" flush>
			<List>
				{#each tables.slice(0, shown) as table, index (table.room)}
					<ListRow title={table.name} line="{whose(table)} {stateWords(table)}.">
						{#snippet trail()}
							{#if table.manage}<Menu label={table.name} items={more(table)} />{/if}
							<!-- The first is the table last played at: opening it is the page's one filled button -->
							<!-- The page is loaded anew: the Portal reads the table to join when it loads, and this is that page already -->
							<Button variant={index ? 'outline' : 'primary'} href="/?mode=join&session={encodeURIComponent(table.room)}" aria-label="Open {table.name}" data-sveltekit-reload="">Open</Button>
						{/snippet}
					</ListRow>
				{/each}
			</List>
		</Panel>
	</div>
	{#if tables.length > shown}<div class="do"><Button variant="outline" {...click(() => (shown += PAGE))}>Show more</Button></div>{/if}
{/if}

<style>
	/* A table's name is what is looked for */
	.tables :global(.dcg-row__title) {
		font: var(--dcg-type-panel-title);
		letter-spacing: var(--dcg-tracking-caps);
		text-transform: uppercase;
	}
	.tables :global(.dcg-row[class]) {
		padding-block: var(--dc-space-lg);
	}
	.tables :global(.dcg-row__line[class]) {
		margin-block-start: var(--dc-space-xs);
		text-wrap: balance;
	}
	/* The buttons are one column, the filled one too */
	.tables :global(.dcg-row__trail > .dc-button) {
		inline-size: 7.5rem;
	}
	@media (max-width: 30rem) {
		.tables :global(.dcg-row__trail > .dc-button) {
			--dc-button-mark-display: none;
			--dc-button-mark-gap: 0px;
			inline-size: 5.5rem;
		}
	}
</style>
