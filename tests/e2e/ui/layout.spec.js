import { test, expect } from '../helpers/fixtures.js';
import { createSession, drawStroke, elementsOfKind, inApp, joinIn, joinSession, layoutProblems, chooseEntry } from '../helpers/portal.js';

test('at 375 px wide a player still has the dice, as a tab', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { viewport: { width: 375, height: 700 } });
	await joinSession(ari, app.url, id, 'Ari');
	await expect(ari.getByRole('button', { name: 'Dice', exact: true })).toBeVisible();
	// Leave table stands in More on a phone (toolbar-phone.spec.js)
	await expect(ari.getByRole('button', { name: 'More', exact: true })).toBeVisible();
	await expect(ari.getByRole('button', { name: 'Player token' })).toBeVisible();
});

/** The form is on the page, and nothing runs past the window. */
async function expectFormFits(page, heading) {
	await expect(page.getByRole('heading', { name: heading })).toBeVisible();
	expect((await layoutProblems(page)).problems).toEqual([]);
}

/** In a session: nothing runs past the window, and every toolbar button is in it and uncovered. */
async function expectFits(page) {
	const { problems, buttons } = await layoutProblems(page);
	expect(problems).toEqual([]);
	expect(buttons).toBeGreaterThanOrEqual(4);
}

for (const width of [375, 700, 1100, 1280]) {
	test(`at ${width} px nothing runs past the window, on the form and in a session, host and player`, async ({
		participant,
		app
	}) => {
		const viewport = { width, height: 700 };
		const host = await participant('host', { viewport });
		await host.goto(app.url);
		await expectFormFits(host, 'Create a table');
		const id = await createSession(host, app.url, 'Dana', 'Friday Game');
		await expectFits(host);

		const ari = await participant('ari', { viewport });
		await ari.goto(`${app.url}/?mode=join&session=${id}`);
		await expectFormFits(ari, 'Join a table');
		await joinIn(ari, 'Ari');
		await expectFits(ari);
	});
}

test('a name of 60 characters without a space wraps in the roll message, the player list and the recent rolls', async ({
	participant,
	app
}) => {
	const name = 'Abcdefghij'.repeat(6);
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game', 'dimm-city');
	const ari = await participant('ari', { viewport: { width: 375, height: 700 } });
	await joinSession(ari, app.url, id, name);

	// The player list: the entry is inside its box, and the whole name is in it.
	// The toolbar button has no name at this width, so the store opens the list.
	await inApp(ari, ({ m }) => m.showPlayerList.set(true));
	const entry = ari.getByRole('dialog', { name: 'Players' }).getByRole('listitem').filter({ hasText: name });
	await expect(entry).toBeVisible();
	const listed = await entry.evaluate((li) => ({
		over: li.scrollWidth - li.clientWidth,
		right: Math.round(li.getBoundingClientRect().right),
		box: Math.round(li.parentElement.getBoundingClientRect().right)
	}));
	expect(listed.over, JSON.stringify(listed)).toBe(0);
	expect(listed.right, JSON.stringify(listed)).toBeLessThanOrEqual(listed.box);
	await ari.keyboard.press('Escape');

	// A roll: the message is inside the window and carries the whole name, and so does the list of rolls.
	await ari.getByRole('button', { name: 'Dice', exact: true }).click();
	await ari.getByRole('button', { name: 'Lucid', exact: true }).click();
	const toastFit = () =>
		ari.evaluate((n) => {
			const msg = [...document.querySelectorAll('.dcg-toast__text')].find((e) => e.textContent.includes(n));
			if (!msg) return null;
			const box = msg.closest('.dcg-toast').getBoundingClientRect();
			return {
				messageRight: Math.round(msg.getBoundingClientRect().right),
				boxRight: Math.round(box.right),
				overflow: msg.scrollWidth - msg.clientWidth,
				window: document.documentElement.clientWidth
			};
		}, name);
	// The message slides in, so it is read until it has settled: it is inside its box and the window, and the whole name shows.
	let seen = 'no message';
	await expect
		.poll(
			async () => {
				const t = await toastFit();
				if (t) seen = JSON.stringify(t);
				return t && t.overflow === 0 && t.messageRight <= Math.min(t.boxRight, t.window) ? 'fits' : seen;
			},
			{ timeout: 45_000 }
		)
		.toBe('fits');

	await ari.getByRole('button', { name: 'Dice', exact: true }).click();
	const rolls = ari.getByRole('list', { name: 'Recent rolls' });
	const row = rolls.locator('li', { hasText: name });
	await expect(row).toBeVisible();
	const fit = await row.evaluate((li) => ({
		over: li.scrollWidth - li.clientWidth,
		right: Math.round(li.getBoundingClientRect().right),
		box: Math.round(li.parentElement.getBoundingClientRect().right)
	}));
	expect(fit.over, JSON.stringify(fit)).toBe(0);
	expect(fit.right, JSON.stringify(fit)).toBeLessThanOrEqual(fit.box);
	// The list is not cut off in a scroll box of its own inside the menu, which scrolls as a whole (Minor 7)
	expect(await rolls.evaluate((l) => [l.scrollHeight - l.clientHeight, getComputedStyle(l).overflowY])).toEqual([0, 'visible']);
});

