<script lang="ts">
	import { Dialog } from '@skeletonlabs/skeleton-svelte';
	import { ArrowLeft, BookOpen, ChevronRight, X } from '@lucide/svelte';
	import { t } from '#lib/i18n/index.ts';
	import { getActiveStoryId, getStories } from '#lib/stores/stories.svelte.ts';
	import {
		cancelPendingLeave,
		closeSettingsDialog,
		confirmPendingLeave,
		getActiveSection,
		getHasUnsavedChanges,
		getPendingLeaveAction,
		isSettingsDialogOpen,
		requestActiveSection,
		requestCloseSettingsDialog,
		requestDiscardChanges,
		type SectionId,
	} from './settings-dialog-state.svelte';
	import {
		DEFAULT_STORY_SETTINGS_SECTION,
		openStorySettingsDialog,
	} from '#lib/features/story-settings/story-settings-dialog-state.svelte.ts';
	import { getVisibleSections } from './settings-sections';
	import Button from '#lib/components/ui/Button.svelte';
	import Modal from '#lib/components/ui/Modal.svelte';

	const sections = $derived(getVisibleSections());
	const active = $derived(sections.find((s) => s.id === getActiveSection()) ?? sections[0]);
	const activeStory = $derived(getStories().find((s) => s.id === getActiveStoryId()) ?? null);
	const hasUnsaved = $derived(getHasUnsavedChanges());
	const confirmDiscardOpen = $derived(getPendingLeaveAction() !== null);

	function handleOpenChange(details: { open: boolean }): void {
		if (!details.open) requestCloseSettingsDialog();
	}

	function select(id: SectionId): void {
		requestActiveSection(id);
	}

	function openActiveStorySettings(): void {
		if (!activeStory) return;
		const targetStoryId = activeStory.id;
		requestDiscardChanges(() => {
			closeSettingsDialog();
			openStorySettingsDialog(targetStoryId, DEFAULT_STORY_SETTINGS_SECTION, { returnToSettings: true });
		});
	}

	function handleEscapeKeyDown(event: KeyboardEvent): void {
		if (document.querySelector('[data-modal-overlay]')) event.preventDefault();
	}
</script>

<!-- Prevent Zag's layer stack from cascade-dismissing this root dialog when StorySettingsDialog unmounts. -->
<Dialog
	open={isSettingsDialogOpen()}
	onOpenChange={handleOpenChange}
	closeOnInteractOutside={!hasUnsaved}
	onFocusOutside={(event) => event.preventDefault()}
	onEscapeKeyDown={handleEscapeKeyDown}
	onRequestDismiss={(event) => event.preventDefault()}
