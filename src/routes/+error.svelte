<script>
	// A page that is not here, or that failed: said in words, with the way back to the front page.
	import { page } from '$app/state';

	const missing = $derived(page.status === 404);
</script>

<svelte:head>
	<title>{missing ? 'Page not found' : 'Something went wrong'} · Dimm City Portal</title>
</svelte:head>

<main>
	<h1>{missing ? 'Page not found' : 'Something went wrong'}</h1>
	<p>{missing ? 'There is no page at this address.' : 'This page could not be shown. Try again in a moment.'}</p>
	<p><a href="/">Go to the front page</a></p>
</main>

<style>
	main {
		display: grid;
		justify-items: center;
		gap: var(--dc-space-md);
		padding: var(--dc-space-lg) var(--dc-space-md);
		text-align: center;
	}
	a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		text-decoration: underline;
	}
</style>