test('the dialog opens with the library\'s own entrance, and the page asks for no animation stylesheet', async ({ participant, app }) => {
	const requested = [];
	const host = await participant('host');
	host.on('request', (r) => /animate(\.min)?\.css/.test(r.url()) && requested.push(r.url()));
	await host.route(/animate(\.min)?\.css/, (route) => route.abort());
	await createSession(host, app.url, 'Dana', 'Friday Game');
	// The library's Dialog plays its entrance with the Web Animations API: read the moment the dialog opens.
	await host.evaluate(() => {
		window.__dialogAnimations = 0;
		new MutationObserver((records) => {
			for (const r of records) {
				const d = /** @type {HTMLDialogElement} */ (r.target);
				if (d.open) window.__dialogAnimations += d.getAnimations().length;
			}
		}).observe(document.body, { attributes: true, attributeFilter: ['open'], subtree: true });
	});
	await chooseEntry(host, 'Players');
	await expect(host.locator('dialog[open]')).toBeVisible();
	expect(await host.evaluate(() => window.__dialogAnimations)).toBeGreaterThan(0);
	expect(requested).toEqual([]);
});

test('at 320 px wide the create form and the join form fit the window', async ({ participant, app }) => {
	const viewport = { width: 320, height: 700 };
	const host = await participant('host', { viewport });
	await host.goto(app.url);
	await expectFormFits(host, 'Create a table');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { viewport });
	await ari.goto(`${app.url}/?mode=join&session=${id}`);
	await expectFormFits(ari, 'Join a table');
});

test('a wrapped heading has room: the title\'s lines stand clear of each other at every width', async ({ participant, app }) => {
	const h1 = (page) =>
		page.locator('h1').first().evaluate((e) => {
			const s = getComputedStyle(e);
			return { lineHeight: parseFloat(s.lineHeight), fontSize: parseFloat(s.fontSize), height: e.getBoundingClientRect().height };
		});
	for (const width of [320, 375, 1280]) {
		const page = await participant(`title-${width}`, { viewport: { width, height: 700 } });
		await page.goto(app.url);
		const title = await h1(page);
		expect(title.lineHeight / title.fontSize, `${width}: ${JSON.stringify(title)}`).toBeGreaterThanOrEqual(1.1);
	}
});

test('a name of 60 characters without a space wraps in the chat panel', async ({ participant, app }) => {
	const name = 'Abcdefghij'.repeat(6);
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	const ari = await participant('ari', { viewport: { width: 375, height: 700 } });
	await joinSession(ari, app.url, id, name);
	await ari.getByRole('button', { name: /^Chat/ }).click();
	await ari.getByRole('textbox', { name: 'Message', exact: true }).fill('hello');
	await ari.getByRole('textbox', { name: 'Message', exact: true }).press('Enter');
	const who = ari.getByRole('log', { name: 'Chat messages' }).locator('.who');
	await expect(who).toHaveText(name);
	const fit = await who.evaluate((e) => {
		const list = e.closest('ol');
		const panel = e.closest('.chat-panel');
		return {
			right: Math.round(e.getBoundingClientRect().right),
			panel: Math.round(panel.getBoundingClientRect().right),
			scrollWidth: list.scrollWidth,
			clientWidth: list.clientWidth
		};
	});
	expect(fit.right, JSON.stringify(fit)).toBeLessThanOrEqual(fit.panel);
	expect(fit.scrollWidth, JSON.stringify(fit)).toBeLessThanOrEqual(fit.clientWidth);
});

