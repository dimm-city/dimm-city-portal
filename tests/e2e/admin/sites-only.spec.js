import { test, expect } from '../helpers/fixtures.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// Where only sites and the operator open tables (`whoMayOpen: 'sites'`), "Your tables" offers a visitor no way to open one.
test.use({ hubOptions: { ruleSets: [dimmCity], whoMayOpen: 'sites' } });

test('your tables offers no way to open one', async ({ participant, app }) => {
	const visitor = await participant('visitor');
	await visitor.goto(app.url + '/tables');
	await expect(visitor.getByText('No tables in this browser yet')).toBeVisible();
	await expect(visitor.getByRole('link', { name: 'Create a table' })).toHaveCount(0);
});

test('the front page says who creates tables, and lets a visitor join one', async ({ participant, app }) => {
	const visitor = await participant('visitor');
	await visitor.goto(app.url);
	await expect(visitor.getByText('Tables here are created by sites and the operator.')).toBeVisible();
	await expect(visitor.getByLabel('Table name')).toBeHidden();
	await visitor.getByRole('button', { name: 'join a table' }).click();
	await expect(visitor.getByLabel('Table ID')).toBeVisible();
});
