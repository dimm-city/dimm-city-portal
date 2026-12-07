import { getDiceThemes } from './getDiceThemes';
import { getLocalValue, setLocalValue } from './StoreUtils';
import { get, writable } from 'svelte/store';
import { summarizeRoll } from './dimmCityRules.js';
export let showDiceConfig = writable(false);

/** @type {import("svelte/store").Writable<DiceTheme[]>} */
export const availableDiceThemes = writable([]);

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

export async function loadAvailableDiceThemes() {
	const themes = await getDiceThemes();
	availableDiceThemes.set(themes);
	if (!themes.some((t) => t.name === get(selectedDiceTheme).name)) {
		// if the current theme is not in the list, set it to the first one
		selectedDiceTheme.set(defaultDiceTheme);
	}
}

export let lastRoll = writable('awaiting roll');
export let lastRollNumber = writable(null);

/**
 * @type {import('svelte/store').Writable<import('$lib/components/DiceRoller.svelte').default>}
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
 * @returns {Promise<{ outcome: string, resultNumber: number }>}
 */
export async function processDiceResult(diceString, theme) {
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

	const { kept, outcome } = summarizeRoll(diceString);
	await new Promise((resolve) => setTimeout(resolve, get(clearDiceDelay)));
	lastRollNumber.set(kept);
	lastRoll.set(`${outcome} (${kept})`);
	rolling.set(false);
	return { outcome, resultNumber: kept };
}