test('the title is in the library\'s title face, and fits the window from 320 to 1280 px', async ({ participant, app }) => {
	const page = await participant('title', { viewport: { width: 1280, height: 700 } });
	await page.goto(app.url);
	await page.locator('h1').first().waitFor();
	// The title face is in use: the title's lines are the font's, not the fallback's.
	await expect
		.poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family === 'Creaturepunk' && f.status === 'loaded')))
		.toBe(true);
	await page.evaluate(() => document.fonts.ready);
	for (const width of [320, 375, 663, 1280]) {
		await page.setViewportSize({ width, height: 700 });
		const fit = await page.locator('h1').first().evaluate((e) => ({
			family: getComputedStyle(e).fontFamily,
			scrollWidth: e.scrollWidth,
			clientWidth: e.clientWidth,
			page: document.documentElement.scrollWidth,
			window: innerWidth
		}));
		expect(fit.family, String(width)).toMatch(/Creaturepunk/);
		expect(fit.scrollWidth, JSON.stringify(fit)).toBeLessThanOrEqual(fit.clientWidth);
		expect(fit.page, JSON.stringify(fit)).toBeLessThanOrEqual(fit.window);
	}
});

/** The browser's text size at twice its default (Chromium's setting, as a visitor would change it). */
async function largeText(page) {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
}
const pageWidth = (page) => page.evaluate(() => document.documentElement.scrollWidth);

test('at twice the browser text size nothing runs past a 375 px window: the forms, the about page, a session, its menus and dialogs', async ({
	participant,
	app
}) => {
	const page = await participant('large', { viewport: { width: 375, height: 700 } });
	await largeText(page);
	await page.goto(app.url);
	// The page follows the browser's text size: nothing pins it to 16 px
	expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe('32px');
	expect(await pageWidth(page)).toBe(375);
	await page.goto(`${app.url}/?mode=join`);
	await expect(page.getByRole('heading', { name: 'Join a table' })).toBeVisible();
	expect(await pageWidth(page)).toBe(375);
	await page.goto(`${app.url}/about`);
	expect(await pageWidth(page)).toBe(375);

	await createSession(page, app.url, 'Dana', 'Friday Game');
	expect(await pageWidth(page)).toBe(375);
	await page.getByRole('button', { name: 'Dice', exact: true }).click();
	await expect(page.locator('.dice-menu')).toBeVisible();
	expect(await pageWidth(page)).toBe(375);
	const menu = await page.locator('.dice-menu').boundingBox();
	expect(menu.x).toBeGreaterThanOrEqual(0);
	expect(menu.x + menu.width).toBeLessThanOrEqual(375);

	await inApp(page, ({ m }) => m.showPlayerList.set(true));
	const dialog = page.locator('dialog[open]');
	await expect(dialog).toBeVisible();
	const box = await dialog.boundingBox();
	expect(box.x + box.width).toBeLessThanOrEqual(375);
	expect(await pageWidth(page)).toBe(375);
});

/**
 * The focused control: no outline, and the library's marks drawn round its host (the control, or the
 * label or row round a field) with nothing round them clipping the room they stand in.
 */
