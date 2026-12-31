<script lang="ts">
	import { Dialog } from '@skeletonlabs/skeleton-svelte';
	import { ArrowLeft, X } from '@lucide/svelte';
	import { t } from '#lib/i18n/index.ts';
	import { getStories } from '#lib/stores/stories.svelte.ts';
	import { openSettingsDialog } from '#lib/features/settings/settings-dialog-state.svelte.ts';
	import {
		cancelStorySettingsPendingLeave,
		closeStorySettingsDialog,
		confirmStorySettingsPendingLeave,
		getActiveStorySettingsSection,
		getStorySettingsHasUnsavedChanges,
		getStorySettingsPendingLeaveAction,
		getStorySettingsReturnToSettings,
		getStorySettingsStoryId,
		isStorySettingsDialogOpen,
		requestActiveStorySettingsSection,
		requestCloseStorySettingsDialog,
		requestStorySettingsDiscardChanges,
		type StorySettingsSectionId,
	} from './story-settings-dialog-state.svelte';
	import { getVisibleStorySettingsSections } from './story-settings-sections';
	import { normalizeStoryLocale } from './story-prompts.ts';
	import Button from '#lib/components/ui/Button.svelte';
	import Modal from '#lib/components/ui/Modal.svelte';

	const story = $derived(getStories().find((s) => s.id === getStorySettingsStoryId()) ?? null);
	const visibleSections = $derived(story ? getVisibleStorySettingsSections(story) : []);
	const active = $derived(visibleSections.find((s) => s.id === getActiveStorySettingsSection()) ?? visibleSections[0]);
	const hasUnsaved = $derived(getStorySettingsHasUnsavedChanges());
	const confirmDiscardOpen = $derived(getStorySettingsPendingLeaveAction() !== null);
	const showBackToSettings = $derived(getStorySettingsReturnToSettings());

	$effect(() => {
		if (isStorySettingsDialogOpen() && !story) {
			closeStorySettingsDialog();
		}
	});

	function handleOpenChange(details: { open: boolean }): void {
		if (!details.open) requestCloseStorySettingsDialog();
	}

	function select(id: StorySettingsSectionId): void {
		requestActiveStorySettingsSection(id);
	}

	function handleBackToSettings(): void {
		requestStorySettingsDiscardChanges(() => {
			closeStorySettingsDialog();
			openSettingsDialog();
		});
	}

	function handleEscapeKeyDown(event: KeyboardEvent): void {
		if (document.querySelector('[data-modal-overlay]')) event.preventDefault();
	}
</script>

<!-- Prevent Zag's layer stack from cascade-dismissing this root dialog when the opening sidebar popover unmounts. -->
<Dialog
	open={isStorySettingsDialogOpen()}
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
					aria-label={showBackToSettings ? t('storySettings.backToSettings') : t('settings.back')}
					onclick={showBackToSettings ? handleBackToSettings : requestCloseStorySettingsDialog}
				>
					<ArrowLeft size={18} />
				</button>
				<div class="flex items-center gap-1 overflow-x-auto whitespace-nowrap min-w-0">
					{#each visibleSections as section (section.id)}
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
				</div>
				<span class="text-xs text-surface-500 truncate ml-auto min-w-0">{story?.name ?? ''}</span>
				{#if showBackToSettings}
					<button
						class="btn btn-sm preset-tonal shrink-0 min-h-11 px-2"
						type="button"
						aria-label={t('settings.close')}
						onclick={requestCloseStorySettingsDialog}
					>
						<X size={16} />
					</button>
				{/if}
			</div>

			<div class="flex flex-1 min-h-0">
				<!-- Desktop left navigation -->
				<nav class="hidden md:flex flex-col w-56 shrink-0 border-r border-surface-200-800 p-3 gap-1 overflow-y-auto">
					{#if showBackToSettings}
						<button
							class="flex items-center gap-1.5 px-3 py-1.5 mb-1 rounded-(--radius-base) text-xs font-medium text-surface-600-400 hover:text-surface-900-100 hover:bg-surface-200-800 transition-colors text-left"
							type="button"
							onclick={handleBackToSettings}
						>
							<ArrowLeft size={14} class="shrink-0" />
							<span>{t('storySettings.backToSettings')}</span>
						</button>
					{/if}
					<div class="px-3 py-2 mb-1 border-b border-surface-200-800">
						<p class="text-[11px] font-semibold uppercase tracking-wide text-surface-500">
							{t('storySettings.title')}
						</p>
						<p class="mt-1 text-sm font-medium text-surface-900-100 truncate" title={story?.name ?? ''}>
							{story?.name ?? ''}
						</p>
						<span
							class="mt-1.5 inline-flex items-center rounded-full bg-surface-200-800 px-2 py-0.5 font-mono text-[10px] text-surface-500"
						>
							{normalizeStoryLocale(story?.locale)}
						</span>
					</div>
					{#each visibleSections as section (section.id)}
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
				</nav>

				<!-- Right content pane -->
				<div class="flex-1 flex flex-col min-w-0">
					<header class="flex items-start justify-between gap-4 p-4 border-b border-surface-200-800 shrink-0">
						<div>
							<Dialog.Title class="h4 font-display">{active ? t(active.labelKey) : ''}</Dialog.Title>
							{#if active?.descriptionKey}
								<Dialog.Description class="text-sm text-surface-500 mt-1">
									{t(active.descriptionKey)}
								</Dialog.Description>
							{/if}
						</div>
						<button
							class="hidden md:inline-flex btn btn-sm preset-tonal shrink-0"
							type="button"
							aria-label={t('settings.close')}
							onclick={requestCloseStorySettingsDialog}
						>
							<X size={16} />
						</button>
					</header>
					<div class="flex-1 overflow-y-auto p-4 md:p-6">
						{#if isStorySettingsDialogOpen() && story && active}
							{const Section = $derived(active.component)}
							{#key `${story.id}:${active.id}`}
								<Section {story} />
							{/key}
						{/if}
					</div>
				</div>
			</div>

			<Modal open={confirmDiscardOpen} variant="danger" title={t('settings.unsavedChangesTitle')} onclose={cancelStorySettingsPendingLeave}>
				{#snippet body()}
					<p class="text-sm text-surface-700-300">{t('settings.unsavedChangesDescription')}</p>
				{/snippet}
				{#snippet footer()}
					<div class="flex gap-2">
						<Button class="flex-1 min-h-11" onclick={cancelStorySettingsPendingLeave}>
							{t('settings.keepEditing')}
						</Button>
						<Button variant="filled-error" class="flex-1 min-h-11" onclick={confirmStorySettingsPendingLeave}>
							{t('settings.discardChanges')}
						</Button>
					</div>
				{/snippet}
			</Modal>
		</Dialog.Content>
	</Dialog.Positioner>
</Dialog>
