<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { TreeView, createTreeViewCollection, type TreeViewRootProps } from '@skeletonlabs/skeleton-svelte';
	import {
		readDirectoryNodes,
		readFileData,
		downloadFile,
		getLanguageFromPath,
		decodeText,
		saveFileContent,
		isFolderTypeProtected,
		isConfigUserModified,
		listUserChangedConfigFiles,
		classifyManagedConfig,
		isCriticalSystemFile,
		getFolderType,
		type FileNode,
		type UserChangedConfigFile,
	} from '#lib/fs/file-tree.ts';
	import {
		type FileActionState,
		createFileActionState,
		handleExport as doHandleExport,
		handleDeleteFolder as doHandleDeleteFolder,
		handleCopyToStory as doHandleCopyToStory,
		handleCopyToConfig as doHandleCopyToConfig,
		handleCopyToAnotherStory as doHandleCopyToAnotherStory,
		handleRestoreDefault as doHandleRestoreDefault,
		handleDeleteFile as doHandleDeleteFile,
		handleRenameFile as doHandleRenameFile,
	} from '#lib/features/file-actions.ts';
	import { getAllStoryFolderInfo, getAllFolderNames, type StoryFolderInfo } from '#lib/db/story-folders.ts';
	import { t } from '#lib/i18n/index.ts';
	import { resolve } from '$app/paths';
	import { log } from '#lib/logging/logger.ts';
	import { mobileFeatures } from '#lib/stores/mobile-nav.svelte.ts';
	import CodeBlock from '#lib/components/CodeBlock.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import Modal from '#lib/components/ui/Modal.svelte';
	import Button from '#lib/components/ui/Button.svelte';
	import Spinner from '#lib/components/ui/Spinner.svelte';
	import FolderIcon from '#lib/components/ui/FolderIcon.svelte';

	function createCollection(children: FileNode[] = []) {
		return createTreeViewCollection<FileNode>({
			nodeToValue: (node) => node.id,
			nodeToString: (node) => node.name,
			rootNode: { id: 'root', name: '', isDirectory: true, children },
		});
	}

	const CONFIG_DEST = '__config__';

	let collection = $state(createCollection());

	let selectedFilePath = $state<string | null>(null);
	let selectedNode = $state<FileNode | null>(null);
	let isFolderProtected = $state(false);
	let fileContent = $state<string | null>(null);
	let fileError = $state<string | null>(null);
	let isBinary = $state(false);
	let fileLang = $state('');
	let isLoadingFile = $state(false);
	let isLoadingRoot = $state(true);
	let rootError = $state<string | null>(null);
	let loadChildrenError = $state<string | null>(null);
	let loadRequestId = 0;

	let isEditing = $state(false);
	let editContent = $state('');
	let isSaving = $state(false);
	let saveError = $state<string | null>(null);

	let actions = $state<FileActionState>(createFileActionState());
	let showDeleteConfirm = $state(false);
	let acknowledgeCriticalLoss = $state(false);

	let confirmDiscard = $state(false);

	let inlineCancelRef: HTMLButtonElement | null = $state(null);

	let isConfigModified = $state<boolean | null>(null);
	let changedConfigFiles = $state<UserChangedConfigFile[]>([]);
	let isLoadingChangedFiles = $state(false);
	let changedFilesError = $state<string | null>(null);
	let changedFilesRequestId = 0;
	let expandedValue = $state<string[]>([]);
	let selectedValue = $state<string[]>([]);
	let stories = $state<StoryFolderInfo[]>([]);
	let selectedStoryFolder = $state<string>('');
	let showCopyPanel = $state(false);
	let showTreeOnMobile = $state(false);
	let showFileDeleteConfirm = $state(false);

	let showRenameModal = $state(false);
	let renameValue = $state('');
	let renameError = $state<string | null>(null);
	let pendingRenamePath = $state<string | null>(null);

	function focusInlineCancel() {
		if (inlineCancelRef) inlineCancelRef.focus();
	}

	$effect(() => {
		if (showDeleteConfirm || showFileDeleteConfirm) {
			tick().then(focusInlineCancel);
		}
	});

	async function loadRoot() {
		isLoadingRoot = true;
		rootError = null;
		loadChildrenError = null;
		try {
			const nodes = await readDirectoryNodes('');
			collection = createCollection(nodes);
		} catch (err) {
			rootError = err instanceof Error ? err.message : String(err);
			await log.error('file-manager', 'Failed to load root directory', err);
		} finally {
			isLoadingRoot = false;
		}
	}

	async function loadStories() {
		if (stories.length > 0) return;
		try {
			stories = await getAllStoryFolderInfo();
		} catch (err) {
			await log.error('file-manager', 'Failed to load stories', err);
		}
	}

	const loadChildren: TreeViewRootProps['loadChildren'] = async (details) => {
		return await readDirectoryNodes(details.node.id);
	};

	const onLoadChildrenComplete: TreeViewRootProps['onLoadChildrenComplete'] = (details) => {
		loadChildrenError = null;
		collection = details.collection;
	};

	const onLoadChildrenError: TreeViewRootProps['onLoadChildrenError'] = async (details) => {
		const failed = details.nodes.map((n) => n.node.name).join(', ');
		loadChildrenError = `Failed to load: ${failed}`;
		await log.error('file-manager', 'Failed to load children', details.nodes);
	};

	function clearPreview() {
		selectedFilePath = null;
		selectedNode = null;
		isFolderProtected = false;
		fileContent = null;
		fileError = null;
		isBinary = false;
		fileLang = '';
		isEditing = false;
		editContent = '';
		saveError = null;
		showDeleteConfirm = false;
		changedConfigFiles = [];
		changedFilesError = null;
		isLoadingChangedFiles = false;
		actions.actionError = null;
		isConfigModified = null;
		showCopyPanel = false;
		selectedStoryFolder = '';
		showFileDeleteConfirm = false;
		acknowledgeCriticalLoss = false;
		showRenameModal = false;
		renameValue = '';
		renameError = null;
		pendingRenamePath = null;
	}

	async function handleSelectionChange(details: { selectedValue: string[]; selectedNodes: FileNode[] }) {
		const node = details.selectedNodes[0];
		selectedValue = details.selectedValue;
		if (!node) {
			clearPreview();
			return;
		}

		selectedFilePath = node.id;
		selectedNode = node;
		isEditing = false;
		editContent = '';
		saveError = null;
		showDeleteConfirm = false;
		actions.actionError = null;
		showCopyPanel = false;
		selectedStoryFolder = '';
		isConfigModified = null;
		showFileDeleteConfirm = false;
		acknowledgeCriticalLoss = false;
		changedConfigFiles = [];
		changedFilesError = null;
		isLoadingChangedFiles = false;
		showRenameModal = false;
		renameValue = '';
		renameError = null;
		pendingRenamePath = null;
		renameValue = '';
		renameError = null;
		pendingRenamePath = null;

		if (node.isDirectory) {
			fileContent = null;
			fileError = null;
			isBinary = false;
			fileLang = '';
			isFolderProtected = isFolderTypeProtected(node.folderType);

			if (node.folderType === 'config') {
				const myReqId = ++changedFilesRequestId;
				isLoadingChangedFiles = true;
				listUserChangedConfigFiles(node.id, 10)
					.then((files) => {
						if (myReqId !== changedFilesRequestId) return;
						changedConfigFiles = files;
					})
					.catch(async (err) => {
						if (myReqId !== changedFilesRequestId) return;
						changedFilesError = err instanceof Error ? err.message : String(err);
						await log.error('file-manager', 'Failed to list changed config files', err);
					})
					.finally(() => {
						if (myReqId === changedFilesRequestId) isLoadingChangedFiles = false;
					});
			}
			return;
		}

		isFolderProtected = false;
		const requestId = ++loadRequestId;
		fileLang = getLanguageFromPath(node.id);
		isLoadingFile = true;

		if (node.managedConfig === 'managed') {
			const modRequestId = requestId;
			isConfigUserModified(node.id).then((modified) => {
				if (modRequestId !== loadRequestId) return;
				isConfigModified = modified;
			});
		}

		try {
			const { data, isBinary: binary } = await readFileData(node.id);
			if (requestId !== loadRequestId) return;
			isBinary = binary;
			if (binary) {
				fileContent = null;
				fileError = null;
			} else {
				fileContent = decodeText(data);
				fileError = null;
			}
		} catch (err) {
			if (requestId !== loadRequestId) return;
			fileError = err instanceof Error ? err.message : String(err);
			fileContent = null;
			isBinary = false;
			fileLang = '';
		} finally {
			if (requestId === loadRequestId) {
				isLoadingFile = false;
			}
		}
	}

	async function navigateToFile(filePath: string): Promise<void> {
		// Expand ancestors so the target file becomes visible in the lazy-loaded
		// tree, then select it. The TreeView's `loadChildren` callback is invoked
		// by zag-js for each newly-expanded branch, populating the collection.
		const segments = filePath.split('/');
		const ancestorIds: string[] = [];
		let current = '';
		for (let i = 0; i < segments.length - 1; i++) {
			current = current ? `${current}/${segments[i]}` : segments[i];
			ancestorIds.push(current);
		}

		const newExpanded = ancestorIds.filter((id) => !expandedValue.includes(id));
		if (newExpanded.length > 0) expandedValue = [...expandedValue, ...newExpanded];

		// Drive selection through controlled state — the TreeView's
		// onSelectionChange does not fire when we set state programmatically,
		// so invoke it directly to load the preview pane.
		selectedValue = [filePath];

		// The file node may not yet be loaded into the TreeView collection
		// (elders still lazy-loading), so construct a synthetic node using
		// classifyManagedConfig as the source of truth for managedConfig.
		const fileName = segments[segments.length - 1];
		let folderType = getFolderType(filePath);
		if (folderType === 'default') {
			const topSegment = segments[0];
			const storyFolders = new Set(await getAllFolderNames());
			if (storyFolders.has(topSegment)) folderType = 'story';
		}
		const managedConfig = classifyManagedConfig(filePath, folderType) ?? undefined;
		const syntheticNode: FileNode = {
			id: filePath,
			name: fileName,
			isDirectory: false,
			folderType,
			managedConfig,
		};
		await handleSelectionChange({ selectedValue: [filePath], selectedNodes: [syntheticNode] });
	}

	function startEditing() {
		if (fileContent !== null) {
			editContent = fileContent;
			isEditing = true;
			saveError = null;
		}
	}

	function cancelEditing() {
		if (editContent !== fileContent) {
			confirmDiscard = true;
			return;
		}
		isEditing = false;
		editContent = '';
		saveError = null;
	}

	function confirmDiscardEdits() {
		confirmDiscard = false;
		isEditing = false;
		editContent = '';
		saveError = null;
	}

	async function saveEditing() {
		if (!selectedFilePath) return;
		const requestId = ++loadRequestId;
		isSaving = true;
		saveError = null;
		try {
			await saveFileContent(selectedFilePath, editContent);
			if (requestId !== loadRequestId) return;
			const { data, isBinary: binary } = await readFileData(selectedFilePath);
			if (requestId !== loadRequestId) return;
			isBinary = binary;
			fileContent = binary ? null : decodeText(data);
			fileLang = getLanguageFromPath(selectedFilePath);
			isEditing = false;
			editContent = '';
		} catch (err) {
			if (requestId !== loadRequestId) return;
			saveError = err instanceof Error ? err.message : String(err);
		} finally {
			if (requestId === loadRequestId) {
				isSaving = false;
			}
		}
	}

	function handleExport() {
		if (!selectedFilePath) return;
		doHandleExport(actions, selectedFilePath);
	}

	function handleDeleteFolder() {
		if (!selectedFilePath) return;
		doHandleDeleteFolder(actions, selectedFilePath, async () => {
			clearPreview();
			await loadRoot();
		});
	}

	function handleCopy() {
		if (!selectedFilePath || !selectedStoryFolder) return;
		const onComplete = async () => {
			clearPreview();
			await loadRoot();
		};
		if (selectedStoryFolder === CONFIG_DEST) {
			doHandleCopyToConfig(actions, selectedFilePath, onComplete);
		} else if (selectedNode?.managedConfig === 'story-override') {
			doHandleCopyToAnotherStory(actions, selectedFilePath, selectedStoryFolder, onComplete);
		} else {
			doHandleCopyToStory(actions, selectedFilePath, selectedStoryFolder, onComplete);
		}
	}

	function handleRestoreDefault() {
		if (!selectedFilePath) return;
		doHandleRestoreDefault(actions, selectedFilePath, { value: loadRequestId }, (content, binary, lang) => {
			isConfigModified = false;
			isBinary = binary;
			fileContent = content;
			fileLang = lang;
		});
	}

	function handleDeleteFile() {
		if (!selectedFilePath) return;
		doHandleDeleteFile(actions, selectedFilePath, async () => {
			clearPreview();
			await loadRoot();
		});
	}

	function openRenameModal() {
		if (!selectedNode || selectedNode.managedConfig !== undefined) return;
		pendingRenamePath = selectedFilePath;
		renameValue = selectedNode.name;
		renameError = null;
		acknowledgeCriticalLoss = false;
		showRenameModal = true;
	}

	function validateRenameValue(name: string): string | null {
		const trimmed = name.trim();
		if (trimmed === '') return t('fileManager.renameNameRequired');
		if (trimmed.includes('/')) return t('fileManager.renameNameNoSlash');
		if (trimmed === selectedNode?.name) return t('fileManager.renameNameSame');
		return null;
	}

	async function handleRenameConfirm() {
		if (!pendingRenamePath) return;
		const isCriticalRename = isCriticalSystemFile(pendingRenamePath, selectedNode?.folderType);
		if (isCriticalRename && !acknowledgeCriticalLoss) return;
		const error = validateRenameValue(renameValue);
		if (error) {
			renameError = error;
			return;
		}
		const oldPath = pendingRenamePath;
		const newName = renameValue.trim();
		await doHandleRenameFile(actions, oldPath, newName, async (newPath: string) => {
			showRenameModal = false;
			renameValue = '';
			renameError = null;
			pendingRenamePath = null;
			acknowledgeCriticalLoss = false;
			await loadRoot();
			await navigateToFile(newPath);
		});
		if (actions.actionError) {
			renameError = actions.actionError;
			actions.actionError = null;
		}
	}

	function openCopyPanel() {
		showCopyPanel = true;
		selectedStoryFolder = '';
		loadStories();
	}

	onMount(loadRoot);
