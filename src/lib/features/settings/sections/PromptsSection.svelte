<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import FileContentEditor from '#lib/components/file-manager/FileContentEditor.svelte';
	import FileCopyPanel from '#lib/components/file-manager/FileCopyPanel.svelte';
	import PromptPlaceholderWarning from '#lib/components/file-manager/PromptPlaceholderWarning.svelte';
	import { createFileActionState, type FileActionState } from '#lib/features/file-actions.ts';
	import { getStories } from '#lib/stores/stories.svelte.ts';
	import { settings } from '#lib/stores/settings.svelte.ts';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
	import { getLanguageFromPath } from '#lib/fs/file-tree.ts';
	import { SUPPORTED_LOCALES, type SupportedLocale } from '#lib/fs/prompt-loader.ts';
	import {
		ALLOWED_PROMPT_FILE_EXTENSIONS,
		diffPromptPlaceholders,
		isAllowedPromptFileName,
		normalizeStoryLocale,
	} from '#lib/features/story-settings/story-prompts.ts';
	import { getLocaleItems } from '#lib/features/settings-options.ts';
	import {
		ACT_PLOT_GENERAL_PROMPTS,
		ACT_PLOT_MODE_GROUPS,
		ALL_GENERAL_MODE_GROUPS,
		MODE_PROMPT_GROUPS,
		PRIMARY_PROMPTS,
		WORLD_BUILDER_GENERAL_PROMPTS,
		WORLD_BUILDER_TEMPLATE_PROMPTS,
		type GeneralModePromptGroup,
		type GeneralModePromptGroupId,
		type GeneralPromptEntry,
		type GeneralPromptEntryId,
		type ModePromptVariant,
		type ModePromptVariantMode,
	} from '../general-prompt-catalog.ts';
	import {
		copyGlobalPromptFromStory,
		copyGlobalPromptToStory,
		getGlobalPromptCustomizedStatuses,
		listGlobalCopySourceStories,
		listGlobalCopyTargetStories,
		loadGlobalPrompt,
		restoreGlobalPromptToDefault,
		saveGlobalPrompt,
		type CopySourceStoryOption,
		type CopyTargetStoryOption,
		type LoadedGlobalPrompt,
	} from '../general-prompts.ts';
	import { requestDiscardChanges, setHasUnsavedChanges } from '../settings-dialog-state.svelte';

	let selectedLocale = $state<SupportedLocale>(normalizeStoryLocale(settings.locale) as SupportedLocale);
	let localeHasCustom = $state<Record<SupportedLocale, boolean>>({ en: false, 'zh-Hant-HK': false });

	let selectedEntry = $state<GeneralPromptEntryId | null>(null);
	let customStatuses = $state<Record<string, boolean>>({});
	let groupModes = $state<Record<GeneralModePromptGroupId, ModePromptVariantMode>>(initialGroupModes());

	let loadedPrompt = $state<LoadedGlobalPrompt | null>(null);
	let isLoadingPrompt = $state(false);
	let loadPromptError = $state<string | null>(null);
	let isEditing = $state(false);
	let isSavingPrompt = $state(false);
	let savePromptError = $state<string | null>(null);
	let editorDraft = $state('');

	let actions = $state<FileActionState>(createFileActionState());
	let showRestoreConfirm = $state(false);
	let restoreCancelBtn = $state<HTMLButtonElement | null>(null);
	let copyPanelMode = $state<'from' | 'to' | null>(null);
	let copySourceOptions = $state<CopySourceStoryOption[]>([]);
	let copyTargetOptions = $state<CopyTargetStoryOption[]>([]);
	let selectedCopyValue = $state('');
	let copyListLoading = $state(false);

	let statusRequestId = 0;
	let loadRequestId = 0;
	let copyListRequestId = 0;
	const localeFlagRequestIds: Record<SupportedLocale, number> = {
		en: 0,
		'zh-Hant-HK': 0,
	};

	const localeItems = $derived(getLocaleItems());
	const activeEntry = $derived(findCardEntry(selectedEntry));
	const activeGroup = $derived(ALL_GENERAL_MODE_GROUPS.find((group) => group.id === selectedEntry) ?? null);
	const activeRelativePath = $derived.by(() => {
		if (activeEntry) return activeEntry.relativePath;
		if (activeGroup) return activeVariantFor(activeGroup).relativePath;
		return null;
	});
	const activeTitleKey = $derived(activeEntry?.titleKey ?? activeGroup?.titleKey ?? '');
	const activeIsCustomized = $derived(
		loadedPrompt?.isCustomized ?? (activeRelativePath ? Boolean(customStatuses[activeRelativePath]) : false)
	);
	const placeholderDiff = $derived.by(() => {
		if (!loadedPrompt) return null;
		const inspectedContent = isEditing ? editorDraft : loadedPrompt.isCustomized ? loadedPrompt.content : null;
		if (inspectedContent === null) return null;
		const diff = diffPromptPlaceholders(loadedPrompt.defaultContent, inspectedContent);
		return diff.hasDifferences ? diff : null;
	});
	const selectedTarget = $derived(
		copyPanelMode === 'to' ? (copyTargetOptions.find((option) => option.story.id === selectedCopyValue) ?? null) : null
	);
	const isBusy = $derived(actions.isExporting || actions.isDeleting || actions.isCopying || actions.isRestoring || actions.isRenaming);

	function initialGroupModes(): Record<GeneralModePromptGroupId, ModePromptVariantMode> {
		return {
			plotPlanner: settings.defaultPlotMode,
			gameMaster: settings.defaultPlotMode,
			reviewer: settings.reviewerMode,
			actPlotGeneration: settings.defaultPlotMode,
		};
	}

	function findCardEntry(id: GeneralPromptEntryId | null): GeneralPromptEntry | null {
		if (id === null) return null;
		return (
			PRIMARY_PROMPTS.find((prompt) => prompt.id === id) ??
			WORLD_BUILDER_GENERAL_PROMPTS.find((prompt) => prompt.id === id) ??
			WORLD_BUILDER_TEMPLATE_PROMPTS.find((prompt) => prompt.id === id) ??
			ACT_PLOT_GENERAL_PROMPTS.find((prompt) => prompt.id === id) ??
			null
		);
	}

	function activeVariantFor(group: GeneralModePromptGroup): ModePromptVariant {
		return group.variants.find((variant) => variant.mode === groupModes[group.id]) ?? group.variants[0];
	}

	$effect(() => {
		void refreshStatuses(selectedLocale);
	});

	onMount(() => {
		const initialLocale = selectedLocale;
		for (const locale of SUPPORTED_LOCALES) {
			if (locale !== initialLocale) {
				void refreshLocaleFlag(locale);
			}
		}
	});

	$effect(() => {
		const relativePath = activeRelativePath;
		const locale = selectedLocale;
		if (!relativePath) {
			loadRequestId++;
			loadedPrompt = null;
			isLoadingPrompt = false;
			loadPromptError = null;
			return;
		}
		void loadPromptFor(locale, relativePath);
	});

	$effect(() => {
		if (showRestoreConfirm) {
			void tick().then(() => {
				restoreCancelBtn?.focus();
			});
		}
	});

	$effect(() => {
		return () => {
			setHasUnsavedChanges(false);
		};
	});

	async function refreshStatuses(locale: SupportedLocale): Promise<void> {
		const requestId = ++statusRequestId;
		const flagRequestId = ++localeFlagRequestIds[locale];
		try {
			const statuses = await getGlobalPromptCustomizedStatuses(locale);
			if (flagRequestId === localeFlagRequestIds[locale]) {
				localeHasCustom = { ...localeHasCustom, [locale]: Object.values(statuses).some(Boolean) };
			}
			if (requestId !== statusRequestId || locale !== selectedLocale) return;
			customStatuses = statuses;
		} catch {
			// Keep the last known statuses; the editor surfaces load/save failures separately.
		}
	}

	async function refreshLocaleFlag(locale: SupportedLocale): Promise<void> {
		const flagRequestId = ++localeFlagRequestIds[locale];
		try {
			const statuses = await getGlobalPromptCustomizedStatuses(locale);
			if (flagRequestId !== localeFlagRequestIds[locale]) return;
			localeHasCustom = { ...localeHasCustom, [locale]: Object.values(statuses).some(Boolean) };
		} catch {
			// Keep the last known flags; the editor surfaces load/save failures separately.
		}
	}

	function selectLocale(locale: SupportedLocale): void {
		if (locale === selectedLocale) return;
		requestDiscardChanges(() => {
			customStatuses = {};
			selectedLocale = locale;
			isEditing = false;
			showRestoreConfirm = false;
			closeCopyPanel();
			savePromptError = null;
			loadPromptError = null;
			actions.actionError = null;
			editorDraft = '';
			setHasUnsavedChanges(false);
			if (selectedEntry !== null) {
				loadedPrompt = null;
				isLoadingPrompt = true;
			}
		});
	}

	function closeCopyPanel(): void {
		copyPanelMode = null;
		selectedCopyValue = '';
		copyListRequestId++;
		copyListLoading = false;
		actions.actionError = null;
	}

	async function loadPromptFor(locale: SupportedLocale, relativePath: string): Promise<void> {
		const requestId = ++loadRequestId;
		isLoadingPrompt = true;
		loadPromptError = null;
		loadedPrompt = null;
		isEditing = false;
		savePromptError = null;
		editorDraft = '';
		showRestoreConfirm = false;
		closeCopyPanel();
		actions.actionError = null;
		try {
			const result = await loadGlobalPrompt(locale, relativePath);
			if (requestId !== loadRequestId) return;
			loadedPrompt = result;
		} catch (err) {
			if (requestId !== loadRequestId) return;
			loadPromptError = err instanceof Error ? err.message : String(err);
		} finally {
			if (requestId === loadRequestId) isLoadingPrompt = false;
		}
	}

	function openEntry(id: GeneralPromptEntryId): void {
		selectedEntry = id;
		isEditing = false;
		showRestoreConfirm = false;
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
		showRestoreConfirm = false;
		closeCopyPanel();
		savePromptError = null;
		loadPromptError = null;
		editorDraft = '';
		loadedPrompt = null;
		isLoadingPrompt = false;
		loadRequestId++;
		actions.actionError = null;
		setHasUnsavedChanges(false);
	}

	function setGroupMode(group: GeneralModePromptGroup, mode: ModePromptVariantMode, inHeader: boolean): void {
		if (groupModes[group.id] === mode) return;
		const apply = () => {
			if (inHeader) {
				showRestoreConfirm = false;
				closeCopyPanel();
				actions.actionError = null;
				savePromptError = null;
				loadPromptError = null;
				loadedPrompt = null;
				isEditing = false;
				editorDraft = '';
				isLoadingPrompt = true;
				setHasUnsavedChanges(false);
			}
			groupModes[group.id] = mode;
		};
		if (inHeader) {
			requestDiscardChanges(apply);
		} else {
			apply();
		}
	}

	function startRestoreConfirm(): void {
		showRestoreConfirm = true;
		closeCopyPanel();
	}

	function toggleCopyFrom(): void {
		if (copyPanelMode === 'from') {
			closeCopyPanel();
			return;
		}
		if (!activeRelativePath) return;
		showRestoreConfirm = false;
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
		if (!activeRelativePath || !loadedPrompt?.isCustomized) return;
		showRestoreConfirm = false;
		actions.actionError = null;
		copyPanelMode = 'to';
		selectedCopyValue = '';
		void loadCopyTargetOptions(activeRelativePath);
	}

	async function loadCopySourceOptions(relativePath: string): Promise<void> {
		const requestId = ++copyListRequestId;
		const locale = selectedLocale;
		copyListLoading = true;
		copySourceOptions = [];
		copyTargetOptions = [];
		try {
			const options = await listGlobalCopySourceStories(locale, getStories(), relativePath);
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
		const locale = selectedLocale;
		copyListLoading = true;
		copySourceOptions = [];
		copyTargetOptions = [];
		try {
			const options = await listGlobalCopyTargetStories(locale, getStories(), relativePath);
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
		const locale = selectedLocale;
		const source = copySourceOptions.find((option) => option.overridePath === value);
		if (!targetPath || !source) return;
		const requestId = loadRequestId;
		void copyGlobalPromptFromStory(actions, source.overridePath, locale, targetPath, async () => {
			if (selectedLocale === locale && activeRelativePath === targetPath && loadRequestId === requestId) {
				closeCopyPanel();
				await loadPromptFor(locale, targetPath);
			}
			if (selectedLocale === locale) {
				await refreshStatuses(locale);
			} else {
				void refreshLocaleFlag(locale);
			}
			toaster.success({ title: t('settings.prompts.toast.copiedFromStory', { story: source.story.name }) });
		});
	}

	function handleCopyToConfirm(value: string): void {
		const targetPath = activeRelativePath;
		const locale = selectedLocale;
		const configPath = loadedPrompt?.configPath;
		const target = copyTargetOptions.find((option) => option.story.id === value);
		if (!targetPath || !configPath || !target) return;
		const requestId = loadRequestId;
		void copyGlobalPromptToStory(actions, configPath, target.story, async () => {
			if (selectedLocale === locale && activeRelativePath === targetPath && loadRequestId === requestId) {
				closeCopyPanel();
			}
			toaster.success({ title: t('storySettings.prompts.toast.copiedToStory', { story: target.story.name }) });
		});
	}

	function handleRestoreConfirm(): void {
		const targetPath = activeRelativePath;
		const configPath = loadedPrompt?.configPath;
		const locale = selectedLocale;
		if (!targetPath || !configPath) return;
		const requestId = loadRequestId;
		void restoreGlobalPromptToDefault(actions, configPath, async () => {
			if (selectedLocale === locale && activeRelativePath === targetPath && loadRequestId === requestId) {
				showRestoreConfirm = false;
				await loadPromptFor(locale, targetPath);
			}
			if (selectedLocale === locale) {
				await refreshStatuses(locale);
			} else {
				void refreshLocaleFlag(locale);
			}
			toaster.success({ title: t('settings.prompts.toast.restoredDefault') });
		});
	}

	async function handleSavePrompt(newContent: string): Promise<void> {
		const expectedLocale = selectedLocale;
		const expectedPath = activeRelativePath;
		if (!expectedPath) return;
		const expectedRequestId = loadRequestId;
		isSavingPrompt = true;
		savePromptError = null;
		try {
			const result = await saveGlobalPrompt(expectedLocale, expectedPath, newContent);
			if (selectedLocale === expectedLocale) {
				const nextStatuses = { ...customStatuses, [expectedPath]: result.isCustomized };
				customStatuses = nextStatuses;
				localeFlagRequestIds[expectedLocale]++;
				localeHasCustom = { ...localeHasCustom, [expectedLocale]: Object.values(nextStatuses).some(Boolean) };
			} else {
				void refreshLocaleFlag(expectedLocale);
			}
			switch (result.status) {
				case 'saved-custom':
					toaster.success({ title: t('settings.prompts.toast.saved') });
					break;
				case 'restored-default':
					toaster.success({ title: t('settings.prompts.toast.restoredDefault') });
					break;
				case 'unchanged-default':
					toaster.info({ title: t('settings.prompts.toast.unchangedDefault') });
					break;
			}
			if (selectedLocale !== expectedLocale || activeRelativePath !== expectedPath || loadRequestId !== expectedRequestId) return;
			loadedPrompt = {
				content: result.content,
				defaultContent: result.defaultContent,
				isCustomized: result.isCustomized,
				configPath: result.configPath,
				locale: expectedLocale,
			};
			savePromptError = null;
			isEditing = false;
			setHasUnsavedChanges(false);
		} catch (err) {
			if (selectedLocale !== expectedLocale || activeRelativePath !== expectedPath || loadRequestId !== expectedRequestId) return;
			savePromptError = err instanceof Error ? err.message : String(err);
			isEditing = true;
		} finally {
			isSavingPrompt = false;
		}
	}
</script>

<div>
	<div
		class="flex flex-wrap items-center justify-between gap-2.5 bg-surface-100-900 border border-surface-200-800 rounded-xl px-3.5 py-2.5 mb-5"
	>
		<div class="min-w-0">
			<p class="text-xs font-semibold text-surface-900-100">{t('settings.prompts.localeLabel')}</p>
			<p class="font-mono text-[11px] text-surface-500 truncate">config/{selectedLocale}/prompt-templates/</p>
		</div>
		<div class="inline-flex flex-wrap rounded-lg bg-surface-200-800 p-0.5" role="group" aria-label={t('settings.prompts.localeLabel')}>
			{#each localeItems as item (item.value)}
				{const isActive = $derived(selectedLocale === item.value)}
				{const hasCustom = $derived(localeHasCustom[item.value as SupportedLocale])}
				<button
					type="button"
					class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] transition-colors {isActive
						? 'bg-surface-50-950 text-primary-600-400 font-medium shadow-xs'
						: 'text-surface-600-400 hover:text-surface-900-100'}"
					aria-pressed={isActive}
					onclick={() => selectLocale(item.value as SupportedLocale)}
				>
					{#if hasCustom}
						<span class="size-1.5 rounded-full bg-primary-500 shrink-0" aria-hidden="true"></span>
					{/if}
					{item.label}
				</button>
			{/each}
		</div>
	</div>

	{#if selectedEntry === null}
		<div class="space-y-5">
			<section class="space-y-3">
				<div>
					<h3 class="text-sm font-semibold text-surface-900-100">{t('storySettings.prompts.primaryHeading')}</h3>
					<p class="text-xs text-surface-500 mt-0.5">{t('storySettings.prompts.primaryDescription')}</p>
				</div>
				<div class="grid grid-cols-1 md:grid-cols-3 gap-3">
					{#each PRIMARY_PROMPTS as prompt (prompt.id)}
						{const customized = $derived(Boolean(customStatuses[prompt.relativePath]))}
						<button
							type="button"
							class="bg-surface-100-900 border border-primary-500/30 hover:border-primary-500/60 hover:bg-surface-200-800 rounded-xl p-4 text-left flex flex-col gap-2.5 transition-colors"
							onclick={() => requestDiscardChanges(() => openEntry(prompt.id))}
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
						{@render modePromptRow(group)}
					{/each}
				</div>
			</section>

			<section class="border-t border-surface-200-800 pt-5 mt-5 space-y-3">
				<div>
					<h3 class="text-xs font-semibold uppercase tracking-wide text-surface-500">
						{t('settings.prompts.worldBuilderHeading')}
					</h3>
					<p class="text-xs text-surface-500 mt-0.5">{t('settings.prompts.worldBuilderDescription')}</p>
				</div>
				<div class="space-y-2">
					<h4 class="text-[11px] font-semibold uppercase tracking-wide text-surface-500">
						{t('settings.prompts.worldBuilderGeneralHeading')}
					</h4>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						{#each WORLD_BUILDER_GENERAL_PROMPTS as prompt (prompt.id)}
							{@render quietPromptCard(prompt)}
						{/each}
					</div>
				</div>
				<div class="pt-2 space-y-2">
					<div>
						<h4 class="text-[11px] font-semibold uppercase tracking-wide text-surface-500">
							{t('settings.prompts.worldBuilderTemplatesHeading')}
						</h4>
						<p class="text-xs text-surface-500 mt-0.5">{t('settings.prompts.worldBuilderTemplatesDescription')}</p>
					</div>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						{#each WORLD_BUILDER_TEMPLATE_PROMPTS as prompt (prompt.id)}
							{@render quietPromptCard(prompt)}
						{/each}
					</div>
				</div>
			</section>

			<section class="border-t border-surface-200-800 pt-5 mt-5 space-y-3">
				<div>
					<h3 class="text-xs font-semibold uppercase tracking-wide text-surface-500">
						{t('settings.prompts.actPlotHeading')}
					</h3>
					<p class="text-xs text-surface-500 mt-0.5">{t('settings.prompts.actPlotDescription')}</p>
				</div>
				<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
					{#each ACT_PLOT_GENERAL_PROMPTS as prompt (prompt.id)}
						{@render quietPromptCard(prompt)}
					{/each}
				</div>
				<div class="space-y-2">
					{#each ACT_PLOT_MODE_GROUPS as group (group.id)}
						{@render modePromptRow(group)}
					{/each}
				</div>
			</section>
		</div>
	{:else}
		<div>
			<div class="flex flex-wrap items-center justify-between gap-3 pb-3 mb-3 border-b border-surface-200-800">
				<div class="flex items-start gap-3 min-w-0">
					<button class="btn preset-tonal text-xs gap-1 shrink-0" type="button" onclick={() => requestDiscardChanges(goBack)}>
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
				{#key `${selectedLocale}:${activeRelativePath}`}
					{#if placeholderDiff}
						<PromptPlaceholderWarning diff={placeholderDiff} />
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
						onDirtyChange={(dirty) => setHasUnsavedChanges(dirty)}
						onRequestDiscard={(confirm) => requestDiscardChanges(confirm)}
						onDraftChange={(draft) => (editorDraft = draft)}
						onFileLoaded={() => toaster.info({ title: t('storySettings.prompts.toast.loadedFromFile') })}
						onSave={handleSavePrompt}
						actionBar={promptActionBar}
					/>
				{/key}
			{/if}
		</div>
	{/if}
</div>

{#snippet modeToggle(group: GeneralModePromptGroup, inHeader: boolean)}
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
				{#if customStatuses[variant.relativePath]}
					<span class="size-1.5 rounded-full bg-primary-500 shrink-0" aria-hidden="true"></span>
				{/if}
				{t(variant.labelKey)}
			</button>
		{/each}
	</div>
{/snippet}

{#snippet modePromptRow(group: GeneralModePromptGroup)}
	{const activeVariant = $derived(activeVariantFor(group))}
	{const customized = $derived(Boolean(customStatuses[activeVariant.relativePath]))}
	<div
		class="bg-surface-100-900/70 border border-surface-200-800 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
	>
		<button
			type="button"
			class="flex min-w-0 flex-1 items-start gap-3 text-left"
			onclick={() => requestDiscardChanges(() => openEntry(group.id))}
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
			<button class="btn preset-tonal text-xs gap-1" type="button" onclick={() => requestDiscardChanges(() => openEntry(group.id))}>
				{t('storySettings.prompts.actions.open')}
			</button>
		</div>
	</div>
{/snippet}

{#snippet quietPromptCard(prompt: GeneralPromptEntry)}
	{const customized = $derived(Boolean(customStatuses[prompt.relativePath]))}
	<button
		type="button"
		class="bg-surface-100-900/60 border border-surface-200-800 hover:border-surface-300-700 hover:bg-surface-200-800 rounded-lg p-3.5 text-left flex flex-col gap-2 transition-colors"
		onclick={() => requestDiscardChanges(() => openEntry(prompt.id))}
	>
		<span class="flex items-start justify-between gap-2">
			<span class="flex min-w-0 items-center gap-2">
				<span class="size-7 rounded-md bg-surface-200-800 text-surface-600-400 flex items-center justify-center shrink-0">
					<Icon name={prompt.icon} class="size-3.5" />
				</span>
				<span class="font-semibold text-sm text-surface-900-100">{t(prompt.titleKey)}</span>
			</span>
			<span
				class="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-medium {customized
					? 'bg-primary-500/15 text-primary-600-400'
					: 'bg-surface-200-800 text-surface-500'}"
			>
				{customized ? t('storySettings.prompts.status.customized') : t('storySettings.prompts.status.default')}
			</span>
		</span>
		<span class="block text-xs text-surface-600-400">{t(prompt.descriptionKey)}</span>
		<span class="block font-mono text-[11px] text-surface-500 truncate">{prompt.relativePath}</span>
	</button>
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
			disabled={!loadedPrompt?.isCustomized}
			title={!loadedPrompt?.isCustomized ? t('settings.prompts.actions.copyToHint') : undefined}
		>
			<Icon name="copy-duplicate" class="size-3.5" />
			{t('storySettings.prompts.actions.copyToStory')}
		</button>
		{#if loadedPrompt?.isCustomized && !showRestoreConfirm}
			<button class="btn preset-tonal text-xs gap-1" type="button" onclick={startRestoreConfirm}>
				<Icon name="refresh-arrows" class="size-3.5" />
				{t('settings.prompts.actions.restoreDefault')}
			</button>
		{/if}
	</div>

	{#if showRestoreConfirm && loadedPrompt?.isCustomized}
		<div class="border border-error-500/30 bg-error-500/5 rounded-lg p-3 mb-2 space-y-2">
			<p class="text-xs text-surface-700-300">{t('settings.prompts.actions.restoreWarning')}</p>
			<div class="flex flex-wrap items-center gap-2">
				<button class="btn preset-filled-error text-xs gap-1" type="button" onclick={handleRestoreConfirm} disabled={isBusy}>
					<Icon name="refresh-arrows" class="size-3.5" />
					{isBusy ? t('settings.prompts.actions.restoring') : t('settings.prompts.actions.restoreConfirm')}
				</button>
				<button bind:this={restoreCancelBtn} class="btn preset-tonal text-xs" type="button" onclick={() => (showRestoreConfirm = false)}>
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
				emptyMessage={t('settings.prompts.actions.noSourceOverrides')}
				warningMessage={loadedPrompt?.isCustomized && selectedCopyValue ? t('settings.prompts.actions.overwriteGlobalWarning') : null}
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
				emptyMessage={t('settings.prompts.actions.noTargetStories')}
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
