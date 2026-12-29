<script lang="ts">
	import { tick } from 'svelte';
	import { Dialog } from '@skeletonlabs/skeleton-svelte';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import AskSessionList from '#lib/components/chat/AskSessionList.svelte';
	import { findDisplayedMessage, getMessages } from '#lib/ai/chat.svelte.ts';
	import { getActiveActLineId, getActiveStory } from '#lib/stores/stories.svelte.ts';
	import { scrollToBottom } from '#lib/utils/scroll.ts';
	import { abortAskStream, sendAskQuestion } from '#lib/features/ask-about-this/ask-thread.svelte.ts';
	import {
		activateAskDraft,
		activateAskSession,
		clearAskSessions,
		closeAskDialog,
		deleteAskSession,
		getAskActiveSessionId,
		getAskDialogExcerpt,
		getAskDialogMessageId,
		getAskDialogOpen,
		getAskDialogSceneNumber,
		getAskError,
		getAskPendingDraft,
		getAskSessions,
		getAskStreamContent,
		getAskStreaming,
		getAskThread,
		pruneAskSessions,
		removeAskExcerpt,
		startNewAskDraft,
	} from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';

	function resolveSceneNumber(messageId: string, stored: number | null): number | null {
		if (!messageId) return stored;
		const found = findDisplayedMessage(messageId);
		return found && found.sceneNumber != null ? found.sceneNumber : stored;
	}

	const message = $derived.by(() => {
		const id = getAskDialogMessageId();
		return id ? findDisplayedMessage(id) : undefined;
	});
	const thread = $derived(getAskThread());
	const excerpt = $derived(getAskDialogExcerpt());
	const streaming = $derived(getAskStreaming());
	const streamContent = $derived(getAskStreamContent());
	const error = $derived(getAskError());
	const sessions = $derived(getAskSessions());
	const pendingDraft = $derived(getAskPendingDraft());
	const activeSessionId = $derived(getAskActiveSessionId());
	const hasHistory = $derived(sessions.length > 0);
	const activeSceneNumber = $derived(resolveSceneNumber(getAskDialogMessageId() ?? '', getAskDialogSceneNumber()));
	const activeSceneTitle = $derived(message?.variables?.sceneTitle ?? '');
	const lastUserContent = $derived.by(() => {
		const entries = getAskThread();
		for (let i = entries.length - 1; i >= 0; i--) {
			if (entries[i].role === 'user') return entries[i].content;
		}
		return null;
	});
	const onExcerptFreeDraft = $derived(
		activeSessionId === null && pendingDraft !== null && pendingDraft.excerpt === '' && message !== undefined
	);
	const canStartNewChat = $derived(message !== undefined && !onExcerptFreeDraft);

	let input = $state('');
	let threadPane = $state<HTMLDivElement>();
	let mobileHistoryButton = $state<HTMLButtonElement>();
	let mobileBackButton = $state<HTMLButtonElement>();
	let questionInput = $state<HTMLInputElement>();
	let mobileView = $state<'chat' | 'list'>('chat');

	function openMobileList(): void {
		mobileView = 'list';
		void tick().then(() => mobileBackButton?.focus());
	}

	function closeMobileList(focusTarget: 'history' | 'input' = 'history'): void {
		if (mobileView !== 'list') return;
		mobileView = 'chat';
		void tick().then(() => {
			const target = focusTarget === 'input' ? questionInput : (mobileHistoryButton ?? questionInput);
			target?.focus();
		});
	}

	function closeDialog(): void {
		abortAskStream();
		closeAskDialog();
	}

	function handleOpenChange(details: { open: boolean }): void {
		if (!details.open) closeDialog();
	}

	function selectSession(sessionId: string): void {
		if (getAskActiveSessionId() !== sessionId) {
			abortAskStream();
			activateAskSession(sessionId);
		}
		closeMobileList('input');
	}

	function selectDraft(): void {
		if (getAskPendingDraft() === null) return;
		if (getAskActiveSessionId() !== null) {
			abortAskStream();
			activateAskDraft();
		}
		closeMobileList('input');
	}

	function handleDeleteSession(sessionId: string): void {
		if (getAskActiveSessionId() === sessionId) abortAskStream();
		deleteAskSession(sessionId);
	}

	function handleNewChat(): void {
		if (!message || !canStartNewChat) return;
		abortAskStream();
		startNewAskDraft(message.id, message.sceneNumber);
		closeMobileList('input');
	}

	$effect(() => {
		if (!getAskDialogOpen() || getAskSessions().length === 0) mobileView = 'chat';
	});

	// Clear sessions when the act line or story changes: session message ids are scoped to the active line.
	// Previous values update every run so unrelated store writes do not reset the baseline.
	let prevActLineId: string | null | undefined;
	let prevStoryId: string | null | undefined;
	$effect(() => {
		const currentActLineId = getActiveActLineId();
		const storyId = getActiveStory()?.id ?? null;
		if (prevActLineId === undefined) {
			prevActLineId = currentActLineId;
			prevStoryId = storyId;
			return;
		}
		if (currentActLineId !== prevActLineId || storyId !== prevStoryId) {
			abortAskStream();
			clearAskSessions();
		}
		prevActLineId = currentActLineId;
		prevStoryId = storyId;
	});

	$effect(() => {
		const currentSessions = getAskSessions();
		const draft = getAskPendingDraft();
		if (currentSessions.length === 0 && draft === null) return;
		const messages = getMessages();
		const validIds = new Set(messages.map((m) => m.id));
		const activeMessageId = getAskDialogMessageId();
		if (activeMessageId && !validIds.has(activeMessageId)) abortAskStream();
		pruneAskSessions(validIds);
	});

	$effect(() => {
		// The void reads are this effect's dependencies: rerun on new entries and streamed deltas.
		void thread.length;
		void streamContent;
		if (threadPane) scrollToBottom(threadPane);
	});

	function handleSend(): void {
		const question = input.trim();
		if (!message || streaming || !question) return;
		void sendAskQuestion({ message, excerpt: getAskDialogExcerpt(), question });
		input = '';
	}

	function handleRetry(): void {
		if (!message || !lastUserContent) return;
		void sendAskQuestion({ message, excerpt: getAskDialogExcerpt(), question: lastUserContent, resend: true });
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (event.isComposing) return;
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			handleSend();
		}
	}
