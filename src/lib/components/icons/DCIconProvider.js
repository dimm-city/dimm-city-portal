import { makeIcon } from './BootstrapIconProvider.js';
import { DICE_BOX, DICE_PATH } from './dice.js';

const iconElement = (/** @type {string} */ data) => {
	const icon = document.createElement('div');
	icon.innerHTML = data;
	return icon;
};

// A Bootstrap Icons sprite icon. Made when this module loads, so `assetsBase` has to be set before it is imported.
const spriteIcon = (/** @type {string} */ key) => {
	const icon = document.createElement('div');
	icon.append(makeIcon(key));
	return icon;
};

export const DiceIcon = iconElement(
	`<svg fill="currentColor" width="100%" height="100%" viewBox="${DICE_BOX}" xmlns="http://www.w3.org/2000/svg"><path d="${DICE_PATH}" /></svg>`
);
export const PlayerIcon = spriteIcon('person-circle');


export const ChatIcon = spriteIcon('chat-dots');

export const FogIcon = spriteIcon('cloud-fog');

export const FitIcon = spriteIcon('arrows-fullscreen');
