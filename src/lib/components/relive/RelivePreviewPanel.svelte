<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import Spinner from '#lib/components/ui/Spinner.svelte';
	import type { ReliveCompiledOutput, ReliveOriginalScene } from '#lib/db/relive-sessions.ts';

	interface Props {
		originalScene: ReliveOriginalScene;
		compiledOutput: ReliveCompiledOutput;
		characterNames?: string[];
		isApplying?: boolean;
		error?: string | null;
		onApply: () => void;
		onRegenerateCompile: () => void;
		onContinueReliving: () => void;
		onDiscard: () => void;
	}

	let {
		originalScene,
		compiledOutput,
		characterNames = [],
		isApplying = false,
		error = null,
		onApply,
		onRegenerateCompile,
		onContinueReliving,
		onDiscard,
	}: Props = $props();

	let viewMode = $state<'compiled' | 'original'>('compiled');
	let confirmingDiscard = $state(false);

	const activeBody = $derived(viewMode === 'compiled' ? compiledOutput.narrativeBody : originalScene.narrativeBody);
	const activeCg = $derived(viewMode === 'compiled' ? compiledOutput.cg : originalScene.cg);

	function handleConfirmDiscard() {
		confirmingDiscard = false;
		onDiscard();
	}
</script>

<div class="flex flex-col min-h-0 min-w-0 flex-1">
	<header class="shrink-0 border-b border-surface-200-800 bg-surface-50-950 px-3 py-3 md:px-6">
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
			<div class="min-w-0">
				<h2 class="h3 font-display text-surface-900-100">{t('chat.relive.preview.title')}</h2>
				{#if originalScene.sceneTitle}
					<p class="text-sm text-surface-500 truncate">{originalScene.sceneTitle}</p>
				{/if}
			</div>
			<div
				class="inline-flex shrink-0 self-start sm:self-center rounded-(--radius-base) border border-surface-200-800 bg-surface-100-900 p-1 gap-1"
				role="group"
				aria-label={t('chat.relive.preview.viewMode')}
			>
				<button
					type="button"
					class="btn btn-sm {viewMode === 'compiled' ? 'preset-filled-primary-500' : 'text-surface-600-400 hover:bg-surface-200-800'}"
					aria-pressed={viewMode === 'compiled'}
					onclick={() => (viewMode = 'compiled')}
				>
					{t('chat.relive.preview.compiled')}
				</button>
				<button
					type="button"
					class="btn btn-sm {viewMode === 'original' ? 'preset-filled-primary-500' : 'text-surface-600-400 hover:bg-surface-200-800'}"
					aria-pressed={viewMode === 'original'}
					onclick={() => (viewMode = 'original')}
				>
					{t('chat.relive.preview.original')}
				</button>
			</div>
		</div>
	</header>

	<div class="flex-1 overflow-y-auto p-3 md:p-6 min-h-0">
		<div class="mx-auto w-full max-w-3xl space-y-4">
			{#if error}
				<div class="rounded-(--radius-container) bg-error-100-900 p-4 flex items-start gap-2" role="alert">
					<Icon name="triangle-alert" class="size-5 shrink-0 text-error-500 mt-0.5" aria-hidden="true" />
					<p class="text-sm text-error-700-300 wrap-break-word">{error}</p>
				</div>
			{/if}

			<article class="rounded-(--radius-container) border border-surface-200-800 bg-surface-50-950 p-3 md:p-5 shadow-message">
				<h3 class="text-xs font-medium uppercase tracking-wider text-primary-600-400 mb-3">
					{viewMode === 'compiled' ? t('chat.relive.preview.compiledScene') : t('chat.relive.preview.originalScene')}
				</h3>
				{#if activeBody}
					<div class="leading-relaxed text-surface-800-200">
						<MarkdownContent content={activeBody} {characterNames} />
					</div>
				{:else}
					<p class="text-sm text-surface-600-400">{t('chat.relive.preview.empty')}</p>
				{/if}
				{#if activeCg}
					<aside class="text-surface-600-400 text-sm border-t border-surface-200-800 pt-4 mt-5">
						<div class="text-xs font-medium uppercase tracking-wider text-surface-500 mb-1.5">
							{viewMode === 'compiled' ? t('chat.relive.preview.updatedCg') : t('chat.relive.preview.originalCg')}
						</div>
						<p class="text-surface-700-300">
							<strong class="text-primary-700-300">[{t('chat.relive.originalScene.cg')}:</strong>
							{activeCg}
							<strong class="text-primary-700-300">]</strong>
						</p>
					</aside>
				{/if}
			</article>

			<div
				class="flex items-start gap-2 rounded-(--radius-base) border border-warning-500/35 bg-warning-100-900 p-3 text-xs text-warning-700-300"
			>
				<Icon name="triangle-alert" class="size-4 shrink-0 mt-0.5" aria-hidden="true" />
				<p>{t('chat.relive.preview.applyNote')}</p>
			</div>
		</div>
	</div>

	<footer class="shrink-0 border-t border-surface-200-800 bg-surface-50-950 p-3 md:px-6 md:py-4">
		<div class="mx-auto w-full max-w-3xl flex flex-col gap-2">
			{#if confirmingDiscard}
				<div class="flex flex-col sm:flex-row gap-2" role="group" aria-label={t('chat.relive.header.discard')}>
					<button
						type="button"
						class="btn preset-filled-error-500 flex-1 min-h-11 gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
						disabled={isApplying}
						onclick={handleConfirmDiscard}
					>
						<Icon name="trash" class="size-4" />
						{t('chat.relive.header.confirmDiscard')}
					</button>
					<button
						type="button"
						class="btn preset-tonal min-h-11 px-4 disabled:opacity-50 disabled:cursor-not-allowed"
						disabled={isApplying}
						onclick={() => (confirmingDiscard = false)}
					>
						{t('chat.relive.header.cancel')}
					</button>
				</div>
			{:else}
				<div class="flex flex-col sm:flex-row gap-2">
					<button
						type="button"
						class="btn preset-filled-primary-500 flex-1 min-h-11 gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
						disabled={isApplying}
						onclick={onApply}
					>
						{#if isApplying}
							<Spinner size="xs" />
							{t('chat.relive.preview.applying')}
						{:else}
							<Icon name="check" class="size-4" />
							{t('chat.relive.preview.apply')}
						{/if}
					</button>
					<button
						type="button"
						class="btn preset-tonal min-h-11 gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
						disabled={isApplying}
						onclick={onRegenerateCompile}
					>
						<Icon name="regenerate" class="size-4" />
						{t('chat.relive.preview.regenerateCompilation')}
					</button>
				</div>
				<div class="flex flex-col sm:flex-row gap-2">
					<button
						type="button"
						class="btn preset-tonal flex-1 min-h-11 gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
						disabled={isApplying}
						onclick={onContinueReliving}
					>
						<Icon name="history" class="size-4" />
						{t('chat.relive.preview.continueReliving')}
					</button>
					<button
						type="button"
						class="btn preset-tonal text-error-500 min-h-11 gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
						disabled={isApplying}
						onclick={() => (confirmingDiscard = true)}
					>
						<Icon name="trash" class="size-4" />
						{t('chat.relive.header.discard')}
					</button>
				</div>
			{/if}
		</div>
	</footer>
</div>
