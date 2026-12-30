import { test, expect } from '../helpers/fixtures.js';
import { createSession, editorReady, joinSession, openPanel } from '../helpers/portal.js';

// The turn order: the host keeps it in the Players panel, and the board says whose turn it is to everybody.

const said = (page) => page.getByRole('group', { name: 'Turn order' });
const order = (page) => page.getByRole('list', { name: 'Turn order' }).getByRole('listitem');

test('the host sets the order by what each rolled, goes round it, and everybody sees whose turn it is', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const [ari, bo] = [await participant('ari'), await participant('bo')];
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');

	await openPanel(host, 'players');
	await host.getByRole('button', { name: 'Start a turn order' }).click();
	await expect(host.getByLabel('What Ari rolled')).toBeFocused();
	await expect(said(ari)).toContainText('The host is setting the turn order.');
	// Enter goes on to who has no roll yet, then to adding another
	await host.keyboard.type('9');
	await host.keyboard.press('Enter');
	await expect(host.getByLabel('What Bo rolled')).toBeFocused();
	await host.keyboard.type('soon');
	await host.keyboard.press('Enter');
	await expect(order(host).filter({ hasText: 'Bo' })).toContainText('Enter a whole number, up to 9999.');
	await host.getByLabel('What Bo rolled').fill('14');
	await host.keyboard.press('Enter');
	await expect(host.getByLabel('Add to the order')).toBeFocused();
	await host.keyboard.type('Ogre');
	await host.keyboard.press('Enter');
	await expect(host.getByLabel('What Ogre rolled')).toBeFocused();
	await host.keyboard.type('11');
	await host.keyboard.press('Enter');
	await expect(host.getByLabel('Add to the order')).toBeFocused();
	await openPanel(ari, 'players');
	await expect(order(ari)).toHaveText([/Bo\s*14/, /Ogre\s*11/, /Ari\s*9/]);
	await expect(ari.getByRole('button', { name: 'Next turn' })).toHaveCount(0);

	await said(host).getByRole('button', { name: 'First turn' }).click();
	await expect(said(host)).toContainText('Round 1: Bo’s turn, then Ogre');
	await expect(said(bo)).toContainText('Round 1: your turn, then Ogre');
	const next = said(host).getByRole('button', { name: 'Next turn' });
	await next.click();
	await expect(said(ari)).toContainText('Round 1: Ogre’s turn, then yours');
	await expect(order(ari).and(ari.locator('[aria-current="step"]'))).toContainText('Ogre');

	// The ogre is down on its own turn: it is the next one's. A page that comes back is told the same
	await order(host).filter({ hasText: 'Ogre' }).getByRole('button').click();
	await host.getByRole('menuitem', { name: 'Take out of the order' }).click();
	await expect(said(ari)).toContainText('Round 1: your turn, then Bo');
	await ari.reload();
	await editorReady(ari);
	await expect(said(ari)).toContainText('Round 1: your turn, then Bo');
	await next.click();
	await expect(said(bo)).toContainText('Round 2: your turn, then Ari');
	await order(host).filter({ hasText: 'Ari' }).getByRole('button').click();
	await host.getByRole('menuitem', { name: 'Make it their turn' }).click();
	await expect(said(bo)).toContainText('Round 2: Ari’s turn, then yours');

	await host.getByRole('button', { name: 'End the turn order' }).click();
	for (const page of [host, ari, bo]) await expect(said(page)).toHaveCount(0);
	await expect(host.getByRole('button', { name: 'Start a turn order' })).toBeFocused();
});
