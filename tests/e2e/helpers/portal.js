import { expect } from '@playwright/test';
import { canvasSelector, editorSelector } from './selectors.js';

const STORE = '/src/lib/components/PortalStore.js';

/**
 * Run `fn` in the page with the app's live stores and editor. The module import returns the same
 * instance the app uses. Read with this; drive the app with clicks and keys.
 * @param {import('@playwright/test').Page} page
 * @param {(ctx: { m: any, g: (store: any) => any, ed: any }, arg?: any) => any} fn
 * @param {any} [arg]
 */
export function inApp(page, fn, arg) {
	return page.evaluate(
		async ([src, a, store]) => {
			const m = await import(/* @vite-ignore */ store);
			const g = (s) => {
				let v;
				s.subscribe((x) => (v = x))();
				return v;
			};
			return eval('(' + src + ')')({ m, g, ed: g(m.editor) }, a);
		},
		[fn.toString(), arg, STORE]
	);
}

/** The session facts a test asserts on. @param {import('@playwright/test').Page} page */
export const state = (page) =>
	inApp(page, ({ m, g }) => ({
		sessionId: g(m.sessionId),
		sessionName: g(m.sessionName),
		isHost: g(m.isHost),
		inSession: g(m.inSession),
		player: g(m.player),
		host: g(m.host),
		players: g(m.players),
		diceRolls: g(m.diceRolls),
		url: location.pathname + location.search,
		credentials: Object.keys(localStorage).filter((k) => k.startsWith('dc-portal:'))
	}));

/**
 * What is on the canvas: id, kind, position and size of every element. Names are normalised
 * because the same element is a different class on the client that drew it and on one that
 * received it.
 * @param {import('@playwright/test').Page} page
 */
export const elements = (page) =>
	inApp(page, ({ ed }) =>
		!ed
			? []
			: ed.image
					.getAllElements()
					.map((e) => {
						const b = e.getBBox();
						const r = (n) => Math.round(n * 100) / 100;
						return {
							id: e.getId(),
							kind: e.constructor.name.replace(/^_|Safe/g, ''),
							x: r(b.x),
							y: r(b.y),
							w: r(b.w),
							h: r(b.h)
						};
					})
					.sort((a, b) => a.id.localeCompare(b.id))
	);

/** @param {import('@playwright/test').Page} page @param {string} kind */
export const elementsOfKind = async (page, kind) => (await elements(page)).filter((e) => e.kind.includes(kind));

/** The hub's command log as this client can fetch it. @param {import('@playwright/test').Page} page */
export const hubLog = (page) =>
	inApp(page, ({ m }) => new Promise((resolve) => m.socket.emit('commandsSince', 0, (r) => resolve(r.commands))));

/** The player's token as the canvas has it. @param {import('@playwright/test').Page} page */
export const tokenInfo = (page) =>
	inApp(page, ({ ed, g, m }) => {
		const id = g(m.player).tokenComponentId;
		const images = ed.image
			.getAllElements()
			.filter((e) => e.constructor.name.includes('ImageComponent'))
			.map((c) => ({ id: c.getId(), label: c.getAltText() }));
		return { tokenComponentId: id, images };
	});

/** The table an invite link named, as the form holds it ('' when none). @param {import('@playwright/test').Page} page */
export const invited = (page) => inApp(page, ({ m, g }) => g(m.invitedPortalId));

/** Every toast shown on this page so far, oldest first. @param {import('@playwright/test').Page} page */
export const toasts = (page) =>
	page.evaluate(async () => {
		await window.__scanToasts();
		return window.__toasts.slice();
	});

/** The editor exists and has a canvas. @param {import('@playwright/test').Page} page */
export async function editorReady(page) {
	await page.locator(editorSelector).waitFor();
	await expect.poll(() => inApp(page, ({ ed }) => !!ed)).toBe(true);
}

/**
 * Create a session as the host.
 * @param {import('@playwright/test').Page} page
 * @param {string} url
 * @param {string} name
 * @param {string} portal
 * @returns {Promise<string>} the session id
 */
export async function createSession(page, url, name, portal, ruleSet = undefined) {
	await page.goto(url);
	await createIn(page, name, portal, ruleSet);
	return (await state(page)).sessionId;
}

