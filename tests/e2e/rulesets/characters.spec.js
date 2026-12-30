import { test, expect } from '../helpers/fixtures.js';
import { createSession, joinSession, openPanel, toasts } from '../helpers/portal.js';

// The characters of a table opened in the browser: its people write them, with no site behind the table.

const panelOf = (page) => page.getByRole('region', { name: 'Characters', exact: true });
const character = (page, name) => panelOf(page).getByRole('listitem').filter({ hasText: name });
const values = (page, name) => character(page, name).getByLabel(`Values of ${name}`);
const press = (scope, name) => scope.getByRole('button', { name, exact: true }).click();
/** Open one of the forms under Actions. */
async function form(page, name, label) {
	const one = character(page, name);
	if (!(await one.getByLabel('Action', { exact: true }).isVisible())) await one.getByText(/^Actions/).click();
	await one.getByLabel('Action', { exact: true }).selectOption(label);
	return one;
}

test('a player writes a character and its sheet, the host deals the damage and takes it back, and the chat tells it', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	await openPanel(host, 'characters');
	await expect(panelOf(host)).toContainText('nobody has joined yet');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await openPanel(ari, 'characters');
	await expect(panelOf(ari)).toContainText('You have no character here yet.');

	await press(panelOf(ari), 'Add a character');
	await expect(panelOf(ari).getByLabel('Name')).toBeFocused();
	await press(panelOf(ari), 'Add character');
	await expect(panelOf(ari).getByLabel('Name')).toHaveAccessibleDescription('Name: enter 1 to 60 characters.');
	await panelOf(ari).getByLabel('Name').fill('Vex');
	await panelOf(ari).getByLabel('HP').fill('9');
	await panelOf(ari).getByLabel('AP').fill('4');
	await press(panelOf(ari), 'Add character');
	await expect(values(ari, 'Vex')).toHaveText(/HP\s*9\s*AP\s*4\s*Dream Credits\s*0/);
	await expect(character(ari, 'Vex').locator('[data-name]')).toBeFocused();
	await expect(character(host, 'Vex')).toContainText('Played by Ari');

	const vex = await form(ari, 'Vex', 'Add an ability');
	await vex.getByLabel('Ability', { exact: true }).fill('Veil');
	await vex.getByLabel('AP cost').fill('1');
	await press(vex, 'Add ability');
	await vex.getByText('Abilities (1)').click();
	await press(vex, 'Use Veil');
	await expect(values(ari, 'Vex')).toContainText(/AP\s*3/);

	const his = await form(host, 'Vex', 'Damage');
	await his.getByLabel('HP lost').fill('20');
	await press(his, 'Damage');
	await expect(values(ari, 'Vex')).toContainText(/HP\s*0/);
	await expect.poll(() => toasts(ari)).toContain('Vex: Took 20 HP of damage and is down.');
	await press(his, 'Undo: Vex lost 9 HP.');
	await expect(values(ari, 'Vex')).toContainText(/HP\s*9/);

	// What happened to the sheet is news to its player, who had the chat closed; the host did it
	await expect(ari.getByRole('button', { name: 'Chat, 2 unread' })).toBeVisible();
	await openPanel(ari, 'chat');
	const lines = ari.getByRole('log').getByRole('listitem');
	await expect(lines).toHaveText([/^Ari joined the table\./, /^Ari added Vex\./, /^Vex: Ability added: Veil\..*by Ari/, /^Vex: Used Veil\. AP\s3 \(was\s4\)\./, /^Vex: Took 20 HP of damage and is down\. HP\s0 \(was\s9\)\..*by Dana, to you only/, /^Vex: HP\s9 \(was\s0\)\./]);
});

test('the host adds a character for a player, renames it and removes it, with the keyboard kept in the panel', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	for (const name of ['Ari', 'Bo']) await joinSession(await participant(name), app.url, id, name);
	await openPanel(host, 'characters');
	const panel = panelOf(host);
	await press(panel, 'Add a character');
	await panel.getByLabel('Played by').selectOption('Bo');
	await panel.getByLabel('Name').fill('Mo');
	await press(panel, 'Add character');
	await expect(character(host, 'Mo')).toContainText('Played by Bo');

	await press(panel, 'Mo');
	await host.getByRole('menuitem', { name: 'Rename' }).click();
	await expect(panel.getByLabel('Name')).toHaveValue('Mo');
	await panel.getByLabel('Name').fill('Moss');
	await press(panel, 'Save');
	await expect(character(host, 'Moss').locator('[data-name]')).toBeFocused();

	await press(panel, 'Moss');
	await host.getByRole('menuitem', { name: 'Remove character' }).click();
	await expect(character(host, 'Moss')).toHaveCount(0);
	await expect(panel).toContainText('No characters yet.');
	await expect(panel).toBeFocused();
});
