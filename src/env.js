import { defineEnvVars } from '@sveltejs/kit/env';

// SvelteKit 3 exposes only the environment variables declared here. Without this, PUBLIC_PORTAL_HUB_URL is ignored.
export const variables = defineEnvVars({
	PUBLIC_PORTAL_HUB_URL: {
		public: true,
		schema: (value) => value
	},
	// 'on': this Portal is on someone's own computer and can be shared from its front page (sharing.js reads it too).
	HOME_SHARING: {
		public: true,
		schema: (value) => value
	}
});
