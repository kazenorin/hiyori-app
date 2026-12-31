<script lang="ts">
	import { tick } from 'svelte';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import FileContentEditor from '#lib/components/file-manager/FileContentEditor.svelte';
	import FileCopyPanel from '#lib/components/file-manager/FileCopyPanel.svelte';
	import PromptPlaceholderWarning from '#lib/components/prompts/PromptPlaceholderWarning.svelte';
	import PromptStatusBadge from '#lib/components/prompts/PromptStatusBadge.svelte';
	import PromptModeToggle from '#lib/components/prompts/PromptModeToggle.svelte';
	import { getLanguageFromPath } from '#lib/fs/file-tree.ts';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
	import {
		ALLOWED_PROMPT_FILE_EXTENSIONS,
		isAllowedPromptFileName,
		type PromptPlaceholderDiff,
	} from '#lib/features/story-settings/story-prompts.ts';
	import type { ModePromptVariant, ModePromptVariantMode } from '#lib/features/story-settings/story-prompt-catalog.ts';

	interface CopyOption {
		value: string;
		label: string;
	}

	interface Props {
		onBack: () => void;
		titleKey: string;
		isCustomized: boolean;
		relativePath: string | null;
		activeGroup: { readonly titleKey: string; readonly variants: readonly ModePromptVariant[] } | null;
		activeMode: ModePromptVariantMode | null;
		customizedStatuses: Record<string, boolean>;
		onSelectMode: (mode: ModePromptVariantMode) => void;
		isLoading: boolean;
		loadError: string | null;
		editorKey: string;
		placeholderDiff: PromptPlaceholderDiff | null;
		content: string | null;
		isEditing?: boolean;
		isSaving: boolean;
		saveError: string | null;
		onSave: (newContent: string) => Promise<void> | void;
		onDirtyChange: (dirty: boolean) => void;
		onRequestDiscard: (confirm: () => void) => void;
		onDraftChange: (draft: string) => void;
		isBusy: boolean;
		copyToHint: string;
		resetLabel: string;
		resetWarning: string;
		resetConfirmLabel: string;
		resetBusyLabel: string;
		showResetConfirm?: boolean;
		onStartReset: () => void;
		onConfirmReset: () => void;
		copyPanelMode: 'from' | 'to' | null;
		copyListLoading: boolean;
		copyFromOptions: CopyOption[];
		copyToOptions: CopyOption[];
		selectedCopyValue?: string;
		copyFromEmptyMessage: string;
		copyFromWarningMessage: string | null;
		copyToEmptyMessage: string;
		copyToWarningMessage: string | null;
		onToggleCopyFrom: () => void;
		onToggleCopyTo: () => void;
		onCloseCopyPanel: () => void;
		onCopyFromConfirm: (value: string) => void;
		onCopyToConfirm: (value: string) => void;
		actionError: string | null;
	}

	let {
		onBack,
		titleKey,
		isCustomized,
		relativePath,
		activeGroup,
		activeMode,
		customizedStatuses,
		onSelectMode,
		isLoading,
		loadError,
		editorKey,
		placeholderDiff,
		content,
		isEditing = $bindable(false),
		isSaving,
		saveError,
		onSave,
		onDirtyChange,
		onRequestDiscard,
		onDraftChange,
		isBusy,
		copyToHint,
		resetLabel,
		resetWarning,
		resetConfirmLabel,
		resetBusyLabel,
		showResetConfirm = $bindable(false),
		onStartReset,
		onConfirmReset,
		copyPanelMode,
		copyListLoading,
		copyFromOptions,
		copyToOptions,
		selectedCopyValue = $bindable(''),
		copyFromEmptyMessage,
		copyFromWarningMessage,
		copyToEmptyMessage,
		copyToWarningMessage,
		onToggleCopyFrom,
		onToggleCopyTo,
		onCloseCopyPanel,
		onCopyFromConfirm,
		onCopyToConfirm,
		actionError,
	}: Props = $props();

	let resetCancelBtn = $state<HTMLButtonElement | null>(null);

	$effect(() => {
		if (showResetConfirm) {
			void tick().then(() => {
				resetCancelBtn?.focus();
			});
		}
	});

	function handleFileLoaded(): void {
		toaster.info({ title: t('storySettings.prompts.toast.loadedFromFile') });
	}
</script>

