import { getLocalValue, setLocalValue } from './StoreUtils';
import { get, writable } from 'svelte/store';
/** @type{DiceTheme} */
const defaultDiceTheme = {
	foreground: '#ffffff',
	background: '#ef1ebf',
	material: 'glass',
	name: 'glass 01',
	texture: 'glass',
	description: '',
	size: 'medium'
};
/** @type {import("svelte/store").Writable<DiceTheme>} */
export let selectedDiceTheme = writable(getLocalValue('selectedDiceTheme') ?? defaultDiceTheme);
selectedDiceTheme.subscribe((value) => {
	setLocalValue('selectedDiceTheme', value);
});

/**
 * @type {import('svelte/store').Writable<import('./DiceRoller.svelte').default>}
 */
export let roller = writable();
export let rolling = writable(false);

export let showDiceResultToast = writable(true);

/**
 * Show a roll on the 3D dice and resolve once it is settled, or a press skips it.
 * Rejects if the roller is missing or fails; the caller still has the numbers from the hub.
 * @param {string} diceString
 * @param {DiceTheme} [theme]
 */
export async function processDiceResult(diceString, theme) {
	// Under reduced motion no dice tumble: the result is shown at once
	if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
	rolling.set(true);
	try {
		await get(roller).roll(diceString, theme, -1);
	} finally {
		rolling.set(false);
	}
}
