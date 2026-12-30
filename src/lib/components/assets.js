// Where the library finds its files (the icon sprite, the token placeholder, the dice
// textures and sounds). The embedding site copies them to a folder it serves and passes that
// folder's address as `config.assetsBase`. The default, '', is the site root: `/assets/...`, `/dice/...`.

let base = '';

/** @param {string | undefined | null} value The `assetsBase` config value. */
export function setAssetsBase(value) {
	base = typeof value === 'string' ? value.replace(/\/+$/, '') : '';
}

/** @param {string} path An asset path that starts with a slash, such as `/assets/bootstrap-icons.svg`. */
export function assetUrl(path) {
	return base + path;
}
