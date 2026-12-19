import { test, expect } from '../helpers/fixtures.js';
import { state } from '../helpers/portal.js';
import { testRuleSet } from '../../server/testRuleSet.js';

// An item of a type the rule set gives a view for is drawn through it (docs/rulesets.md, "Views"): its fields by path, its picture as a
// file of the table read as the seat. A seat outside the item's audience gets neither the item nor its file.

test.use({ hubOptions: { ruleSets: [testRuleSet] } });

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('an item with a view shows its fields and its picture to a seat in its audience, and not to one outside', async ({ participant, app }) => {
	await app.hub.ready;
	const { api, callers } = app.hub;
	const as = callers.operator;
	const room = 'v1';
	expect((await api.rooms.put(as, { room, name: 'Views', settings: { ruleset: 'test' } })).ok).toBe(true);
	const started = await api.sittings.start(as, { room, op: 's1' });
	const fence = { room, sitting: started.sitting, generation: started.generation };
	let n = 0;
	const send = async (command, params) => {
		const answer = await command(as, { ...fence, op: `op-${++n}`, ...params });
		expect(answer.ok, JSON.stringify(answer)).toBe(true);
		return answer;
	};
	await send(api.seats.put, { seat: 'ana', name: 'Ana' });
	await send(api.seats.put, { seat: 'bo', name: 'Bo' });
	const query = new URLSearchParams({ op: 'file-1', sitting: fence.sitting, generation: String(fence.generation) });
	const put = await app.hub.handler(
		new Request(`http://portal.test/api/rooms/${room}/files/key-pic?${query}`, { method: 'PUT', headers: { authorization: `Bearer ${app.hub.operatorKey}`, 'content-type': 'image/png' }, body: PNG }),
		{ base: '/api' }
	);
	expect(put.status, await put.clone().text()).toBe(200);
	await send(api.items.put, {
		item: {
			id: 'h1',
			type: 'handout',
			audience: ['ana'],
			files: ['key-pic'],
			data: { name: 'The Key', what: { kind: 'tool', note: 'Brass' }, image: 'key-pic', imageAlt: 'A brass key', url: 'https://example.test/key' }
		}
	});
	const link = async (seat) => {
		const invite = await send(api.seats.invite, { seat });
		return `${app.url}/?mode=join&session=${room}#seat=${seat}&secret=${encodeURIComponent(invite.secret)}`;
	};
	const enter = async (name) => {
		const page = await participant(name);
		await page.goto(await link(name));
		await expect.poll(async () => (await state(page)).inSession).toBe(true);
		return page;
	};
	const ana = await enter('ana');
	const bo = await enter('bo');

	await ana.getByText('Shown to you').click();
	const item = ana.locator('[data-item="h1"]');
	await expect(item.locator('strong')).toHaveText('The Key');
	await expect(item.getByText('Kind')).toBeVisible();
	await expect(item.getByText('tool', { exact: true })).toBeVisible();
	await expect(item.getByText('Brass', { exact: true })).toBeVisible();
	await expect(item.getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'https://example.test/key');
	const picture = item.getByRole('img', { name: 'A brass key' });
	await expect(picture).toBeVisible();
	await expect.poll(() => picture.evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);

	// Bo is outside the audience: no item, no panel, and the file is refused when asked for directly.
	await expect(bo.locator('[data-item]')).toHaveCount(0);
	await expect(bo.getByRole('img', { name: 'A brass key' })).toHaveCount(0);
	const refused = await bo.evaluate(async () => {
		const m = await import('/src/lib/components/PortalStore.js');
		return m.pictureUrl('key-pic').then(() => 'read', (e) => String(e.message));
	});
	expect(refused).not.toBe('read');
});
