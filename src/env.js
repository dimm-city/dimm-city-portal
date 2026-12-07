import { defineEnvVars } from '@sveltejs/kit/env';

/** @param {string | undefined} value */
const optionalString = (value) => value ?? '';

export const variables = defineEnvVars({
	// The hub the standalone client connects to. Empty means the same origin as the page.
	// Read from the environment of the running server.
	PUBLIC_PORTAL_HUB_URL: { public: true, schema: optionalString }
});
