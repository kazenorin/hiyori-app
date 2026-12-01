<script lang="ts">
	import Icon from '#lib/components/ui/Icon.svelte';
	import { t } from '#lib/i18n/index.ts';
	import { getActPlotInterview, type WorldBuilderMessage } from '#lib/features/world-builder/world-builder.svelte.ts';
	import type { WorldBuilderDialogSelection } from './world-builder-dialog-state.svelte.ts';

	interface Props {
		message: WorldBuilderMessage;
		streaming: boolean;
		onOpen: (selection: WorldBuilderDialogSelection) => void;
	}

	let { message, streaming, onOpen }: Props = $props();
	const interview = $derived(getActPlotInterview());
	const label = $derived(interview ? t('chat.actPlotInterview') : t('chat.worldBuilder'));
</script>

<div class="flex flex-wrap items-center gap-1.5 pb-2 mb-3 border-b border-surface-200-800">
	<button
		type="button"
		class="inline-flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs transition-colors cursor-pointer {streaming
			? 'border-primary-500/35 bg-primary-500/10 text-primary-600-400'
			: 'text-surface-500 hover:bg-surface-200-800 hover:text-surface-700-300'}"
		aria-label={label}
		data-tip={label}
		onclick={() => onOpen('phase')}
	>
		{#if streaming}
			<Icon name="loader-circle" class="size-3.5 animate-spin" aria-hidden="true" />
		{:else if message.status === 'stopped'}
			<Icon name="triangle-alert" class="size-3.5 text-warning-500" aria-hidden="true" />
		{:else}
			<Icon name={interview ? 'compass' : 'sparkles'} class="size-3.5" aria-hidden="true" />
		{/if}
		<span class="hidden md:inline">{label}</span>
	</button>

	<button
		type="button"
		class="ml-auto md:ml-0 inline-flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-1 text-xs transition-colors cursor-pointer text-surface-500 hover:bg-surface-200-800 hover:text-surface-700-300"
		aria-label={t('chat.context.requirements')}
		data-tip={t('chat.context.requirements')}
		onclick={() => onOpen('requirements')}
	>
		<Icon name="sliders-horizontal" class="size-3.5" aria-hidden="true" />
		<span class="hidden md:inline">{t('chat.context.requirements')}</span>
	</button>
</div>
