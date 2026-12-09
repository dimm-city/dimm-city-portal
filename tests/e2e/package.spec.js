import { test, expect } from './helpers/fixtures.js';
import { createIn, createSession, joinSession, toasts } from './helpers/portal.js';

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
	await host.getByRole('button', { name: 'players', exact: true }).click();
	await expect(host.getByRole('button', { name: 'Close' }).first()).toBeVisible();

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
	await expect(host.locator('button.close-button use').first()).toHaveAttribute(
		'href',
		'/assets/bootstrap-icons.svg#x'
	);
});

test('the portal brings its own toast container, in the portal, and its toasts go to it', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await host.getByLabel('Your Name').fill('Dana');
	// A portal toast: the hub refuses an id that does not exist.
	await host.getByRole('button', { name: 'connect mode' }).click();
	await host.getByLabel('Portal ID').fill('no-such-session');
	await host.getByRole('button', { name: 'Connect', exact: true }).click();
	const container = host.locator('.portal-container:not(body) ._toastContainer');
	await expect(container.locator('[class*="toastMsg"]').first()).toBeVisible();
	// The page has no container of its own: the portal's is the only one.
	await expect(host.locator('._toastContainer')).toHaveCount(1);
});

// `/about` has no Portal, so the library never registers the font there: the standalone page declares it itself.
test('the about page, opened directly, has the heading font', async ({ page, app }) => {
	await page.goto(`${app.url}/about`);
	await expect
		.poll(() =>
			page.evaluate(async () => {
				await document.fonts.ready;
				return [...document.fonts].filter((f) => f.family.includes('lixdu')).map((f) => f.status);
			})
		)
		.toContain('loaded');
});

test('the portal paints its own background, so its text is readable on any host page', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your Name')).toBeVisible();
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
	test(`the 3D dice cover the whole portal in a session, at ${width} px`, async ({ participant, app }) => {
		const host = await participant('host', { viewport: { width, height: 800 } });
		await createSession(host, app.url, 'Dana', 'Dice size');
		await host.getByRole('button', { name: 'Roll Dice', exact: true }).click();
		await host.getByRole('button', { name: '1d20', exact: true }).click();
		const size = (page) =>
			page.evaluate(() => {
				const canvas = document.querySelector('.dice-container canvas');
				const portal = document.querySelector('.portal-container:not(body)').getBoundingClientRect();
				if (!canvas) return null;
				// The element is scaled down while the dice rest, so read the canvas's own size.
				return { canvas: [canvas.width, canvas.height], portal: [portal.width, portal.height] };
			});
		// The box is sized from its container when the roll starts.
		await expect
			.poll(async () => {
				const now = await size(host);
				return now && Math.max(Math.abs(now.canvas[0] - now.portal[0]), Math.abs(now.canvas[1] - now.portal[1]));
			})
			.toBeLessThan(3);
		const { portal } = await size(host);
		expect(portal[1]).toBeGreaterThan(700);
	});
}

