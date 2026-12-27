import { test, expect } from '../helpers/fixtures.js';
import { createIn, createSession, joinSession, toasts, chooseEntry } from '../helpers/portal.js';

// The standalone layout loads the icon font from a CDN for its own footer, so an icon font element left
// in the library would still work here. These look at what the library itself puts on the page.
test('the portal draws every icon it shows a host and a player from the bundled sprite, not an icon font', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Icons');
	const ari = await participant('ari');
	await joinSession(ari, app.url, id, 'Ari');
	await chooseEntry(host, 'Players');
	await expect(host.getByRole('button', { name: /^Close/ }).first()).toBeVisible();

	for (const [page, who] of [
		[host, 'host'],
		[ari, 'player']
	]) {
		const portal = page.locator('.portal-container:not(body)');
		expect(await portal.locator('i.bi, [class*="bi-"]').count(), `${who}: icon font element`).toBe(0);
		const hrefs = await portal
			.locator('use')
			.evaluateAll((els) => els.map((e) => e.getAttribute('xlink:href') ?? e.getAttribute('href')));
		expect(hrefs.length, who).toBeGreaterThan(8);
		expect(hrefs.filter((h) => !h.startsWith('/assets/bootstrap-icons.svg#')), who).toEqual([]);
		// The toolbar's icons are drawn: every action button of the toolbar has an icon with a size.
		const boxes = await page
			.locator('.toolbar-edge-toolbar svg.bi')
			.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
		expect(boxes.length, who).toBeGreaterThan(5);
		expect(boxes.filter((w) => w < 5), who).toEqual([]);
	}
	// The component library draws its own marks; the chat panel's Send is from the sprite
	await host.getByRole('button', { name: 'Close', exact: true }).first().click();
	await host.getByRole('button', { name: /^Chat/ }).click();
	await expect(host.locator('.chat-panel use').first()).toHaveAttribute('href', '/assets/bootstrap-icons.svg#send');
});

/** A portal toast, pushed as the Portal's own code pushes one (the form's errors are told at its fields). @param {import('@playwright/test').Page} page */
const pushToast = (page) =>
	page.evaluate(async () => (await import(/* @vite-ignore */ '/src/lib/components/toast.js')).toast.push('A toast', { classes: ['error'] }));

test('the portal brings its own toast region, in the portal, and its toasts go to it', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your name')).toBeVisible();
	await pushToast(host);
	const region = host.locator('.portal-container:not(body) .dcg-toasts');
	await expect(region.locator('.dcg-toast__text').first()).toBeVisible();
	// The page has no region of its own: the portal's is the only one.
	await expect(host.locator('.dcg-toasts')).toHaveCount(1);
});

test('a refused join is told at the Table ID field, not in a toast, and goes when the id is edited', async ({ participant, app }) => {
	const guest = await participant('guest');
	await guest.goto(`${app.url}/?mode=join`);
	await guest.getByLabel('Your name').fill('Dana');
	await guest.getByLabel('Table ID').fill('no-such-session');
	await guest.getByRole('button', { name: 'Join table' }).click();
	const field = guest.getByLabel('Table ID');
	await expect(field).toHaveAttribute('aria-invalid', 'true');
	await expect(guest.getByRole('alert').filter({ hasText: 'No table has that ID.' })).toBeVisible();
	await expect(guest.locator('.dcg-toast')).toHaveCount(0);
	await field.fill('no-such-session-2');
	await expect(guest.getByRole('alert').filter({ hasText: 'No table has that ID.' })).toHaveCount(0);
});