>
	<Dialog.Backdrop class="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
	<Dialog.Positioner class="fixed inset-0 z-50 flex items-center justify-center p-2 md:p-4">
		<Dialog.Content
			class="bg-surface-50-950 border border-surface-200-800 rounded-xl shadow-2xl w-[95vw] max-w-4xl h-[90dvh] md:h-[85dvh] flex flex-col overflow-hidden outline-none"
		>
			<!-- Mobile top bar: back button + horizontally scrollable pill tabs -->
			<div class="md:hidden flex items-center gap-2 p-2 border-b border-surface-200-800 shrink-0">
				<button
					class="btn btn-sm preset-tonal shrink-0 min-h-11 px-2"
					type="button"
					aria-label={t('settings.back')}
					onclick={requestCloseSettingsDialog}
				>
					<ArrowLeft size={18} />
				</button>
				<div class="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
					{#each sections as section (section.id)}
						<button
							class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm shrink-0 transition-colors {section.id === active?.id
								? 'bg-primary-500 text-white'
								: 'text-surface-500 hover:bg-surface-200-800'}"
							type="button"
							aria-current={section.id === active?.id ? 'true' : undefined}
							onclick={() => select(section.id)}
						>
							<section.icon size={16} />
							{t(section.labelKey)}
						</button>
					{/each}
					{#if activeStory}
						<div class="h-4 w-px bg-surface-200-800 shrink-0 mx-0.5"></div>
						<button
							class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm shrink-0 transition-colors text-surface-500 hover:bg-surface-200-800"
							type="button"
							onclick={openActiveStorySettings}
						>
							<BookOpen size={16} class="shrink-0" />
							<span class="max-w-36 truncate">{activeStory.name}</span>
							<ChevronRight size={14} class="shrink-0" />
						</button>
					{/if}
				</div>
			</div>

			<div class="flex flex-1 min-h-0">
				<!-- Desktop left navigation -->
				<nav class="hidden md:flex flex-col w-56 shrink-0 border-r border-surface-200-800 p-3 gap-1 overflow-y-auto">
					{#each sections as section (section.id)}
						<button
							class="flex items-center gap-2 px-3 py-2 rounded-(--radius-base) text-sm text-left transition-colors {section.id ===
							active?.id
								? 'bg-surface-200-800 text-primary-600-400 font-medium'
								: 'text-surface-500 hover:bg-surface-200-800'}"
							type="button"
							aria-current={section.id === active?.id ? 'true' : undefined}
							onclick={() => select(section.id)}
						>
							<section.icon size={16} class="shrink-0" />
							{t(section.labelKey)}
						</button>
					{/each}
					{#if activeStory}
						<div class="border-t border-surface-200-800 mt-2 pt-2">
							<p class="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-surface-500">
								{t('storySettings.activeStorySection')}
							</p>
							<button
								class="flex items-center gap-2 px-3 py-2 rounded-(--radius-base) text-sm text-left transition-colors text-surface-700-300 hover:bg-surface-200-800"
								type="button"
								title={activeStory.name}
								onclick={openActiveStorySettings}
							>
								<BookOpen size={16} class="shrink-0" />
								<span class="truncate flex-1">{activeStory.name}</span>
								<ChevronRight size={14} class="shrink-0 text-surface-400" />
							</button>
						</div>
					{/if}
					<p class="mt-auto px-3 pt-3 text-xs text-surface-500">{t('settings.settingsAutoSaved')}</p>
				</nav>

				<!-- Right content pane -->
				<div class="flex-1 flex flex-col min-w-0">
					<header class="flex items-start justify-between gap-4 p-4 border-b border-surface-200-800 shrink-0">
						<div>
							<Dialog.Title class="h4 font-display">{active ? t(active.labelKey) : ''}</Dialog.Title>
							{#if active?.descriptionKey}
								<Dialog.Description class="text-sm text-surface-500 mt-1">{t(active.descriptionKey)}</Dialog.Description>
							{/if}
						</div>
						<button
							class="hidden md:inline-flex btn btn-sm preset-tonal shrink-0"
							type="button"
							aria-label={t('settings.close')}
							onclick={requestCloseSettingsDialog}
						>
							<X size={16} />
						</button>
					</header>
					<p class="md:hidden px-4 pt-3 text-xs text-surface-500">{t('settings.settingsAutoSaved')}</p>
					<div class="flex-1 overflow-y-auto p-4 md:p-6">
						{#if isSettingsDialogOpen() && active}
							{const Section = $derived(active.component)}
							<Section />
						{/if}
					</div>
				</div>
			</div>

			<Modal open={confirmDiscardOpen} variant="danger" title={t('settings.unsavedChangesTitle')} onclose={cancelPendingLeave}>
				{#snippet body()}
					<p class="text-sm text-surface-700-300">{t('settings.unsavedChangesDescription')}</p>
				{/snippet}
				{#snippet footer()}
					<div class="flex gap-2">
						<Button class="flex-1 min-h-11" onclick={cancelPendingLeave}>{t('settings.keepEditing')}</Button>
						<Button variant="filled-error" class="flex-1 min-h-11" onclick={confirmPendingLeave}>
							{t('settings.discardChanges')}
						</Button>
					</div>
				{/snippet}
			</Modal>
		</Dialog.Content>
	</Dialog.Positioner>
</Dialog>
