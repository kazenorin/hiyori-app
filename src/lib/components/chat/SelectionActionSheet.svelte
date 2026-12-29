<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { getSelectionActions } from '#lib/features/ask-about-this/selection-actions.ts';
	import type { SelectionSection } from '#lib/features/ask-about-this/selection.ts';

	interface Props {
		messageId: string;
		excerpt: string;
		onClose: () => void;
		section?: SelectionSection;
		isLatestEligibleScene?: boolean;
		canExpandPrev?: boolean;
		canShrinkStart?: boolean;
		canExpandNext?: boolean;
		canShrinkEnd?: boolean;
		onAdjustSelection?: (edge: 'start' | 'end', delta: -1 | 1) => void;
		onRelive?: (excerpt: string) => void;
	}

	let {
		messageId,
		excerpt,
		onClose,
		section = 'narrative',
		isLatestEligibleScene = false,
		canExpandPrev = false,
		canShrinkStart = false,
		canExpandNext = false,
		canShrinkEnd = false,
		onAdjustSelection,
		onRelive,
	}: Props = $props();
	let actions = $derived(getSelectionActions({ isLatestEligibleScene, section }));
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
		{#if section === 'narrative' && onAdjustSelection}
			<div class="flex items-center justify-between gap-2" role="group" aria-label={t('chat.selection.adjust')}>
				<div class="flex items-center gap-1">
					<span class="text-xs font-medium uppercase tracking-wider text-surface-500">{t('chat.selection.previous')}</span>
					<button
						class="btn btn-sm preset-tonal h-8 w-8 min-h-0 min-w-0 p-0 disabled:opacity-50 disabled:cursor-not-allowed"
						type="button"
						disabled={!canExpandPrev}
						aria-label={t('chat.selection.expandPrevious')}
						title={t('chat.selection.expandPrevious')}
						onclick={() => onAdjustSelection?.('start', -1)}
					>
						<Icon name="plus" class="w-4 h-4" />
					</button>
					<button
						class="btn btn-sm preset-tonal h-8 w-8 min-h-0 min-w-0 p-0 disabled:opacity-50 disabled:cursor-not-allowed"
						type="button"
						disabled={!canShrinkStart}
						aria-label={t('chat.selection.shrinkStart')}
						title={t('chat.selection.shrinkStart')}
						onclick={() => onAdjustSelection?.('start', 1)}
					>
						<Icon name="minus" class="w-4 h-4" />
					</button>
				</div>
				<div class="flex items-center gap-1">
					<span class="text-xs font-medium uppercase tracking-wider text-surface-500">{t('chat.selection.next')}</span>
					<button
						class="btn btn-sm preset-tonal h-8 w-8 min-h-0 min-w-0 p-0 disabled:opacity-50 disabled:cursor-not-allowed"
						type="button"
						disabled={!canExpandNext}
						aria-label={t('chat.selection.expandNext')}
						title={t('chat.selection.expandNext')}
						onclick={() => onAdjustSelection?.('end', 1)}
					>
						<Icon name="plus" class="w-4 h-4" />
					</button>
					<button
						class="btn btn-sm preset-tonal h-8 w-8 min-h-0 min-w-0 p-0 disabled:opacity-50 disabled:cursor-not-allowed"
						type="button"
						disabled={!canShrinkEnd}
						aria-label={t('chat.selection.shrinkEnd')}
						title={t('chat.selection.shrinkEnd')}
						onclick={() => onAdjustSelection?.('end', -1)}
					>
						<Icon name="minus" class="w-4 h-4" />
					</button>
				</div>
			</div>
		{/if}

		<p
			class="border-l-4 border-primary-500 bg-primary-500/10 pl-3 py-2 text-sm italic text-surface-600-400 whitespace-pre-wrap max-h-48 overflow-y-auto"
		>
			{excerpt}
		</p>

		{#each actions as action (action.id)}
			<button
				class="btn preset-filled-primary-500 w-full min-h-11"
				type="button"
				onclick={() => action.run({ messageId, excerpt, close: onClose, isLatestEligibleScene, section, onRelive })}
			>
				<Icon name={action.icon} class="w-4 h-4" />
				<span>{t(action.labelKey)}</span>
			</button>
		{/each}

		<button class="btn preset-tonal w-full min-h-11" type="button" onclick={onClose}>{t('chat.ask.cancel')}</button>
	</div>
</div>
