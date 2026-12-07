const { chromium } = require('playwright');
const BASE = 'http://127.0.0.1:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];

async function newClient(browser, label) {
	const ctx = await browser.newContext({ viewport: { width: 1100, height: 750 } });
	const page = await ctx.newPage();
	page.label = label;
	page.ctx = ctx;
	page.on('pageerror', (e) => errors.push(`${label}: ${e.message.split('\n')[0]}`));
	page.on('dialog', (d) => d.accept());
	await page.addInitScript(() => {
		window.__toasts = [];
		const seen = new Set();
		const obs = new MutationObserver(() => {
			document.querySelectorAll('._toastMsg, .toastMsg, [class*="toastMsg"]').forEach((n) => {
				const key = n.textContent.trim();
				if (key && !n.__seen) { n.__seen = true; window.__toasts.push(key); }
			});
		});
		const go = () => obs.observe(document.documentElement, { childList: true, subtree: true });
		if (document.documentElement) go(); else document.addEventListener('DOMContentLoaded', go);
	});
	return page;
}
const toasts = (page) => page.evaluate(() => window.__toasts.slice());

const state = (page) =>
	page.evaluate(async () => {
		const m = await import('/src/lib/components/PortalStore.js');
		const g = (s) => { let v; s.subscribe((x) => (v = x))(); return v; };
		const ed = g(m.editor);
		const tally = ed ? ed.image.getAllElements().reduce((o, e) => ((o[e.constructor.name] = (o[e.constructor.name] || 0) + 1), o), {}) : null;
		return {
			sessionId: g(m.sessionId), sessionName: g(m.sessionName), isHost: g(m.isHost), inSession: g(m.inSession),
			player: g(m.player), host: g(m.host), players: g(m.players), diceRolls: g(m.diceRolls), rejoining: g(m.rejoining),
			notice: g(m.notice), status: g(m.connectionStatus),
			url: location.pathname + location.search, elements: tally,
			creds: Object.keys(localStorage).filter((k) => k.startsWith('dc-portal:'))
		};
	});

async function create(page, name, portal) {
	await page.goto(BASE);
	await page.getByLabel('Your Name').fill(name);
	await page.getByLabel('Portal Name').fill(portal);
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await page.waitForSelector('.imageEditorContainer');
	await sleep(1200);
}
async function join(page, id, name) {
	await page.goto(`${BASE}/?mode=join&session=${id}`);
	await page.getByLabel('Your Name').fill(name);
	await page.getByRole('button', { name: 'Connect', exact: true }).click();
	await page.waitForSelector('.imageEditorContainer');
	await sleep(1200);
}
async function drag(page, pts) {
	await page.mouse.move(pts[0][0], pts[0][1]);
	await page.mouse.down();
	for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 8 });
	await page.mouse.up();
	await sleep(500);
}
module.exports = { chromium, BASE, sleep, errors, newClient, toasts, state, create, join, drag };

// ---- stage 3 helpers
const ev = (page, fn, arg) =>
	page.evaluate(async ([src, a]) => {
		const m = await import('/src/lib/components/PortalStore.js');
		const g = (s) => { let v; s.subscribe((x) => (v = x))(); return v; };
		const jsUrl = performance.getEntriesByType('resource').map((r) => r.name).find((n) => /\/js-draw\.js/.test(n));
		const js = jsUrl ? await import(jsUrl) : null;
		const f = eval('(' + src + ')');
		return f({ m, g, js, ed: g(m.editor) }, a);
	}, [fn.toString(), arg]);
const kinds = (page) => ev(page, ({ ed }) => {
	if (!ed) return null;
	const o = {};
	for (const e of ed.image.getAllElements()) { const k = e.constructor.name; o[k] = (o[k] || 0) + 1; }
	return o;
});
const roots = (page) => page.evaluate(() => ({
	editorRoots: document.querySelectorAll('.imageEditorContainer').length,
	toolbars: document.querySelectorAll('.toolbar-edgemenu-container').length,
}));
const bboxes = (page, filter) => ev(page, ({ ed }) => ed.image.getAllElements().filter((e) => e.constructor.name !== 'GridComponent').map((e) => { const b = e.getBBox(); return [e.constructor.name, Math.round(b.x * 100) / 100, Math.round(b.y * 100) / 100, Math.round(b.w * 100) / 100]; }).sort((a, b) => a.join().localeCompare(b.join())));
async function createIn(page, name, portal) {
	await page.getByLabel('Your Name').fill(name);
	await page.getByLabel('Portal Name').fill(portal);
	await page.getByRole('button', { name: 'Create', exact: true }).click();
	await page.waitForSelector('.imageEditorContainer');
	await sleep(1000);
}
async function joinIn(page, id, name) {
	await page.getByLabel('Your Name').fill(name);
	await page.getByRole('button', { name: 'Connect', exact: true }).click();
	await page.waitForSelector('.imageEditorContainer');
	await sleep(1000);
}
const log = (t, o) => console.log(`\n=== ${t}\n` + (typeof o === 'string' ? o : JSON.stringify(o)));
module.exports = { ...module.exports, ev, kinds, roots, bboxes, createIn, joinIn, log };

