// Where the library finds its files (the icon sprite, the font, the token placeholder, the dice
// textures and sounds). The embedding site copies them to a folder it serves and passes that
// folder's address as `config.assetsBase`. The default, '', is the site root: `/assets/...`, `/dice/...`.

let base = '';

/** @param {string | undefined | null} value The `assetsBase` config value. */
export function setAssetsBase(value) {
	base = typeof value === 'string' ? value.replace(/\/+$/, '') : '';
}

/** @param {string} path An asset path that starts with a slash, such as `/assets/missing-image.png`. */
export function assetUrl(path) {
	return base + path;
}

let fontRegistered = false;

/** Register the heading font. CSS cannot read the config, so the font is added from script. */
export function registerFonts() {
	if (fontRegistered || typeof FontFace === 'undefined') return;
	fontRegistered = true;
	const font = new FontFace('lixdu', `url(${assetUrl('/assets/lixdu.woff')})`);
	document.fonts.add(font);
	font.load().catch((e) => console.warn('The heading font could not be loaded', e));
}