</script>

<Dialog open={getAskDialogOpen() && message !== undefined} onOpenChange={handleOpenChange}>
	<Dialog.Backdrop class="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
	<Dialog.Positioner class="fixed inset-0 z-50 flex items-center justify-center p-2 md:p-4">
		<Dialog.Content
			class="bg-surface-50-950 border border-surface-200-800 rounded-xl shadow-2xl w-[95vw] {hasHistory
				? 'max-w-4xl'
				: 'max-w-2xl'} h-[90dvh] md:h-[85dvh] flex flex-col overflow-hidden outline-none"
		>
			{#if message}
				<div class="{mobileView === 'list' ? 'hidden md:flex' : 'flex'} flex-1 min-h-0">
					{#if hasHistory}
						<aside class="hidden md:flex flex-col w-64 shrink-0 border-r border-surface-200-800 bg-surface-100-900/40 min-h-0">
							<div class="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-surface-200-800 shrink-0">
								<div class="flex items-center gap-1.5 min-w-0 text-sm font-medium text-surface-700-300">
									<Icon name="history" class="size-3.5 shrink-0" />
									<span class="truncate">{t('chat.ask.recentChats')}</span>
									<span class="text-surface-400-500 tabular-nums">({sessions.length})</span>
								</div>
								<button
									type="button"
									class="inline-flex items-center justify-center size-8 shrink-0 rounded-(--radius-base) text-surface-500 hover:bg-surface-200-800 hover:text-primary-600-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
									aria-label={t('chat.ask.newChat')}
									title={t('chat.ask.newChat')}
									disabled={!canStartNewChat}
									onclick={handleNewChat}
								>
									<Icon name="plus" class="size-4" />
								</button>
							</div>
							<AskSessionList
								variant="sidebar"
								{sessions}
								{pendingDraft}
								{activeSessionId}
								{resolveSceneNumber}
								onSelectSession={selectSession}
								onSelectDraft={selectDraft}
								onDeleteSession={handleDeleteSession}
							/>
						</aside>
					{/if}

					<div class="flex-1 flex flex-col min-w-0 min-h-0">
						<header class="flex items-start justify-between gap-3 p-4 border-b border-surface-200-800 shrink-0">
							{#if hasHistory}
								<button
									bind:this={mobileHistoryButton}
									type="button"
									class="md:hidden inline-flex items-center gap-1.5 btn btn-sm preset-tonal shrink-0 min-h-11 px-2.5"
									aria-label={`${t('chat.ask.recentChats')} (${sessions.length})`}
									onclick={openMobileList}
								>
									<Icon name="history" class="size-4" />
									<span class="tabular-nums">{sessions.length}</span>
								</button>
							{/if}
							<div class="min-w-0 flex-1">
								<Dialog.Title class="h4 font-display">{t('chat.ask.title')}</Dialog.Title>
								<Dialog.Description class="text-sm text-surface-500 mt-1 flex flex-wrap items-center gap-1.5">
									{#if activeSceneNumber !== null}
										<span
											class="inline-flex items-center rounded-full bg-primary-500/15 text-primary-700-300 px-2 py-0.5 text-xs font-semibold"
										>
											{t('chat.sceneLabel', { sceneNumber: activeSceneNumber })}
										</span>
									{/if}
									{#if activeSceneTitle}
										<span class="text-surface-600-400 font-medium truncate">{activeSceneTitle}</span>
									{/if}
									{#if excerpt}
										<span>{t('chat.ask.quotedFrom')}</span>
									{/if}
								</Dialog.Description>
							</div>
							<button
								class="btn btn-sm preset-tonal shrink-0 min-h-11 min-w-11 md:min-h-0 md:min-w-0"
								type="button"
								aria-label={t('chat.ask.close')}
								onclick={closeDialog}
							>
								{t('chat.ask.close')}
							</button>
						</header>

						{#if excerpt}
							<div class="shrink-0 flex items-center gap-2 px-4 py-2">
								<div
									class="flex-1 min-w-0 border-l-4 border-primary-500 bg-primary-500/10 rounded-r-(--radius-base) px-3 py-2 font-display italic text-sm text-surface-700-300 max-h-24 overflow-y-auto"
								>
									“{excerpt}”
								</div>
								<button
									class="btn btn-sm preset-tonal shrink-0"
									type="button"
									aria-label={t('chat.ask.removeExcerpt')}
									onclick={removeAskExcerpt}
								>
									<Icon name="x" class="size-4" />
								</button>
							</div>
						{/if}

						<div bind:this={threadPane} class="flex-1 overflow-y-auto p-4 space-y-3">
							{#each thread as entry, i (i)}
								{#if entry.role === 'user'}
									<div class="flex justify-end">
										<div class="max-w-[85%] rounded-(--radius-container) bg-primary-100-900 p-3 text-primary-900-100">
											{entry.content}
										</div>
									</div>
								{:else}
									<div class="leading-relaxed text-surface-800-200">
										<MarkdownContent content={entry.content} />
									</div>
								{/if}
							{/each}

							{#if streaming}
								<div class="leading-relaxed text-surface-800-200">
									<MarkdownContent content={streamContent} />
									<span data-streaming-cursor class="inline-block w-2 h-5 bg-primary-500 animate-pulse rounded-sm"></span>
								</div>
							{/if}

							{#if thread.length === 0 && !streaming}
								<p class="text-center text-sm text-surface-400-500 py-8">
									{excerpt ? t('chat.ask.empty') : t('chat.ask.emptyScene')}
								</p>
							{/if}
						</div>

						{#if error}
							<div class="flex items-center justify-between gap-3 px-4 py-2 shrink-0">
								<span class="text-error-500 text-sm">{error}</span>
								<button class="btn btn-sm preset-tonal" type="button" disabled={!lastUserContent} onclick={handleRetry}>
									{t('chat.ask.retry')}
								</button>
							</div>
						{/if}

						<div class="border-t border-surface-200-800 p-3 flex gap-2 shrink-0">
							<input
								bind:this={questionInput}
								class="input flex-1 min-h-11 md:min-h-0"
								type="text"
								placeholder={t('chat.ask.placeholder')}
								aria-label={t('chat.ask.placeholder')}
								bind:value={input}
								onkeydown={handleKeydown}
							/>
							{#if input}
								<button
									class="btn btn-sm preset-tonal shrink-0 min-h-11 min-w-11 md:min-h-0 md:min-w-0"
									type="button"
									aria-label={t('chat.ask.clearInput')}
									onclick={() => (input = '')}
								>
									<Icon name="x" class="size-4" />
								</button>
							{/if}
							<button
								class="btn preset-filled-primary-500 shrink-0 min-h-11 min-w-11 md:min-h-0 md:min-w-0"
								type="button"
								disabled={streaming || !input.trim()}
								aria-label={t('chat.send')}
								onclick={handleSend}
							>
								<Icon name="send" class="size-4" />
							</button>
						</div>

						<p class="text-xs text-surface-400-500 text-center pb-2 shrink-0">{t('chat.ask.disclaimer')}</p>
					</div>
				</div>

				{#if hasHistory && mobileView === 'list'}
					<div class="md:hidden flex flex-col flex-1 min-h-0">
						<div class="flex items-center justify-between gap-2 p-2 border-b border-surface-200-800 shrink-0">
							<button
								bind:this={mobileBackButton}
								type="button"
								class="btn btn-sm preset-tonal inline-flex items-center gap-1 shrink-0 min-h-11 px-2.5"
								onclick={() => closeMobileList('history')}
							>
								<Icon name="chevron-left" class="size-4" />
								{t('settings.back')}
							</button>
							<span class="flex-1 min-w-0 text-center text-sm font-medium text-surface-700-300 truncate">
								{t('chat.ask.recentChats')}
							</span>
							<button
								type="button"
								class="inline-flex items-center justify-center min-h-11 min-w-11 shrink-0 rounded-(--radius-base) text-surface-500 hover:bg-surface-200-800 hover:text-primary-600-400 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
								aria-label={t('chat.ask.newChat')}
								title={t('chat.ask.newChat')}
								disabled={!canStartNewChat}
								onclick={handleNewChat}
							>
								<Icon name="plus" class="size-4" />
							</button>
						</div>
						<AskSessionList
							variant="mobile"
							{sessions}
							{pendingDraft}
							{activeSessionId}
							{resolveSceneNumber}
							onSelectSession={selectSession}
							onSelectDraft={selectDraft}
							onDeleteSession={handleDeleteSession}
						/>
					</div>
				{/if}
			{/if}
		</Dialog.Content>
	</Dialog.Positioner>
</Dialog>
