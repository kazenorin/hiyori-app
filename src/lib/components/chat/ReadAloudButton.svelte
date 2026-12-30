<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';

	interface Props {
		isPlaying: boolean;
		hasVoice: boolean;
		onRead: () => void;
		onStop: () => void;
		class?: string;
	}

	let { isPlaying, hasVoice, onRead, onStop, class: extraClass = '' }: Props = $props();
</script>

{#if isPlaying}
	<button
		type="button"
		class="flex items-center gap-1 text-xs text-primary-400-500 hover:text-primary-700-300 transition-colors {extraClass}"
		title={t('tts.stopReading')}
		onclick={onStop}
	>
		<Icon name="volume-x" class="w-3.5 h-3.5" />
		{t('tts.stop')}
	</button>
{:else if hasVoice}
	<button
		type="button"
		class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors {extraClass}"
		title={t('tts.readAloud')}
		onclick={onRead}
	>
		<Icon name="volume-2" class="w-3.5 h-3.5" />
		{t('tts.read')}
	</button>
{:else}
	<button
		type="button"
		class="flex items-center gap-1 text-xs text-surface-300-600 cursor-not-allowed {extraClass}"
		title={t('tts.enableTtsInSettings')}
		disabled
	>
		<Icon name="volume-2" class="w-3.5 h-3.5" />
		{t('tts.read')}
	</button>
{/if}
