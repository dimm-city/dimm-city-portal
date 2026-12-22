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

export let clearDiceDelay = writable(500);
export let showDiceResultToast = writable(true);

/**
 * Show a roll on the 3D dice and resolve once it is settled.
 * Rejects if the roller is missing or fails; the caller still has the numbers from the hub.
 * @param {string} diceString
 * @param {DiceTheme} [theme]
 */
export async function processDiceResult(diceString, theme) {
	// Under reduced motion no dice tumble: the result is shown at once
	if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
	rolling.set(true);
	let result;
	try {
		const rollerInstance = get(roller);
		result = await rollerInstance.roll(diceString, theme, -1);
	} catch (e) {
		rolling.set(false);
		throw e;
	}
	console.log('Result', result);

	await new Promise((resolve) => setTimeout(resolve, get(clearDiceDelay)));
	rolling.set(false);
}