test('the invite link of a table that has ended says so at once, with the way on', async ({ participant, app }) => {
	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Last week');
	await chooseEntry(host, 'End session');
	await expect(host.getByLabel('Table Name')).toBeVisible();
	const guest = await participant('guest');
	await guest.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(guest.getByRole('status').filter({ hasText: 'This invite link no longer works. Ask the host for a new one.' })).toBeVisible();
	await expect(guest.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
	// The link leads nowhere, but another table can be joined from here
	await expect(guest.getByLabel('Table ID')).toHaveValue('');
});

// The fonts are the library's (`@dimm-city/ui/fonts.css`, loaded by the layout and by Portal.svelte): the heading
// face, the body face and the button face load on a page with no portal as well.
test('the about page, opened directly, has the library fonts', async ({ page, app }) => {
	await page.goto(`${app.url}/about`);
	await expect
		.poll(() =>
			page.evaluate(async () => {
				await document.fonts.ready;
				return ['Creaturepunk', 'Titillium Web'].map((family) =>
					[...document.fonts].some((f) => f.family.replace(/"/g, '') === family && f.status === 'loaded')
				);
			})
		)
		.toEqual([true, true]);
});

test('the portal paints its own background, so its text is readable on any host page', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your name')).toBeVisible();
	// The standalone page's <body> is a container around the portal and paints for it; a host page that
	// has no such wrapper is what this test is about.
	await host.evaluate(() => document.body.classList.remove('portal-container'));
	const background = await host
		.locator('.portal-container:not(body)')
		.evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(background).not.toBe('rgba(0, 0, 0, 0)');
	expect(background).not.toBe('transparent');
});

for (const width of [1100, 375]) {
	test(`the 3D dice have the whole portal under the toolbar, at ${width} px`, async ({ participant, app }) => {
		const host = await participant('host', { viewport: { width, height: 800 } });
		await createSession(host, app.url, 'Dana', 'Dice size');
		await host.getByRole('button', { name: width < 600 ? 'Dice' : 'Roll dice', exact: true }).click();
		await host.getByRole('button', { name: '1d20', exact: true }).click();
		const boxes = () =>
			host.evaluate(() => {
				const canvas = document.querySelector('.dice-container canvas');
				const edges = (selector) => {
					const { left, right, top, bottom } = document.querySelector(selector).getBoundingClientRect();
					return { left, right, top, bottom };
				};
				const layer = edges('.dice-container');
				return {
					// The box is sized from its container when the roll starts.
					fits: !!canvas && Math.abs(canvas.width - (layer.right - layer.left)) < 3 && Math.abs(canvas.height - (layer.bottom - layer.top)) < 3,
					layer,
					portal: edges('.portal-container:not(body)'),
					toolbar: edges('.toolbar-root')
				};
			});
		await expect.poll(async () => (await boxes()).fits).toBe(true);
		const { layer, portal, toolbar } = await boxes();
		expect({ left: layer.left, right: layer.right, bottom: layer.bottom }).toEqual({ left: portal.left, right: portal.right, bottom: portal.bottom });
		expect(layer.top).toBeGreaterThanOrEqual(toolbar.bottom);
		expect(layer.bottom - layer.top).toBeGreaterThan(600);
	});
}

test("a portal toast is not covered by a host page's fixed header", async ({ participant, app }) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your name')).toBeVisible();
	await pushToast(host);
	// A header over the whole window, with the highest z-index, after the click: the toast is in the top layer.
	await host.evaluate(() => {
		const header = document.createElement('div');
		header.id = 'host-header';
		header.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;background:#036';
		document.body.append(header);
	});
	const toast = host.locator('.portal-container:not(body) .dcg-toast').first();
	await expect(toast).toBeVisible();
	await host.waitForTimeout(600); // the toast flies in
	// The toast lets presses through to what is under it, but its dismiss button takes them: that button is hit, not the header
	const box = await toast.locator('.dcg-toast__dismiss').boundingBox();
	const hit = await host.evaluate(
		([x, y]) => {
			// Top layer elements are drawn above the page whatever its z-index: the toast is hit first
			const element = document.elementFromPoint(x, y);
			return { toast: !!element?.closest('.dcg-toast'), header: !!element?.closest('#host-header') };
		},
		[box.x + box.width / 2, box.y + box.height / 2]
	);
	expect(hit).toEqual({ toast: true, header: false });
});

// The standalone page puts `.portal-container` on <body>, so "outside the portal" is made here: an element
// that is a child of <html>, not of <body>.
test('the portal leaves elements outside it with the browser default styles', async ({ participant, app }) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your name')).toBeVisible();
	const styles = await host.evaluate(() => {
		const outside = document.createElement('div');
		outside.innerHTML = '<h1>h</h1><a href="#x">link</a><button>b</button><input /><ul role="list"><li>i</li></ul>';
		document.documentElement.append(outside);
		const cs = (selector) => getComputedStyle(outside.querySelector(selector));
		return {
			divBoxSizing: getComputedStyle(outside).boxSizing,
			h1Margin: cs('h1').marginTop,
			h1Color: cs('h1').color,
			linkDecoration: cs('a').textDecorationLine,
			buttonCursor: cs('button').cursor,
			buttonBorder: cs('button').borderTopStyle,
			inputPadding: cs('input').paddingTop,
			listStyle: cs('li').listStyleType,
			svgDisplay: (() => {
				outside.insertAdjacentHTML('beforeend', '<svg width="10" height="10"></svg>');
				return cs('svg').display;
			})()
		};
	});
	expect(styles).toEqual({
		divBoxSizing: 'content-box',
		h1Margin: '21.44px',
		h1Color: 'rgb(0, 0, 0)',
		linkDecoration: 'underline',
		buttonCursor: 'default',
		buttonBorder: 'outset',
		inputPadding: '1px',
		listStyle: 'disc',
		svgDisplay: 'inline'
	});
});

