<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import Icon from '#lib/components/ui/Icon.svelte';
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
	import {
		REQUIREMENT_CATEGORIES,
		findDuplicateRequirementIndexes,
		findEmptyRequirementIndexes,
		parseRequirementsBlock,
		renderRequirementsText,
		requirementCategoryLabel,
		type RequirementCategory,
	} from '#lib/definitions/requirements.ts';

	interface DraftRow {
		id: string;
		category: RequirementCategory;
		text: string;
	}

	let editing = $state(false);
	let saving = $state(false);
	let structured = $state(true);
	let draft = $state('');
	let rows = $state<DraftRow[]>([]);

	const draftRequirements = $derived(rows.map((row) => ({ category: row.category, requirement: row.text })));
	const emptyIndexes = $derived(structured ? findEmptyRequirementIndexes(draftRequirements) : []);
	const duplicateIndexes = $derived(structured ? findDuplicateRequirementIndexes(draftRequirements) : []);
	const saveDisabled = $derived(
		saving ||
			getIsStreaming() ||
			getRequirementsOperationPending() ||
			getIsRequirementsFinalizationActive() ||
			(structured && (emptyIndexes.length > 0 || duplicateIndexes.length > 0))
	);

	function startEdit(): void {
		if (getIsStreaming() || !getRequirementsLoaded() || getRequirementsOperationPending()) return;
		const block = getRequirementsBlock();
		const parsed = parseRequirementsBlock(block);
		structured = parsed.editable;
		draft = block;
		rows = parsed.requirements.map((requirement) => ({
			id: crypto.randomUUID(),
			category: requirement.category,
			text: requirement.requirement,
		}));
		editing = true;
	}

	function addRow(): void {
		rows = [...rows, { id: crypto.randomUUID(), category: 'must', text: '' }];
	}

	function removeRow(id: string): void {
		rows = rows.filter((row) => row.id !== id);
	}

	function updateCategory(id: string, category: RequirementCategory): void {
		rows = rows.map((row) => (row.id === id ? { ...row, category } : row));
	}

	function updateText(id: string, text: string): void {
		rows = rows.map((row) => (row.id === id ? { ...row, text } : row));
	}

	async function save(): Promise<void> {
		if (saveDisabled) return;
		saving = true;
		try {
			const needsRecompile = getReadyToCreate();
			const block = structured
				? renderRequirementsText(draftRequirements.map((row) => ({ ...row, requirement: row.requirement.trim() })))
				: draft;
			await saveRequirementsBlock(block);
			editing = false;
			rows = [];
			draft = '';
			if (needsRecompile) toaster.info({ title: t('chat.context.requirementsChangedRecompile') });
		} catch (err) {
			await log.error('world-builder', 'Failed to save requirements', err);
			toaster.error({ title: t('chat.context.requirementsSaveFailed') });
		} finally {
			saving = false;
		}
	}

	function cancelEdit(): void {
		if (saving) return;
		editing = false;
		rows = [];
		draft = '';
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
	{#if structured}
		<div class="space-y-3">
			{#each rows as row, index (row.id)}
				{const missing = $derived(emptyIndexes.includes(index))}
				{const duplicate = $derived(duplicateIndexes.includes(index))}
				<div
					class="rounded-(--radius-container) border p-3 space-y-2 {missing || duplicate
						? 'border-error-500/50'
						: 'border-surface-200-800'}"
				>
					<div class="flex items-start gap-2">
						<select
							class="select w-32 shrink-0 text-sm"
							aria-label={t('chat.context.requirementCategory')}
							value={row.category}
							onchange={(event) => updateCategory(row.id, event.currentTarget.value as RequirementCategory)}
						>
							{#each REQUIREMENT_CATEGORIES as category (category)}
								<option value={category}>{requirementCategoryLabel(category)}</option>
							{/each}
						</select>
						<input
							class="input flex-1 min-w-0 text-sm"
							aria-label={t('chat.context.requirementText')}
							value={row.text}
							oninput={(event) => updateText(row.id, event.currentTarget.value)}
							onkeydown={handleKeydown}
						/>
						<button
							class="btn preset-tonal shrink-0 p-2 min-h-0"
							type="button"
							aria-label={t('chat.context.removeRequirement')}
							onclick={() => removeRow(row.id)}
						>
							<Icon name="trash" class="size-4" />
						</button>
					</div>
					{#if missing}
						<p class="text-xs text-error-600-400">{t('chat.context.requirementTextRequired')}</p>
					{:else if duplicate}
						<p class="text-xs text-error-600-400">{t('chat.context.requirementDuplicate')}</p>
					{/if}
				</div>
			{/each}
		</div>
		<button class="btn preset-tonal text-xs py-1 px-3 mt-3" type="button" onclick={addRow}>
			{t('chat.context.addRequirement')}
		</button>
	{:else}
		<div class="rounded-(--radius-container) border border-warning-500/40 bg-warning-50-950 p-3 mb-3">
			<p class="text-xs text-warning-700-300">{t('chat.context.requirementsLegacyEdit')}</p>
		</div>
		<textarea
			class="input w-full resize-y text-sm leading-relaxed min-h-48"
			rows="10"
			aria-label={t('chat.context.requirements')}
			bind:value={draft}
			disabled={saving || getIsStreaming() || getRequirementsOperationPending()}
			onkeydown={handleKeydown}></textarea>
	{/if}
	<div class="flex items-center gap-2 mt-3 pt-3 border-t border-surface-200-800">
		<button class="btn preset-filled-primary-500 text-xs py-1 px-3" type="button" disabled={saveDisabled} onclick={() => void save()}>
			{saving ? t('chat.context.requirementsSaving') : t('chat.save')}
		</button>
		<button class="btn preset-tonal text-xs py-1 px-3" type="button" disabled={saving} onclick={cancelEdit}>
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
