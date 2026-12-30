import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DICE, DICE_LOOKS, DICE_SIZES, FINISHES, OWN, diceThemeOf } from '../../../src/lib/components/diceLooks.js';

test('a theme that was picked is drawn as it was picked', () => {
	for (const look of DICE_LOOKS)
		for (const size of Object.keys(DICE_SIZES)) assert.deepEqual(diceThemeOf({ ...look, size }), { ...look, size });
	for (const { texture, material } of FINISHES) {
		const own = { name: OWN, foreground: '#ffe08a', background: '#0A7D4F', texture, material, size: 'xl' };
		assert.deepEqual(diceThemeOf(own), own);
	}
});

test('no theme gives the Portal\'s own dice, and what is not a theme\'s is put right part by part', () => {
	for (const none of [undefined, null]) assert.deepEqual(diceThemeOf(none), DEFAULT_DICE);
	const own = { ...DEFAULT_DICE, name: OWN };
	for (const junk of ['x', 5, [], {}, { foreground: 'red', background: ['#ffffff'], texture: 'thecage', material: {}, size: 'constructor' }, { name: 'nobody\'s' }])
		assert.deepEqual(diceThemeOf(junk), own, JSON.stringify(junk));
	assert.deepEqual(diceThemeOf({ background: '#112233', size: 'large' }), { ...own, background: '#112233', size: 'large' });
	// A ready-made look is known by its name: its parts are the Portal's own
	assert.deepEqual(diceThemeOf({ name: 'Silver', background: 'url(x)' }), { ...DICE_LOOKS.find((l) => l.name === 'Silver'), size: 'medium' });
});
