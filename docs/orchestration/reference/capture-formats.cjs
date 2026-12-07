// Captures the JSON js-draw produces for the commands a VTT session actually sends.
const { chromium } = require('playwright');
const { io } = require('/home/user/dimm-city-portal/node_modules/socket.io-client');
const fs = require('fs');
const BASE = 'http://127.0.0.1:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trim = (v) => JSON.parse(JSON.stringify(v, (k, x) => (typeof x === 'string' && x.length > 160 ? `<${x.length} chars>` : x)));
async function drag(page, pts) {
	await page.mouse.move(pts[0][0], pts[0][1]); await page.mouse.down();
	for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 8 });
	await page.mouse.up(); await sleep(600);
}
(async () => {
	const wire = [];
	const tap = io(BASE, { path: '/portal-hub', transports: ['websocket'] });
	tap.on('newCommand', (c) => wire.push(c.data));
	const browser = await chromium.launch();
	const mk = async () => { const p = await (await browser.newContext({ viewport: { width: 1100, height: 750 } })).newPage(); p.on('dialog', (d) => d.accept()); return p; };
	const host = await mk();
	await host.goto(BASE);
	await host.getByPlaceholder('Enter your name').fill('Dana');
	await host.getByPlaceholder('Enter a name for the portal').fill('Game');
	await host.getByPlaceholder('Enter Password').fill('pw');
	await host.getByRole('button', { name: 'Create', exact: true }).click();
	await host.waitForSelector('.imageEditorContainer'); await sleep(1000);
	const id = await host.evaluate(async () => { const m = await import('/src/lib/components/PortalStore.js'); let v; m.sessionId.subscribe((x) => (v = x))(); return v; });
	const mark = (label) => wire.push({ __marker: label });

	mark('host: pen stroke (real mouse)');
	await drag(host, [[450, 250], [550, 300]]);
	mark('host: undo button');
	await host.getByRole('button', { name: 'Undo' }).first().click(); await sleep(500);

	// programmatic: exact serialized forms straight from js-draw in the page
	const direct = await host.evaluate(async () => {
		const m = await import('/src/lib/components/PortalStore.js');
		let ed; m.editor.subscribe((x) => (ed = x))();
		const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => /deps\/js-draw\.js/.test(n));
		const jd = await import(url);
		const out = { jsDrawModuleUrl: url };
		const img = new Image(); img.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
		await new Promise((r) => (img.onload = r));
		const comp = await jd.ImageComponent.fromImage(img, jd.Mat33.identity);
		const add = ed.image.addElement(comp);
		out.addElement_image = add.serialize();
		ed.dispatch(add);
		const tr = comp.transformBy(jd.Mat33.translation(jd.Vec2.of(10, 20)));
		out.transformBy = tr.serialize();
		out.setZIndex = comp.setZIndex(7).serialize();
		const erase = new jd.Erase([comp]);
		out.erase = erase.serialize();
		out.inverse_of_add = jd.invertCommand(add).serialize();
		out.inverse_of_erase = jd.invertCommand(erase).serialize();
		out.union_of_two = jd.uniteCommands([tr, erase]).serialize();
		out.componentSerialize = comp.serialize();
		out.setBackgroundStyle = ed.setBackgroundStyle({ color: jd.Color4.red }).serialize?.() ?? 'not serializable';
		out.componentKinds = ed.image.getAllElements().map((e) => e.serialize().name);
		out.apis = {
			toolController_methods: Object.getOwnPropertyNames(Object.getPrototypeOf(ed.toolController)),
			editor_methods: Object.getOwnPropertyNames(Object.getPrototypeOf(ed)).filter((n) => /load|svg|remove|dispatch|addAnd/i.test(n)),
			image_methods: Object.getOwnPropertyNames(Object.getPrototypeOf(ed.image)).filter((n) => !n.startsWith('_')),
			exports_matching: Object.keys(jd).filter((n) => /Loader|deserial|unite|invert|Erase|Duplicate|Serializ|AbstractComponent|EditorImage/i.test(n))
		};
		return out;
	});

	const p = await mk();
	await p.goto(`${BASE}/?mode=join&session=${id}`);
	await p.getByPlaceholder('Enter your name').fill('Ari');
	await p.getByPlaceholder('Enter Password').fill('pw');
	await p.getByRole('button', { name: 'Connect', exact: true }).click();
	await p.waitForSelector('.imageEditorContainer'); await sleep(1200);
	mark('player: place token via toolbar (addAndCenterComponents)');
	await p.getByRole('button', { name: 'Player Token' }).first().click(); await sleep(300);
	await p.locator('.token-selector-contianer button').click(); await sleep(1500);
	mark('player: drag the selected token with the mouse');
	const box = await p.evaluate(async () => {
		const m = await import('/src/lib/components/PortalStore.js');
		let ed; m.editor.subscribe((x) => (ed = x))();
		const sel = ed.toolController.getPrimaryTools().find((t) => t.constructor.name.includes('SelectionTool'));
		const o = sel.getSelectedObjects()[0]; if (!o) return null;
		const c = ed.viewport.canvasToScreen(o.getBBox().center); const r = ed.getRootElement().getBoundingClientRect();
		return { x: c.x + r.left, y: c.y + r.top };
	});
	if (box) await drag(p, [[box.x, box.y], [box.x + 120, box.y + 60]]);
	mark('player: Ctrl+Z after the drag');
	await p.keyboard.press('Control+z'); await sleep(500);
	mark('player: Delete key with token selected');
	await p.keyboard.press('Delete'); await sleep(500);
	mark('player: Ctrl+D duplicate attempt');
	await p.keyboard.press('Control+z'); await sleep(300);
	await p.keyboard.press('Control+d'); await sleep(500);
	await sleep(500);
	fs.writeFileSync('brief/jsdraw-command-fixtures.json', JSON.stringify({ direct: trim(direct), wireInOrder: trim(wire) }, null, 1));
	console.log(JSON.stringify(trim(direct.apis), null, 1));
	console.log('wire entries:', wire.length, wire.map((w) => w.__marker ? `# ${w.__marker}` : w.data?.commandType ?? Object.keys(w)).join('\n  '));
	await browser.close(); process.exit(0);
})().catch((e) => { console.error('CAPTURE FAILED', e); process.exit(1); });
