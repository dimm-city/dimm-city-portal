<script>
	// A page that is not here, or that failed: said in words, with the way on.
	import { Button } from '@dimm-city/ui';
	import { Panel } from '@dimm-city/ui/game';
	import { page } from '$app/state';
	import Shell from './manage/Shell.svelte';

	const missing = $derived(page.status === 404);
	const title = $derived(missing ? 'Page not found' : 'Something went wrong');
</script>

<svelte:head>
	<title>{title} · Dimm City Portal</title>
</svelte:head>

<Shell {title} narrow>
	<Panel lit region={false}>
		<p>{missing ? 'There is no page at this address.' : 'This page could not be shown. Try again in a moment.'}</p>
		<div class="do"><Button href="/">Your tables</Button></div>
	</Panel>
</Shell>