/** A question the page has just been answered fades out for a moment, and the page is inert until it is gone. @param {import('@playwright/test').Page} page */
async function dialogsClosed(page) {
	await expect(page.locator('dialog[open]')).toHaveCount(0);
}

/** Create a session from the form already on the page, playing by `ruleSet` when named (the front page's pick). @param {import('@playwright/test').Page} page */
export async function createIn(page, name, portal, ruleSet = undefined) {
	await dialogsClosed(page);
	if (ruleSet) await page.getByLabel('Rule set').selectOption(ruleSet);
	if (name !== null) await page.getByLabel('Your name').fill(name);
	await page.getByLabel('Table name').fill(portal);
	await page.getByRole('button', { name: 'Create table' }).click();
	await editorReady(page);
}

/** Join through the invite link. @param {import('@playwright/test').Page} page */
export async function joinSession(page, url, sessionId, name) {
	await page.goto(`${url}/?mode=join&session=${sessionId}`);
	await joinIn(page, name);
}

/**
 * From the next page it opens, this player is given no token by the table: for a test that counts what is on the board or what the
 * hub keeps. They can still place it (`placeToken`), and the table's ask is `tokenWanted.ask()`.
 * @param {import('@playwright/test').Page} page
 */
export const withoutToken = (page) =>
	page.addInitScript(async (store) => {
		const { tokenWanted } = await import(/* @vite-ignore */ store);
		const { set } = tokenWanted;
		Object.assign(tokenWanted, { ask: () => set(true), set: () => {} });
	}, STORE);

/** Join through the invite link, given no token (`withoutToken`). @param {import('@playwright/test').Page} page */
export async function joinWithoutToken(page, url, sessionId, name) {
	await withoutToken(page);
	await joinSession(page, url, sessionId, name);
}

/** Join from the form already on the page. @param {import('@playwright/test').Page} page */
export async function joinIn(page, name) {
	await dialogsClosed(page);
	if (name !== null) await page.getByLabel('Your name').fill(name);
	await page.getByRole('button', { name: 'Join table' }).click();
	await editorReady(page);
}

/**
 * Drag the mouse along points, as a user draws. Returns when the stroke exists on this page.
 * @param {import('@playwright/test').Page} page
 * @param {[number, number][]} points
 */
export async function drag(page, points) {
	// A toast's words let a press through to the board, its buttons take it (Dismiss): a person draws past a
	// toast's button, not on it, so wait until none stands over the path
	const xs = points.map((p) => p[0]);
	const ys = points.map((p) => p[1]);
	const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
	await expect
		.poll(() =>
			page.evaluate(
				(b) =>
					[...document.querySelectorAll('.dcg-toast button')].some((t) => {
						const r = t.getBoundingClientRect();
						return r.left <= b.right && r.right >= b.left && r.top <= b.bottom && r.bottom >= b.top;
					}),
				box
			)
		)
		.toBe(false);
	await page.mouse.move(points[0][0], points[0][1]);
	await page.mouse.down();
	for (const [x, y] of points.slice(1)) await page.mouse.move(x, y, { steps: 8 });
	await page.mouse.up();
}

/** The host draws a stroke with the pen; wait until this page has one more. @param {import('@playwright/test').Page} page */
export async function drawStroke(page, points) {
	await chooseTool(page, 'Pen');
	const before = (await elementsOfKind(page, 'Stroke')).length;
	await drag(page, points);
	await expect.poll(async () => (await elementsOfKind(page, 'Stroke')).length).toBe(before + 1);
}

/** A button of the table's bar, by its name. @param {import('@playwright/test').Page} page @param {string} name */
export const barButton = (page, name) => page.locator('.bar').getByRole('button', { name, exact: true });

/** Take one of the host's tools in hand, if it is not already. @param {import('@playwright/test').Page} page @param {string} name */
export async function chooseTool(page, name) {
	const button = barButton(page, name);
	if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
	await expect(button).toHaveAttribute('aria-pressed', 'true');
}