const focusState = (page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		const own = el.getAttribute('data-dc-focus');
		const host = own !== null && own !== 'within' ? el : el.closest('[data-dc-focus="within"]');
		const s = getComputedStyle(el);
		const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
		const marks = !!host && getComputedStyle(host, '::after').content !== 'none';
		const room = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dc-focus-room'));
		const r = (host ?? el).getBoundingClientRect();
		const box = { l: r.left - room, t: r.top - room, r: r.right + room, b: r.bottom + room };
		const clipped = [];
		if (box.l < 0 || box.t < 0 || box.r > innerWidth) clipped.push('window');
		for (let a = (host ?? el).parentElement; a; a = a.parentElement) {
			const as = getComputedStyle(a);
			if (as.overflowX === 'visible' && as.overflowY === 'visible') continue;
			const ar = a.getBoundingClientRect();
			const l = ar.left + a.clientLeft, t = ar.top + a.clientTop;
			if ((as.overflowX !== 'visible' && (box.l < l - 0.5 || box.r > l + a.clientWidth + 0.5)) ||
				(as.overflowY !== 'visible' && (box.t < t - 0.5 || box.b > t + a.clientHeight + 0.5)))
				clipped.push(a.className);
		}
		const name = el.getAttribute('aria-label') || el.textContent.trim().slice(0, 20) || el.tagName;
		return { name, outline, marks, clipped };
	});

for (const width of [375, 1440]) {
	test(`at ${width} px keyboard focus shows the target marks, unclipped, and never an outline: the form and the toolbar`, async ({
		participant,
		app
	}) => {
		const page = await participant('keys', { viewport: { width, height: 800 } });
		await page.goto(app.url);
		const seen = [];
		// focus() from a script is not keyboard focus: one Tab back and forth after it makes it so
		await page.getByLabel('Your name').focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab');
		for (let i = 0; i < 4; i++) {
			seen.push(await focusState(page));
			await page.keyboard.press('Tab');
		}
		await createSession(page, app.url, 'Dana', 'Friday Game');
		// The first button shown: on a phone the first ones stand in More
		await page.locator('.toolbar-button:visible').first().focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab');
		for (let i = 0; i < 10; i++) {
			seen.push(await focusState(page));
			await page.keyboard.press('Tab');
		}
		for (const state of seen) expect(state, JSON.stringify(state)).toMatchObject({ outline: false, marks: true, clipped: [] });
	});
}

test('the canvas is one Tab stop with the marks, and its keys still reach the editor: arrows pan, Ctrl+Z undoes, the text tool types', async ({
	participant,
	app
}) => {
	const page = await participant('canvas', { viewport: { width: 1100, height: 750 } });
	await createSession(page, app.url, 'Dana', 'Friday Game');
	const canvas = page.locator('.imageEditorRenderArea');
	const box = await canvas.boundingBox();
	await drawStroke(page, [
		[box.x + 200, box.y + 200],
		[box.x + 300, box.y + 250]
	]);

	// js-draw's text helper follows the canvas in the Tab order: one Shift+Tab back from it reaches the
	// canvas's keyboard field, and the canvas shows the marks
	await page.locator('.textRendererOutputContainer > button').focus();
	await page.keyboard.press('Shift+Tab');
	const stop = () =>
		page.evaluate(() => {
			const el = document.activeElement;
			const area = document.querySelector('.imageEditorRenderArea');
			return {
				inCanvas: area.contains(el) && el !== area,
				tag: el.tagName,
				marks: getComputedStyle(area, '::after').content !== 'none',
				outline: getComputedStyle(el).outlineStyle
			};
		});
	expect(await stop()).toEqual({ inCanvas: true, tag: 'TEXTAREA', marks: true, outline: 'none' });
	// One more Shift+Tab leaves the canvas (the canvas itself is no second stop), and Tab comes back to the field
	await page.keyboard.press('Shift+Tab');
	expect(await page.evaluate(() => document.activeElement === document.querySelector('.imageEditorRenderArea'))).toBe(false);
	expect((await stop()).inCanvas).toBe(false);
	await page.keyboard.press('Tab');
	expect(await stop()).toEqual({ inCanvas: true, tag: 'TEXTAREA', marks: true, outline: 'none' });

	// Arrow keys pan the view
	const view = () => inApp(page, ({ ed }) => ed.viewport.canvasToScreen({ x: 0, y: 0, z: 0, xy: [0, 0] }).x);
	const x0 = await view();
	await page.keyboard.press('ArrowLeft');
	await expect.poll(view).not.toBe(x0);
	// Ctrl+Z undoes the stroke
	await page.keyboard.press('Control+z');
	await expect.poll(async () => (await elementsOfKind(page, 'Stroke')).length).toBe(0);

	// The next Tab leaves the canvas
	await page.keyboard.press('Tab');
	expect((await stop()).inCanvas).toBe(false);

	// The text tool: choose it, click the canvas, type, Enter
	await page.locator('.toolbar-internalWidgetId--text-tool-widget .toolbar-button').click();
	await expect(page.getByRole('switch', { name: 'Text' })).toHaveAttribute('aria-checked', 'true');
	await page.mouse.click(box.x + 400, box.y + 300);
	await expect(page.getByRole('textbox', { name: 'Text to insert' })).toBeFocused();
	await page.keyboard.type('Hello table');
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await elementsOfKind(page, 'Text')).length).toBe(1);
});

