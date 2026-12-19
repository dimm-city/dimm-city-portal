import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { world, png } from './recordFixtures.js';
import { MAX_FILE_BYTES } from '../../../src/lib/server/files.js';

/** A body of `size` bytes sent with no content-length, counting what the Portal reads of it. */
function counted(size, head = Buffer.alloc(0)) {
	const read = { bytes: 0 };
	let left = size;
	const body = new ReadableStream({
		pull(controller) {
			if (left <= 0) return controller.close();
			const chunk = read.bytes === 0 ? Buffer.concat([head, Buffer.alloc(Math.max(0, 65536 - head.length))]) : Buffer.alloc(65536);
			left -= chunk.length;
			read.bytes += chunk.length;
			controller.enqueue(chunk);
		}
	});
	return { body, read };
}

async function send(t, path, key, size, type, head) {
	const { body, read } = counted(size, head);
	const authorization = key.includes(' ') ? key : `Bearer ${key}`;
	const response = await t.api.hub.handler(new Request(`http://portal.test/api${path}`, { method: 'PUT', headers: { authorization, 'content-type': type }, body, duplex: 'half' }), { base: '/api' });
	return { status: response.status, read: read.bytes };
}

describe('a large body is read only for a caller who may send it', () => {
	test('an import or a picture from a caller who may not send it is refused before its body is read', async () => {
		const t = await world();
		const other = (await t.api.call(t.api.operator, 'POST', '/sites', { name: 'B' })).body.key;
		const query = new URLSearchParams({ op: 'op-x', ...t.table.fence });
		const asks = [
			['/rooms/c12/export', t.asHost(), 'application/json', 403],
			['/rooms/c12/export', other, 'application/json', 404],
			[`/rooms/c12/files/big?${query}`, other, 'image/png', 404]
		];
		for (const [path, key, type, status] of asks) {
			const r = await send(t, path, key, 30_000_000, type);
			assert.equal(r.status, status, path);
			assert.ok(r.read < 1_000_000, `${path}: ${r.read} bytes read before the refusal`);
		}
		await t.close();
	});

	test('a picture with no content-length is cut off at its limit', async () => {
		const t = await world();
		const query = new URLSearchParams({ op: 'op-y', ...t.table.fence });
		const r = await send(t, `/rooms/c12/files/big?${query}`, t.site.key, 2 * MAX_FILE_BYTES, 'image/png', png());
		assert.equal(r.status, 413);
		assert.ok(r.read < MAX_FILE_BYTES + 200_000, `${r.read} bytes read`);
		await t.close();
	});
});