/** An entry of the bar's Table menu, open or not: a host's and a player's differ. @param {import('@playwright/test').Page} page @param {string} name */
export const tableEntry = (page, name) => page.locator('.bar').getByRole('menuitem', { name, exact: true, includeHidden: true });

/** Choose an entry of the Table menu. @param {import('@playwright/test').Page} page @param {string} name */
export async function chooseEntry(page, name) {
	await barButton(page, 'Table').click();
	await page.getByRole('menuitem', { name, exact: true }).click();
}

/** Press a button in the host's list of scenes, opening it first. @param {import('@playwright/test').Page} page @param {string} name */
export async function inScenes(page, name) {
	const opener = page.locator('.bar').getByRole('button', { name: /^Scenes: / });
	if ((await opener.getAttribute('aria-expanded')) !== 'true') await opener.click();
	await page.getByRole('region', { name: 'Scenes' }).getByRole('button', { name, exact: true }).click();
}

/** Open a panel, from the bar or from a phone's tabs. @param {import('@playwright/test').Page} page @param {'items' | 'characters' | 'chat' | 'dice' | 'players'} name */
export const openPanel = (page, name) => page.locator(`[data-tab="${name}"]`).filter({ visible: true }).click();

/**
 * Every page shows the same elements (ids and positions), and there are `count` of them.
 * @param {import('@playwright/test').Page[]} pages
 * @param {number} count
 */
export async function expectSameCanvas(pages, count) {
	await expect
		.poll(async () => {
			const all = await Promise.all(pages.map(elements));
			const first = JSON.stringify(all[0]);
			return all.every((e) => JSON.stringify(e) === first) ? all[0].length : -1;
		})
		.toBe(count);
	// Same length is not same content: compare the content too.
	const all = await Promise.all(pages.map(elements));
	for (const e of all) expect(e).toEqual(all[0]);
}

/**
 * Post a command straight to the hub, as no UI can. The hub wants a client id and a sequence
 * number: the default is the first command of a client id of its own, `seq` and `clientId` pick others.
 * @param {import('@playwright/test').Page} page
 * @param {any} data
 * @param {{ clientId?: string, seq?: number }} [options]
 */
export const rawPost = (page, data, { clientId = 'raw', seq = 1 } = {}) =>
	inApp(
		page,
		({ m }, a) => new Promise((resolve) => m.socket.emit('postCommand', { ...a, ...m.commandFence() }, resolve)),
		{ data, clientId, seq }
	);

/**
 * Put a picture at the table as this seat's page would (`putPicture`) and answer the `src` that names it on the board.
 * @param {import('@playwright/test').Page} page @param {number[]} bytes @param {string} [type]
 * @returns {Promise<string>}
 */
export async function putTestPicture(page, bytes, type = 'image/png') {
	const put = await inApp(page, ({ m }, a) => m.putPicture(new Blob([new Uint8Array(a.bytes)], { type: a.type })), { bytes, type });
	if (!put.ok) throw new Error(`The picture was not put: ${put.error}`);
	return `file:${put.file}`;
}

/** A real, decodable one-pixel PNG. */
export const PNG_1PX = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')];

/** A PNG's first bytes and nothing after them: the hub takes it as a picture and no browser can decode it. */
export const UNDECODABLE_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0];

/** A command that places an image element at (x, y). */
export const placeImage = (id, src, x, y, z = 5, w = 50, h = 50, label = '') => ({
	commandType: 'union',
	data: {
		data: [
			{
				commandType: 'add-element',
				data: {
					elemData: {
						name: 'image-component',
						zIndex: z,
						id,
						loadSaveData: {},
						data: { src, label, width: w, height: h, transform: [1, 0, 0, 0, 1, 0, 0, 0, 1] }
					}
				}
			},
			{
				commandType: 'transform-element',
				data: { id, transfm: [1, 0, x, 0, 1, y, 0, 0, 1], targetZIndex: z, origZIndex: z }
			}
		]
	}
});

/** How many pixels of the canvas are drawn. @param {import('@playwright/test').Page} page */
export const drawnPixels = (page) =>
	page.evaluate((sel) => {
		const c = /** @type {HTMLCanvasElement} */ (document.querySelector(sel));
		const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
		let n = 0;
		for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
		return n;
	}, canvasSelector);

