/**
 * Stopping the process: the hub's connections close, what is still being written goes first, then the process exits. A write
 * that has not finished within `graceMs` is not waited for, and the exit then says so: it is logged and the exit code is 1.
 */

/**
 * @param {{ close: (done: () => void) => void, flush: () => Promise<void>, exit: (code: number) => void, graceMs: number }} deps
 *   `close`: closes the connections (and the HTTP server), then calls `done`; `flush`: resolves once every pending write is stored
 */
export function shutdownWith({ close, flush, exit, graceMs }) {
	let stopping = false;
	return () => {
		if (stopping) return;
		stopping = true;
		// A stuck connection or write cannot block the stop, but the exit does not claim the writes were stored.
		setTimeout(() => {
			console.error(`Portal stopped with writes still pending after ${graceMs} ms: what they held is lost`);
			exit(1);
		}, graceMs).unref();
		close(() =>
			flush().then(
				() => exit(0),
				(e) => {
					console.error('Portal could not finish its writes before stopping', e);
					exit(1);
				}
			)
		);
	};
}