const hubLog = (p) => p.evaluate(async () => { const m = await import('/src/lib/components/PortalStore.js'); return new Promise((r) => m.socket.emit('commandsSince', 0, (x) => r(x.commands))); });
const screenOf = (page, which) => ev(page, ({ ed }, w) => {
	const el = ed.image.getAllElements().filter((e) => e.constructor.name !== 'GridComponent')[w];
	const c = ed.viewport.canvasToScreen(el.getBBox().center);
	const r = document.querySelector('.imageEditorContainer canvas').getBoundingClientRect();
	return [Math.round(c.x + r.left), Math.round(c.y + r.top)];
}, which);
const tokenInfo = (page) => ev(page, ({ ed, g, m }) => {
	const id = g(m.player).tokenComponentId;
	const comps = ed.image.getAllElements().filter((e) => e.constructor.name.includes('ImageComponent'));
	return { tokenComponentId: id, images: comps.map((c) => ({ id: c.getId(), label: c.getAltText(), x: Math.round(c.getBBox().center.x * 100) / 100, y: Math.round(c.getBBox().center.y * 100) / 100, w: c.image.image.width, h: c.image.image.height })) };
});
const strokePos = (page) => ev(page, ({ ed }) => ed.image.getAllElements().filter((e) => e.constructor.name.includes('Stroke')).map((e) => { const b = e.getBBox(); return [Math.round(b.x * 100) / 100, Math.round(b.y * 100) / 100]; }));
const selected = (page) => ev(page, ({ ed, g, m }) => ed.toolController.getMatchingTools(window.__SelectionToolCtor || Object)[0] ? null : null);
module.exports = { ...module.exports, hubLog, screenOf, tokenInfo, strokePos };

async function dragSlow(page, a, b, n = 10) {
	await page.mouse.move(a[0], a[1]); await page.mouse.down();
	for (let i = 1; i <= n; i++) { await page.mouse.move(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n); await sleep(25); }
	await page.mouse.up(); await sleep(700);
}
module.exports = { ...module.exports, dragSlow };

// pixel signature of the drawn canvas: alpha sampled on a coarse lattice, plus a few exact pixels
const sig = (page) => page.evaluate(() => {
	const c = document.querySelector('.imageEditorContainer canvas.dryInkCanvas') || document.querySelector('.imageEditorContainer canvas');
	const ctx = c.getContext('2d'); const w = c.width, h = c.height;
	const d = ctx.getImageData(0, 0, w, h).data; let a = 0, n = 0, rgb = 0;
	for (let y = 0; y < h; y += 3) for (let x = 0; x < w; x += 3) { const i = (y * w + x) * 4; a += d[i + 3]; if (d[i + 3] > 0) n++; rgb += d[i] + d[i + 1] * 3 + d[i + 2] * 7; }
	return { nonTransparent: n, alphaSum: a, mix: rgb };
});
const pixel = (page, x, y) => page.evaluate(([x, y]) => { const c = document.querySelector('.imageEditorContainer canvas.dryInkCanvas'); return [...c.getContext('2d').getImageData(x, y, 1, 1).data]; }, [x, y]);
const rawPost = (page, data) => page.evaluate(async (data) => { const m = await import('/src/lib/components/PortalStore.js'); return new Promise((r) => m.socket.emit('postCommand', { data, clientId: 'raw' }, r)); }, data);
const placeData = (id, src, x, y, z = 5, w = 50, h = 50) => ({ commandType: 'union', data: { data: [
	{ commandType: 'add-element', data: { elemData: { name: 'image-component', zIndex: z, id, loadSaveData: {}, data: { src, label: '', width: w, height: h, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1] } } } },
	{ commandType: 'transform-element', data: { id, transfm: [1, 0, x, 0, 1, y, 0, 0, 1], targetZIndex: z, origZIndex: z } }] } });
const joinP = async (browser, id, name) => { const p = await newClient(browser, name); await p.goto(`${BASE}/?mode=join&session=${id}`); await joinIn(p, id, name); return p; };
module.exports = { ...module.exports, sig, pixel, rawPost, placeData, joinP };

const { execFileSync } = require('child_process');
// How many pixels of a screenshot region differ from its most common colour (grid lines over a flat fill).
async function shotStats(page, clip, name = 'shot') {
	const f = `/tmp/claude-0/s/194657078490/scratchpad/stage3/${name}.png`;
	await page.screenshot({ path: f, clip });
	const out = execFileSync('python3', ['-I', '-c', `
from PIL import Image
from collections import Counter
im = Image.open("${f}").convert("RGB"); c = Counter(im.getdata()); top, n = c.most_common(1)[0]
print(top[0], top[1], top[2], n, im.width*im.height)`]).toString().trim().split(' ').map(Number);
	return { dominantRGB: out.slice(0, 3), dominantCount: out[3], total: out[4], differing: out[4] - out[3] };
}
module.exports = { ...module.exports, shotStats };
