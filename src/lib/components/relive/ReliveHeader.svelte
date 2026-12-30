<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import type { ReliveSessionStatus } from '#lib/db/relive-sessions.ts';

	interface Props {
		sceneTitle: string;
		status: ReliveSessionStatus;
		isStreaming: boolean;
		isApplying?: boolean;
		canFinishEarly: boolean;
		canCompileFinished: boolean;
		showOriginalScene: boolean;
		onToggleOriginalScene: () => void;
		onFinishEarly: () => void;
		onCompileFinished: () => void;
		onLeave: () => void;
		onDiscard: () => void;
	}

	let {
		sceneTitle,
		status,
		isStreaming,
		isApplying = false,
		canFinishEarly,
		canCompileFinished,
		showOriginalScene,
		onToggleOriginalScene,
		onFinishEarly,
		onCompileFinished,
		onLeave,
		onDiscard,
	}: Props = $props();

	let confirmingDiscard = $state(false);

	const showFinishEarly = $derived(status === 'active' && canFinishEarly && !canCompileFinished);
	const showCompileScene = $derived(status === 'active' && canCompileFinished);

	function handleConfirmDiscard() {
		confirmingDiscard = false;
		onDiscard();
	}
</script>

<header class="flex flex-wrap items-center gap-2 border-b border-surface-200-800 bg-surface-50-950 px-3 py-2 md:px-4 shrink-0">
	<div class="flex items-center gap-2 min-w-0 flex-1">
		<span
			class="inline-flex items-center gap-1.5 rounded-full bg-primary-500/15 text-primary-700-300 px-2.5 py-1 text-xs font-semibold shrink-0"
		>
			<Icon name="history" class="size-3.5" aria-hidden="true" />
			<span>{t('chat.relive.brand')}</span>
		</span>
		<h1 class="min-w-0 flex-1 truncate text-sm font-medium text-surface-700-300" title={sceneTitle}>{sceneTitle}</h1>
	</div>

	<div class="flex flex-wrap items-center justify-end gap-1.5 ml-auto">
		<button
			type="button"
			class="inline-flex items-center gap-1.5 rounded-full border min-h-10 sm:min-h-9 px-2.5 py-1 text-xs transition-colors cursor-pointer {showOriginalScene
				? 'border-primary-500/35 bg-primary-500/10 text-primary-600-400'
				: 'border-transparent text-surface-500 hover:bg-surface-200-800 hover:text-surface-700-300'}"
			aria-pressed={showOriginalScene}
			aria-label={t('chat.relive.header.originalScene')}
			title={t('chat.relive.header.originalScene')}
			onclick={onToggleOriginalScene}
		>
			<Icon name="eye" class="size-3.5" aria-hidden="true" />
			<span class="hidden sm:inline">{t('chat.relive.header.originalScene')}</span>
		</button>

		{#if showFinishEarly}
			<button
				type="button"
				class="btn btn-sm preset-tonal gap-1.5 min-h-10 sm:min-h-9 px-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
				disabled={isStreaming || isApplying}
				aria-label={t('chat.relive.header.finishEarly')}
				title={t('chat.relive.header.finishEarly')}
				onclick={onFinishEarly}
			>
				<Icon name="check-circle" class="size-3.5" aria-hidden="true" />
				<span class="hidden sm:inline">{t('chat.relive.header.finishEarly')}</span>
			</button>
		{/if}

		{#if showCompileScene}
			<button
				type="button"
				class="btn btn-sm preset-filled-primary-500 gap-1.5 min-h-10 sm:min-h-9 px-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
				disabled={isStreaming || isApplying}
				aria-label={t('chat.relive.header.compileScene')}
				title={t('chat.relive.header.compileScene')}
				onclick={onCompileFinished}
			>
				<Icon name="sparkles" class="size-3.5" aria-hidden="true" />
				<span class="hidden sm:inline">{t('chat.relive.header.compileScene')}</span>
			</button>
		{/if}

		<button
			type="button"
			class="btn btn-sm preset-tonal gap-1.5 min-h-10 sm:min-h-9 px-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
			disabled={isApplying}
			aria-label={t('chat.relive.header.backToChat')}
			title={t('chat.relive.header.leaveHint')}
			onclick={onLeave}
		>
			<Icon name="chat-bubble" class="size-3.5" aria-hidden="true" />
			<span class="hidden sm:inline">{t('chat.relive.header.backToChat')}</span>
		</button>

		{#if confirmingDiscard}
			<div class="flex items-center gap-1.5" role="group" aria-label={t('chat.relive.header.discard')}>
				<button
					type="button"
					class="btn btn-sm preset-filled-error-500 gap-1.5 min-h-10 sm:min-h-9 px-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
					disabled={isApplying}
					onclick={handleConfirmDiscard}
				>
					<Icon name="trash" class="size-3.5" aria-hidden="true" />
					{t('chat.relive.header.confirmDiscard')}
				</button>
				<button
					type="button"
					class="btn btn-sm preset-tonal min-h-10 sm:min-h-9 px-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
					disabled={isApplying}
					onclick={() => (confirmingDiscard = false)}
				>
					{t('chat.relive.header.cancel')}
				</button>
			</div>
		{:else}
			<button
				type="button"
				class="btn btn-sm preset-tonal text-error-500 gap-1.5 min-h-10 sm:min-h-9 px-2.5 disabled:opacity-50 disabled:cursor-not-allowed"
				disabled={isApplying}
				aria-label={t('chat.relive.header.discard')}
				title={t('chat.relive.header.discard')}
				onclick={() => (confirmingDiscard = true)}
			>
				<Icon name="trash" class="size-3.5" aria-hidden="true" />
				<span class="hidden sm:inline">{t('chat.relive.header.discard')}</span>
			</button>
		{/if}
	</div>
</header>
