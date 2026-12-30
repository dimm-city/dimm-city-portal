import { test, expect } from '../helpers/fixtures.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// Where only sites and the operator open tables (`whoMayOpen: 'sites'`), the front page offers a visitor no way to open one.
test.use({ hubOptions: { ruleSets: [dimmCity], whoMayOpen: 'sites' } });

test('the front page says who creates tables, and lets a visitor join one', async ({ participant, app }) => {
	const visitor = await participant('visitor');
	await visitor.goto(app.url);
	await expect(visitor.getByText('You can’t create a table here. To join one, open its invite link.')).toBeVisible();
	await expect(visitor.getByLabel('Table name')).toBeHidden();
	await visitor.getByRole('button', { name: 'Join a table' }).click();
	await expect(visitor.getByLabel('Invite link')).toBeVisible();
});
