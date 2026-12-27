import { redirect } from '@sveltejs/kit';

// "Your tables" stands on the front page: an address someone kept leads there.
export const load = () => redirect(308, '/');
