<script lang="ts">
	import './+layout.css';
	import { onMount } from 'svelte';
	import { clamp } from 'lodash-es';
	import { goto, beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { initializeApp } from '#lib/app/init.svelte.ts';
	import { log } from '#lib/logging/logger.ts';
	import { registerSW } from 'virtual:pwa-register';
	import {
		getActiveStoryName,
		getActiveActLineId,
		getActiveActId,
		getActPlotGenerationPhase,
		selectStory,
		selectAct,
		selectActLine,
		deleteStory,
		deleteAct,
		deleteActLine,
	} from '#lib/stores/stories.svelte.ts';
	import { getActByActLineId } from '#lib/db/acts.ts';
	import { loadActLineMessages, clearMessages } from '#lib/ai/chat.svelte.ts';
	import {
		enterWorldBuilderMode,
		exitWorldBuilderMode,
		getIsActive as getIsWorldBuilderActive,
	} from '#lib/features/world-builder/world-builder.svelte.ts';
	import { getSettings, updateSettings } from '#lib/stores/settings.svelte.ts';
	import { removeStoryFromCloudById, excludeStoryFromSync, isCloudSyncAuthDisabled } from '#lib/features/cloud-sync/cloud-sync.svelte.ts';
	import { createBackendFromSettings } from '#lib/features/cloud-sync/backend-factory.ts';
	import CloudSyncOverlay from '#lib/features/cloud-sync/CloudSyncOverlay.svelte';
	import SettingsDialog from '#lib/features/settings/SettingsDialog.svelte';
	import StorySettingsDialog from '#lib/features/story-settings/StorySettingsDialog.svelte';
	import PhaseDialog from '#lib/components/chat/PhaseDialog.svelte';
	import ContextDialog from '#lib/components/chat/ContextDialog.svelte';
	import WorldBuilderContextDialog from '#lib/components/chat/WorldBuilderContextDialog.svelte';
	import AskDialog from '#lib/components/chat/AskDialog.svelte';
	import { getAskSessions, openRecentAskDialog } from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';
	import {
		discardReliveSession,
		getIsReliveActive,
		getReliveActId,
		getReliveActLineId,
		getReliveStoryId,
		leaveReliveMode,
		syncPausedReliveSession,
	} from '#lib/features/relive/relive.svelte.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import ExportMdDialog from '#lib/components/chat/ExportMdDialog.svelte';
	import { isSettingsDialogOpen } from '#lib/features/settings/settings-dialog-state.svelte.ts';
	import { isStorySettingsDialogOpen } from '#lib/features/story-settings/story-settings-dialog-state.svelte.ts';
	import { t } from '#lib/i18n/index.ts';

	import BottomTabBar from '#lib/components/BottomTabBar.svelte';
	import { mobileNav, mobileFeatures } from '#lib/stores/mobile-nav.svelte.ts';
	import Modal from '#lib/components/ui/Modal.svelte';
	import SidebarNav from '#lib/components/chat/SidebarNav.svelte';
	import Spinner from '#lib/components/ui/Spinner.svelte';
	import { SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_COLLAPSED_WIDTH } from '#lib/components/chat/panel-limits.ts';
	import { Toast } from '@skeletonlabs/skeleton-svelte';
	import { toaster } from '#lib/stores/toaster.svelte.ts';

	let { children } = $props();
	let appError = $state<string | null>(null);
	let initStatus = $state('Starting...');
	let appReady = $state(false);
	let sidebarOpen = $state(false);
	let suppressSidebarClose = $state(false);
	let isOnChat = $derived(page.route.id === '/');
	let askSessionCount = $derived(getAskSessions().length);
	let showMobileAskReopen = $derived(isOnChat && !getIsWorldBuilderActive() && !getIsReliveActive() && askSessionCount > 0);

	// --- Left sidebar resize/collapse (md+) ---
	let liveSidebarWidth = $state<number | null>(null);
	const sidebarCollapsed = $derived(getSettings().sidebarCollapsed);
	const sidebarWidthPx = $derived(liveSidebarWidth ?? getSettings().sidebarWidth);

	function handleSidebarResizeStart(e: PointerEvent) {
		e.preventDefault();
		const startX = e.clientX;
		const startWidth = sidebarWidthPx;
		const onMove = (ev: PointerEvent) => {
			liveSidebarWidth = clamp(startWidth + ev.clientX - startX, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
		};
		const onUp = () => {
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			if (liveSidebarWidth !== null) updateSettings({ sidebarWidth: liveSidebarWidth });
			liveSidebarWidth = null;
		};
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
	}

	// Mobile detection
	$effect(() => {
		const mql = window.matchMedia('(max-width: 767px)');
		mobileFeatures.isPhone = mql.matches;
		const handler = (e: MediaQueryListEvent) => {
			mobileFeatures.isPhone = e.matches;
			if (!e.matches) {
				mobileNav.activeTab = 'chat';
			}
		};
		mql.addEventListener('change', handler);
		return () => mql.removeEventListener('change', handler);
	});

	// Close sidebar drawer when a settings dialog opens (the drawer's z-60
	// overlay would otherwise sit above the dialog and block it on mobile)
	$effect(() => {
		if (isSettingsDialogOpen() || isStorySettingsDialogOpen()) sidebarOpen = false;
	});

	// Swipe right from left edge to open sidebar (phone)
	let touchStartX = 0;
	let touchStartY = 0;
	let touchInSwipeRow = false;
	const EDGE_THRESHOLD = 30;
	const SWIPE_MIN_X = 60;
	const SWIPE_MAX_Y = 40;

	function handleTouchStart(e: TouchEvent) {
		touchStartX = e.changedTouches[0].screenX;
		touchStartY = e.changedTouches[0].screenY;
		// If the touch started inside a row that has its own swipe-to-reveal
		// gesture, let that row handle it. Closing the sidebar here would
		// race with the row's swipeend and dismiss the row.
		const target = e.target as Element | null;
		touchInSwipeRow = !!target?.closest('[data-swipe-row]');
	}

	function handleTouchEnd(e: TouchEvent) {
		if (!mobileFeatures.isPhone) return;
		const x = e.changedTouches[0].screenX;
		const y = e.changedTouches[0].screenY;
		const dx = x - touchStartX;
		const dy = y - touchStartY;

		// Swipe right from left edge → open sidebar
		if (dx > SWIPE_MIN_X && Math.abs(dy) < SWIPE_MAX_Y && touchStartX < EDGE_THRESHOLD && !sidebarOpen) {
			sidebarOpen = true;
		}
		// Swipe left on sidebar to close — but not if a row's own
		// swipe-to-reveal gesture is in progress, otherwise the row
		// gesture competes with the drawer-close gesture.
		if (dx < -SWIPE_MIN_X && Math.abs(dy) < SWIPE_MAX_Y && sidebarOpen && !touchInSwipeRow) {
			sidebarOpen = false;
		}
		touchInSwipeRow = false;
	}

	// Delete confirmation state
	type DeleteTarget = { type: 'story' | 'act' | 'line'; id: string; name: string };
	let confirmDelete = $state<DeleteTarget | null>(null);
	let removeFromCloud = $state(false);

	// New story mode selection
	let showNewStoryModal = $state(false);
	let exportMdTarget = $state<{ storyId: string; actLineId: string } | null>(null);

	// Ctrl+scroll to adjust text size
	$effect(() => {
		function handleWheel(e: WheelEvent) {
			if (!e.ctrlKey) return;
			e.preventDefault();
			const current = getSettings().fontSize;
			const delta = e.deltaY > 0 ? -0.05 : 0.05;
			const next = clamp(Math.round((current + delta) * 100) / 100, 0.7, 1.5);
			if (next !== current) {
				updateSettings({ fontSize: next });
			}
		}
		window.addEventListener('wheel', handleWheel, { passive: false });
		return () => window.removeEventListener('wheel', handleWheel);
	});

	// Close sidebar drawer on any navigation (prevents it staying open across pages)
	beforeNavigate(() => {
		if (!suppressSidebarClose) {
			sidebarOpen = false;
		}
		suppressSidebarClose = false;
	});

	onMount(async () => {
		registerSW({ immediate: true });
		try {
			await log.info('init', 'Starting app initialization...');
			await initializeApp((status) => (initStatus = status));
			await log.info('init', 'App initialized successfully');
			initStatus = 'Loading messages...';
			// Load messages for the restored act line
			const lineId = getActiveActLineId();
			if (lineId) {
				await loadActLineMessages(lineId);
				await syncPausedReliveSession(lineId);
			} else {
				await syncPausedReliveSession(null);
			}
			appReady = true;
		} catch (err) {
			await log.error('init', 'Failed', err);
			appError = err instanceof Error ? err.message : String(err);
		}
	});

	function isOnContextManagement(): boolean {
		return page.url.pathname.startsWith(resolve('/context-management'));
	}

	async function handleSelectStory(id: string) {
		suppressSidebarClose = true;
		if (getIsWorldBuilderActive()) exitWorldBuilderMode();
		if (getIsReliveActive()) leaveReliveMode();
		await selectStory(id);
		await syncPausedReliveSession(null);
		if (!isOnContextManagement()) {
			clearMessages();
			goto(resolve('/'));
		}
	}

	async function handleSelectAct(id: string) {
		suppressSidebarClose = true;
		if (getIsWorldBuilderActive()) exitWorldBuilderMode();
		if (getIsReliveActive()) leaveReliveMode();
		await selectAct(id);
		await syncPausedReliveSession(null);
		if (!isOnContextManagement()) {
			clearMessages();
			goto(resolve('/'));
		}
	}

	async function handleSelectActLine(id: string) {
		if (getIsWorldBuilderActive()) exitWorldBuilderMode();
		if (getIsReliveActive()) leaveReliveMode();
		// Lineage mode can select lines of a non-active act; keep activeActId in sync.
		const act = await getActByActLineId(id);
		if (act && act.id !== getActiveActId()) {
			await selectAct(act.id);
		}
		await selectActLine(id);
		const onContextManagement = isOnContextManagement();
		if (!onContextManagement) {
			await loadActLineMessages(id);
		}
		try {
			await syncPausedReliveSession(id);
		} catch (err) {
			await log.error('relive', 'Failed to sync paused Relive session', err);
		}
		if (!onContextManagement) {
			goto(resolve('/'));
		}
	}

	async function handleNewStory() {
		showNewStoryModal = true;
	}

	function handleStartWorldBuilder() {
		showNewStoryModal = false;
		exitWorldBuilderMode();
		if (getIsReliveActive()) leaveReliveMode();
		clearMessages();
		enterWorldBuilderMode();
		goto(resolve('/'));
	}

	function handleStartImportWorld() {
		showNewStoryModal = false;
		if (getIsReliveActive()) leaveReliveMode();
		goto(resolve('/import-world'));
	}

	function cancelNewStory() {
		showNewStoryModal = false;
	}

	// === Delete handlers ===

	function requestDelete(type: 'story' | 'act' | 'line', id: string, name: string) {
		confirmDelete = { type, id, name };
		removeFromCloud = false;
	}

	function cancelDelete() {
		confirmDelete = null;
		removeFromCloud = false;
	}

	function isCloudSyncConfigured(): boolean {
		return !!createBackendFromSettings(getSettings());
	}

	async function isDeletingActiveReliveTarget(type: 'story' | 'act' | 'line', id: string): Promise<boolean> {
		if (!getIsReliveActive()) return false;
		if (type === 'story') return getReliveStoryId() === id;
		const reliveLineId = getReliveActLineId();
		if (!reliveLineId) return false;
		if (type === 'line') return reliveLineId === id;
		if (type === 'act') {
			const reliveActId = getReliveActId();
			if (reliveActId) return reliveActId === id;
			try {
				const act = await getActByActLineId(reliveLineId);
				return act?.id === id;
			} catch {
				return false;
			}
		}
		return false;
	}

	async function confirmDeleteAction(removeFolder: boolean = false) {
		if (!confirmDelete) return;
		const { type, id, name } = confirmDelete;
		const alsoFromCloud = type === 'story' && removeFromCloud && !isCloudSyncAuthDisabled();
		confirmDelete = null;
		removeFromCloud = false;

		try {
			if (await isDeletingActiveReliveTarget(type, id)) {
				await discardReliveSession();
			}

			if (type === 'story') {
				await deleteStory(id, removeFolder);
				clearMessages();
				if (alsoFromCloud) {
					// Exclude from future syncs even if the removal below fails, so a
					// later pull from another device can't resurrect the story here.
					await excludeStoryFromSync(id, name);
					try {
						await removeStoryFromCloudById(id);
					} catch (err) {
						// Local deletion already succeeded — surface the cloud failure, don't hide it.
						toaster.error({
							title: isCloudSyncAuthDisabled() ? t('sidebar.cloudRemoveAuthFailed') : t('sidebar.cloudRemoveFailed'),
						});
						console.error('Failed to remove story from cloud:', err);
					}
				}
			} else if (type === 'act') {
				await deleteAct(id, removeFolder);
				clearMessages();
			} else if (type === 'line') {
				await deleteActLine(id, removeFolder);
				clearMessages();
			}
			if (!getIsReliveActive()) {
				await syncPausedReliveSession(getActiveActLineId());
			}
		} catch (err) {
			await log.error('delete', 'Failed to delete', err);
		}
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="flex h-dvh overflow-hidden bg-surface-50-950 pt-safe" ontouchstart={handleTouchStart} ontouchend={handleTouchEnd}>
	{#if !appReady}
		<div class="flex-1 flex items-center justify-center">
			{#if appError}
				<div class="text-center space-y-3">
					<p class="text-error-500">{appError}</p>
				</div>
			{:else}
				<div class="text-center space-y-2">
					<Spinner size="xl" />
					<div class="text-surface-500 animate-pulse">Loading...</div>
					<div class="text-xs text-surface-600">{initStatus}</div>
				</div>
			{/if}
		</div>
	{:else}
		<!-- Desktop Sidebar -->
		<aside
			class="relative hidden md:flex border-r border-surface-200-800 flex-col shrink-0"
			style="width: {sidebarCollapsed ? SIDEBAR_COLLAPSED_WIDTH : sidebarWidthPx}px"
		>
			<SidebarNav
				variant="desktop"
				onSelectStory={handleSelectStory}
				onSelectAct={handleSelectAct}
				onSelectActLine={handleSelectActLine}
				onRequestDeleteStory={(id, name) => requestDelete('story', id, name)}
				onRequestDeleteAct={(id, name) => requestDelete('act', id, name)}
				onRequestDeleteActLine={(id, name) => requestDelete('line', id, name)}
				onRequestExportMd={(storyId, actLineId) => (exportMdTarget = { storyId, actLineId })}
				onNewStory={handleNewStory}
			/>
			{#if !sidebarCollapsed}
				<div
					class="absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize hover:bg-primary-500/30"
					role="separator"
					aria-orientation="vertical"
					onpointerdown={handleSidebarResizeStart}
				></div>
			{/if}
		</aside>

		<!-- Mobile Sidebar Drawer -->
		{#if sidebarOpen}
			<div class="fixed inset-0 z-60 flex md:hidden pt-safe pb-safe" role="dialog" aria-modal="true">
				<aside class="w-[80vw] max-w-[320px] bg-surface-50-950 border-r border-surface-200-800 flex flex-col overflow-y-auto">
					<SidebarNav
						variant="mobile"
						onSelectStory={handleSelectStory}
						onSelectAct={handleSelectAct}
						onSelectActLine={handleSelectActLine}
						onRequestDeleteStory={(id, name) => requestDelete('story', id, name)}
						onRequestDeleteAct={(id, name) => requestDelete('act', id, name)}
						onRequestDeleteActLine={(id, name) => requestDelete('line', id, name)}
						onRequestExportMd={(storyId, actLineId) => (exportMdTarget = { storyId, actLineId })}
						onNewStory={handleNewStory}
					/>
				</aside>
				<div
					class="flex-1 bg-black/50"
					onclick={() => (sidebarOpen = false)}
					role="button"
					tabindex="-1"
					aria-label="Close sidebar"
					onkeydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') sidebarOpen = false;
					}}
				></div>
			</div>
		{/if}

		<!-- Main content -->
		<main class="flex-1 flex flex-col min-w-0 pb-[calc(52px_+_env(safe-area-inset-bottom))] md:pb-0">
			<!-- Mobile header bar (tab bar replaces hamburger; just show story name) -->
			<div class="relative md:hidden flex items-center justify-center p-3 border-b border-surface-200-800 shrink-0">
				<button
					class="text-sm font-medium text-surface-700-300 truncate cursor-pointer {showMobileAskReopen ? 'px-14' : ''}"
					onclick={() => (sidebarOpen = true)}
					type="button"
				>
					{getActiveStoryName() ?? t('sidebar.chat')}
				</button>
				{#if showMobileAskReopen}
					<button
						type="button"
						class="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 rounded-full px-2.5 min-h-11 text-xs font-medium text-primary-600-400 hover:bg-surface-200-800 transition-colors cursor-pointer"
						aria-label={`${t('chat.ask.recentButton')} (${askSessionCount})`}
						onclick={() => openRecentAskDialog()}
					>
						<Icon name="message-circle-question" class="size-4" />
						<span class="tabular-nums">{askSessionCount}</span>
					</button>
				{/if}
			</div>

			{@render children()}
			<BottomTabBar onOpenSidebar={() => (sidebarOpen = true)} />
		</main>
	{/if}
</div>

<!-- Delete Confirmation Modal -->
<Modal
	open={confirmDelete !== null}
	title={confirmDelete ? t('sidebar.deleteConfirmTitle', { type: confirmDelete.type }) : ''}
	onclose={cancelDelete}
>
	{#snippet body()}
		<p class="text-sm text-surface-600-400">
			{#if confirmDelete?.type === 'story'}
				{t('sidebar.deleteStoryConfirm', { name: confirmDelete.name })}
			{:else if confirmDelete?.type === 'act'}
				{t('sidebar.deleteActConfirm', { name: confirmDelete.name })}
			{:else if confirmDelete?.type === 'line'}
				{t('sidebar.deleteLineConfirm', { name: confirmDelete.name })}
			{:else}
				{t('sidebar.deleteGenericConfirm', { name: confirmDelete?.name ?? '' })}
			{/if}
		</p>
		{#if confirmDelete?.type === 'story' && isCloudSyncConfigured()}
			<label class="flex items-center gap-2 mt-3 {isCloudSyncAuthDisabled() ? 'opacity-50 cursor-not-allowed' : ''}">
				<input type="checkbox" class="checkbox" bind:checked={removeFromCloud} disabled={isCloudSyncAuthDisabled()} />
				<span class="text-sm text-surface-600-400">{t('sidebar.deleteAlsoFromCloud')}</span>
			</label>
			{#if isCloudSyncAuthDisabled()}
				<p class="text-xs text-warning-500 mt-1">{t('cloudSync.authDisabledTooltip')}</p>
			{/if}
		{/if}
	{/snippet}
	{#snippet footer()}
		{#if confirmDelete?.type === 'story' || confirmDelete?.type === 'act' || confirmDelete?.type === 'line'}
			<div class="flex flex-col gap-2">
				<button
					class="w-full px-4 py-2 rounded-lg bg-error-500 hover:bg-error-600 text-white text-sm font-medium transition-colors"
					type="button"
					onclick={() => confirmDeleteAction(false)}
				>
					{t('sidebar.deleteKeepFolder')}
				</button>
				<button
					class="w-full px-4 py-2 rounded-lg bg-error-700 hover:bg-error-800 text-white text-sm font-medium transition-colors"
					type="button"
					onclick={() => confirmDeleteAction(true)}
				>
					{t('sidebar.deleteWithFolder')}
				</button>
				<button
					class="w-full px-4 py-2 rounded-lg bg-surface-200-800 hover:bg-surface-300-700 text-surface-700-300 text-sm transition-colors"
					type="button"
					onclick={cancelDelete}
				>
					{t('sidebar.cancel')}
				</button>
			</div>
		{:else}
			<div class="flex gap-2">
				<button
					class="flex-1 px-4 py-2 rounded-lg bg-surface-200-800 hover:bg-surface-300-700 text-surface-700-300 text-sm transition-colors"
					type="button"
					onclick={cancelDelete}
				>
					{t('sidebar.cancel')}
				</button>
				<button
					class="flex-1 px-4 py-2 rounded-lg bg-error-500 hover:bg-error-600 text-white text-sm font-medium transition-colors"
					type="button"
					onclick={() => confirmDeleteAction()}
				>
					{t('sidebar.deleteLabel')}
				</button>
			</div>
		{/if}
	{/snippet}
</Modal>

<!-- New Story Modal -->
<Modal bind:open={showNewStoryModal} title={t('sidebar.createNewStory')} width="md">
	{#snippet body()}
		<div class="flex flex-col gap-3">
			<button
				class="w-full text-left p-4 rounded-lg border border-surface-200-800 hover:bg-surface-200-800 transition-colors duration-150"
				type="button"
				onclick={handleStartWorldBuilder}
			>
				<div class="font-medium text-surface-900-100 mb-1">{t('sidebar.worldBuilder')}</div>
				<div class="text-sm text-surface-600-400">{t('sidebar.worldBuilderDescription')}</div>
			</button>
			<button
				class="w-full text-left p-4 rounded-lg border border-surface-200-800 hover:bg-surface-200-800 transition-colors duration-150"
				type="button"
				onclick={handleStartImportWorld}
			>
				<div class="font-medium text-surface-900-100 mb-1">{t('sidebar.importWorld')}</div>
				<div class="text-sm text-surface-600-400">{t('sidebar.importWorldDescription')}</div>
			</button>
		</div>
	{/snippet}
	{#snippet footer()}
		<button
			class="w-full px-4 py-2 rounded-lg bg-surface-200-800 hover:bg-surface-300-700 text-surface-700-300 text-sm transition-colors"
			type="button"
			onclick={cancelNewStory}
		>
			{t('sidebar.cancel')}
		</button>
	{/snippet}
</Modal>

<!-- Act Plot Generation Overlay -->
{#if getActPlotGenerationPhase() !== null}
	<div
		class="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm"
		role="alert"
		aria-live="polite"
		aria-busy="true"
	>
		<div class="bg-surface-100-900 border border-surface-200-800 rounded-xl shadow-2xl p-8 text-center">
			<Spinner size="xl" />
			<p class="mt-4 text-surface-950-50">
				{#if getActPlotGenerationPhase() === 'writing'}
					{t('sidebar.actPlotWriting')}
				{:else if getActPlotGenerationPhase() === 'reviewing'}
					{t('sidebar.actPlotReviewing')}
				{:else if getActPlotGenerationPhase() === 'editing'}
					{t('sidebar.actPlotEditing')}
				{:else if getActPlotGenerationPhase() === 'summarizing'}
					{t('sidebar.actPlotSummarizing')}
				{:else}
					{t('sidebar.actPlotGenerating')}
				{/if}
			</p>
		</div>
	</div>
{/if}

<!-- Cloud Sync Overlay -->
<CloudSyncOverlay />

<!-- Settings Dialog -->
<SettingsDialog />

<!-- Story Settings Dialog -->
<StorySettingsDialog />

<!-- Phase Dialog -->
<PhaseDialog />

<!-- Context Dialog (narrow screens) -->
<ContextDialog />

<!-- World Builder Context Dialog -->
<WorldBuilderContextDialog />

<!-- Ask About This Dialog -->
<AskDialog />

<!-- Export Markdown Dialog -->
<ExportMdDialog target={exportMdTarget} onClose={() => (exportMdTarget = null)} />

<!-- App-wide Toast container -->
<Toast.Group {toaster}>
	{#snippet children(toast)}
		<Toast {toast} class="bg-surface-50-950 border border-surface-200-800 rounded-xl shadow-xl">
			<Toast.Message class="p-3 pr-2">
				<Toast.Title class="text-sm font-medium text-surface-950-50">{toast.title}</Toast.Title>
			</Toast.Message>
			<Toast.CloseTrigger class="text-sm px-2 opacity-70 hover:opacity-100 text-surface-950-50">×</Toast.CloseTrigger>
		</Toast>
	{/snippet}
</Toast.Group>
