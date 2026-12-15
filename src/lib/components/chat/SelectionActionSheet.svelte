<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { getSelectionActions } from '#lib/features/ask-about-this/selection-actions.ts';

	interface Props {
		messageId: string;
		excerpt: string;
		onClose: () => void;
	}

	let { messageId, excerpt, onClose }: Props = $props();
	const actions = getSelectionActions();
</script>

<div class="fixed inset-x-0 top-0 z-40 bg-black/50" style="bottom: 52px;" onclick={onClose} role="presentation"></div>

<div
	class="fixed inset-x-0 bottom-[52px] z-50 bg-surface-50-950 border-t border-surface-200-800 rounded-t-2xl p-4 max-h-[75vh] overflow-y-auto animate-slide-up"
	role="dialog"
	aria-modal="true"
	aria-label={t('chat.ask.title')}
	tabindex="0"
	onclick={(e) => e.stopPropagation()}
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			onClose();
		}
	}}
>
	<button
		type="button"
		class="w-full flex justify-center py-1 cursor-grab active:cursor-grabbing"
		onclick={onClose}
		aria-label={t('chat.ask.close')}
	>
		<div class="w-8 h-1 rounded-full bg-surface-400-600"></div>
	</button>

	<div class="space-y-3 mt-2">
		<p class="border-l-4 border-primary-500 bg-primary-500/10 pl-3 py-2 text-sm italic text-surface-600-400">{excerpt}</p>

		{#each actions as action (action.id)}
			<button
				class="btn preset-filled-primary-500 w-full min-h-11"
				type="button"
				onclick={() => action.run({ messageId, excerpt, close: onClose })}
			>
				<Icon name={action.icon} class="w-4 h-4" />
				<span>{t(action.labelKey)}</span>
			</button>
		{/each}

		<button class="btn preset-tonal w-full min-h-11" type="button" onclick={onClose}>{t('chat.ask.cancel')}</button>
	</div>
</div>
