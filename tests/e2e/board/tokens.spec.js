import { readFile } from 'node:fs/promises';
import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	elements,
	expectSameCanvas,
	inApp,
	joinSession,
	placeImage,
	putTestPicture,
	placeToken,
	rawPost,
	state,
	tokenInfo
} from '../helpers/portal.js';

// A real, decodable one-pixel image.
const PNG =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const ASK_ARI = 'Ari left the session. Remove their token from the board?';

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

/**
 * Answer every question the Portal asks on the page with `answer` and keep what was asked in `window.__confirms`,
 * so a test reads the record instead of racing the dialog.
 */
function answerConfirms(page, answer) {
	return page.evaluate((yes) => {
		window.__confirms = [];
		window.__confirmAnswer = yes ? 'yes' : 'no';
	}, answer);
}

const confirms = (page) => page.evaluate(() => window.__confirms.slice());

test('a saved scene leaves out tokens by id: a host image labelled like a token stays', async ({
	participant,
	app
}, testInfo) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(ari);

	// The host's second tab receives an image with a token-like label that is not anyone's token.
	const tab = await host.context().newPage();
	await tab.goto(`${app.url}/?session=${id}`);
	await expect.poll(async () => (await state(tab)).isHost).toBe(true);
	const image = placeImage('host-image', await putTestPicture(host, [...Buffer.from(PNG.split(',')[1], 'base64')]), 200, 200);
	image.data.data[0].data.elemData.data.label = 'Token: Dana';
	expect((await rawPost(host, image)).ok).toBe(true);
	await expectSameCanvas([tab, bo], 2);
	expect((await tokenInfo(tab)).images.map((i) => i.label)).toContain('Token: Dana');

	const [download] = await Promise.all([
		tab.waitForEvent('download'),
		tab.getByRole('button', { name: 'Save scene' }).click()
	]);
	const scenePath = testInfo.outputPath('scene.json');
	await download.saveAs(scenePath);
	const saved = JSON.parse(await readFile(scenePath, 'utf8'));
	expect(saved.elements.map((e) => e.id)).toEqual(['host-image']);
});

test('a player leaves and the host accepts the prompt: the token goes from every client', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	const { tokenComponentId } = await tokenInfo(ari);
	// The roster tells every client whose token is whose.
	await expect
		.poll(async () => (await state(bo)).players.find((p) => p.name === 'Ari')?.tokenComponentId)
		.toBe(tokenComponentId);
	await answerConfirms(host, true);

	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(() => confirms(host)).toEqual(['Ari left the session. Remove their token from the board?']);
	await expect.poll(async () => (await elements(host)).length).toBe(1);
	await expectSameCanvas([host, bo], 1);
	expect((await elements(bo)).map((e) => e.id)).not.toContain(tokenComponentId);

	// The erase went through the normal path, so the host can undo it, and it comes back everywhere.
	await host.getByRole('button', { name: 'Undo' }).click();
	await expectSameCanvas([host, bo], 2);
	expect((await elements(bo)).map((e) => e.id)).toContain(tokenComponentId);
});

test('a player leaves and the host declines: the token stays on every client', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	const { tokenComponentId } = await tokenInfo(ari);
	await answerConfirms(host, false);
	await answerConfirms(bo, true);

	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(() => confirms(host)).toHaveLength(1);
	await expect
		.poll(async () => (await state(host)).players.map((p) => p.name))
		.toEqual(['Bo']);
	await expectSameCanvas([host, bo], 2);
	expect((await elements(host)).map((e) => e.id)).toContain(tokenComponentId);
	// Only the host is asked.
	expect(await confirms(bo)).toEqual([]);
	expect(await inApp(host, ({ ed }) => ed.image.getAllElements().length)).toBe(2);
});

test('a question the host declined is not asked again when the next player leaves', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	await expectSameCanvas([host, ari, bo], 2);
	const ariToken = (await tokenInfo(ari)).tokenComponentId;
	await answerConfirms(host, false);

	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(() => confirms(host)).toEqual([ASK_ARI]);
	await bo.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await state(host)).players).toEqual([]);

	// The roster has changed, and the question about each leaver was asked exactly once.
	expect(await confirms(host)).toEqual([ASK_ARI, 'Bo left the session. Remove their token from the board?']);
	await expectSameCanvas([host], 2);
	expect((await elements(host)).map((e) => e.id)).toContain(ariToken);
});

test('a host who was offline while the player left is asked once they are back', async ({ participant, app }) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);
	await answerConfirms(host, true);

	await host.context().setOffline(true);
	await expect.poll(async () => (await state(bo)).host.connected, { timeout: 30_000 }).toBe(false);
	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await state(bo)).players.map((p) => p.name)).toEqual(['Bo']);
	expect(await confirms(host)).toEqual([]);

	await host.context().setOffline(false);
	await expect.poll(() => confirms(host), { timeout: 30_000 }).toEqual([
		'Ari left the session. Remove their token from the board?'
	]);
	await expectSameCanvas([host, bo], 0);
});

test('a departure that arrives while the host canvas is catching up is asked about once the catch-up is done', async ({
	participant,
	app
}) => {
	const { host, ari, bo } = await table(participant, app);
	await placeToken(ari);
	await expectSameCanvas([host, ari, bo], 1);
	await answerConfirms(host, true);

	// Hold the host's next catch-up (the one after the reconnect) until the test lets it go.
	await inApp(host, ({ m }) => {
		const send = m.socket.emitWithAck.bind(m.socket);
		window.__held = [];
		m.socket.emitWithAck = (event, ...rest) =>
			event === 'commandsSince'
				? new Promise((resolve) => window.__held.push(() => resolve(send(event, ...rest))))
				: send(event, ...rest);
	});
	await host.context().setOffline(true);
	await expect.poll(async () => (await state(bo)).host.connected, { timeout: 30_000 }).toBe(false);
	await host.context().setOffline(false);
	await expect.poll(() => host.evaluate(() => window.__held.length), { timeout: 30_000 }).toBe(1);

	await ari.getByRole('button', { name: 'Leave Session' }).click();
	await expect.poll(async () => (await state(host)).players.map((p) => p.name)).toEqual(['Bo']);
	expect(await confirms(host), 'nothing is asked while the canvas is catching up').toEqual([]);

	await host.evaluate(() => window.__held.forEach((release) => release()));
	await expect.poll(() => confirms(host)).toEqual(['Ari left the session. Remove their token from the board?']);
	await expectSameCanvas([host, bo], 0);
});
