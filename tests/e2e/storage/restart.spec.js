import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '../helpers/fixtures.js';
import {
	createSession,
	drawStroke,
	elements,
	expectSameCanvas,
	inApp,
	joinSession,
	placeToken,
	state,
	toasts
} from '../helpers/portal.js';
import { createFileStorage } from '../../../src/lib/server/PortalServer.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

// The hub keeps its sessions in a directory of its own, which every process that loads this file removes on exit.
const dir = mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
test.use({ hubOptions: { ruleSets: [dimmCity], storage: createFileStorage(dir) } });

const RESTARTED = /loaded again on the server/i;
const RESTARTED_TEXT = 'The portal was loaded again on the server and the canvas was reloaded. A change that was not confirmed before that may be missing.';

async function table(participant, app) {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari');
	const bo = await participant('bo');
	await joinSession(ari, app.url, id, 'Ari');
	await joinSession(bo, app.url, id, 'Bo');
	return { host, ari, bo, id };
}

test('a restart in the middle of a session: everyone is told, rebuilt, and in step', { tag: '@smoke' }, async ({ participant, app }) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(ari);
	await placeToken(bo);
	await drawStroke(host, [[450, 250], [550, 300]]);
	await drawStroke(host, [[600, 400], [700, 450]]);
	const count = (await elements(host)).length;
	await expectSameCanvas([host, ari, bo], count);
	const oldHub = app.hub;

	await app.restartHub();
	expect(app.hub).not.toBe(oldHub);

	for (const page of [host, ari, bo]) {
		await expect.poll(async () => (await toasts(page)).includes(RESTARTED_TEXT)).toBe(true);
		expect((await state(page)).sessionId).toBe(id);
	}
	expect((await state(host)).isHost).toBe(true);
	await expectSameCanvas([host, ari, bo], count);

	// A change made after the restart reaches everyone.
	await drawStroke(host, [[300, 500], [400, 550]]);
	await expectSameCanvas([host, ari, bo], count + 1);
});

test('after a reload the seat survives a reconnect, though the payload carries no secret', async ({ participant, app }) => {
	const { host, ari, bo, id } = await table(participant, app);
	await placeToken(bo);

	await bo.reload();
	await expect.poll(async () => (await state(bo)).inSession).toBe(true);
	expect((await state(bo)).sessionId).toBe(id);

	// The page has built its editor from the hub (a restart before that has nothing to rebuild).
	await expect.poll(() => inApp(bo, ({ ed, g, m }) => !!ed && g(m.canvasCurrent))).toBe(true);

	// The connection is lost and the hub is a new one: the page rejoins with what it joined with.
	await app.restartHub();
	await expect.poll(async () => (await toasts(bo)).some((t) => RESTARTED.test(t))).toBe(true);
	await expect.poll(async () => (await state(bo)).inSession).toBe(true);
	await expect(bo.getByRole('button', { name: 'Connect', exact: true })).toHaveCount(0);
	expect((await state(bo)).sessionId).toBe(id);
	await drawStroke(host, [[300, 500], [400, 550]]);
	await expectSameCanvas([host, ari, bo], (await elements(host)).length);
});