for (const width of [375, 1440]) {
	test(`at ${width} px and twice the text size a toolbar button's name opens under the toolbar, inside the window`, async ({
		participant,
		app
	}) => {
		const page = await participant('names', { viewport: { width, height: 800 } });
		await largeText(page);
		await createSession(page, app.url, 'Dana', 'Friday Game');
		// js-draw thinks a row that runs past its box scrolls, and then moves the names and the buttons
		await expect(page.locator('.toolbar-tool-row')).not.toHaveClass(/has-scroll/);
		const toolbarBottom = (await page.locator('.toolbar-root').boundingBox()).y + (await page.locator('.toolbar-root').boundingBox()).height;
		// On a phone Fit to window stands in More
		for (const name of [width > 600 ? 'Fit to window' : 'Undo', 'Eraser']) {
			const button = page.getByRole('button', { name, exact: true });
			await button.hover();
			const label = button.locator('label');
			await expect.poll(() => label.evaluate((l) => parseFloat(getComputedStyle(l).opacity))).toBeGreaterThan(0.5);
			const box = await label.boundingBox();
			expect(box.y, name).toBeGreaterThanOrEqual(toolbarBottom);
			expect(box.x, name).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width, name).toBeLessThanOrEqual(width);
		}
	});
}

for (const text of [1, 2]) {
	test(`at ${text * 100}% text the End session question shows whole, and its body is no Tab stop`, async ({ participant, app }) => {
		// manualConfirm: the question waits for an answer instead of the test fixture's automatic yes
		const page = await participant('ask', { viewport: { width: 375, height: 700 }, manualConfirm: true });
		if (text === 2) await largeText(page);
		await createSession(page, app.url, 'Dana', 'Friday Game');
		// At 375 px End session stands in More
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: 'End session' }).click();
		const body = page.locator('dialog[open] .dcg-dialog__body');
		await expect(body).toBeVisible();
		const { scrollHeight, clientHeight } = await body.evaluate((b) => ({ scrollHeight: b.scrollHeight, clientHeight: b.clientHeight }));
		expect(scrollHeight).toBe(clientHeight);
		for (let i = 0; i < 4; i++) {
			await page.keyboard.press('Tab');
			expect(await page.evaluate(() => document.activeElement?.className ?? '')).not.toMatch(/dialog__body/);
		}
	});
}

for (const [width, text] of [[320, 1], [320, 2], [360, 1], [360, 2]]) {
	test(`at ${width} px and ${text * 100}% text Undo and its marks stay inside the window`, async ({ participant, app }) => {
		const page = await participant('undo', { viewport: { width, height: 700 } });
		if (text === 2) await largeText(page);
		await createSession(page, app.url, 'Dana', 'Friday Game');
		const undo = page.getByRole('button', { name: 'Undo' });
		await undo.focus();
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('Tab');
		expect(await focusState(page)).toMatchObject({ outline: false, marks: true, clipped: [] });
	});
}

