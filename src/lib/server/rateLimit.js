/**
 * Token buckets. A rule gives `burst` uses at once, then `perSecond` more each second.
 * @typedef {{ burst: number, perSecond: number }} Rule
 * @typedef {{ tokens: number, at: number }} Bucket
 */

/**
 * Take one token from the bucket `key` of `buckets`, which are kept oldest use first.
 * @param {Map<string, Bucket>} buckets
 * @param {string} key
 * @param {Rule} rule
 * @returns {number} 0 when a token was taken, else the milliseconds until there is one
 */
export function takeToken(buckets, key, rule) {
	const now = Date.now();
	const bucket = buckets.get(key) ?? { tokens: rule.burst, at: now };
	bucket.tokens = Math.min(rule.burst, bucket.tokens + (Math.max(0, now - bucket.at) * rule.perSecond) / 1000);
	bucket.at = now;
	buckets.delete(key);
	buckets.set(key, bucket);
	if (bucket.tokens >= 1) {
		bucket.tokens -= 1;
		return 0;
	}
	return Math.ceil(((1 - bucket.tokens) * 1000) / rule.perSecond);
}

/**
 * Forget the buckets that have refilled: a full bucket is the same as none.
 * @param {Map<string, Bucket>} buckets
 * @param {Rule} rule
 */
export function forgetFull(buckets, rule) {
	const now = Date.now();
	for (const [key, bucket] of buckets) {
		if (bucket.tokens + (Math.max(0, now - bucket.at) * rule.perSecond) / 1000 < rule.burst) break;
		buckets.delete(key);
	}
}
