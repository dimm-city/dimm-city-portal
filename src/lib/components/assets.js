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

// The body font, as the fontsource CSS declares it: one file per weight and subset.
const LATIN =
	'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT =
	'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const BODY_FACES = [400, 600, 700].flatMap((weight) =>
	[
		['latin', LATIN],
		['latin-ext', LATIN_EXT]
	].map(([subset, unicodeRange]) => ({
		file: `/assets/titillium-web-${subset}-${weight}-normal.woff2`,
		weight: String(weight),
		unicodeRange
	}))
);

/** Register the heading font and the body font. CSS cannot read the config, so they are added from script. */
export function registerFonts() {
	if (fontRegistered || typeof FontFace === 'undefined') return;
	fontRegistered = true;
	const faces = [
		new FontFace('lixdu', `url(${assetUrl('/assets/lixdu.woff')})`),
		...BODY_FACES.map(
			({ file, weight, unicodeRange }) =>
				new FontFace('Titillium Web', `url(${assetUrl(file)}) format('woff2')`, {
					weight,
					style: 'normal',
					unicodeRange
				})
		)
	];
	for (const font of faces) {
		document.fonts.add(font);
		font.load().catch((e) => console.warn(`The font ${font.family} could not be loaded`, e));
	}
}
