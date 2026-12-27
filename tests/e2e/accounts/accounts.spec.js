import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import { createSession } from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// Accounts on a standalone Portal (docs/accounts.md): the providers on /settings, signing in, "Your tables" on any device, hosting without a
// host link. The providers are stand-ins that bounce the browser straight back with a code, as a provider that has the person's consent
// would; nothing reaches the network. The tests of a file share one hub, so they run one after another.

test.describe.configure({ mode: 'serial' });

/** Who the stand-in providers say the next person is: set by each test before it signs in. */
const next = { subject: 'sub', name: 'Person' };
const bounce = {
	start: ({ redirectUri, state }) => `${redirectUri}?code=ok&state=${state}`,
	finish: async () => ({ subject: next.subject, name: next.name })
};
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-accounts-'));
test.afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));
test.use({ hubOptions: { ruleSets: [dimmCity], storage: createFileStorage(directory), accounts: { clients: { google: bounce, itch: bounce } } } });

const SECRET = 'e2e-client-secret-value';

async function operatorOpensSettings(page, app) {
	await app.hub.ready;
	await page.goto(app.url + '/settings');
	await page.getByRole('button', { name: 'Set up sign-in' }).click();
	await page.getByLabel('Operator key').fill(app.hub.operatorKey);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await expect(page.locator('[data-provider="google"]')).toBeVisible();
}

