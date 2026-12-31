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
		onSave: (newContent: string) => Promise<void> | void;
		onDirtyChange?: (dirty: boolean) => void;
		onRequestDiscard?: (confirm: () => void) => void;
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
		onSave,
		onDirtyChange,
		onRequestDiscard,
		actionBar,
	}: Props = $props();

	const normalize = (value: string) => value.replace(/\r\n/g, '\n');

	const normalizedContent = $derived(normalize(content));
	let editContent = $state('');
	let confirmDiscard = $state(false);
	let wasEditing = false;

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

	function startEditing() {
		if (!editable) return;
		editContent = normalizedContent;
		confirmDiscard = false;
		isEditing = true;
	}

	function finishCancel() {
		confirmDiscard = false;
		isEditing = false;
		editContent = '';
	}

	function cancelEditing() {
		if (!isDirty) {
			isEditing = false;
			editContent = '';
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
		} catch {
			// Callers surface failures through saveError; stay in edit mode with edits intact.
		}
	}
</script>

{#if !isEditing}
	<div class="space-y-2">
		{#if actionBar}
			{@render actionBar()}
		{/if}
		<div class="flex justify-end gap-2">
			{#if editable}
				<button class="btn preset-tonal text-xs gap-1" type="button" onclick={startEditing}>
					<Icon name="pencil" class="size-3.5" />
					{t('fileManager.edit')}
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
		<div class="sticky bottom-0 -mx-3 md:-mx-4 px-3 md:px-4 py-2 bg-surface-50-950 border-t border-surface-200-800">
			<div class="flex items-center gap-2">
				<button class="btn preset-filled text-xs gap-1" type="button" onclick={saveEditing} disabled={isSaving || !isDirty}>
					<Icon name="check" class="size-3.5" />
					{isSaving ? t('fileManager.saving') : t('fileManager.save')}
				</button>
				<button class="btn preset-tonal text-xs" type="button" onclick={cancelEditing} disabled={isSaving}>
					{t('fileManager.cancel')}
				</button>
			</div>
		</div>
	</div>
{/if}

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
