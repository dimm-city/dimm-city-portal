<script>
	// What a person back at the form is told: why they are there, and whether the Portal can be reached.
	import { Notice } from '@dimm-city/ui/game';
	import { connectionStatus, notice, refusal } from './PortalStore.js';
</script>

{#if $notice.text}<Notice tone={$notice.bad ? 'warning' : 'info'} role={$notice.bad ? 'alert' : 'status'}>{$notice.text}</Notice>{/if}
{#if $connectionStatus === 'refused'}
	<Notice tone="danger" role="status">The Portal refused the connection{$refusal ? `: ${$refusal}` : ''}.</Notice>
{:else if !$notice.text && $connectionStatus === 'offline'}
	<Notice tone="warning" role="status">Can’t reach the Portal. Trying again…</Notice>
{/if}
