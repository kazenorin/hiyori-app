<script lang="ts">
	import type { Story } from '#lib/db/stories.ts';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import PromptEditorView from '#lib/components/prompts/PromptEditorView.svelte';
	import PromptModeRow from '#lib/components/prompts/PromptModeRow.svelte';
	import PromptStatusBadge from '#lib/components/prompts/PromptStatusBadge.svelte';
	import { createFileActionState, type FileActionState } from '#lib/features/file-actions.ts';
	import { getActiveActLine, getActiveStoryId, getStories } from '#lib/stores/stories.svelte.ts';
	import { settings } from '#lib/stores/settings.svelte.ts';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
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
		copyPromptFromStory,
		copyPromptToStory,
		diffPromptPlaceholders,
		getStoryPromptOverrideStatuses,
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
	const copyFromOptions = $derived(copySourceOptions.map((option) => ({ value: option.overridePath, label: option.story.name })));
	const copyToOptions = $derived(copyTargetOptions.map((option) => ({ value: option.story.id, label: option.story.name })));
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

	function resetEditorState(loading: boolean): void {
		isEditing = false;
		showRevertConfirm = false;
		closeCopyPanel();
		savePromptError = null;
		loadPromptError = null;
		editorDraft = '';
		loadedPrompt = null;
		isLoadingPrompt = loading;
		actions.actionError = null;
		setStorySettingsHasUnsavedChanges(false);
	}

	async function loadPromptFor(storyId: string, locale: string, relativePath: string): Promise<void> {
		const requestId = ++loadRequestId;
		resetEditorState(true);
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
		resetEditorState(true);
	}

	function goBack(): void {
		selectedEntry = null;
		loadRequestId++;
		resetEditorState(false);
	}

	function setGroupMode(group: ModePromptGroup, mode: ModePromptVariantMode, inHeader: boolean): void {
		if (groupModes[group.id] === mode) return;
		const apply = () => {
			if (inHeader) {
				resetEditorState(true);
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
		const targetPath = activeRelativePath;
		const requestId = loadRequestId;
		if (!currentOverridePath || !target) return;
		void copyPromptToStory(actions, currentOverridePath, target.story, async () => {
			if (activeRelativePath === targetPath && loadRequestId === requestId) closeCopyPanel();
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
						onclick={() => openEntry(prompt.id)}
					>
						<span class="flex items-start justify-between gap-2">
							<span class="size-9 rounded-lg bg-primary-500/15 text-primary-600-400 flex items-center justify-center">
								<Icon name={prompt.icon} class="size-4.5" />
							</span>
							<PromptStatusBadge {customized} />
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
					<PromptModeRow
						{group}
						activeMode={groupModes[group.id]}
						customizedStatuses={overrideStatuses}
						onOpen={() => openEntry(group.id)}
						onSelectMode={(mode) => setGroupMode(group, mode, false)}
					/>
				{/each}
			</div>
		</section>
	</div>
{:else}
	<PromptEditorView
		onBack={() => requestStorySettingsDiscardChanges(goBack)}
		titleKey={activeTitleKey}
		isCustomized={activeIsCustomized}
		relativePath={activeRelativePath}
		{activeGroup}
		activeMode={activeGroup ? groupModes[activeGroup.id] : null}
		customizedStatuses={overrideStatuses}
		onSelectMode={(mode) => {
			if (activeGroup) setGroupMode(activeGroup, mode, true);
		}}
		isLoading={isLoadingPrompt}
		loadError={loadPromptError}
		editorKey={activeRelativePath ?? ''}
		{placeholderDiff}
		content={loadedPrompt?.content ?? null}
		bind:isEditing
		isSaving={isSavingPrompt}
		saveError={savePromptError}
		onSave={handleSavePrompt}
		onDirtyChange={setStorySettingsHasUnsavedChanges}
		onRequestDiscard={requestStorySettingsDiscardChanges}
		onDraftChange={(draft) => (editorDraft = draft)}
		{isBusy}
		copyToHint={t('storySettings.prompts.actions.copyToHint')}
		resetLabel={t('storySettings.prompts.actions.revertToDefault')}
		resetWarning={t('storySettings.prompts.actions.revertWarning')}
		resetConfirmLabel={t('storySettings.prompts.actions.revertConfirm')}
		resetBusyLabel={t('storySettings.prompts.actions.reverting')}
		bind:showResetConfirm={showRevertConfirm}
		onStartReset={startRevertConfirm}
		onConfirmReset={handleRevertConfirm}
		{copyPanelMode}
		{copyListLoading}
		{copyFromOptions}
		{copyToOptions}
		bind:selectedCopyValue
		copyFromEmptyMessage={t('storySettings.prompts.actions.noSourceOverrides')}
		copyFromWarningMessage={loadedPrompt?.hasOverride && selectedCopyValue ? t('fileManager.overrideExists') : null}
		copyToEmptyMessage={t('storySettings.prompts.actions.noOtherStories')}
		copyToWarningMessage={selectedTarget?.hasExistingOverride ? t('fileManager.overrideExists') : null}
		onToggleCopyFrom={toggleCopyFrom}
		onToggleCopyTo={toggleCopyTo}
		onCloseCopyPanel={closeCopyPanel}
		onCopyFromConfirm={handleCopyFromConfirm}
		onCopyToConfirm={handleCopyToConfirm}
		actionError={actions.actionError}
	/>
{/if}
