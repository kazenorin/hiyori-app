<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
	import { log } from '#lib/logging/logger.ts';
	import {
		getIsStreaming,
		getIsRequirementsFinalizationActive,
		getRequirementsBlock,
		getRequirementsLoadError,
		getRequirementsLoaded,
		getRequirementsOperationPending,
		getReadyToCreate,
		retryRequirementsLoad,
		saveRequirementsBlock,
	} from '#lib/features/world-builder/world-builder.svelte.ts';

	let editing = $state(false);
	let saving = $state(false);
	let draft = $state('');

	function startEdit(): void {
		if (getIsStreaming() || !getRequirementsLoaded() || getRequirementsOperationPending()) return;
		draft = getRequirementsBlock();
		editing = true;
	}

	async function save(): Promise<void> {
		if (saving || getIsStreaming() || getRequirementsOperationPending() || getIsRequirementsFinalizationActive()) return;
		saving = true;
		try {
			const needsRecompile = getReadyToCreate();
			await saveRequirementsBlock(draft);
			editing = false;
			if (needsRecompile) toaster.info({ title: t('chat.context.requirementsChangedRecompile') });
		} catch (err) {
			await log.error('world-builder', 'Failed to save requirements', err);
			toaster.error({ title: t('chat.context.requirementsSaveFailed') });
		} finally {
			saving = false;
		}
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void save();
		}
	}
</script>

{#if getRequirementsLoadError()}
	<div class="rounded-(--radius-container) border border-error-500/50 bg-error-50-950 p-4 space-y-3">
		<p class="text-sm text-error-700-300">{t('chat.context.requirementsLoadFailed')}</p>
		<button class="btn preset-tonal text-xs py-1 px-3" type="button" onclick={() => void retryRequirementsLoad()}>
			{t('chat.tryAgain')}
		</button>
	</div>
{:else if !getRequirementsLoaded()}
	<p class="text-sm text-surface-500">{t('chat.context.requirementsLoading')}</p>
{:else if editing}
	<textarea
		class="input w-full resize-y text-sm leading-relaxed min-h-48"
		rows="10"
		aria-label={t('chat.context.requirements')}
		bind:value={draft}
		disabled={saving || getIsStreaming() || getRequirementsOperationPending()}
		onkeydown={handleKeydown}></textarea>
	<div class="flex items-center gap-2 mt-3 pt-3 border-t border-surface-200-800">
		<button
			class="btn preset-filled-primary-500 text-xs py-1 px-3"
			type="button"
			disabled={saving || getIsStreaming() || getRequirementsOperationPending() || getIsRequirementsFinalizationActive()}
			onclick={() => void save()}
		>
			{saving ? t('chat.context.requirementsSaving') : t('chat.save')}
		</button>
		<button class="btn preset-tonal text-xs py-1 px-3" type="button" disabled={saving} onclick={() => (editing = false)}>
			{t('chat.cancel')}
		</button>
	</div>
{:else}
	<div class="flex items-center justify-between gap-3 mb-3">
		<p class="text-xs text-surface-500">
			{getIsStreaming() ? t('chat.context.requirementsLocked') : t('chat.context.requirementsHint')}
		</p>
		<button
			class="btn preset-tonal text-xs py-1 px-3 shrink-0"
			type="button"
			disabled={getIsStreaming() || getRequirementsOperationPending()}
			onclick={startEdit}
		>
			{t('chat.edit')}
		</button>
	</div>
	{#if getRequirementsBlock().trim()}
		<div class="leading-relaxed text-surface-800-200">
			<MarkdownContent content={getRequirementsBlock()} />
		</div>
	{:else}
		<p class="text-sm text-surface-500">{t('chat.context.requirementsEmpty')}</p>
	{/if}
{/if}
