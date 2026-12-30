<script lang="ts">
	import { slide } from 'svelte/transition';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';

	interface Props {
		value: string;
		disabled?: boolean;
		bordered?: boolean;
	}

	let { value = $bindable(''), disabled = false, bordered = true }: Props = $props();
	let isExpanded = $state(false);
</script>

<div class={bordered ? 'border-b border-surface-200-800 pb-3' : ''}>
	<button
		class="flex w-full items-center justify-between text-xs font-medium text-surface-500 uppercase tracking-wider"
		type="button"
		onclick={() => (isExpanded = !isExpanded)}
		aria-expanded={isExpanded}
	>
		<div class="flex flex-wrap items-center gap-2">
			<span>{t('chat.relive.turnDirectorNote.title')}</span>
			{#if value.trim().length > 0}
				<span class="badge preset-filled-primary-500 text-[10px] px-1.5 py-0.5">{t('chat.relive.turnDirectorNote.activeBadge')}</span>
			{/if}
		</div>
		<Icon name="chevron-down" class="h-4 w-4 transition-transform {isExpanded ? 'rotate-180' : ''}" />
	</button>

	{#if isExpanded}
		<div transition:slide={{ duration: 200 }} class="mt-2 space-y-1.5">
			<textarea
				rows={2}
				bind:value
				{disabled}
				class="input w-full resize-none text-sm leading-snug disabled:opacity-60"
				placeholder={t('chat.relive.turnDirectorNote.placeholder')}
				aria-label={t('chat.relive.turnDirectorNote.ariaLabel')}></textarea>
			<div class="flex items-center justify-between gap-2 mt-1.5">
				<span class="text-[11px] text-surface-500">{t('chat.relive.turnDirectorNote.hint')}</span>
				<button
					type="button"
					class="text-xs text-surface-500 hover:text-error-500 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
					disabled={disabled || value.length === 0}
					onclick={() => (value = '')}
				>
					{t('chat.relive.turnDirectorNote.clear')}
				</button>
			</div>
		</div>
	{/if}
</div>
