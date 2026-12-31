<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';

	interface Props {
		sceneTitle: string;
		isBusy: boolean;
		onResume: () => void;
		onDiscard: () => void;
	}

	let { sceneTitle, isBusy, onResume, onDiscard }: Props = $props();

	let confirmingDiscard = $state(false);

	function handleResume() {
		confirmingDiscard = false;
		onResume();
	}

	function handleConfirmDiscard() {
		confirmingDiscard = false;
		onDiscard();
	}
</script>

<div
	class="flex flex-wrap items-center gap-2 md:gap-3 border-b border-surface-200-800 bg-surface-100-900 px-3 py-2 md:px-4 shrink-0"
	role="status"
>
	<Icon name="history" class="size-4 shrink-0 text-primary-600-400" aria-hidden="true" />
	<div class="min-w-0 flex-1">
		<p class="text-xs font-medium text-surface-700-300">{t('chat.relive.resume.title')}</p>
		<p class="truncate text-xs text-surface-500">
			{sceneTitle || t('chat.relive.originalScene.untitled')}
		</p>
	</div>
	<div class="flex items-center gap-1.5">
		{#if confirmingDiscard}
			<button
				type="button"
				class="btn btn-sm preset-filled-error-500 min-h-10 md:min-h-8 gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
				disabled={isBusy}
				onclick={handleConfirmDiscard}
			>
				<Icon name="trash" class="size-3.5" aria-hidden="true" />
				{t('chat.relive.resume.confirmDiscard')}
			</button>
			<button type="button" class="btn btn-sm preset-tonal min-h-10 md:min-h-8 gap-1.5" onclick={() => (confirmingDiscard = false)}>
				{t('chat.relive.resume.cancel')}
			</button>
		{:else}
			<button
				type="button"
				class="btn btn-sm preset-filled-primary-500 min-h-10 md:min-h-8 gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
				disabled={isBusy}
				onclick={handleResume}
			>
				<Icon name="history" class="size-3.5" aria-hidden="true" />
				{t('chat.relive.resume.resume')}
			</button>
			<button
				type="button"
				class="btn btn-sm preset-tonal min-h-10 md:min-h-8 gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
				disabled={isBusy}
				onclick={() => (confirmingDiscard = true)}
			>
				<Icon name="trash" class="size-3.5" aria-hidden="true" />
				{t('chat.relive.resume.discard')}
			</button>
		{/if}
	</div>
</div>
