<script lang="ts">
	import type { Snippet } from 'svelte';
	import { t } from '#lib/i18n/index.ts';
	import CodeBlock from '#lib/components/CodeBlock.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
	import Modal from '#lib/components/ui/Modal.svelte';

	interface Props {
		content: string;
		lang?: string;
		editable?: boolean;
		isEditing?: boolean;
		isSaving?: boolean;
		saveError?: string | null;
		editorHeightClass?: string;
		allowedFileExtensions?: readonly string[];
		validateFileName?: (fileName: string) => boolean;
		loadFileLabel?: string;
		invalidFileTypeMessage?: string;
		readFileErrorMessage?: string;
		onSave: (newContent: string) => Promise<void> | void;
		onDirtyChange?: (dirty: boolean) => void;
		onRequestDiscard?: (confirm: () => void) => void;
		onDraftChange?: (draft: string) => void;
		onFileLoaded?: (fileName: string) => void;
		onFileLoadError?: (message: string) => void;
		actionBar?: Snippet;
	}

	let {
		content,
		lang,
		editable = true,
		isEditing = $bindable(false),
		isSaving = false,
		saveError = null,
		editorHeightClass = 'h-[70dvh]',
		allowedFileExtensions,
		validateFileName,
		loadFileLabel = 'Load from File',
		invalidFileTypeMessage = 'Unsupported file type',
		readFileErrorMessage = 'Failed to read file',
		onSave,
		onDirtyChange,
		onRequestDiscard,
		onDraftChange,
		onFileLoaded,
		onFileLoadError,
		actionBar,
	}: Props = $props();

	const normalize = (value: string) => value.replace(/\r\n/g, '\n');

	const normalizedContent = $derived(normalize(content));
	const canLoadFile = $derived(Boolean(allowedFileExtensions && allowedFileExtensions.length > 0));
	let editContent = $state('');
	let confirmDiscard = $state(false);
	let fileInput = $state<HTMLInputElement | null>(null);
	let fileLoadError = $state<string | null>(null);
	let wasEditing = false;
	let destroyed = false;

	const isDirty = $derived(isEditing && editContent !== normalizedContent);

	$effect(() => {
		if (isEditing && !wasEditing) {
			editContent = normalizedContent;
			confirmDiscard = false;
		}
		wasEditing = isEditing;
	});

	$effect(() => {
		onDirtyChange?.(isDirty);
		return () => onDirtyChange?.(false);
	});

	$effect(() => {
		onDraftChange?.(isEditing ? editContent : normalizedContent);
	});

	$effect(() => () => {
		destroyed = true;
	});

	function isAllowedFile(fileName: string): boolean {
		if (validateFileName) return validateFileName(fileName);
		if (!allowedFileExtensions || allowedFileExtensions.length === 0) return false;
		const trimmed = fileName.trim().toLowerCase();
		return allowedFileExtensions.some((extension) => {
			const normalizedExt = extension.trim().toLowerCase();
			return normalizedExt.length > 0 && trimmed.length > normalizedExt.length && trimmed.endsWith(normalizedExt);
		});
	}

	async function handleFileInputChange(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		if (!isAllowedFile(file.name)) {
			fileLoadError = invalidFileTypeMessage;
			onFileLoadError?.(invalidFileTypeMessage);
			return;
		}
		try {
			const text = await file.text();
			if (destroyed) return;
			editContent = normalize(text);
			wasEditing = true;
			isEditing = true;
			confirmDiscard = false;
			fileLoadError = null;
			onFileLoaded?.(file.name);
		} catch {
			if (destroyed) return;
			fileLoadError = readFileErrorMessage;
			onFileLoadError?.(readFileErrorMessage);
		}
	}

	function triggerFileLoad() {
		fileInput?.click();
	}

	function startEditing() {
		if (!editable) return;
		editContent = normalizedContent;
		confirmDiscard = false;
		fileLoadError = null;
		isEditing = true;
	}

	function finishCancel() {
		confirmDiscard = false;
		isEditing = false;
		editContent = '';
		fileLoadError = null;
	}

	function cancelEditing() {
		if (!isDirty) {
			isEditing = false;
			editContent = '';
			fileLoadError = null;
			return;
		}
		if (onRequestDiscard) {
			onRequestDiscard(finishCancel);
			return;
		}
		confirmDiscard = true;
	}

	function confirmDiscardEdits() {
		finishCancel();
	}

	async function saveEditing() {
		if (isSaving || !isDirty) return;
		try {
			await onSave(editContent);
			fileLoadError = null;
		} catch {
			// Callers surface failures through saveError; stay in edit mode with edits intact.
		}
	}
</script>

{#if canLoadFile}
	<input
		bind:this={fileInput}
		type="file"
		accept={allowedFileExtensions?.join(',') ?? ''}
		class="sr-only"
		onchange={handleFileInputChange}
	/>
{/if}

{#if !isEditing}
	<div class="space-y-2">
		{#if actionBar}
			{@render actionBar()}
		{/if}
		{#if fileLoadError}
			<p class="text-error-500 text-xs">{fileLoadError}</p>
		{/if}
		<div class="flex justify-end gap-2">
			{#if editable}
				<button class="btn preset-tonal text-xs gap-1" type="button" onclick={startEditing}>
					<Icon name="pencil" class="size-3.5" />
					{t('fileManager.edit')}
				</button>
			{/if}
			{#if editable && canLoadFile}
				<button class="btn preset-tonal text-xs gap-1" type="button" onclick={triggerFileLoad}>
					<Icon name="hard-drive-upload" class="size-3.5" />
					{loadFileLabel}
				</button>
			{/if}
		</div>
		<CodeBlock code={content} lang={lang || undefined} />
	</div>
{:else}
	<div class="space-y-2">
		<textarea
			class="w-full {editorHeightClass} rounded border border-surface-200-800 bg-surface-50-950 p-4 font-mono text-xs leading-relaxed text-surface-900-100 resize-y"
			bind:value={editContent}></textarea>
		{#if saveError}
			<p class="text-error-500 text-xs">{saveError}</p>
		{/if}
		{#if fileLoadError}
			<p class="text-error-500 text-xs">{fileLoadError}</p>
		{/if}
		<div class="sticky bottom-0 -mx-3 md:-mx-4 px-3 md:px-4 py-2 bg-surface-50-950 border-t border-surface-200-800">
			<div class="flex items-center gap-2">
				<button class="btn preset-filled text-xs gap-1" type="button" onclick={saveEditing} disabled={isSaving || !isDirty}>
					<Icon name="check" class="size-3.5" />
					{isSaving ? t('fileManager.saving') : t('fileManager.save')}
				</button>
				<button class="btn preset-tonal text-xs" type="button" onclick={cancelEditing} disabled={isSaving}>
					{t('fileManager.cancel')}
				</button>
				{#if editable && canLoadFile}
					<button class="btn preset-tonal text-xs gap-1" type="button" onclick={triggerFileLoad} disabled={isSaving}>
						<Icon name="hard-drive-upload" class="size-3.5" />
						{loadFileLabel}
					</button>
				{/if}
			</div>
		</div>
	</div>
{/if}

<Modal bind:open={confirmDiscard} title={t('fileManager.edit')} onclose={() => (confirmDiscard = false)}>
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
			<button class="btn preset-filled-error" type="button" onclick={confirmDiscardEdits}>
				{t('fileManager.discard')}
			</button>
		</div>
	{/snippet}
</Modal>
