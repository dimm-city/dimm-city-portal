import { IconProvider } from 'js-draw';
import { assetUrl } from '../assets.js';

const SVG = 'http://www.w3.org/2000/svg';

/** An icon of the sprite the application uses. @param {string} name */
function icon(name) {
	const svg = document.createElementNS(SVG, 'svg');
	svg.setAttribute('fill', 'currentColor');
	svg.classList.add('icon'); // js-draw sizes its icons by it, and does not mark every one itself
	const use = document.createElementNS(SVG, 'use');
	use.setAttribute('href', `${assetUrl('/assets/bootstrap-icons.svg')}#${name}`);
	svg.append(use);
	return svg;
}

/** The icons js-draw draws itself: a selection's handles and the menu they open. */
export class BoardIcons extends IconProvider {
	makeRotateIcon = () => icon('arrow-clockwise');
	makeOverflowIcon = () => icon('three-dots');
	makeCopyIcon = () => icon('clipboard');
	makePasteIcon = () => icon('clipboard-plus');
	makeDuplicateSelectionIcon = () => icon('copy');
	makeDeleteSelectionIcon = () => icon('trash3');
}
