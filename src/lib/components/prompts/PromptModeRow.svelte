<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import type { IconName } from '#lib/ui/icons.ts';
	import type { ModePromptVariant, ModePromptVariantMode } from '#lib/features/story-settings/story-prompt-catalog.ts';
	import PromptModeToggle from '#lib/components/prompts/PromptModeToggle.svelte';
	import PromptStatusBadge from '#lib/components/prompts/PromptStatusBadge.svelte';

	interface Props {
		group: {
			readonly titleKey: string;
			readonly descriptionKey: string;
			readonly icon: IconName;
			readonly variants: readonly ModePromptVariant[];
		};
		activeMode: ModePromptVariantMode;
		customizedStatuses: Record<string, boolean>;
		onOpen: () => void;
		onSelectMode: (mode: ModePromptVariantMode) => void;
	}

	let { group, activeMode, customizedStatuses, onOpen, onSelectMode }: Props = $props();

	const activeVariant = $derived(group.variants.find((variant) => variant.mode === activeMode) ?? group.variants[0]);
	const customized = $derived(Boolean(customizedStatuses[activeVariant.relativePath]));
</script>

<div
	class="bg-surface-100-900/70 border border-surface-200-800 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
>
	<button type="button" class="flex min-w-0 flex-1 items-start gap-3 text-left" onclick={onOpen}>
		<span class="size-9 rounded-lg bg-surface-200-800 text-surface-600-400 flex items-center justify-center shrink-0">
			<Icon name={group.icon} class="size-4.5" />
		</span>
		<span class="block min-w-0 flex-1">
			<span class="flex flex-wrap items-center gap-2">
				<span class="font-semibold text-sm text-surface-900-100">{t(group.titleKey)}</span>
				<PromptStatusBadge {customized} />
			</span>
			<span class="block text-xs text-surface-600-400 mt-0.5">{t(group.descriptionKey)}</span>
			<span class="block font-mono text-[11px] text-surface-500 truncate mt-1">
				{activeVariant.relativePath}
			</span>
		</span>
	</button>
	<div class="flex flex-wrap items-center gap-2 shrink-0">
		<PromptModeToggle {group} {activeMode} {customizedStatuses} {onSelectMode} />
		<button class="btn preset-tonal text-xs gap-1" type="button" onclick={onOpen}>
			{t('storySettings.prompts.actions.open')}
		</button>
	</div>
</div>
