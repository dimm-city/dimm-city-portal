<script>
	// A page that is not here, or that failed: said in words, with the way on.
	import { page } from '$app/state';
	import { Button } from '@dimm-city/ui';
	import Shell from './manage/Shell.svelte';

	const missing = $derived(page.status === 404);
	const title = $derived(missing ? 'Page not found' : 'Something went wrong');
</script>

<svelte:head>
	<title>{title} · Dimm City Portal</title>
</svelte:head>

<Shell {title}>
	<div>
		<p>{missing ? 'There is no page at this address.' : 'This page could not be shown. Try again in a moment.'}</p>
		<Button variant="outline" href="/">Your tables</Button>
	</div>
</Shell>

<style>
	div {
		display: grid;
		justify-items: center;
		gap: var(--dc-space-lg);
		text-align: center;
	}
</style>