test("a portal toast is not covered by a host page's fixed header", async ({ participant, app }) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your Name')).toBeVisible();
	// A header above the portal that reaches as far down as the portal's top edge, with a positive z-index.
	const headerHeight = await host.evaluate(() => {
		const top = Math.floor(document.querySelector('.portal-container:not(body)').getBoundingClientRect().top);
		const header = document.createElement('div');
		header.id = 'host-header';
		header.style.cssText = `position:fixed;top:0;left:0;right:0;height:${top}px;z-index:10;background:#036`;
		document.body.append(header);
		return top;
	});
	expect(headerHeight).toBeGreaterThan(100);
	await host.getByLabel('Your Name').fill('Dana');
	await host.getByRole('button', { name: 'connect mode' }).click();
	await host.getByLabel('Portal ID').fill('no-such-session');
	await host.getByRole('button', { name: 'Connect', exact: true }).click();
	const toast = host.locator('.portal-container:not(body) [class*="toastMsg"]').first();
	await expect(toast).toBeVisible();
	await host.waitForTimeout(600); // the toast flies in
	const box = await toast.boundingBox();
	// The header reaches down to the height the window-fixed container would put the toast at.
	expect(box.y + box.height / 2).toBeGreaterThan(headerHeight);
	// Toasts take no pointer events. Give them some here, so that what is hit at the toast's centre is
	// what is drawn there: the toast itself, not the header or the portal's own content.
	await host.addStyleTag({ content: '.portal-container ._toastContainer, .portal-container ._toastContainer * { pointer-events: auto !important }' });
	const hit = await host.evaluate(
		([x, y]) => {
			const element = document.elementFromPoint(x, y);
			return { toast: !!element?.closest('._toastContainer'), header: !!element?.closest('#host-header') };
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
	await expect(host.getByLabel('Your Name')).toBeVisible();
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

test('the portal registers the heading font itself, next to the page\'s own declaration', async ({ page, app }) => {
	await page.goto(`${app.url}/about`); // no portal: only the page's @font-face
	const faces = () => page.evaluate(() => [...document.fonts].filter((f) => f.family.includes('lixdu')).length);
	await expect.poll(faces).toBe(1);
	await page.goto(app.url); // the portal adds its own, from `assetsBase`
	await expect(page.getByLabel('Your Name')).toBeVisible();
	await expect.poll(faces).toBe(2);
});

test('a portal toast stays in the window and in the portal when the portal is taller than the window', async ({
	participant,
	app
}) => {
	const host = await participant('host');
	await host.goto(app.url);
	await expect(host.getByLabel('Your Name')).toBeVisible();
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
		const { toast } = await import(/* @vite-ignore */ '/src/lib/components/toast.js');
		toast.push('far down the page', { duration: 60000 });
	});
	const toast = host.locator('.portal-container:not(body) [class*="toastMsg"]').first();
	await expect(toast).toBeVisible();
	await host.waitForTimeout(600); // the toast flies in
	const where = await host.evaluate(() => {
		const li = [...document.querySelectorAll('[class*="toastMsg"]')].find((n) => /far down/.test(n.textContent)).closest('li').getBoundingClientRect();
		const portal = document.querySelector('.portal-container:not(body)').getBoundingClientRect();
		return {
			inWindow: li.top >= 0 && li.bottom <= innerHeight,
			inPortal: li.top >= portal.top && li.bottom <= portal.bottom,
			scrolled: portal.top < -800
		};
	});
	expect(where).toEqual({ inWindow: true, inPortal: true, scrolled: true });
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
		await host.getByRole('button', { name: 'Roll Dice', exact: true }).click();
		await host.getByRole('button', { name: '1d20', exact: true }).click();
		await expect
			.poll(async () => (await toasts(host)).filter((t) => /rolled/.test(t)).length, { timeout: 45_000 })
			.toBeGreaterThanOrEqual(count);
	};
	await roll(1);
	await host.getByRole('button', { name: 'End Session' }).click();
	await expect(host.getByLabel('Portal Name')).toBeVisible();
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
	await expect(host.getByLabel('Your Name')).toBeVisible();
	const backgrounds = () =>
		host.evaluate(() => {
			const inner = document.querySelector('.portal-container:not(body)');
			return {
				inner: getComputedStyle(inner).backgroundColor,
				outer: getComputedStyle(document.body).backgroundColor,
				theme: (() => {
					const probe = document.createElement('div');
					probe.style.backgroundColor = getComputedStyle(inner).getPropertyValue('--color-bg-primary');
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
	const host = await participant('host');
	await host.goto(`${app.url}/?mode=join&session=abcdefghijklmnop`);
	await expect(host.getByLabel('Portal ID')).toBeVisible();
	const seen = await host.evaluate(async () => {
		const entry = await import(/* @vite-ignore */ '/src/lib/index.js');
		let value;
		entry.invitedPortalId.subscribe((v) => (value = v))();
		return { value, settable: 'set' in entry.invitedPortalId || 'update' in entry.invitedPortalId };
	});
	expect(seen).toEqual({ value: 'abcdefghijklmnop', settable: false });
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
	test(`the body font is bundled: every weight is a bundled face, with assetsBase ${JSON.stringify(assetsBase)}`, async ({
		participant,
		app
	}) => {
		const page = await participant('host');
		const asked = await fontsOf(page);
		const files = [];
		page.on('request', (r) => /titillium-web-.*\.woff2$/.test(r.url()) && files.push(new URL(r.url()).pathname));
		if (assetsBase) {
			// A site that serves the package's files from a folder of its own: the standalone page's config is
			// given an `assetsBase`, and that folder is the app's own assets.
			await page.route('**/src/routes/+page.js*', async (route) => {
				const response = await route.fetch();
				const text = (await response.text()).replace('const portalConfig = {', `const portalConfig = { assetsBase: '${assetsBase}',`);
				await route.fulfill({ response, body: text });
			});
			await page.route(`**${assetsBase}/assets/**`, (route) =>
				route.continue({ url: route.request().url().replace(`${assetsBase}/assets/`, '/assets/') })
			);
		}
		await page.goto(app.url);
		await expect(page.getByLabel('Your Name')).toBeVisible();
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
		for (const weight of WEIGHTS) {
			expect(faces.filter((f) => f.weight === weight && f.status === 'loaded').length, `weight ${weight}`).toBeGreaterThan(0);
			expect(await page.evaluate((w) => document.fonts.check(`${w} 16px "Titillium Web"`), weight)).toBe(true);
		}
		// The library's own faces are loaded, one per weight and subset, from `assetsBase`.
		for (const weight of WEIGHTS) {
			for (const subset of ['latin', 'latin-ext']) {
				expect(files, `${subset} ${weight}`).toContain(`${assetsBase}/assets/titillium-web-${subset}-${weight}-normal.woff2`);
			}
		}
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
	await expect(page.getByLabel('Your Name')).toBeVisible();
	await page.evaluate(() => document.fonts.ready);
	expect(foreign).toEqual([]);
});
