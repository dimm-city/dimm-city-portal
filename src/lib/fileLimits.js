/**
 * What a table's files may be, in one place that both the hub (`server/files.js`) and the browser (`components/pictureFit.js`)
 * read, so no second number lives anywhere. It imports nothing: the browser may load it.
 */

/** One file: a picture. */
export const MAX_FILE_BYTES = 5_000_000;
/** The files at one table. */
export const MAX_FILES = 100;
/** The files of a table, together. */
export const MAX_TABLE_FILE_BYTES = 50_000_000;

/** A file's digest as the Portal names it, from the hex of its SHA-256: the hub and a page both write it here. @param {string} hex */
export const fileDigest = (hex) => `sha256:${hex}`;

/** A size in words, in megabytes (a million bytes) or kilobytes below one. @param {number} bytes */
export function megabytes(bytes) {
	if (bytes >= 1_000_000) return `${Number((bytes / 1_000_000).toFixed(1))} MB`;
	return `${Math.floor(bytes / 1000)} KB`;
}