</script>

<div class="flex h-full min-h-0 flex-col">
	<div class="flex items-center justify-between border-b border-surface-200-800 px-3 py-2 md:px-4">
		<h2 class="text-sm font-semibold text-surface-900-100">{t('fileManager.title')}</h2>
		<div class="flex items-center gap-2">
			<button
				class="btn preset-tonal p-1.5 text-surface-500 hover:text-surface-700-300 transition-colors md:hidden"
				type="button"
				onclick={() => (showTreeOnMobile = !showTreeOnMobile)}
				aria-label={t('fileManager.openFileList')}
			>
				<Icon name="menu" class="size-4" />
			</button>
			<button
				class="btn preset-tonal p-1.5 text-surface-500 hover:text-surface-700-300 transition-colors"
				type="button"
				onclick={loadRoot}
				disabled={isLoadingRoot}
				aria-label={t('fileManager.refresh')}
			>
				<Icon name="refresh-arrows" class="size-4 {isLoadingRoot ? 'animate-spin' : ''}" />
			</button>
			<a
				class="btn preset-tonal p-1.5 text-surface-500 hover:text-surface-700-300 transition-colors"
				href={resolve('/')}
				aria-label={t('fileManager.close')}
				title={t('fileManager.close')}
			>
				<Icon name="x" class="size-4" />
			</a>
		</div>
	</div>

	{#if loadChildrenError}
		<div class="px-4 py-2 bg-warning-500-900/10 border-b border-warning-500-900/30 text-xs text-warning-500">
			{loadChildrenError}
		</div>
	{/if}

	<div class="flex flex-1 overflow-hidden">
		{#if rootError}
			<div class="flex-1 flex items-center justify-center p-8">
				<div class="text-center space-y-2">
					<p class="text-error-500 text-sm">{rootError}</p>
					<button class="btn preset-tonal text-xs" type="button" onclick={loadRoot}>{t('fileManager.retry')}</button>
				</div>
			</div>
		{:else}
			<div
				class="shrink-0 border-r border-surface-200-800 overflow-y-auto relative {showTreeOnMobile ? 'block' : 'hidden md:block'} md:w-72"
			>
				{#if isLoadingRoot}
					<div class="flex items-center justify-center p-8">
						<Spinner size="md" />
					</div>
				{:else}
					<TreeView
						{collection}
						{loadChildren}
						{onLoadChildrenComplete}
						{onLoadChildrenError}
						{expandedValue}
						{selectedValue}
						onExpandedChange={(details) => (expandedValue = details.expandedValue)}
						onSelectionChange={handleSelectionChange}
					>
						<TreeView.Label>{t('fileManager.treeLabel')}</TreeView.Label>
						<TreeView.Tree>
							{#each collection.rootNode.children || [] as node, index (node)}
								{@render treeNode(node, [index])}
							{/each}
						</TreeView.Tree>
					</TreeView>
				{/if}
			</div>

			<div class="flex-1 overflow-auto p-3 md:p-4">
				{#if selectedFilePath && selectedNode}
					<div class="mb-3 flex items-center gap-2 text-xs font-medium text-surface-600-400 break-all">
						{#if selectedNode.isDirectory}
							<FolderIcon type={selectedNode.folderType ?? 'default'} />
						{/if}
						{selectedFilePath}
					</div>

					{#if selectedNode.isDirectory}
						{@render folderPreview()}
					{:else if isLoadingFile}
						<div class="flex items-center justify-center py-8">
							<Spinner size="md" class="border-3" />
						</div>
					{:else if fileError}
						<p class="text-error-500 text-sm">{fileError}</p>
					{:else if isBinary}
						<div class="flex items-center justify-center h-64">
							<div class="text-center space-y-3">
								<Icon name="download" class="size-8 mx-auto text-surface-500" />
								<p class="text-sm text-surface-600-400">{t('fileManager.binaryFile')}</p>
								<Button
									variant="filled"
									onclick={() => {
										if (selectedFilePath) downloadFile(selectedFilePath);
									}}
								>
									{t('fileManager.download')}
								</Button>
							</div>
						</div>
					{:else if isEditing}
						{@render editMode()}
					{:else if fileContent !== null}
						{@render filePreview()}
					{/if}
				{:else}
					<div class="flex flex-col items-center justify-center h-full gap-3 text-sm text-surface-600-400 text-center px-4">
						<Icon name="document" class="size-8" />
						<p>{t('fileManager.selectFile')}</p>
						{#if mobileFeatures.isPhone}
							<p class="text-xs">{t('fileManager.selectFileMobile')}</p>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>

{#snippet folderPreview()}
	<div class="flex items-center justify-center h-64">
		<div class="text-center space-y-4">
			{#if isFolderProtected}
				<div class="flex items-center justify-center gap-2 text-sm text-surface-600-400">
					<Icon name="lock" class="size-4 text-warning-500" />
					{t('fileManager.protected')}
				</div>
			{/if}

			{#if showDeleteConfirm && !isFolderProtected}
				<p class="text-sm text-warning-500">{t('fileManager.deleteWarning')}</p>
			{/if}

			<div class="flex items-center justify-center gap-2">
				<button class="btn preset-tonal text-xs gap-1" type="button" onclick={handleExport} disabled={actions.isExporting}>
					<Icon name="download" class="size-3.5" />
					{actions.isExporting ? t('fileManager.exporting') : t('fileManager.export')}
				</button>
				{#if !isFolderProtected}
					{#if showDeleteConfirm}
						<button class="btn preset-filled-error text-xs gap-1" type="button" onclick={handleDeleteFolder} disabled={actions.isDeleting}>
							<Icon name="trash-can" class="size-3.5" />
							{actions.isDeleting ? '...' : t('fileManager.delete')}
						</button>
						<button
							bind:this={inlineCancelRef}
							class="btn preset-tonal text-xs"
							type="button"
							onclick={() => {
								showDeleteConfirm = false;
							}}
						>
							{t('fileManager.cancel')}
						</button>
					{:else}
						<button
							class="btn preset-tonal text-xs gap-1"
							type="button"
							onclick={() => {
								showDeleteConfirm = true;
							}}
						>
							<Icon name="trash-can" class="size-3.5" />
							{t('fileManager.delete')}
						</button>
					{/if}
				{/if}
			</div>

			{#if actions.actionError}
				<p class="text-xs text-error-500">{actions.actionError}</p>
			{/if}

			{#if isFolderProtected && selectedNode?.folderType === 'config' && (isLoadingChangedFiles || changedFilesError || changedConfigFiles.length > 0)}
				<div class="w-full max-w-md mx-auto mt-6 text-left">
					<p class="text-xs text-surface-600-400 mb-2">{t('fileManager.changedFiles')}</p>
					{#if isLoadingChangedFiles}
						<div class="flex items-center gap-2 text-xs text-surface-600-400">
							<Spinner class="size-3.5" />
							{t('fileManager.loadingFiles')}
						</div>
					{:else if changedFilesError}
						<p class="text-xs text-error-500">{changedFilesError}</p>
					{:else}
						<ul class="space-y-1">
							{#each changedConfigFiles as f (f.path)}
								<li>
									<button
										class="btn preset-tonal text-xs w-full justify-start gap-1"
										type="button"
										onclick={() => void navigateToFile(f.path)}
									>
										<Icon name="document" class="size-3.5 shrink-0" />
										<span class="truncate">{f.relativePath}</span>
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
		</div>
	</div>
{/snippet}

{#snippet configActionBar()}
	{const mc = $derived(selectedNode?.managedConfig)}
	<div class="flex flex-wrap items-center gap-2 mb-2">
		{#if mc === 'managed'}
			<button class="btn preset-tonal text-xs" type="button" onclick={openCopyPanel} disabled={actions.isCopying}>
				<Icon name="copy-duplicate" class="size-3.5" />
				{t('fileManager.copyToStory')}
			</button>
			{#if isConfigModified}
				<button class="btn preset-tonal text-xs gap-1" type="button" onclick={handleRestoreDefault} disabled={actions.isRestoring}>
					<Icon name="refresh-arrows" class="size-3.5" />
					{actions.isRestoring ? t('fileManager.restoring') : t('fileManager.restoreDefault')}
				</button>
			{/if}
		{:else if mc === 'obsolete'}
			<p class="text-xs text-surface-600-400">{t('fileManager.obsoleteDescription')}</p>
			{#if showFileDeleteConfirm}
				<p class="text-xs text-warning-500">{t('fileManager.deleteFileWarning')}</p>
				<button class="btn preset-filled-error text-xs gap-1" type="button" onclick={handleDeleteFile} disabled={actions.isDeleting}>
					<Icon name="trash-can" class="size-3.5" />
					{actions.isDeleting ? '...' : t('fileManager.deleteObsolete')}
				</button>
				<button
					bind:this={inlineCancelRef}
					class="btn preset-tonal text-xs"
					type="button"
					onclick={() => {
						showFileDeleteConfirm = false;
					}}
				>
					{t('fileManager.cancel')}
				</button>
			{:else}
				<button
					class="btn preset-filled-error text-xs gap-1"
					type="button"
					onclick={() => {
						showFileDeleteConfirm = true;
					}}
				>
					<Icon name="trash-can" class="size-3.5" />
					{t('fileManager.deleteObsolete')}
				</button>
			{/if}
		{/if}
		{#if mc === 'story-override'}
			<p class="text-xs text-surface-600-400">{t('fileManager.overrideDescription')}</p>
			<button class="btn preset-tonal text-xs" type="button" onclick={openCopyPanel} disabled={actions.isCopying}>
				<Icon name="copy-duplicate" class="size-3.5" />
				{t('fileManager.copy')}
			</button>
			{#if showFileDeleteConfirm}
				<p class="text-xs text-warning-500">{t('fileManager.deleteFileWarning')}</p>
				<button class="btn preset-filled-error text-xs gap-1" type="button" onclick={handleDeleteFile} disabled={actions.isDeleting}>
					<Icon name="trash-can" class="size-3.5" />
					{actions.isDeleting ? '...' : t('fileManager.deleteOverride')}
				</button>
				<button
					bind:this={inlineCancelRef}
					class="btn preset-tonal text-xs"
					type="button"
					onclick={() => {
						showFileDeleteConfirm = false;
					}}
				>
					{t('fileManager.cancel')}
				</button>
			{:else}
				<button
					class="btn preset-filled-error text-xs gap-1"
					type="button"
					onclick={() => {
						showFileDeleteConfirm = true;
					}}
				>
					<Icon name="trash-can" class="size-3.5" />
					{t('fileManager.deleteOverride')}
				</button>
			{/if}
		{/if}
		{#if mc === undefined}
			{const isCritical = $derived(selectedFilePath ? isCriticalSystemFile(selectedFilePath, selectedNode?.folderType) : false)}
			<p class="text-xs {isCritical ? 'text-warning-500' : 'text-surface-600-400'}">
				{isCritical ? t('fileManager.criticalFileDescription') : t('fileManager.unmanagedFileDescription')}
			</p>
			{#if showFileDeleteConfirm}
				<p class="text-xs text-warning-500">{t('fileManager.deleteFileWarning')}</p>
				{#if isCritical}
					<label class="text-xs text-warning-500 flex items-center gap-2">
						<input type="checkbox" bind:checked={acknowledgeCriticalLoss} />
						{t('fileManager.criticalDeleteAcknowledge')}
					</label>
				{/if}
				<button
					class="btn preset-filled-error text-xs gap-1"
					type="button"
					onclick={handleDeleteFile}
					disabled={actions.isDeleting || (isCritical && !acknowledgeCriticalLoss)}
				>
					<Icon name="trash-can" class="size-3.5" />
					{actions.isDeleting ? '...' : t('fileManager.delete')}
				</button>
				<button
					bind:this={inlineCancelRef}
					class="btn preset-tonal text-xs"
					type="button"
					onclick={() => {
						showFileDeleteConfirm = false;
						acknowledgeCriticalLoss = false;
					}}
				>
					{t('fileManager.cancel')}
				</button>
			{:else}
				<button class="btn preset-tonal text-xs gap-1" type="button" onclick={openRenameModal} disabled={actions.isRenaming}>
					<Icon name="pencil" class="size-3.5" />
					{actions.isRenaming ? t('fileManager.renaming') : t('fileManager.rename')}
				</button>
				<button
					class="btn preset-filled-error text-xs gap-1"
					type="button"
					onclick={() => {
						showFileDeleteConfirm = true;
					}}
					disabled={actions.isRenaming}
				>
					<Icon name="trash-can" class="size-3.5" />
					{t('fileManager.delete')}
				</button>
			{/if}
		{/if}
	</div>

	{#if showCopyPanel}
		{const sourceStoryFolder = $derived(selectedFilePath?.split('/')[0] ?? '')}
		<div class="border border-surface-200-800 rounded-lg p-3 mb-2 space-y-2">
			<select
				class="w-full rounded border border-surface-200-800 bg-surface-50-950 px-3 py-1.5 text-xs text-surface-900-100"
				bind:value={selectedStoryFolder}
			>
				<option value="">{t('fileManager.selectStory')}</option>
				{#if mc === 'story-override'}
					<option value={CONFIG_DEST}>⚙ {t('fileManager.toConfig')}</option>
				{/if}
				{#each stories.filter((s) => s.folderName !== sourceStoryFolder) as story (story.folderName)}
					<option value={story.folderName}>{story.storyName}</option>
				{/each}
			</select>
			<div class="flex items-center gap-2">
				<button
					class="btn preset-filled text-xs gap-1"
					type="button"
					onclick={handleCopy}
					disabled={actions.isCopying || !selectedStoryFolder}
				>
					<Icon name="copy-duplicate" class="size-3.5" />
					{actions.isCopying ? t('fileManager.copying') : t('fileManager.copy')}
				</button>
				<button
					class="btn preset-tonal text-xs"
					type="button"
					onclick={() => {
						showCopyPanel = false;
					}}
				>
					{t('fileManager.cancel')}
				</button>
			</div>
		</div>
	{/if}
{/snippet}

{#snippet filePreview()}
	<div class="space-y-2">
		{@render configActionBar()}
		<div class="flex justify-end gap-2">
			{#if fileLang && !isBinary && selectedNode?.managedConfig !== 'obsolete'}
				<button class="btn preset-tonal text-xs gap-1" type="button" onclick={startEditing}>
					<Icon name="pencil" class="size-3.5" />
					{t('fileManager.edit')}
				</button>
			{/if}
		</div>
		<CodeBlock code={fileContent!} lang={fileLang || undefined} />
	</div>
{/snippet}

{#snippet editMode()}
	<div class="space-y-2">
		<textarea
			class="w-full h-[70dvh] rounded border border-surface-200-800 bg-surface-50-950 p-4 font-mono text-xs leading-relaxed text-surface-900-100 resize-y"
			bind:value={editContent}></textarea>
		{#if saveError}
			<p class="text-error-500 text-xs">{saveError}</p>
		{/if}
		<div class="sticky bottom-0 -mx-3 md:-mx-4 px-3 md:px-4 py-2 bg-surface-50-950 border-t border-surface-200-800">
			<div class="flex items-center gap-2">
				<button
					class="btn preset-filled text-xs gap-1"
					type="button"
					onclick={saveEditing}
					disabled={isSaving || editContent === fileContent}
				>
					<Icon name="check" class="size-3.5" />
					{isSaving ? t('fileManager.saving') : t('fileManager.save')}
				</button>
				<button class="btn preset-tonal text-xs" type="button" onclick={cancelEditing} disabled={isSaving}>
					{t('fileManager.cancel')}
				</button>
			</div>
		</div>
	</div>
{/snippet}

{#snippet treeNode(node: FileNode, indexPath: number[])}
	<TreeView.NodeProvider value={{ node, indexPath }}>
		{#if node.isDirectory}
			<TreeView.Branch>
				<TreeView.BranchControl>
					<TreeView.BranchIndicator class="data-loading:hidden" />
					<TreeView.BranchIndicator class="hidden data-loading:inline">
						<Spinner size="xs" />
					</TreeView.BranchIndicator>
					<TreeView.BranchText>
						<FolderIcon type={node.folderType ?? 'default'} />
						{node.name}
					</TreeView.BranchText>
				</TreeView.BranchControl>
				<TreeView.BranchContent>
					<TreeView.BranchIndentGuide />
					{#each node.children ?? [] as childNode, childIndex (childNode)}
						{@render treeNode(childNode, [...indexPath, childIndex])}
					{/each}
				</TreeView.BranchContent>
			</TreeView.Branch>
		{:else}
			<TreeView.Item>
				<Icon name="document" class="size-4" />
				{node.name}
			</TreeView.Item>
		{/if}
	</TreeView.NodeProvider>
{/snippet}

<Modal bind:open={confirmDiscard} title={t('fileManager.edit')}>
	{#snippet body()}
		<p class="text-sm text-surface-600-400">
			{t('fileManager.unsavedChanges')}
		</p>
	{/snippet}
	{#snippet footer()}
		<div class="flex justify-end gap-3">
			<button
				class="btn preset-tonal"
				type="button"
				onclick={() => {
					confirmDiscard = false;
				}}
			>
				{t('fileManager.cancel')}
			</button>
			<button
				class="bg-error-500 hover:bg-error-600 text-white px-4 py-2 rounded-lg text-sm font-medium transition-colors"
				type="button"
				onclick={confirmDiscardEdits}
			>
				{t('fileManager.discard')}
			</button>
		</div>
	{/snippet}
</Modal>

<Modal bind:open={showRenameModal} title={t('fileManager.rename')}>
	{#snippet body()}
		{const isCriticalRename = $derived(pendingRenamePath ? isCriticalSystemFile(pendingRenamePath, selectedNode?.folderType) : false)}
		<div class="space-y-2">
			{#if isCriticalRename}
				<p class="text-xs text-warning-500">{t('fileManager.criticalFileDescription')}</p>
			{/if}
			<label class="text-xs text-surface-600-400" for="rename-input">{t('fileManager.renameLabel')}</label>
			<input
				id="rename-input"
				class="w-full rounded border border-surface-200-800 bg-surface-50-950 px-3 py-1.5 text-sm text-surface-900-100"
				bind:value={renameValue}
				onkeydown={(e) => {
					if (e.key === 'Enter' && !(isCriticalRename && !acknowledgeCriticalLoss)) handleRenameConfirm();
				}}
			/>
			{#if isCriticalRename}
				<label class="text-xs text-warning-500 flex items-center gap-2">
					<input type="checkbox" bind:checked={acknowledgeCriticalLoss} />
					{t('fileManager.criticalDeleteAcknowledge')}
				</label>
			{/if}
			{#if renameError}
				<p class="text-xs text-error-500">{renameError}</p>
			{/if}
		</div>
	{/snippet}
	{#snippet footer()}
		{const isCriticalRename = $derived(pendingRenamePath ? isCriticalSystemFile(pendingRenamePath, selectedNode?.folderType) : false)}
		<div class="flex justify-end gap-3">
			<button
				class="btn preset-tonal"
				type="button"
				onclick={() => {
					showRenameModal = false;
					renameError = null;
					acknowledgeCriticalLoss = false;
				}}
				disabled={actions.isRenaming}
			>
				{t('fileManager.cancel')}
			</button>
			<button
				class="btn preset-filled text-xs gap-1"
				type="button"
				onclick={handleRenameConfirm}
				disabled={actions.isRenaming ||
					renameValue.trim() === '' ||
					renameValue.trim() === selectedNode?.name ||
					(isCriticalRename && !acknowledgeCriticalLoss)}
			>
				<Icon name="check" class="size-3.5" />
				{actions.isRenaming ? t('fileManager.renaming') : t('fileManager.rename')}
			</button>
		</div>
	{/snippet}
</Modal>
