/**
 * The client's queue of canvas commands for the hub. No Svelte and no DOM, so it can be tested
 * against a real hub.
 *
 * Commands are numbered 1, 2, 3 per editor instance (per client id) and sent one at a time, in
 * order: the next goes out only when the previous one has been answered. When the connection drops
 * the command in flight stays at the head of the queue; `resume()` sends it again with the same
 * number, and the hub answers a number it has already processed with the answer it gave then.
 */

/**
 * @typedef {{ ok: boolean, id?: number, error?: string, resync?: boolean, dropped?: boolean, tokenComponentId?: string | null }} Answer
 */

/**
 * @param {(payload: { data: Record<string | symbol, any>, clientId: string, seq: number, sitting?: string, generation?: string }) => Promise<Answer>} emit
 *   Sends one command and resolves with the hub's answer. It must reject when the command cannot
 *   be sent or its answer cannot arrive because the connection is down. It must never buffer.
 */
export function createOutbox(emit) {
	let clientId = '';
	let lastSeq = 0;
	/** The highest command id the hub has given one of this instance's commands. */
	let lastAcceptedId = 0;
	/** Commands not yet answered, the one in flight (if any) first. @type {{ data: Record<string | symbol, any>, seq: number, extra: Record<string, string>, resolve: (answer: Answer) => void, answered: Promise<Answer> }[]} */
	let queue = [];
	let sending = false;
	/** True after a send failed because the connection dropped, until `resume()`. */
	let paused = false;
	/** Changes on every `reset`, so a late answer to a dropped command is ignored. */
	let epoch = 0;

	function pump() {
		if (sending || paused || !queue.length) return;
		const item = queue[0];
		const mine = epoch;
		sending = true;
		let sent;
		try {
			sent = Promise.resolve(emit({ data: item.data, clientId, seq: item.seq, ...item.extra }));
		} catch (e) {
			sent = Promise.reject(e);
		}
		sent.then(
			(answer) => {
				if (mine !== epoch) return;
				sending = false;
				queue.shift();
				if (answer?.ok && Number.isInteger(answer.id)) lastAcceptedId = Math.max(lastAcceptedId, /** @type {number} */ (answer.id));
				item.resolve(answer);
				pump();
			},
			() => {
				if (mine !== epoch) return;
				sending = false;
				paused = true;
			}
		);
	}

	return {
		/**
		 * Queue a command. Resolves with the hub's answer, however late it comes.
		 * @param {Record<string | symbol, any>} data
		 * @param {Record<string, string>} [extra] - sent with the command, and again with each retry: the sitting and generation it was made in
		 * @returns {Promise<Answer>}
		 */
		post(data, extra = {}) {
			if (!clientId) return Promise.resolve({ ok: false, dropped: true, error: 'Not connected to a table.' });
			/** @type {(answer: Answer) => void} */
			let resolve = () => {};
			const answered = /** @type {Promise<Answer>} */ (new Promise((done) => (resolve = done)));
			queue.push({ data, seq: ++lastSeq, extra, resolve, answered });
			pump();
			return answered;
		},

		/** True when every command posted has been answered (and its answer recorded). */
		idle() {
			return queue.length === 0;
		},

		/** Resolves once every command posted until now has been answered, or dropped. */
		settled() {
			return Promise.all(queue.map((item) => item.answered));
		},

		/** How many commands this instance has numbered: the last sequence number used. */
		sequence() {
			return lastSeq;
		},

		/** The id of the last command the hub accepted from this instance (0 when none). */
		lastAccepted() {
			return lastAcceptedId;
		},

		/** The connection is back and the seat is bound again: send the head of the queue again. */
		resume() {
			paused = false;
			pump();
		},

		/**
		 * A new editor instance has started (or, with an empty id, none is left). Everything not yet
		 * answered is dropped and the counter restarts at 1.
		 * @param {string} id
		 */
		reset(id) {
			epoch++;
			const dropped = queue;
			queue = [];
			sending = false;
			paused = false;
			clientId = id;
			lastSeq = 0;
			lastAcceptedId = 0;
			for (const item of dropped) item.resolve({ ok: false, dropped: true, error: 'The editor was restarted before this change was sent.' });
		}
	};
}