/**
 * A player places their token the way a user does: open the token's options, press "Place my token".
 * Returns when the hub has told the player the token's id and the canvas shows it.
 * @param {import('@playwright/test').Page} page
 */
export async function placeToken(page) {
	await barButton(page, 'Player token').click();
	await page.getByRole('button', { name: 'Place my token' }).click();
	await expect
		.poll(async () => {
			const t = await tokenInfo(page);
			return !!t.tokenComponentId && t.images.some((i) => i.id === t.tokenComponentId);
		})
		.toBe(true);
}

/**
 * Start recording every change of a dice button's `disabled` state in the page, as
 * `{ label, disabled }` in `window.__diceButtons`. A roll is in progress only while the dice
 * animate, and how long Playwright's own actions take next to that depends on the machine, so a
 * test reads this record afterwards instead of racing the roll.
 * @param {import('@playwright/test').Page} page
 */
export function recordDiceButtons(page) {
	return page.evaluate(() => {
		window.__diceButtons = [];
		new MutationObserver((records) => {
			for (const r of records) {
				const button = /** @type {HTMLButtonElement} */ (r.target);
				if (button.closest('.dice-tray .choices')) {
					window.__diceButtons.push({ label: button.textContent?.trim(), disabled: button.disabled });
				}
			}
		}).observe(document.body, { attributes: true, attributeFilter: ['disabled'], subtree: true });
	});
}

/** What `recordDiceButtons` has seen. @param {import('@playwright/test').Page} page */
export const diceButtonChanges = (page) => page.evaluate(() => window.__diceButtons.slice());

/**
 * Where the player's token is on the screen of this page, for a mouse to grab.
 * @param {import('@playwright/test').Page} page
 */
export const tokenScreenPoint = (page) =>
	inApp(page, ({ ed, g, m }) => {
		const token = ed.image.lookupElement(g(m.player).tokenComponentId);
		const at = ed.viewport.canvasToScreen(token.getBBox().center);
		// Screen points are the board's own: the board stands under the bar, inside the editor's root
		const box = document.querySelector('.imageEditorContainer canvas.dryInkCanvas').getBoundingClientRect();
		return [Math.round(box.x + at.x), Math.round(box.y + at.y)];
	});

/**
 * Reconnect the open page the way a site that signs users in would configure it: `config.auth`
 * carries a token, so the form asks for no name. (The standalone page has no sign-in of its own.)
 * @param {import('@playwright/test').Page} page
 * @param {string} token
 * @param {string} [portalId]
 */
export async function signIn(page, token, portalId = '') {
	// The page's own connection is made when it mounts; reconnect after that, not before.
	await expect.poll(() => inApp(page, ({ m }) => !!m.socket)).toBe(true);
	await inApp(
		page,
		({ m }, a) => m.connectPortal({ hubUrl: '', auth: { token: a.token }, portalId: a.portalId }),
		{ token, portalId }
	);
}

/**
 * What is wrong with the page's layout right now: sideways scroll, a button of the bar or of the phone's tabs
 * partly outside the window, or one covered by another element. `buttons` counts the visible ones.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ problems: string[], buttons: number }>}
 */
export const layoutProblems = (page) =>
	page.evaluate(() => {
		const problems = [];
		const width = document.documentElement.clientWidth;
		if (document.documentElement.scrollWidth !== width) {
			problems.push(`the page scrolls sideways: ${document.documentElement.scrollWidth} in ${width}`);
		}
		const buttons = [...document.querySelectorAll('.bar button, [data-tab]')].filter(
			(e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden'
		);
		for (const b of buttons) {
			const r = b.getBoundingClientRect();
			const name = b.getAttribute('aria-label') || b.textContent?.trim() || b.className;
			if (r.left < 0 || r.right > width) problems.push(`${name} is outside the window: ${Math.round(r.left)} to ${Math.round(r.right)}`);
			else {
				const top = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
				if (!top || !b.contains(top)) problems.push(`${name} is covered by ${top?.tagName}.${top?.className}`);
			}
		}
		return { problems, buttons: buttons.length };
	});
