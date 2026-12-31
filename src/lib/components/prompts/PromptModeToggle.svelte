<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import type { ModePromptVariant, ModePromptVariantMode } from '#lib/features/story-settings/story-prompt-catalog.ts';

	interface Props {
		group: {
			readonly titleKey: string;
			readonly variants: readonly ModePromptVariant[];
		};
		activeMode: ModePromptVariantMode;
		customizedStatuses: Record<string, boolean>;
		onSelectMode: (mode: ModePromptVariantMode) => void;
	}

	let { group, activeMode, customizedStatuses, onSelectMode }: Props = $props();
</script>

<div class="inline-flex rounded-lg bg-surface-200-800 p-0.5" role="group" aria-label={t(group.titleKey)}>
	{#each group.variants as variant (variant.mode)}
		<button
			type="button"
			class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] transition-colors {activeMode === variant.mode
				? 'bg-surface-50-950 text-primary-600-400 font-medium shadow-xs'
				: 'text-surface-600-400 hover:text-surface-900-100'}"
			aria-pressed={activeMode === variant.mode}
			onclick={() => onSelectMode(variant.mode)}
		>
			{#if customizedStatuses[variant.relativePath]}
				<span class="size-1.5 rounded-full bg-primary-500 shrink-0" aria-hidden="true"></span>
			{/if}
			{t(variant.labelKey)}
		</button>
	{/each}
</div>
