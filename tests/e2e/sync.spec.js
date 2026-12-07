import { test, expect } from './helpers/fixtures.js';
import {
	createSession,
	drawStroke,
	drawnPixels,
	drag,
	elements,
	elementsOfKind,
	expectSameCanvas,
	hubLog,
	joinSession,
	placeImage,
	placeToken,
	rawPost,
	state,
	toasts,
	tokenInfo
} from './helpers/portal.js';
import { gridSelector } from './helpers/selectors.js';

const STROKE = [
	[450, 250],
	[550, 300]
];

/** A host and two players in one session. */
async function table(participant, app) {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');
	return { host, ari, bo, id };
}

test('a host stroke and a player token appear everywhere with the same ids and positions', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, STROKE);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 2);

	const onHost = await elements(host);
	expect(onHost.map((e) => e.kind).sort()).toEqual(['ImageComponent', 'Stroke']);
	const { tokenComponentId } = await tokenInfo(ari);
	expect(onHost.some((e) => e.id === tokenComponentId)).toBe(true);
	expect((await tokenInfo(host)).images.map((i) => i.id)).toContain(tokenComponentId);
});

test('a player who duplicates their token is refused and told', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, STROKE);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 2);
	const before = await elements(host);
	const logged = (await hubLog(host)).length;

	await ari.keyboard.press('Control+d');
	await expect
		.poll(async () => (await toasts(ari)).some((t) => /not accepted/.test(t)), { timeout: 15_000 })
		.toBe(true);

	await expectSameCanvas([host, ari, bo], 2);
	expect(await elements(host)).toEqual(before);
	expect((await hubLog(host)).length).toBe(logged);
});

test('a player cannot draw: the pen shortcut and a drag add nothing anywhere', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, STROKE);
	await expectSameCanvas([host, ari, bo], 1);
	const logged = (await hubLog(host)).length;

	await bo.mouse.click(300, 500);
	await bo.keyboard.press('1');
	await drag(bo, [
		[250, 450],
		[350, 520]
	]);
	// The hub keeps commands in order: once a later stroke of the host's has arrived at the
	// player, anything the player had posted before it would be there too.
	await drawStroke(host, [
		[600, 400],
		[700, 450]
	]);
	await expectSameCanvas([host, ari, bo], 2);
	expect(await elementsOfKind(bo, 'Stroke')).toHaveLength(2);
	expect((await hubLog(host)).length).toBe(logged + 1);
	// The hub would refuse a stroke too, but the player must not get as far as posting one:
	// a refusal would be shown as a toast.
	expect((await toasts(bo)).filter((t) => /not accepted/.test(t))).toEqual([]);
});

test('the host duplicates a selection and the copies have the same ids everywhere', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await drawStroke(host, STROKE);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 2);

	await host.keyboard.press('Control+a');
	await host.keyboard.press('Control+d');
	await expectSameCanvas([host, ari, bo], 4);
	const ids = (await elements(bo)).map((e) => e.id);
	expect(new Set(ids).size).toBe(4);
});

test('an image that cannot be decoded blanks nobody and a late joiner draws normally', async ({
	participant,
	app
}) => {
	const { host, ari, bo, id } = await table(participant, app);
	await drawStroke(host, STROKE);
	await expectSameCanvas([host, ari, bo], 1);
	await expect.poll(() => drawnPixels(host)).toBeGreaterThan(0);
	const drawn = await drawnPixels(host);

	const ack = await rawPost(ari, placeImage('bad-image', 'data:image/png;base64,AAAA', 100, 100));
	expect(ack.ok).toBe(true);
	// The raw post bypasses the sender's own editor, so the sender is not compared.
	await expectSameCanvas([host, bo], 2);
	await expect.poll(() => drawnPixels(host)).toBeGreaterThanOrEqual(drawn * 0.9);
	await expect.poll(() => drawnPixels(bo)).toBeGreaterThanOrEqual(drawn * 0.9);

	const late = await participant('late');
	await joinSession(late, app.url, id, 'Cy');
	await expectSameCanvas([host, late], 2);
	await expect.poll(() => drawnPixels(late)).toBeGreaterThanOrEqual(drawn * 0.9);
	expect((await state(late)).players.length).toBe(3);
});

test("the grid is on a player's canvas and takes no pointer events", async ({ participant, app }) => {
	const { ari } = await table(participant, app);
	const grid = ari.locator(gridSelector);
	await expect(grid).toHaveCount(1);
	await expect(grid).toHaveCSS('pointer-events', 'none');
	const covered = await ari.evaluate((sel) => {
		const box = document.querySelector(sel).getBoundingClientRect();
		const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
		return !!hit?.closest(sel);
	}, gridSelector);
	expect(covered).toBe(false);
});

test('two tabs of one player share a seat, and leaving in one returns the other to the form', async ({
	participant,
	app
}) => {
	const { host, ari, id } = await table(participant, app);
	const second = await ari.context().newPage();
	await second.goto(`${app.url}/?mode=join&session=${id}`);
	await expect.poll(async () => (await state(second)).inSession).toBe(true);
	expect((await state(second)).player.id).toBe((await state(ari)).player.id);

	await second.getByRole('button', { name: 'Leave Session' }).click();
	await expect(second.getByLabel('Your Name')).toBeVisible();
	await expect(ari.getByLabel('Your Name')).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Leave Session' })).toHaveCount(0);
	await expect
		.poll(async () => (await state(host)).players.map((p) => p.name))
		.toEqual(['Bo']);
});
