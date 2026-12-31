<script lang="ts">
	import { tick } from 'svelte';
	import type { Story } from '#lib/db/stories.ts';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import FileContentEditor from '#lib/components/file-manager/FileContentEditor.svelte';
	import FileCopyPanel from '#lib/components/file-manager/FileCopyPanel.svelte';
	import { createFileActionState, type FileActionState } from '#lib/features/file-actions.ts';
	import { getActiveActLine, getActiveStoryId, getStories } from '#lib/stores/stories.svelte.ts';
	import { settings } from '#lib/stores/settings.svelte.ts';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
	import { getLanguageFromPath } from '#lib/fs/file-tree.ts';
	import {
		MODE_PROMPT_GROUPS,
		PRIMARY_PROMPTS,
		type ModePromptGroup,
		type ModePromptGroupId,
		type ModePromptVariant,
		type ModePromptVariantMode,
		type PromptEntryId,
	} from '../story-prompt-catalog.ts';
	import {
		ALLOWED_PROMPT_FILE_EXTENSIONS,
		copyPromptFromStory,
		copyPromptToStory,
		diffPromptPlaceholders,
		getStoryPromptOverrideStatuses,
		isAllowedPromptFileName,
		listCopySourceStories,
		listCopyTargetStories,
		loadStoryPrompt,
		normalizeStoryLocale,
		revertPromptToDefault,
		saveStoryPrompt,
		type CopySourceStoryOption,
		type CopyTargetStoryOption,
		type LoadedStoryPrompt,
	} from '../story-prompts.ts';
	import { requestStorySettingsDiscardChanges, setStorySettingsHasUnsavedChanges } from '../story-settings-dialog-state.svelte';

	interface Props {
		story: Story;
	}

	let { story }: Props = $props();

	let selectedEntry = $state<PromptEntryId | null>(null);
	let overrideStatuses = $state<Record<string, boolean>>({});
	let groupModes = $state<Record<ModePromptGroupId, ModePromptVariantMode>>(initialGroupModes());

	let loadedPrompt = $state<LoadedStoryPrompt | null>(null);
	let isLoadingPrompt = $state(false);
	let loadPromptError = $state<string | null>(null);
	let isEditing = $state(false);
	let isSavingPrompt = $state(false);
	let savePromptError = $state<string | null>(null);
	let editorDraft = $state('');

	let actions = $state<FileActionState>(createFileActionState());
	let showRevertConfirm = $state(false);
	let revertCancelBtn = $state<HTMLButtonElement | null>(null);
	let copyPanelMode = $state<'from' | 'to' | null>(null);
	let copySourceOptions = $state<CopySourceStoryOption[]>([]);
	let copyTargetOptions = $state<CopyTargetStoryOption[]>([]);
	let selectedCopyValue = $state('');
	let copyListLoading = $state(false);

	let statusRequestId = 0;
	let loadRequestId = 0;
	let copyListRequestId = 0;

	const storyLocale = $derived(normalizeStoryLocale(story.locale));
	const activePrimary = $derived(PRIMARY_PROMPTS.find((prompt) => prompt.id === selectedEntry) ?? null);
	const activeGroup = $derived(MODE_PROMPT_GROUPS.find((group) => group.id === selectedEntry) ?? null);
	const activeRelativePath = $derived.by(() => {
		if (activePrimary) return activePrimary.relativePath;
		if (activeGroup) return activeVariantFor(activeGroup).relativePath;
		return null;
	});
	const activeTitleKey = $derived(activePrimary?.titleKey ?? activeGroup?.titleKey ?? '');
	const activeIsCustomized = $derived(
		loadedPrompt?.hasOverride ?? (activeRelativePath ? Boolean(overrideStatuses[activeRelativePath]) : false)
	);
	const placeholderDiff = $derived.by(() => {
		if (!loadedPrompt) return null;
		const inspectedContent = isEditing ? editorDraft : loadedPrompt.hasOverride ? loadedPrompt.content : null;
		if (inspectedContent === null) return null;
		const diff = diffPromptPlaceholders(loadedPrompt.defaultContent, inspectedContent);
		return diff.hasDifferences ? diff : null;
	});
	const selectedTarget = $derived(
		copyPanelMode === 'to' ? (copyTargetOptions.find((option) => option.story.id === selectedCopyValue) ?? null) : null
	);
	const isBusy = $derived(actions.isExporting || actions.isDeleting || actions.isCopying || actions.isRestoring || actions.isRenaming);

	function initialGroupModes(): Record<ModePromptGroupId, ModePromptVariantMode> {
		const plotMode = (story.id === getActiveStoryId() ? getActiveActLine()?.plotMode : undefined) ?? settings.defaultPlotMode;
		return {
			plotPlanner: plotMode,
			gameMaster: plotMode,
			reviewer: settings.reviewerMode,
		};
	}

	function activeVariantFor(group: ModePromptGroup): ModePromptVariant {
		return group.variants.find((variant) => variant.mode === groupModes[group.id]) ?? group.variants[0];
	}

	$effect(() => {
		void refreshOverrideStatuses(story.id, storyLocale);
	});

	$effect(() => {
		const relativePath = activeRelativePath;
		const storyId = story.id;
		const locale = storyLocale;
		if (!relativePath) {
			loadRequestId++;
			loadedPrompt = null;
			isLoadingPrompt = false;
			loadPromptError = null;
			return;
		}
		void loadPromptFor(storyId, locale, relativePath);
	});

	$effect(() => {
		if (showRevertConfirm) {
			void tick().then(() => {
				revertCancelBtn?.focus();
			});
		}
	});

	$effect(() => {
		return () => {
			setStorySettingsHasUnsavedChanges(false);
		};
	});

	async function refreshOverrideStatuses(storyId: string, locale: string): Promise<void> {
		const requestId = ++statusRequestId;
		try {
			const statuses = await getStoryPromptOverrideStatuses(storyId, locale);
			if (requestId !== statusRequestId) return;
			overrideStatuses = statuses;
		} catch {
			// Keep the last known statuses; the editor surfaces load/save failures separately.
		}
	}

	function closeCopyPanel(): void {
		copyPanelMode = null;
		selectedCopyValue = '';
		copyListRequestId++;
		copyListLoading = false;
		actions.actionError = null;
	}

	async function loadPromptFor(storyId: string, locale: string, relativePath: string): Promise<void> {
		const requestId = ++loadRequestId;
		isLoadingPrompt = true;
		loadPromptError = null;
		loadedPrompt = null;
		isEditing = false;
		savePromptError = null;
		editorDraft = '';
		showRevertConfirm = false;
		closeCopyPanel();
		actions.actionError = null;
		try {
			const result = await loadStoryPrompt(storyId, locale, relativePath);
			if (requestId !== loadRequestId) return;
			loadedPrompt = result;
		} catch (err) {
			if (requestId !== loadRequestId) return;
			loadPromptError = err instanceof Error ? err.message : String(err);
		} finally {
			if (requestId === loadRequestId) isLoadingPrompt = false;
		}
	}

	function openEntry(id: PromptEntryId): void {
		selectedEntry = id;
		isEditing = false;
		showRevertConfirm = false;
		closeCopyPanel();
		savePromptError = null;
		loadPromptError = null;
		editorDraft = '';
		loadedPrompt = null;
		isLoadingPrompt = true;
	}

	function goBack(): void {
		selectedEntry = null;
		isEditing = false;
		showRevertConfirm = false;
		closeCopyPanel();
		savePromptError = null;
		loadPromptError = null;
		editorDraft = '';
		loadedPrompt = null;
		isLoadingPrompt = false;
		loadRequestId++;
		actions.actionError = null;
		setStorySettingsHasUnsavedChanges(false);
	}

	function setGroupMode(group: ModePromptGroup, mode: ModePromptVariantMode, inHeader: boolean): void {
		if (groupModes[group.id] === mode) return;
		const apply = () => {
			if (inHeader) {
				showRevertConfirm = false;
				closeCopyPanel();
				actions.actionError = null;
				savePromptError = null;
			}
			groupModes[group.id] = mode;
		};
		if (inHeader) {
			requestStorySettingsDiscardChanges(apply);
		} else {
			apply();
		}
	}

	function startRevertConfirm(): void {
		showRevertConfirm = true;
		closeCopyPanel();
	}

	function toggleCopyFrom(): void {
		if (copyPanelMode === 'from') {
			closeCopyPanel();
			return;
		}
		if (!activeRelativePath) return;
		showRevertConfirm = false;
		actions.actionError = null;
		copyPanelMode = 'from';
		selectedCopyValue = '';
		void loadCopySourceOptions(activeRelativePath);
	}

	function toggleCopyTo(): void {
		if (copyPanelMode === 'to') {
			closeCopyPanel();
			return;
		}
		if (!activeRelativePath || !loadedPrompt?.hasOverride) return;
		showRevertConfirm = false;
		actions.actionError = null;
		copyPanelMode = 'to';
		selectedCopyValue = '';
		void loadCopyTargetOptions(activeRelativePath);
	}

	async function loadCopySourceOptions(relativePath: string): Promise<void> {
		const requestId = ++copyListRequestId;
		copyListLoading = true;
		copySourceOptions = [];
		copyTargetOptions = [];
		try {
			const options = await listCopySourceStories(story, getStories(), relativePath);
			if (requestId !== copyListRequestId) return;
			copySourceOptions = options;
		} catch (err) {
			if (requestId !== copyListRequestId) return;
			actions.actionError = err instanceof Error ? err.message : String(err);
		} finally {
			if (requestId === copyListRequestId) copyListLoading = false;
		}
	}

	async function loadCopyTargetOptions(relativePath: string): Promise<void> {
		const requestId = ++copyListRequestId;
		copyListLoading = true;
		copySourceOptions = [];
		copyTargetOptions = [];
		try {
			const options = await listCopyTargetStories(story, getStories(), relativePath);
			if (requestId !== copyListRequestId) return;
			copyTargetOptions = options;
		} catch (err) {
			if (requestId !== copyListRequestId) return;
			actions.actionError = err instanceof Error ? err.message : String(err);
		} finally {
			if (requestId === copyListRequestId) copyListLoading = false;
		}
	}

	function handleCopyFromConfirm(value: string): void {
		const targetPath = activeRelativePath;
		const source = copySourceOptions.find((option) => option.overridePath === value);
		if (!targetPath || !source) return;
		const requestId = loadRequestId;
		void copyPromptFromStory(actions, source.overridePath, story, targetPath, async () => {
			if (activeRelativePath === targetPath && loadRequestId === requestId) {
				closeCopyPanel();
				await loadPromptFor(story.id, storyLocale, targetPath);
			}
			await refreshOverrideStatuses(story.id, storyLocale);
			toaster.success({ title: t('storySettings.prompts.toast.copiedFromStory', { story: source.story.name }) });
		});
	}

	function handleCopyToConfirm(value: string): void {
		const currentOverridePath = loadedPrompt?.overridePath;
		const target = copyTargetOptions.find((option) => option.story.id === value);
		if (!currentOverridePath || !target) return;
		void copyPromptToStory(actions, currentOverridePath, target.story, async () => {
			closeCopyPanel();
			toaster.success({ title: t('storySettings.prompts.toast.copiedToStory', { story: target.story.name }) });
		});
	}

	function handleRevertConfirm(): void {
		const targetPath = activeRelativePath;
		const overridePath = loadedPrompt?.overridePath;
		if (!targetPath || !overridePath) return;
		const requestId = loadRequestId;
		void revertPromptToDefault(actions, overridePath, async () => {
			if (activeRelativePath === targetPath && loadRequestId === requestId) {
				showRevertConfirm = false;
				await loadPromptFor(story.id, storyLocale, targetPath);
			}
			await refreshOverrideStatuses(story.id, storyLocale);
			toaster.success({ title: t('storySettings.prompts.toast.revertedToDefault') });
		});
	}

	async function handleSavePrompt(newContent: string): Promise<void> {
		const targetPath = activeRelativePath;
		if (!targetPath) return;
		const requestId = loadRequestId;
		isSavingPrompt = true;
		savePromptError = null;
		try {
			const result = await saveStoryPrompt(story, targetPath, newContent);
			overrideStatuses = { ...overrideStatuses, [targetPath]: result.hasOverride };
			switch (result.status) {
				case 'saved-override':
					toaster.success({ title: t('storySettings.prompts.toast.saved') });
					break;
				case 'reverted-to-default':
					toaster.success({ title: t('storySettings.prompts.toast.revertedToDefault') });
					break;
				case 'unchanged-default':
					toaster.info({ title: t('storySettings.prompts.toast.unchangedDefault') });
					break;
			}
			if (activeRelativePath !== targetPath || loadRequestId !== requestId) return;
			loadedPrompt = {
				content: result.content,
				defaultContent: result.defaultContent,
				hasOverride: result.hasOverride,
				overridePath: result.overridePath,
				locale: storyLocale,
			};
			savePromptError = null;
			isEditing = false;
			setStorySettingsHasUnsavedChanges(false);
		} catch (err) {
			if (activeRelativePath !== targetPath || loadRequestId !== requestId) return;
			savePromptError = err instanceof Error ? err.message : String(err);
			isEditing = true;
		} finally {
			isSavingPrompt = false;
		}
	}
