import { makeIcon } from './BootstrapIconProvider.js';

// A Bootstrap Icons sprite icon. Made when this module loads, so `assetsBase` has to be set before it is imported.
const spriteIcon = (/** @type {string} */ key) => {
	const icon = document.createElement('div');
	icon.append(makeIcon(key));
	return icon;
};

export const DiceIcon = spriteIcon('dice-5');

export const PlayerIcon = spriteIcon('geo-alt');

export const ChatIcon = spriteIcon('chat-dots');

export const FogIcon = spriteIcon('cloud-fog');

export const FitIcon = spriteIcon('arrows-fullscreen');
