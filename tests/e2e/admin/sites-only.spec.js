import { test, expect } from '../helpers/fixtures.js';
import { dimmCityDice } from '../../../src/lib/server/PortalServer.js';

// Where only sites and the operator open tables (`whoMayOpen: 'sites'`), "Your tables" offers a visitor no way to open one.
test.use({ hubOptions: { diceRules: dimmCityDice, whoMayOpen: 'sites' } });

test('your tables offers no way to open one', async ({ participant, app }) => {
	const visitor = await participant('visitor');
	await visitor.goto(app.url + '/tables');
	await expect(visitor.getByText('No tables in this browser yet')).toBeVisible();
	await expect(visitor.getByRole('link', { name: 'Open a table' })).toHaveCount(0);
});