/** Sign in on the account page as the person the bounce answers with. */
async function signIn(page, app, name) {
	await page.goto(app.url + '/account');
	await page.getByRole('link', { name: 'Sign in with Google' }).click();
	await expect(page).toHaveURL(app.url + '/account');
	await expect(page.getByRole('link', { name: `${name}, your account` })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Signed in with Google' })).toBeVisible();
}

/** A visitor with no provider on sees no sign-in anywhere. */
test('with no provider on, a Portal is as it was: no sign-in control, and the account page says so', async ({ participant, app }) => {
	const visitor = await participant('guest');
	await visitor.goto(app.url);
	await expect(visitor.getByLabel('Rule set')).toBeVisible();
	await expect(visitor.getByRole('link', { name: /Sign in/ })).toHaveCount(0);
	await visitor.goto(app.url + '/account');
	await expect(visitor.getByText('Signing in is not turned on here')).toBeVisible();
});

test('the operator turns a provider on; the redirect address is shown, the secret never again; turning it off removes it', async ({ participant, app }) => {
	const operator = await participant('operator', { manualConfirm: true });
	await operatorOpensSettings(operator, app);
	const google = operator.locator('[data-provider=google]');
	await google.getByRole('button', { name: 'Set up Google' }).click();
	await expect(google.getByLabel('Redirect address')).toHaveValue(`${app.url}/portal-api/accounts/google/callback`);
	await google.getByLabel('Client ID').fill('the-client-id');
	await google.getByLabel('Client secret').fill(SECRET);
	await google.getByRole('button', { name: 'Turn on', exact: true }).click();
	await expect(operator.getByText('People can sign in with Google.')).toBeVisible();
	await expect(google).toContainText('On');
	// the secret is not in the page, its fields, its storage or what the Portal answers
	await google.getByRole('button', { name: 'Change Google' }).click();
	await expect(google.getByLabel('Client secret')).toHaveValue('');
	await expect(google.getByLabel('Client secret')).toHaveAccessibleDescription('Leave this empty to keep the secret you saved.');
	expect(await operator.content()).not.toContain(SECRET);
	expect(await operator.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toContain(SECRET);
	expect(JSON.stringify((await operator.request.get(`${app.url}/portal-api/accounts/providers`)).status())).toBe('200');
	expect(await (await operator.request.get(`${app.url}/portal-api/accounts/providers`)).text()).not.toContain(SECRET);
	expect(await (await operator.request.get(`${app.url}/portal-api/portal`)).text()).not.toContain(SECRET);
	// only a visitor is told that Google is on
	const visitor = await participant('guest');
	await visitor.goto(app.url);
	await visitor.getByRole('link', { name: 'Sign in', exact: true }).click();
	await expect(visitor.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
	await expect(visitor.getByRole('link', { name: /itch/ })).toHaveCount(0);
	// Turning it off is asked first, as what was entered goes with it: Cancel leaves it on
	const question = operator.getByRole('dialog', { name: 'Turn off sign-in?' });
	await google.getByRole('button', { name: 'Turn off Google' }).click();
	await expect(question).toContainText('What you entered here is deleted.');
	await question.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect(google.getByRole('button', { name: 'Turn off Google' })).toBeVisible();
	await google.getByRole('button', { name: 'Turn off Google' }).click();
	await question.getByRole('button', { name: 'Turn off', exact: true }).click();
	await expect(operator.getByText('Sign-in with Google is off.')).toBeVisible();
	await visitor.reload();
	await expect(visitor.getByRole('link', { name: /Sign in with/ })).toHaveCount(0);
	// itch.io needs only a client id
	const itch = operator.locator('[data-provider=itch]');
	await itch.getByRole('button', { name: 'Set up itch.io' }).click();
	await expect(itch.getByLabel(/client secret/i)).toHaveCount(0);
	await itch.getByLabel('Client ID').fill('itch-id');
	await itch.getByRole('button', { name: 'Turn on', exact: true }).click();
	await expect(operator.getByText('People can sign in with itch.io.')).toBeVisible();
});

test('signing in, changing the name and signing out', { tag: '@smoke' }, async ({ participant, app }) => {
	await app.hub.ready;
	await fetch(`${app.url}/portal-api/accounts/providers/google`, { method: 'PUT', headers: { authorization: `Bearer ${app.hub.operatorKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'id', clientSecret: SECRET }) });
	next.subject = 'ana-sub';
	next.name = 'Ana';
	const page = await participant('ana');
	await signIn(page, app, 'Ana');
	const cookie = (await page.context().cookies()).find((c) => c.name === 'portal_person');
	expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/' });
	expect(await page.evaluate(() => document.cookie)).not.toContain('portal_person');
	// The front page says who is signed in, and does not ask them for a name, whichever rule set they pick
	await page.goto(app.url);
	await expect(page.getByLabel('Table name')).toBeVisible();
	await expect(page.getByLabel('Your name')).toHaveCount(0);
	await page.getByLabel('Rule set').selectOption('dimm-city');
	await expect(page.getByLabel('Table name')).toBeVisible();
	await expect(page.getByLabel('Your name')).toHaveCount(0);
	await page.getByRole('link', { name: 'Ana, your account' }).click();
	// Exact, or it is the front page's "Table name" until the account page is there
	await page.getByLabel('Name', { exact: true }).fill('Ana B');
	await page.getByRole('button', { name: 'Save name' }).click();
	await expect(page.getByText('Your name is saved.')).toBeVisible();
	await expect(page.getByRole('link', { name: 'Ana B, your account' })).toBeVisible();
	await page.reload();
	await expect(page.getByLabel('Name')).toHaveValue('Ana B');
	await page.getByRole('button', { name: 'Sign out' }).click();
	await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
	await page.getByRole('link', { name: 'Portal', exact: true }).click();
	await expect(page.getByLabel('Your name')).toBeVisible();
	await page.goto(app.url + '/account');
	await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
});

test('a late answer to who is signed in brings no old name back', async ({ participant, app }) => {
	await app.hub.ready;
	await fetch(`${app.url}/portal-api/accounts/providers/google`, { method: 'PUT', headers: { authorization: `Bearer ${app.hub.operatorKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'id', clientSecret: SECRET }) });
	next.subject = 'late-sub';
	next.name = 'Ana';
	const page = await participant('ana');
	await signIn(page, app, 'Ana');
	/** Holds the answer to the nth question from now on; `release` lets it through as it was. */
	const holdAnswer = async (nth) => {
		let release;
		const held = new Promise((r) => (release = r));
		let asked = 0;
		await page.route('**/accounts/me', async (route) => {
			if (route.request().method() !== 'GET' || ++asked !== nth) return route.continue();
			const response = await route.fetch();
			await held;
			await route.fulfill({ response });
		});
		return async () => {
			const answered = page.waitForResponse((r) => r.url().endsWith('/accounts/me') && r.request().method() === 'GET');
			release();
			await (await answered).finished();
			await page.unroute('**/accounts/me');
		};
	};

	// From the front page: the name is offered to be changed once it is known, so nothing typed is written over
	await page.goto(app.url);
	const corner = page.getByRole('link', { name: 'Ana, your account' });
	await expect(corner).toBeVisible();
	const pageAnswer = await holdAnswer(1);
	await corner.click();
	await expect(page.getByText('Loading…')).toBeVisible();
	await expect(page.getByLabel('Name')).toHaveCount(0);
	await pageAnswer();
	await expect(page.getByLabel('Name')).toHaveValue('Ana');

	// Opened by its address, the frame asks too: its answer, from before the change, comes after it
	const frameAnswer = await holdAnswer(2);
	await page.goto(app.url + '/account');
	await page.getByLabel('Name').fill('Ana B');
	await page.getByRole('button', { name: 'Save name' }).click();
	await expect(page.getByText('Your name is saved.')).toBeVisible();
	await frameAnswer();
	await page.waitForTimeout(300);
	await expect(page.getByRole('link', { name: 'Ana B, your account' })).toBeVisible();
	await expect(page.getByLabel('Name')).toHaveValue('Ana B');
});

test('a table a person opens is listed on another device and hosted there without a host link', async ({ participant, app }) => {
	next.subject = 'bo-sub';
	next.name = 'Bo';
	const first = await participant('bo-laptop');
	await signIn(first, app, 'Bo');
	const room = await createSession(first, app.url, null, 'Bo’s table');
	// another device: its own browser, nothing held, the same account
	const phone = await participant('bo-phone');
	await signIn(phone, app, 'Bo');
	await phone.goto(app.url);
	await expect(phone.locator(`[data-table="${room}"]`)).toContainText('Bo’s table');
	await phone.goto(`${app.url}/tables/${room}`);
	await expect(phone.getByRole('heading', { name: 'Bo’s table', exact: true })).toBeVisible();
	// they sign out on their account page
	await expect(phone.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
	// a stranger who is signed in is not the host
	next.subject = 'cy-sub';
	next.name = 'Cy';
	const cy = await participant('cy');
	await signIn(cy, app, 'Cy');
	expect((await (await cy.request.get(`${app.url}/portal-api/accounts/rooms`)).json()).rooms).toEqual([]);
	await cy.goto(`${app.url}/tables/${room}`);
	await expect(cy.getByRole('heading', { name: 'Open your table' })).toBeVisible();
	await expect(cy.getByRole('heading', { name: 'Bo’s table', exact: true })).toHaveCount(0);
});

test('a guest who signs in keeps the table their browser holds only when they add it on their account page', async ({ participant, app }) => {
	const page = await participant('guest-host');
	const room = await createSession(page, app.url, 'Dee', 'Dee’s table');
	await page.goto(app.url);
	await expect(page.locator(`[data-table="${room}"]`)).toContainText('Dee’s table');
	next.subject = 'dee-sub';
	next.name = 'Dee';
	await signIn(page, app, 'Dee');
	await page.goto(app.url);
	await expect(page.locator(`[data-table="${room}"]`)).toContainText('Dee’s table');
	// signing in bound nothing: another device does not find it yet
	const other = await participant('dee-phone');
	await signIn(other, app, 'Dee');
	expect((await (await other.request.get(`${app.url}/portal-api/accounts/rooms`)).json()).rooms).toEqual([]);
	// Dee says so on her account page
	await page.goto(app.url + '/account');
	await page.getByRole('button', { name: 'Add to my account' }).click();
	await expect(page.getByText('A table from this browser is now yours.')).toBeVisible();
	await other.goto(app.url);
	await expect(other.locator(`[data-table="${room}"]`)).toContainText('Dee’s table');
	// and what the page offers is the same command a site sends: End
	await other.getByRole('button', { name: 'End session at Dee’s table' }).click();
	await expect(other.getByText('The session at Dee’s table has ended.')).toBeVisible();
});

test('a failed sign-in says so and signs nobody in', async ({ participant, app }) => {
	const page = await participant('guest');
	await page.goto(`${app.url}/portal-api/accounts/google/callback?code=x&state=nope`);
	await expect(page).toHaveURL(`${app.url}/account?signin=failed`);
	await expect(page.getByText('That sign-in did not work')).toBeVisible();
	expect((await page.context().cookies()).some((c) => c.name === 'portal_person')).toBe(false);
});

test('the screens fit 375px with the text doubled: the providers, the sign-in, the account', async ({ participant, app }) => {
	await app.hub.ready;
	await fetch(`${app.url}/portal-api/accounts/providers/itch`, { method: 'PUT', headers: { authorization: `Bearer ${app.hub.operatorKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'id' }) });
	await fetch(`${app.url}/portal-api/accounts/providers/google`, { method: 'PUT', headers: { authorization: `Bearer ${app.hub.operatorKey}`, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'id', clientSecret: SECRET }) });
	const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
	const operator = await participant('operator', { viewport: { width: 375, height: 700 } });
	await operatorOpensSettings(operator, app);
	await operator.evaluate(() => (document.documentElement.style.fontSize = '32px'));
	expect(await fits(operator)).toBe(true);
	const guest = await participant('guest', { viewport: { width: 375, height: 700 } });
	for (const where of ['/', '/account']) {
		await guest.goto(app.url + where);
		await expect(guest.getByRole('link', { name: where === '/' ? 'Sign in' : 'Sign in with Google', exact: true })).toBeVisible();
		await guest.evaluate(() => (document.documentElement.style.fontSize = '32px'));
		expect(await fits(guest), where).toBe(true);
	}
	next.subject = 'phone-sub';
	next.name = 'A person whose name is long enough to wrap at twice the size';
	await signIn(guest, app, next.name);
	for (const where of ['/', '/account']) {
		await guest.goto(app.url + where);
		await expect(guest.getByRole('link', { name: `${next.name}, your account` })).toBeVisible();
		await guest.evaluate(() => (document.documentElement.style.fontSize = '32px'));
		expect(await fits(guest), where).toBe(true);
	}
});
