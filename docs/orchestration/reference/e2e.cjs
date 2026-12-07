// Orchestrator's own end-to-end pass over the combined branch (hub + client + editor fixes).
const L = require('./lib.cjs');
const { chromium, sleep, errors, newClient, toasts, state, create, join, drag, ev, kinds, roots, bboxes, hubLog, tokenInfo, sig, rawPost, placeData, createIn } = L;
const fs = require('fs');
const out = {};
const same = (...xs) => xs.every((x) => JSON.stringify(x) === JSON.stringify(xs[0]));
const norm = (b) => b.map((r) => [r[0].replace(/^_|Safe/g, ''), ...r.slice(1)]).sort((a, c) => a.join().localeCompare(c.join()));
const boxes = async (p) => norm(await bboxes(p));
(async () => {
	const browser = await chromium.launch();
	const host = await newClient(browser, 'host'), p1 = await newClient(browser, 'p1'), p2 = await newClient(browser, 'p2');

	// 1-2 create and join
	await create(host, 'Dana', 'Friday Game');
	let h = await state(host); const id = h.sessionId;
	out.create = { sessionName: h.sessionName, hostName: h.host?.name, isHost: h.isHost, url: h.url.replace(id, '<id>'), passwordFields: await host.locator('input[type=password]').count() };
	await join(p1, id, 'Ari'); await join(p2, id, 'Bo');
	out.rosters = { host: (await state(host)).players.map((p) => p.name), p1: (await state(p1)).players.map((p) => p.name), p1HasLocalToken: !!(await state(p1)).player.token };

	// 3 host stroke, 4 p1 token
	await drag(host, [[450, 250], [550, 300]]);
	await p1.getByRole('button', { name: 'Player Token' }).click(); await sleep(300);
	await p1.locator('.token-selector-contianer button').first().click(); await sleep(1800);
	const a = [await boxes(host), await boxes(p1), await boxes(p2)];
	out.strokeAndToken = { allSame: same(...a), host: a[0], p1TokenIdFromServer: !!(await tokenInfo(p1)).tokenComponentId };

	// 5 refusal fast path: player Ctrl+D on own token
	const logBefore = (await hubLog(host)).length;
	await p1.keyboard.press('Control+d'); await sleep(1500);
	const b = [await boxes(host), await boxes(p1), await boxes(p2)];
	out.playerDuplicateRefused = { allSame: same(...b), hubLogGrew: (await hubLog(host)).length - logBefore, toast: (await toasts(p1)).slice(-1)[0] };

	// 6 player cannot draw
	await p2.mouse.click(300, 500); await p2.keyboard.press('1'); await drag(p2, [[250, 450], [350, 520]]);
	out.playerDraw = { p2Tools: await ev(p2, ({ ed }) => ed.toolController.getPrimaryTools().map((t) => t.constructor.name)), allSame: same(await boxes(host), await boxes(p2)), count: (await boxes(host)).length };

	// 7 host reload keeps seat
	await host.reload(); await host.waitForSelector('.imageEditorContainer'); await sleep(2000);
	h = await state(host);
	out.hostReload = { isHost: h.isHost, sameSession: h.sessionId === id, canvasSame: same(await boxes(host), await boxes(p1)), endButton: await host.getByRole('button', { name: 'End Session' }).count() };

	// 8 reconnect: drop p1, host draws meanwhile
	await p1.ctx.setOffline(true);
	await ev(p1, ({ m }) => m.socket.io.engine.close());
	await sleep(800);
	await drag(host, [[600, 400], [700, 450]]);
	out.duringOutage = { hostSeesAriConnected: (await state(host)).players.find((p) => p.name === 'Ari')?.connected };
	await p1.ctx.setOffline(false); await sleep(6000);
	out.afterReconnect = { p1Canvas: same(await boxes(host), await boxes(p1)), strokes: (await boxes(p1)).filter((r) => r[0].includes('Stroke')).length, hostSeesAriConnected: (await state(host)).players.find((p) => p.name === 'Ari')?.connected, p1Toasts: (await toasts(p1)).slice(-2) };

	// 9 dice with attribution
	await p1.getByRole('button', { name: 'Roll Dice' }).click(); await sleep(300);
	out.diceOptions = await p1.locator('.dice-menu button, [class*=dice] button').allInnerTexts().catch(() => []);
	await p1.getByRole('button', { name: 'Lucid', exact: true }).click().catch(async () => { await p1.getByText('Lucid', { exact: true }).click(); });
	await sleep(8000);
	out.dice = { hostToast: (await toasts(host)).filter((t) => /rolled/.test(t)).slice(-1)[0], p2Toast: (await toasts(p2)).filter((t) => /rolled/.test(t)).slice(-1)[0], hostList: (await state(host)).diceRolls.map((r) => `${r.playerName} ${r.expression}`) };

	// 10 save scene, end session, new session in same page, load scene, player joins
	const [dl] = await Promise.all([host.waitForEvent('download'), host.getByRole('button', { name: 'Save scene' }).click()]);
	const scenePath = '/tmp/claude-0/s/194657078490/scratchpad/final/scene.json'; await dl.saveAs(scenePath);
	const scene = JSON.parse(fs.readFileSync(scenePath, 'utf8'));
	out.sceneFile = { format: scene.format, elements: scene.elements.map((e) => e.name) };
	const hostStrokes = (await boxes(host)).filter((r) => r[0].includes('Stroke'));
	await host.getByRole('button', { name: 'End Session' }).click(); await sleep(1500);
	out.afterEnd = { hostForm: await host.locator('form').count(), p1Form: await p1.locator('form').count(), p1Notice: (await state(p1)).notice || (await toasts(p1)).slice(-1)[0], p1Creds: (await state(p1)).creds.length, p1Url: (await state(p1)).url, hostRoots: await roots(host) };
	await createIn(host, 'Dana', 'Second Game');
	const id2 = (await state(host)).sessionId;
	out.secondSession = { differentId: id2 !== id, roots: await roots(host), emptyCanvas: (await boxes(host)).length };
	await join(p1, id2, 'Ari');
	const [fc] = await Promise.all([host.waitForEvent('filechooser'), host.getByRole('button', { name: 'Load scene' }).click()]);
	await fc.setFiles(scenePath); await sleep(2500);
	await join(p2, id2, 'Bo');
	const c = [await boxes(host), await boxes(p1), await boxes(p2)];
	out.sceneLoaded = { allSame: same(...c), strokesMatchOriginal: same(c[0].filter((r) => r[0].includes('Stroke')), hostStrokes), count: c[0].length, toast: (await toasts(host)).slice(-1)[0] };

	// 11 host duplicate syncs
	await host.keyboard.press('Control+a'); await sleep(300); await host.keyboard.press('Control+d'); await sleep(1500);
	const d = [await boxes(host), await boxes(p1), await boxes(p2)];
	out.hostDuplicate = { allSame: same(...d), count: d[0].length };

	// 12 undecodable image from a player does not blank anyone
	const sigBefore = await sig(host);
	const ack = await rawPost(p1, placeData('bad-token', 'data:image/png;base64,AAAA', 100, 100));
	await sleep(1500);
	const late = await newClient(browser, 'late'); await join(late, id2, 'Cy');
	out.brokenImage = { hubAccepted: ack.ok, hostStillDrawn: (await sig(host)).nonTransparent >= sigBefore.nonTransparent * 0.9, lateDrawn: (await sig(late)).nonTransparent > 0, lateSameAsHost: same(await boxes(late), await boxes(host)) };

	// 13 grid visible above content on a player (CSS overlay present)
	out.grid = await p1.evaluate(() => { const els = [...document.querySelectorAll('.imageEditorContainer *')].filter((e) => /gradient/.test(getComputedStyle(e).backgroundImage)); const g = els[0]; return g ? { found: true, layers: els.length, pointerEvents: getComputedStyle(g).pointerEvents, transform: getComputedStyle(g).transform.slice(0, 40) } : { found: false }; });

	// 14 two tabs of one player: leaving in one returns the other to the form
	const tabA = late; // 'Cy' in session id2
	const tabB = await tabA.ctx.newPage(); tabB.on('pageerror', (e) => errors.push('tabB: ' + e.message.split('\n')[0])); tabB.on('dialog', (d) => d.accept());
	await tabB.goto(`${L.BASE}/?mode=join&session=${id2}`); await tabB.waitForSelector('.imageEditorContainer'); await sleep(1500);
	const sameSeat = (await state(tabB)).player.id === (await state(tabA)).player.id;
	await tabB.getByRole('button', { name: 'Leave Session' }).click(); await sleep(2000);
	out.twoTabs = { sameSeat, leaverAtForm: await tabB.locator('form').count(), otherTabAtForm: await tabA.locator('form').count(), otherTabEditors: (await roots(tabA)).editorRoots, hostRoster: (await state(host)).players.map((p) => p.name) };

	out.pageErrors = [...new Set(errors)];
	console.log(JSON.stringify(out, null, 1));
	await browser.close();
})().catch((e) => { console.log(JSON.stringify(out, null, 1)); console.error('E2E FAILED', e); process.exit(1); });
