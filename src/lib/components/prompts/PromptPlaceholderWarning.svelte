<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import type { PromptPlaceholderDiff } from '#lib/features/story-settings/story-prompts.ts';

	interface Props {
		diff: PromptPlaceholderDiff;
	}

	let { diff }: Props = $props();
</script>

<div role="alert" class="border border-warning-500/40 bg-warning-500/10 rounded-lg p-3 mb-3 space-y-2">
	<div class="flex items-start gap-2">
		<Icon name="triangle-alert" class="size-4 text-warning-500 shrink-0 mt-0.5" />
		<div class="space-y-0.5">
			<p class="text-xs font-semibold text-surface-900-100">
				{t('storySettings.prompts.placeholders.warningTitle')}
			</p>
			<p class="text-xs text-surface-600-400">
				{t('storySettings.prompts.placeholders.warningDescription')}
			</p>
		</div>
	</div>
	{#if diff.missing.length > 0}
		<div class="space-y-1">
			<p class="text-xs font-medium text-surface-700-300">
				{t('storySettings.prompts.placeholders.missingLabel')}
			</p>
			<div class="flex flex-wrap gap-1.5">
				{#each diff.missing as token (token)}
					<span class="bg-warning-500/15 text-warning-700-300 border border-warning-500/30 rounded px-1.5 py-0.5 font-mono text-[11px]">
						{token}
					</span>
				{/each}
			</div>
		</div>
	{/if}
	{#if diff.extra.length > 0}
		<div class="space-y-1">
			<p class="text-xs font-medium text-surface-700-300">
				{t('storySettings.prompts.placeholders.extraLabel')}
			</p>
			<div class="flex flex-wrap gap-1.5">
				{#each diff.extra as token (token)}
					<span class="bg-surface-200-800 text-surface-700-300 border border-surface-300-700 rounded px-1.5 py-0.5 font-mono text-[11px]">
						{token}
					</span>
				{/each}
			</div>
		</div>
	{/if}
</div>