</script>

{#if selectedEntry === null}
	<div class="space-y-5">
		<section class="space-y-3">
			<div>
				<h3 class="text-sm font-semibold text-surface-900-100">{t('storySettings.prompts.primaryHeading')}</h3>
				<p class="text-xs text-surface-500 mt-0.5">{t('storySettings.prompts.primaryDescription')}</p>
			</div>
			<div class="grid grid-cols-1 md:grid-cols-3 gap-3">
				{#each PRIMARY_PROMPTS as prompt (prompt.id)}
					{const customized = $derived(Boolean(overrideStatuses[prompt.relativePath]))}
					<button
						type="button"
						class="bg-surface-100-900 border border-primary-500/30 hover:border-primary-500/60 hover:bg-surface-200-800 rounded-xl p-4 text-left flex flex-col gap-2.5 transition-colors"
						onclick={() => requestStorySettingsDiscardChanges(() => openEntry(prompt.id))}
					>
						<span class="flex items-start justify-between gap-2">
							<span class="size-9 rounded-lg bg-primary-500/15 text-primary-600-400 flex items-center justify-center">
								<Icon name={prompt.icon} class="size-4.5" />
							</span>
							<span
								class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium {customized
									? 'bg-primary-500/15 text-primary-600-400'
									: 'bg-surface-200-800 text-surface-500'}"
							>
								{customized ? t('storySettings.prompts.status.customized') : t('storySettings.prompts.status.default')}
							</span>
						</span>
						<span class="block flex-1 space-y-1">
							<span class="block font-semibold text-sm text-surface-900-100">{t(prompt.titleKey)}</span>
							<span class="block text-xs text-surface-600-400">{t(prompt.descriptionKey)}</span>
						</span>
						<span class="block border-t border-surface-200-800 pt-2.5">
							<span class="block font-mono text-[11px] text-surface-500 truncate">{prompt.relativePath}</span>
						</span>
					</button>
				{/each}
			</div>
		</section>

		<section class="border-t border-surface-200-800 pt-5 mt-5 space-y-3">
			<div>
				<h3 class="text-xs font-semibold uppercase tracking-wide text-surface-500">
					{t('storySettings.prompts.modeBasedHeading')}
				</h3>
				<p class="text-xs text-surface-500 mt-0.5">{t('storySettings.prompts.modeBasedDescription')}</p>
			</div>
			<div class="space-y-2">
				{#each MODE_PROMPT_GROUPS as group (group.id)}
					{const activeVariant = $derived(activeVariantFor(group))}
					{const customized = $derived(Boolean(overrideStatuses[activeVariant.relativePath]))}
					<div
						class="bg-surface-100-900/70 border border-surface-200-800 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
					>
						<button
							type="button"
							class="flex min-w-0 flex-1 items-start gap-3 text-left"
							onclick={() => requestStorySettingsDiscardChanges(() => openEntry(group.id))}
						>
							<span class="size-9 rounded-lg bg-surface-200-800 text-surface-600-400 flex items-center justify-center shrink-0">
								<Icon name={group.icon} class="size-4.5" />
							</span>
							<span class="block min-w-0 flex-1">
								<span class="flex flex-wrap items-center gap-2">
									<span class="font-semibold text-sm text-surface-900-100">{t(group.titleKey)}</span>
									<span
										class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium {customized
											? 'bg-primary-500/15 text-primary-600-400'
											: 'bg-surface-200-800 text-surface-500'}"
									>
										{customized ? t('storySettings.prompts.status.customized') : t('storySettings.prompts.status.default')}
									</span>
								</span>
								<span class="block text-xs text-surface-600-400 mt-0.5">{t(group.descriptionKey)}</span>
								<span class="block font-mono text-[11px] text-surface-500 truncate mt-1">
									{activeVariant.relativePath}
								</span>
							</span>
						</button>
						<div class="flex flex-wrap items-center gap-2 shrink-0">
							{@render modeToggle(group, false)}
							<button
								class="btn preset-tonal text-xs gap-1"
								type="button"
								onclick={() => requestStorySettingsDiscardChanges(() => openEntry(group.id))}
							>
								{t('storySettings.prompts.actions.open')}
							</button>
						</div>
					</div>
				{/each}
			</div>
		</section>
	</div>
{:else}
	<div>
		<div class="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-surface-200-800">
			<div class="flex items-start gap-3 min-w-0">
				<button class="btn preset-tonal text-xs gap-1 shrink-0" type="button" onclick={() => requestStorySettingsDiscardChanges(goBack)}>
					<Icon name="chevron-left" class="size-4" />
					{t('storySettings.prompts.actions.back')}
				</button>
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-2">
						<h3 class="text-sm font-semibold text-surface-900-100">{t(activeTitleKey)}</h3>
						<span
							class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium {activeIsCustomized
								? 'bg-primary-500/15 text-primary-600-400'
								: 'bg-surface-200-800 text-surface-500'}"
						>
							{activeIsCustomized ? t('storySettings.prompts.status.customized') : t('storySettings.prompts.status.default')}
						</span>
					</div>
					<p class="font-mono text-[11px] text-surface-500 truncate">{activeRelativePath}</p>
				</div>
			</div>
			{#if activeGroup}
				{@render modeToggle(activeGroup, true)}
			{/if}
		</div>

		{#if isLoadingPrompt}
			<div class="flex items-center justify-center gap-2 py-10 text-xs text-surface-500">
				<Icon name="loader-circle" class="size-4 animate-spin" />
				<span>{t('fileManager.loadingFiles')}</span>
			</div>
		{:else if loadPromptError}
			<p class="text-sm text-error-500">{loadPromptError}</p>
		{:else if loadedPrompt && activeRelativePath}
			{#key activeRelativePath}
				{#if placeholderDiff}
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
						{#if placeholderDiff.missing.length > 0}
							<div class="space-y-1">
								<p class="text-xs font-medium text-surface-700-300">
									{t('storySettings.prompts.placeholders.missingLabel')}
								</p>
								<div class="flex flex-wrap gap-1.5">
									{#each placeholderDiff.missing as token (token)}
										<span
											class="bg-warning-500/15 text-warning-700-300 border border-warning-500/30 rounded px-1.5 py-0.5 font-mono text-[11px]"
										>
											{token}
										</span>
									{/each}
								</div>
							</div>
						{/if}
						{#if placeholderDiff.extra.length > 0}
							<div class="space-y-1">
								<p class="text-xs font-medium text-surface-700-300">
									{t('storySettings.prompts.placeholders.extraLabel')}
								</p>
								<div class="flex flex-wrap gap-1.5">
									{#each placeholderDiff.extra as token (token)}
										<span
											class="bg-surface-200-800 text-surface-700-300 border border-surface-300-700 rounded px-1.5 py-0.5 font-mono text-[11px]"
										>
											{token}
										</span>
									{/each}
								</div>
							</div>
						{/if}
					</div>
				{/if}
				<FileContentEditor
					content={loadedPrompt.content}
					lang={getLanguageFromPath(activeRelativePath)}
					editable={true}
					bind:isEditing
					isSaving={isSavingPrompt}
					saveError={savePromptError}
					editorHeightClass="h-[46dvh] md:h-[52dvh]"
					allowedFileExtensions={ALLOWED_PROMPT_FILE_EXTENSIONS}
					validateFileName={isAllowedPromptFileName}
					loadFileLabel={t('storySettings.prompts.actions.loadFromFile')}
					invalidFileTypeMessage={t('storySettings.prompts.errors.invalidFileType')}
					readFileErrorMessage={t('storySettings.prompts.errors.readFileFailed')}
					onDirtyChange={(dirty) => setStorySettingsHasUnsavedChanges(dirty)}
					onRequestDiscard={(confirm) => requestStorySettingsDiscardChanges(confirm)}
					onDraftChange={(draft) => (editorDraft = draft)}
					onFileLoaded={() => toaster.info({ title: t('storySettings.prompts.toast.loadedFromFile') })}
					onSave={handleSavePrompt}
					actionBar={promptActionBar}
				/>
			{/key}
		{/if}
	</div>
{/if}

{#snippet modeToggle(group: ModePromptGroup, inHeader: boolean)}
	<div class="inline-flex rounded-lg bg-surface-200-800 p-0.5" role="group" aria-label={t(group.titleKey)}>
		{#each group.variants as variant (variant.mode)}
			{const isActive = $derived(groupModes[group.id] === variant.mode)}
			<button
				type="button"
				class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] transition-colors {isActive
					? 'bg-surface-50-950 text-primary-600-400 font-medium shadow-xs'
					: 'text-surface-600-400 hover:text-surface-900-100'}"
				aria-pressed={isActive}
				onclick={(e) => {
					e.stopPropagation();
					setGroupMode(group, variant.mode, inHeader);
				}}
			>
				{#if overrideStatuses[variant.relativePath]}
					<span class="size-1.5 rounded-full bg-primary-500 shrink-0" aria-hidden="true"></span>
				{/if}
				{t(variant.labelKey)}
			</button>
		{/each}
	</div>
{/snippet}

{#snippet promptActionBar()}
	<div class="flex flex-wrap items-center gap-2 mb-2">
		<button class="btn preset-tonal text-xs gap-1" type="button" onclick={toggleCopyFrom}>
			<Icon name="copy-duplicate" class="size-3.5" />
			{t('storySettings.prompts.actions.copyFromStory')}
		</button>
		<button
			class="btn preset-tonal text-xs gap-1"
			type="button"
			onclick={toggleCopyTo}
			disabled={!loadedPrompt?.hasOverride}
			title={!loadedPrompt?.hasOverride ? t('storySettings.prompts.actions.copyToHint') : undefined}
		>
			<Icon name="copy-duplicate" class="size-3.5" />
			{t('storySettings.prompts.actions.copyToStory')}
		</button>
		{#if loadedPrompt?.hasOverride && !showRevertConfirm}
			<button class="btn preset-tonal text-xs gap-1" type="button" onclick={startRevertConfirm}>
				<Icon name="refresh-arrows" class="size-3.5" />
				{t('storySettings.prompts.actions.revertToDefault')}
			</button>
		{/if}
	</div>

	{#if showRevertConfirm && loadedPrompt?.hasOverride}
		<div class="border border-error-500/30 bg-error-500/5 rounded-lg p-3 mb-2 space-y-2">
			<p class="text-xs text-surface-700-300">{t('storySettings.prompts.actions.revertWarning')}</p>
			<div class="flex flex-wrap items-center gap-2">
				<button class="btn preset-filled-error text-xs gap-1" type="button" onclick={handleRevertConfirm} disabled={isBusy}>
					<Icon name="refresh-arrows" class="size-3.5" />
					{isBusy ? t('storySettings.prompts.actions.reverting') : t('storySettings.prompts.actions.revertConfirm')}
				</button>
				<button bind:this={revertCancelBtn} class="btn preset-tonal text-xs" type="button" onclick={() => (showRevertConfirm = false)}>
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
				options={copySourceOptions.map((option) => ({ value: option.overridePath, label: option.story.name }))}
				bind:selectedValue={selectedCopyValue}
				placeholder={t('storySettings.prompts.actions.selectSourceStory')}
				confirmLabel={t('storySettings.prompts.actions.copyFromStory')}
				emptyMessage={t('storySettings.prompts.actions.noSourceOverrides')}
				warningMessage={loadedPrompt?.hasOverride && selectedCopyValue ? t('fileManager.overrideExists') : null}
				{isBusy}
				onConfirm={handleCopyFromConfirm}
				onCancel={closeCopyPanel}
			/>
		{:else}
			<FileCopyPanel
				options={copyTargetOptions.map((option) => ({ value: option.story.id, label: option.story.name }))}
				bind:selectedValue={selectedCopyValue}
				placeholder={t('fileManager.selectStory')}
				confirmLabel={t('storySettings.prompts.actions.copyToStory')}
				emptyMessage={t('storySettings.prompts.actions.noOtherStories')}
				warningMessage={selectedTarget?.hasExistingOverride ? t('fileManager.overrideExists') : null}
				{isBusy}
				onConfirm={handleCopyToConfirm}
				onCancel={closeCopyPanel}
			/>
		{/if}
	{/if}

	{#if actions.actionError}
		<p class="text-xs text-error-500 mb-2">{actions.actionError}</p>
	{/if}
{/snippet}