test('the portal registers no font of its own: every face on the page comes from a stylesheet', async ({ page, app }) => {
	const own = [];
	page.on('request', (r) => /\/assets\/(lixdu|titillium)/.test(r.url()) && own.push(r.url()));
	await page.goto(app.url);
	await expect(page.getByLabel('Your name')).toBeVisible();
	await page.evaluate(() => document.fonts.ready);
	expect(own).toEqual([]);
	const added = await page.evaluate(() => {
		const declared = new Set();
		for (const sheet of document.styleSheets) {
			let rules;
			try {
				rules = sheet.cssRules;
			} catch {
				continue; // another origin's sheet (the layout's icon font CDN link)
			}
			for (const rule of rules) if (rule instanceof CSSFontFaceRule) declared.add(rule.style.getPropertyValue('font-family'));
		}
		return [...document.fonts]
			.map((f) => f.family.replace(/["']/g, ''))
			// the layout's icon font comes from a CDN sheet this page may not read
			.filter((family) => family !== 'bootstrap-icons' && ![...declared].some((d) => d.replace(/["']/g, '') === family));
	});
	expect(added, 'faces added from script').toEqual([]);
});

test('a portal toast stays in the window when the portal is taller than the window', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your name')).toBeVisible();
	await host.addStyleTag({ content: '.portal-container:not(body) { min-height: 2000px }' });
	// Scroll until the portal's top is well above the window (the page may still be settling its height).
	await expect
		.poll(() =>
			host.evaluate(() => {
				const portal = document.querySelector('.portal-container:not(body)').getBoundingClientRect();
				window.scrollTo(0, window.scrollY + portal.top + 900);
				return document.querySelector('.portal-container:not(body)').getBoundingClientRect().top;
			})
		)
		.toBeLessThan(-800);
	// A toast from the portal's own module, long-lived so it is there when it is measured.
	await host.evaluate(async () => {
		const { toasts } = await import(/* @vite-ignore */ '/src/lib/components/toast.js');
		toasts.push('far down the page', { timeout: 0 });
	});
	const toast = host.locator('.portal-container:not(body) .dcg-toast__text').first();
	await expect(toast).toBeVisible();
	await host.waitForTimeout(600); // the toast flies in
	const where = await host.evaluate(() => {
		const li = [...document.querySelectorAll('.dcg-toast__text')].find((n) => /far down/.test(n.textContent)).closest('.dcg-toast').getBoundingClientRect();
		const portal = document.querySelector('.portal-container:not(body)').getBoundingClientRect();
		return {
			inWindow: li.top >= 0 && li.bottom <= innerHeight,
			scrolled: portal.top < -800
		};
	});
	expect(where).toEqual({ inWindow: true, scrolled: true });
});

test('one dice box serves every session of a page: sessions do not leave WebGL contexts behind', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.addInitScript(() => {
		window.__webgl = 0;
		const getContext = HTMLCanvasElement.prototype.getContext;
		HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
			if (/webgl/.test(type) && !this.__counted) {
				this.__counted = true;
				window.__webgl++;
			}
			return getContext.call(this, type, ...rest);
		};
	});
	await createSession(host, app.url, 'Dana', 'First');
	const roll = async (count) => {
		await host.getByRole('button', { name: 'Roll dice', exact: true }).click();
		await host.getByRole('button', { name: '1d20', exact: true }).click();
		await expect
			.poll(async () => (await toasts(host)).filter((t) => /rolled/.test(t)).length, { timeout: 45_000 })
			.toBeGreaterThanOrEqual(count);
	};
	await roll(1);
	await chooseEntry(host, 'End session');
	await expect(host.getByLabel('Table name')).toBeVisible();
	await createIn(host, 'Dana', 'Second');
	await roll(2);
	expect(await host.evaluate(() => window.__webgl)).toBe(1);
});

// The standalone page draws the portal inside <body class="portal-container">, which is a container within
// another from the portal's point of view. A site's wrapper with the class is the same.
test('a .portal-container inside another is transparent; one on its own paints the theme colour', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your name')).toBeVisible();
	const backgrounds = () =>
		host.evaluate(() => {
			const inner = document.querySelector('.portal-container:not(body)');
			return {
				inner: getComputedStyle(inner).backgroundColor,
				outer: getComputedStyle(document.body).backgroundColor,
				theme: (() => {
					const probe = document.createElement('div');
					probe.style.backgroundColor = getComputedStyle(inner).getPropertyValue('--dc-surface-page');
					document.body.append(probe);
					const color = getComputedStyle(probe).backgroundColor;
					probe.remove();
					return color;
				})()
			};
		});
	const nested = await backgrounds();
	expect(nested.inner).toBe('rgba(0, 0, 0, 0)');
	expect(nested.outer).toBe(nested.theme);
	expect(nested.theme).not.toBe('rgba(0, 0, 0, 0)');
	// Without a container around it, the portal's own paints the colour.
	await host.evaluate(() => document.body.classList.remove('portal-container'));
	const alone = await backgrounds();
	expect(alone.inner).toBe(nested.theme);
});

test('the package entry exports invitedPortalId, and it cannot be set', async ({ participant, app }) => {
	// The hub tells the invite's table before joining, so the link is to a table that exists.
	const id = await createSession(await participant('host'), app.url, 'Dana', 'Friday');
	const guest = await participant('guest');
	await guest.goto(`${app.url}/?mode=join&session=${id}`);
	await expect(guest.getByRole('heading', { name: 'Join a table' })).toBeVisible();
	const seen = await guest.evaluate(async () => {
		const entry = await import(/* @vite-ignore */ '/src/lib/index.js');
		let value;
		entry.invitedPortalId.subscribe((v) => (value = v))();
		return { value, settable: 'set' in entry.invitedPortalId || 'update' in entry.invitedPortalId };
	});
	expect(seen).toEqual({ value: id, settable: false });
});

const WEIGHTS = ['400', '600', '700'];
const GOOGLE = /fonts\.(googleapis|gstatic)\.com/;

/** Block Google's font hosts, count requests to them, and run the page's mount. */
async function fontsOf(page) {
	const asked = [];
	page.on('request', (r) => GOOGLE.test(r.url()) && asked.push(r.url()));
	await page.context().route(GOOGLE, (route) => route.abort());
	return asked;
}

for (const assetsBase of ['', '/portal']) {
	test(`the body font is the library's: every weight loads from the package, with assetsBase ${JSON.stringify(assetsBase)}`, async ({
		participant,
		app
	}) => {
		const page = await participant('host');
		const asked = await fontsOf(page);
		const files = [];
		page.on('request', (r) => /\.woff2?$/.test(r.url()) && files.push(new URL(r.url()).pathname));
		if (assetsBase) {
			// The fonts do not depend on the base: a site with one gets the same files
			await page.route('**/src/routes/+page.js*', async (route) => {
				const response = await route.fetch();
				const text = (await response.text()).replace('const portalConfig = {', `const portalConfig = { assetsBase: '${assetsBase}',`);
				await route.fulfill({ response, body: text });
			});
		}
		await page.goto(app.url);
		await expect(page.getByLabel('Your name')).toBeVisible();
		await expect
			.poll(() =>
				page.evaluate(async () => {
					await document.fonts.ready;
					return document.fonts.check('16px "Titillium Web"');
				})
			)
			.toBe(true);
		const faces = await page.evaluate(() =>
			[...document.fonts]
				.filter((f) => f.family.replace(/"/g, '') === 'Titillium Web')
				.map((f) => ({ weight: f.weight, status: f.status }))
		);
		// Every weight is declared by the library; a face loads when the page uses it
		for (const weight of WEIGHTS) {
			expect(faces.filter((f) => f.weight === weight).length, `weight ${weight}`).toBeGreaterThan(0);
		}
		expect(faces.filter((f) => f.weight === '400' && f.status === 'loaded').length).toBeGreaterThan(0);
		// None of the files is one of the Portal's own, from the assets folder
		expect(files.filter((f) => f.includes('/assets/')), 'the portal serves no font').toEqual([]);
		expect(asked).toEqual([]);
	});
}

test('the portal makes no request to another origin to show its fonts and icons', async ({ participant, app }) => {
	const page = await participant('host');
	const foreign = [];
	page.on('request', (r) => {
		const url = new URL(r.url());
		if (url.origin !== app.url && /^https?:$/.test(url.protocol) && !/bootstrap-icons/.test(url.href)) foreign.push(r.url());
	});
	await page.goto(app.url);
	await expect(page.getByLabel('Your name')).toBeVisible();
	await page.evaluate(() => document.fonts.ready);
	expect(foreign).toEqual([]);
});
