<script>
	// "Your tables" on the front page: the tables this browser holds a seat at, and a signed-in person's on any device.
	// The browser already keeps each seat it was given (the Portal page keeps them to rejoin); each is asked about with the API's
	// own `GET /rooms/{table}`, as that seat, and ended with the same command a site sends. The Portal decides; this only lists
	// what it answers, and with nothing to list or to say it is not there.
	import { Button } from '@dimm-city/ui';
	import { List, ListRow, Menu, Notice, Panel } from '@dimm-city/ui/game';
	import { click } from '../lib/components/attach.js';
	import { heldSeats } from '../lib/components/PortalStore.js';
	import Ask from './manage/Ask.svelte';
	import { call, hostLink, hostPage, opId } from './manage/api.js';
	import { me } from './manage/account.js';
	import { deleting } from '../lib/components/confirm.js';
	import { endMessage, keptWords, NOBODY, stateWords } from './manage/words.js';

	/** `as` is the browser-held seat that proves it (none for a table that is a signed-in person's); `manage` the host's page, for its host alone. @type {{ room: string, name: string, state: string, sitting: string|null, generation: string|null, managed: boolean, kept: boolean, stored: boolean, deletes: string|null, used: number, seats: { name: string, host: boolean, connected: boolean }[], as?: string, manage?: string }[]} */
	let tables = $state([]);
	/** `any`: whether there is a table to list, for the page round it; `null` until that is known. @type {{ any?: boolean|null }} */
	let { any = $bindable(null) } = $props();
	let error = $state('');
	let notice = $state('');
	/** The command under way, '' for none: a second press does nothing. */
	let busy = $state('');
	const PAGE = 8;
	let shown = $state(PAGE);
	/** @type {Ask} */
	let ask;

	$effect(() => {
		if ($me !== undefined) read();
	});

	/**
	 * What the list needs of one table. `used`: the minute it was last used, now while anybody is there; it is told by the day the table is
	 * deleted, which is counted from then, and is 0 for a table that is never deleted. @param {string} room @param {Record<string, any>} answer
	 */
	const listing = (room, { name, state, sitting, generation, managed, kept, stored, deletes, settings, seats }) => ({
		room, name, state, sitting, generation, managed, kept, stored, deletes, seats,
		used: deletes ? Math.floor(Date.parse(deletes) / 60_000) - settings.autoDeleteDays * 1440 : 0
	});

	async function read() {
		const person = $me;
		const answers = await Promise.all(
			heldSeats().map(async ({ room, playerId, secret }) => {
				const as = `Seat ${room}:${playerId}:${secret}`;
				const answer = await call('GET', `/rooms/${encodeURIComponent(room)}`, undefined, as);
				const host = answer.ok && answer.seats?.some((/** @type {{ id: string, host: boolean }} */ s) => s.id === playerId && s.host);
				return answer.ok ? { ...listing(room, answer), as, ...(host ? { manage: hostLink(room, playerId, secret) } : {}) } : null;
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
		// The last used first, and those of the same minute by name
		tables = [...held, ...theirs].sort((a, b) => b.used - a.used || a.name.localeCompare(b.name));
		any = tables.length > 0;
	}

	/**
	 * One command for a table, then the list again. @param {string} what @param {(typeof tables)[number]} table
	 * @param {() => Promise<Record<string, any>>} send @param {string} done
	 */
	async function act(what, table, send, done) {
		if (busy) return;
		busy = what + table.room;
		error = notice = '';
		const answer = await send();
		if (answer.ok) {
			await read();
			notice = done;
		} else error = answer.error;
		busy = '';
	}

	/** @param {(typeof tables)[number]} table */
	const start = (table) => act('start', table, () => call('POST', `/rooms/${encodeURIComponent(table.room)}/sittings`, { op: opId() }, table.as), `The session at ${table.name} has started.`);

	/** @param {(typeof tables)[number]} table */
	const ended = (table) => table.state === 'none' || table.state === 'ended';
	/** What else its host can do with a table. @param {(typeof tables)[number]} table */
	const actions = (table) => [
		{ label: 'Manage table', href: table.manage },
		...(ended(table) && !table.managed ? [{ label: 'Start a session', onselect: () => start(table) }] : []),
		...(!table.kept || !ended(table) ? [{ label: table.kept ? 'End session' : 'Delete table', onselect: () => end(table) }] : [])
	];

	/** Whose table it is, and what goes on there. @param {(typeof tables)[number]} table */
	const about = (table) => {
		const host = table.manage ? 'You are the host' : `Hosted by ${table.seats.find((s) => s.host)?.name ?? 'somebody else'}`;
		const now = stateWords(table);
		return now === NOBODY ? host : `${host}, ${now.charAt(0).toLowerCase()}${now.slice(1)}`;
	};

	/** Ends the session, which deletes a table opened in the browser. @param {(typeof tables)[number]} table */
	async function end(table) {
		const yes = await ask.confirm(table.kept ? { title: 'End session?', message: endMessage(table), yes: 'End session' } : deleting(table.name));
		if (!yes) return;
		const { room, sitting, generation } = table;
		await act('end', table, () => call('PATCH', `/rooms/${encodeURIComponent(room)}/sittings/${sitting}`, { op: opId(), sitting, generation, state: 'ended' }, table.as), table.kept ? `The session at ${table.name} has ended.` : `${table.name} is deleted.`);
	}
</script>

<Ask bind:this={ask} />
{#if error}<Notice tone="danger" role="alert">{error}</Notice>{/if}
{#if tables.length}
	<Panel title="Your tables" flush foot={tables.length > shown ? more : undefined}>
		<List>
			{#each tables.slice(0, shown) as table (table.room)}
				<ListRow title={table.name} line={about(table)} says={table.manage ? keptWords(table, 30) : ''}>
					{#snippet trail()}
						<!-- The page is loaded anew: the Portal reads the table to join when it loads, and this is that page already -->
						<Button variant="outline" href="/?mode=join&session={encodeURIComponent(table.room)}" aria-label="Open {table.name}" data-sveltekit-reload="">Open</Button>
						<!-- Without a menu its room stays, so the Open buttons stand in one line -->
						{#if table.manage}<Menu label="More for {table.name}" items={actions(table)} />{:else if tables.some((t) => t.manage)}<span class="no-menu"></span>{/if}
					{/snippet}
				</ListRow>
			{/each}
		</List>
	</Panel>
{/if}
<!-- Under the list, which stays where it is -->
{#if notice}<Notice tone="success" role="status">{notice}</Notice>{/if}
{#snippet more()}<Button variant="outline" {...click(() => (shown += PAGE))}>Show more</Button>{/snippet}

<style>
	/* As wide as the menu stands in the row (page.css) */
	.no-menu {
		inline-size: calc((1.25rem + var(--dc-target-min)) / 2);
	}
</style>