<div>
	<div class="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-surface-200-800">
		<div class="flex items-start gap-3 min-w-0">
			<button class="btn preset-tonal text-xs gap-1 shrink-0" type="button" onclick={onBack}>
				<Icon name="chevron-left" class="size-4" />
				{t('storySettings.prompts.actions.back')}
			</button>
			<div class="min-w-0">
				<div class="flex flex-wrap items-center gap-2">
					<h3 class="text-sm font-semibold text-surface-900-100">{t(titleKey)}</h3>
					<PromptStatusBadge customized={isCustomized} />
				</div>
				<p class="font-mono text-[11px] text-surface-500 truncate">{relativePath}</p>
			</div>
		</div>
		{#if activeGroup && activeMode}
			<PromptModeToggle group={activeGroup} {activeMode} {customizedStatuses} {onSelectMode} />
		{/if}
	</div>

	{#if isLoading}
		<div class="flex items-center justify-center gap-2 py-10 text-xs text-surface-500">
			<Icon name="loader-circle" class="size-4 animate-spin" />
			<span>{t('fileManager.loadingFiles')}</span>
		</div>
	{:else if loadError}
		<p class="text-sm text-error-500">{loadError}</p>
	{:else if content !== null && relativePath}
		{#key editorKey}
			{#if placeholderDiff}
				<PromptPlaceholderWarning diff={placeholderDiff} />
			{/if}
			<FileContentEditor
				{content}
				lang={getLanguageFromPath(relativePath)}
				editable={true}
				bind:isEditing
				{isSaving}
				{saveError}
				editorHeightClass="h-[46dvh] md:h-[52dvh]"
				allowedFileExtensions={ALLOWED_PROMPT_FILE_EXTENSIONS}
				validateFileName={isAllowedPromptFileName}
				loadFileLabel={t('storySettings.prompts.actions.loadFromFile')}
				invalidFileTypeMessage={t('storySettings.prompts.errors.invalidFileType')}
				readFileErrorMessage={t('storySettings.prompts.errors.readFileFailed')}
				stickyBarBleedClass="-mx-4 md:-mx-6 px-4 md:px-6"
				{onDirtyChange}
				{onRequestDiscard}
				{onDraftChange}
				onFileLoaded={handleFileLoaded}
				{onSave}
				actionBar={promptActionBar}
			/>
		{/key}
	{/if}
</div>

{#snippet promptActionBar()}
	<div class="flex flex-wrap items-center gap-2 mb-2">
		<button class="btn preset-tonal text-xs gap-1" type="button" onclick={onToggleCopyFrom} disabled={isBusy}>
			<Icon name="copy-duplicate" class="size-3.5" />
			{t('storySettings.prompts.actions.copyFromStory')}
		</button>
		<button
			class="btn preset-tonal text-xs gap-1"
			type="button"
			onclick={onToggleCopyTo}
			disabled={isBusy || !isCustomized}
			title={!isCustomized ? copyToHint : undefined}
		>
			<Icon name="copy-duplicate" class="size-3.5" />
			{t('storySettings.prompts.actions.copyToStory')}
		</button>
		{#if isCustomized && !showResetConfirm}
			<button class="btn preset-tonal text-xs gap-1" type="button" onclick={onStartReset} disabled={isBusy}>
				<Icon name="refresh-arrows" class="size-3.5" />
				{resetLabel}
			</button>
		{/if}
	</div>

	{#if showResetConfirm && isCustomized}
		<div class="border border-error-500/30 bg-error-500/5 rounded-lg p-3 mb-2 space-y-2">
			<p class="text-xs text-surface-700-300">{resetWarning}</p>
			<div class="flex flex-wrap items-center gap-2">
				<button class="btn preset-filled-error-500 text-xs gap-1" type="button" onclick={onConfirmReset} disabled={isBusy}>
					<Icon name="refresh-arrows" class="size-3.5" />
					{isBusy ? resetBusyLabel : resetConfirmLabel}
				</button>
				<button
					bind:this={resetCancelBtn}
					class="btn preset-tonal text-xs"
					type="button"
					onclick={() => (showResetConfirm = false)}
					disabled={isBusy}
				>
					{t('fileManager.cancel')}
				</button>
			</div>
		</div>
	{/if}

	{#if copyPanelMode}
		{#if copyListLoading}
			<div class="border border-surface-200-800 rounded-lg p-3 mb-2 flex items-center gap-2 text-xs text-surface-500">
				<Icon name="loader-circle" class="size-4 animate-spin" />
				<span>{t('fileManager.loadingFiles')}</span>
			</div>
		{:else if copyPanelMode === 'from'}
			<FileCopyPanel
				options={copyFromOptions}
				bind:selectedValue={selectedCopyValue}
				placeholder={t('storySettings.prompts.actions.selectSourceStory')}
				confirmLabel={t('storySettings.prompts.actions.copyFromStory')}
				emptyMessage={copyFromEmptyMessage}
				warningMessage={copyFromWarningMessage}
				{isBusy}
				onConfirm={onCopyFromConfirm}
				onCancel={onCloseCopyPanel}
			/>
		{:else}
			<FileCopyPanel
				options={copyToOptions}
				bind:selectedValue={selectedCopyValue}
				placeholder={t('fileManager.selectStory')}
				confirmLabel={t('storySettings.prompts.actions.copyToStory')}
				emptyMessage={copyToEmptyMessage}
				warningMessage={copyToWarningMessage}
				{isBusy}
				onConfirm={onCopyToConfirm}
				onCancel={onCloseCopyPanel}
			/>
		{/if}
	{/if}

	{#if actionError}
		<p class="text-xs text-error-500 mb-2">{actionError}</p>
	{/if}
{/snippet}
