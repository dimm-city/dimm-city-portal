import { getLocalValue, setLocalValue } from './StoreUtils';
import { get, writable } from 'svelte/store';
import { diceThemeOf } from './diceLooks.js';

/** This person's dice. @type {import('svelte/store').Writable<import('./diceLooks.js').DiceTheme>} */
export const selectedDiceTheme = writable(diceThemeOf(getLocalValue('selectedDiceTheme')));
selectedDiceTheme.subscribe((value) => setLocalValue('selectedDiceTheme', value));

/**
 * @type {import('svelte/store').Writable<import('./DiceRoller.svelte').default>}
 */
export let roller = writable();
export let rolling = writable(false);

/** Each roll is told over the board, not only in the chat. */
export const showDiceResultToast = writable(getLocalValue('showDiceResultToast') ?? true);
showDiceResultToast.subscribe((value) => setLocalValue('showDiceResultToast', value));

/**
 * Show a roll on the 3D dice and resolve once it is settled, or a press skips it.
 * Rejects if the roller is missing or fails; the caller still has the numbers from the hub.
 * @param {string} diceString
 * @param {any} [theme] - the roller's, as it was sent
 */
export async function processDiceResult(diceString, theme) {
	// Under reduced motion no dice tumble: the result is shown at once
	if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
	rolling.set(true);
	try {
		await get(roller).roll(diceString, theme);
	} finally {
		rolling.set(false);
	}
}
