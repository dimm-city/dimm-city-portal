import { test, expect } from '../helpers/fixtures.js';
import { createSession, drawStroke, expectSameCanvas, joinWithoutToken, toasts } from '../helpers/portal.js';
import { dimmCity } from '../../../packages/ruleset-dimm-city/index.js';

const stroke = (n) => [
	[100 + (n % 10) * 70, 120 + Math.floor(n / 10) * 70],
	[140 + (n % 10) * 70, 160 + Math.floor(n / 10) * 70]
];

// One read a moment: a client that joins after a compaction reads the log, the snapshot and the log again.
test.use({
	hubOptions: {
		ruleSets: [dimmCity],
		compactAfterCommands: 5,
		limits: { reads: { burst: 1, perSecond: 4 } }
	}
});

test('a read over the limit is asked for again after the wait, and the joiner ends up with the host\'s canvas', async ({ participant, app }) => {
	/** Reads that each socket sent, and the one that joined later. */
	const reads = new Map();
	let joiner = null;
	let compacted = false;
	app.hub.io.on('connection', (socket) => {
		socket.on('joinSession', () => (joiner = socket.id));
		socket.on('snapshotEnd', () => (compacted = true));
		socket.onAny((event) => {
			if (event === 'commandsSince' || event === 'snapshotPage') reads.set(socket.id, (reads.get(socket.id) ?? 0) + 1);
		});
	});

	const host = await participant('host');
	const id = await createSession(host, app.url, 'Dana', 'Friday Game');
	for (let n = 0; n < 12; n++) await drawStroke(host, stroke(n));
	await expect.poll(() => compacted, { timeout: 20_000 }).toBe(true);
	// Two more that the snapshot cannot cover: the joiner has to read them from the log.
	for (let n = 12; n < 14; n++) await drawStroke(host, stroke(n));

	const late = await participant('late');
	await joinWithoutToken(late, app.url, id, 'Cy');
	await expectSameCanvas([host, late], 14);
	// The log, the snapshot and the log again are three reads that were answered; any more were refused and asked again.
	expect(reads.get(joiner)).toBeGreaterThan(3);
	// ...and each was asked again after the wait (250 ms), not at once: at once is dozens of reads per refusal.
	expect(reads.get(joiner)).toBeLessThanOrEqual(10);
	expect(await toasts(late)).toEqual([]);
});