test('at 1440 px and twice the text size the dice and fog menus fit js-draw\'s panel', async ({ participant, app }) => {
	const page = await participant('menus', { viewport: { width: 1440, height: 900 } });
	await largeText(page);
	await createSession(page, app.url, 'Dana', 'Friday Game');
	for (const [button, menu] of [['Roll dice', '.dice-menu'], ['Fog of war', '.fog-menu']]) {
		await page.getByRole('button', { name: button, exact: true }).click();
		await expect(page.locator(menu)).toBeVisible();
		const fits = await page.locator(menu).evaluate((m) => {
			const panel = m.closest('.toolbar-edgemenu').getBoundingClientRect();
			const r = m.getBoundingClientRect();
			return r.left >= panel.left && r.right <= panel.right;
		});
		expect(fits, menu).toBe(true);
		await page.keyboard.press('Escape');
		await expect(page.locator(menu)).toBeHidden();
	}
});

test('on a 320 px phone at twice the text size the Pen menu opens under the toolbar and inside the window', async ({ participant, app }) => {
	const page = await participant('pen', { viewport: { width: 320, height: 640 } });
	await largeText(page);
	await createSession(page, app.url, 'Dana', 'Friday Game');
	await page.locator('.toolbar-button.has-dropdown').filter({ hasText: 'Pen 1' }).click();
	const menu = page.locator('.toolbar-edgemenu');
	await expect(menu).toBeVisible();
	await page.waitForTimeout(500); // js-draw slides the menu in
	const toolbarBottom = await page.locator('.toolbar-root').evaluate((t) => t.getBoundingClientRect().bottom);
	const box = await menu.boundingBox();
	expect(box.y).toBeGreaterThanOrEqual(toolbarBottom);
	const outside = await menu.evaluate((m) =>
		[...m.querySelectorAll('button, input, select')].filter((e) => e.offsetParent).filter((e) => {
			const r = e.getBoundingClientRect();
			return r.left < 0 || r.right > innerWidth;
		}).length
	);
	expect(outside).toBe(0);
	// It scrolls to its last control
	await menu.evaluate((m) => (m.scrollTop = m.scrollHeight));
	await expect(menu.locator('button').last()).toBeInViewport();
});

test('on a 1440 px window a tool’s menu opens under the toolbar, at the end where the tools are', async ({ participant, app }) => {
	const page = await participant('menus', { viewport: { width: 1440, height: 900 } });
	await createSession(page, app.url, 'Dana', 'Friday Game');
	await page.getByRole('button', { name: 'Roll dice', exact: true }).click();
	const menu = page.locator('.toolbar-edgemenu');
	await expect(page.locator('.dice-menu')).toBeVisible();
	const toolbarBottom = await page.locator('.toolbar-root').evaluate((t) => t.getBoundingClientRect().bottom);
	await expect
		.poll(async () => {
			const box = await menu.boundingBox();
			return box.y >= toolbarBottom && box.y < toolbarBottom + 40 && box.x + box.width > 1440 - 48;
		})
		.toBe(true);
	// A mouse closes it with the tool's own button: the handle is for a finger
	expect((await page.locator('.toolbar-edgemenu > button.drag-elem').boundingBox()).height).toBeLessThan(2);
	await page.getByRole('button', { name: 'Roll dice', exact: true }).click();
	await expect(page.locator('.dice-menu')).toBeHidden();
});

test('the board fills the window after it was made larger, smaller, or turned', async ({ participant, app }) => {
	const page = await participant('sizes', { viewport: { width: 1100, height: 720 } });
	await createSession(page, app.url, 'Dana', 'Friday Game');
	for (const [width, height] of [
		[1100, 1000],
		[1100, 560],
		[390, 844],
		[844, 390]
	]) {
		await page.setViewportSize({ width, height });
		// On a phone it ends at the bar of tabs
		const tabs = await page.locator('.tab-bar').boundingBox();
		await expect
			.poll(() => page.evaluate((s) => [document.documentElement.scrollHeight, Math.round(document.querySelector(s).getBoundingClientRect().bottom)], '.imageEditorContainer canvas.dryInkCanvas'))
			.toEqual([height, Math.round(height - (tabs?.height ?? 0))]);
		expect(!!tabs).toBe(width < 600);
	}
});
