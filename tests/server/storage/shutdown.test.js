import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import { shutdownWith } from '../../../src/lib/server/shutdown.js';

describe('stopping the process', () => {
	test('writes that finish: exit 0; writes still pending at the end of the grace: logged, exit 1', async () => {
		mock.timers.enable({ apis: ['setTimeout'] });
		const errors = mock.method(console, 'error', () => {});
		try {
			/** @type {number[]} */
			const codes = [];
			shutdownWith({ close: (done) => done(), flush: async () => {}, exit: (code) => codes.push(code), graceMs: 3000 })();
			await Promise.resolve();
			await Promise.resolve();
			assert.deepEqual(codes, [0]);

			const hung = [];
			const stop = shutdownWith({ close: (done) => done(), flush: () => new Promise(() => {}), exit: (code) => hung.push(code), graceMs: 3000 });
			stop();
			stop();
			mock.timers.tick(2999);
			assert.deepEqual(hung, []);
			mock.timers.tick(1);
			assert.deepEqual(hung, [1], 'the stop says the writes were not stored');
			assert.match(String(errors.mock.calls.at(-1)?.arguments[0]), /writes still pending/);
		} finally {
			errors.mock.restore();
			mock.timers.reset();
		}
	});
});
