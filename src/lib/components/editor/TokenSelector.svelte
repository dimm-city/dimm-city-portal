<script>
	/**
	 * @type {{ tokens: import('./tokens.js').TokenController, hideDropdown: () => void }}
	 */
	let { tokens, hideDropdown } = $props();
	const preview = $derived(tokens.preview);

	async function place() {
		hideDropdown();
		await tokens.placeOrSelect();
	}

	async function choose() {
		if (await tokens.chooseImage()) hideDropdown();
	}
</script>

<div class="token-selector-contianer">
	<ul>
		<li>
			<button data-dc-focus onclick={place} title="Place your token, or select it if it is already placed">
				<img src={$preview} alt="Player token" />
			</button>
		</li>
		<li>
			<button data-dc-focus class="choose" onclick={choose}>Choose image...</button>
		</li>
	</ul>
</div>

<style>
	.token-selector-contianer ul li {
		display: inline-block;
		margin: var(--dc-space-sm);
	}
	:global(:where(.portal-container) .toolbar-edgemenu-container .toolbar-edgemenu button:has(img)) {
		border: none;
		margin: 0;
		background-color: var(--dc-surface-raised);
	}
	img {
		max-height: 120px;
	}

	.token-selector-contianer {
		width: 80svw;
	}

	:global(
			:where(.portal-container) .editor-container .toolbar-edgemenu-container .toolbar-edgemenu:has(.token-selector-contianer)
		) {
		width: auto;
	}
</style>
