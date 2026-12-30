import { get, writable } from 'svelte/store';

/**
 * @type {import('svelte/store').Writable<import('./DiceRoller.svelte').default>}
 */
export let roller = writable();
export let rolling = writable(false);

/**
 * Show a roll on the 3D dice and resolve once it is settled, or a press skips it.
 * Rejects if the roller is missing or fails; the caller still has the numbers from the hub.
 * @param {string} diceString
 */
export async function processDiceResult(diceString) {
	// Under reduced motion no dice tumble: the result is shown at once
	if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
	rolling.set(true);
	try {
		await get(roller).roll(diceString);
	} finally {
		rolling.set(false);
	}
}
