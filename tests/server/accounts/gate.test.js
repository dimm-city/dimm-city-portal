import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { COMMANDS, authorize } from '../../../src/lib/server/callers.js';

// The gate for the new caller kind, against every command: a person is the host of the table whose host seat is bound to them, a player
// at one with a seat bound to them, and nobody at any other; a site's table is never theirs; with no table in question they may do
// only what is about themselves.

const person = { kind: 'person', person: 'u-ana' };
const stranger = { kind: 'person', person: 'u-bo' };
const seat = (host) => ({ kind: 'seat', room: 'r', seat: host ? 'host' : 's1', incarnation: 1, host, person: 'u-ana' });
const hostRoom = { id: 'r', owner: null, host: 'u-ana', bound: ['u-cy'] };
const playerRoom = { id: 'r', owner: null, host: 'u-cy', bound: ['u-ana'] };
const siteRoom = { id: 'r', owner: 'site1', host: 'u-ana', bound: ['u-ana'] };
const target = { owner: true, canSee: true };
/** Commands whose gate looks at a participation, which the hub asks of the seat a person is. */
const ABOUT_SEAT = ['values.correct', 'actions.use'];
const about = (room, command) => ({ room, ...(ABOUT_SEAT.includes(command) ? { target, who: ['owner', 'host'] } : {}) });
const allowed = (caller, command, room) => authorize(caller, command, room === undefined ? {} : about(room, command)) === null;

describe('the gate for a signed-in person', () => {
	test('every command is known to the table', () => {
		assert.ok(COMMANDS.length >= 30);
		for (const c of ['account.get', 'account.rename', 'account.signout', 'account.claim', 'providers.list', 'providers.put', 'providers.delete']) assert.ok(COMMANDS.includes(c), c);
	});

	test('at the table they host, a person may do exactly what a host seat may, command by command', () => {
		for (const command of COMMANDS.filter((c) => !ABOUT_SEAT.includes(c))) {
			if (/^(sites|providers|account)\./.test(command) || command === 'rooms.list') continue;
			assert.equal(allowed(person, command, hostRoom), allowed(seat(true), command, { id: 'r', owner: null }), command);
		}
	});

	test('at a table where a seat is bound to them, exactly what a player may', () => {
		for (const command of COMMANDS.filter((c) => !ABOUT_SEAT.includes(c))) {
			if (/^(sites|providers|account)\./.test(command) || command === 'rooms.list') continue;
			assert.equal(allowed(person, command, playerRoom), allowed(seat(false), command, { id: 'r', owner: null }), command);
		}
	});

	test('a person is refused by the same answer a seat gets: 404 for a table that is not theirs, whatever the command', () => {
		for (const command of COMMANDS) {
			if (/^(sites|providers|account)\./.test(command) || command === 'rooms.list') continue;
			for (const room of [{ id: 'r', owner: null, host: 'u-cy', bound: [] }, siteRoom, null]) {
				const who = room === siteRoom ? person : stranger;
				const refused = authorize(who, command, about(room, command));
				assert.equal(refused?.status, 404, `${command} at ${JSON.stringify(room)}`);
			}
		}
	});

	test('a table a site runs is never theirs: even a seat bound to them there gives them nothing', () => {
		for (const command of COMMANDS) {
			if (/^(sites|providers|account)\./.test(command) || command === 'rooms.list') continue;
			assert.equal(authorize(person, command, about(siteRoom, command))?.status, 404, command);
		}
	});

	test('with no table in question a person may list their tables and do what is about themselves, and nothing else', () => {
		const yes = ['rooms.list', 'account.get', 'account.rename', 'account.signout', 'account.claim'];
		for (const command of COMMANDS) assert.equal(allowed(person, command), yes.includes(command), command);
		for (const command of COMMANDS) {
			if (command.startsWith('account.') || command === 'rooms.list') continue;
			assert.equal(authorize(person, command)?.status, 403, command);
		}
	});

	test('the account commands are a person\u2019s alone; the providers\u2019 and the sites\u2019 are the operator\u2019s alone; the operator\u2019s key is unchanged', () => {
		const operator = { kind: 'operator' };
		const site = { kind: 'site', site: 's' };
		for (const command of COMMANDS.filter((c) => c.startsWith('account.'))) {
			for (const caller of [operator, site, seat(true), seat(false)]) assert.equal(authorize(caller, command)?.status, 403, command);
			assert.equal(authorize({ kind: 'none' }, command)?.status, 401);
		}
		for (const command of COMMANDS.filter((c) => c.startsWith('providers.') || c.startsWith('sites.'))) {
			assert.equal(authorize(operator, command), null, command);
			for (const caller of [site, seat(true), seat(false), person]) assert.equal(authorize(caller, command)?.status, 403, command);
		}
		// the same operator and site answers as before for a table command
		assert.equal(authorize(operator, 'rooms.delete', { room: { id: 'r', owner: 'site1' } }), null);
		assert.equal(authorize(site, 'rooms.delete', { room: { id: 'r', owner: 's' } }), null);
		assert.equal(authorize(site, 'rooms.delete', { room: { id: 'r', owner: 'other' } })?.status, 404);
	});

	test('only the site starts a sitting on a site\u2019s table, and a person never hosts one to try', () => {
		assert.equal(authorize(person, 'sittings.start', { room: siteRoom })?.status, 404);
		assert.equal(authorize({ kind: 'operator' }, 'sittings.start', { room: { id: 'r', owner: 's' } })?.status, 403);
		assert.equal(authorize({ kind: 'site', site: 's' }, 'sittings.start', { room: { id: 'r', owner: 's' } }), null);
		assert.equal(authorize(person, 'sittings.start', { room: hostRoom }), null, 'a person hosts their own table, and starts its sittings');
	});

	test('a person who is only a player may not do the host\u2019s work', () => {
		for (const command of ['sittings.start', 'sittings.change', 'seats.put', 'seats.delete', 'seats.invite', 'items.put', 'items.delete', 'gifts.give', 'files.delete']) {
			assert.equal(authorize(person, command, { room: playerRoom })?.status, 403, command);
			assert.equal(authorize(person, command, { room: hostRoom }), null, command);
		}
	});
});
