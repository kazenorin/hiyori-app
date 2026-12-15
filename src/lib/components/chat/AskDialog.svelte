<script lang="ts">
	import { Dialog } from '@skeletonlabs/skeleton-svelte';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import { findDisplayedMessage } from '#lib/ai/chat.svelte.ts';
	import { getActiveActLineId, getActiveStory } from '#lib/stores/stories.svelte.ts';
	import { scrollToBottom } from '#lib/utils/scroll.ts';
	import { abortAskStream, sendAskQuestion } from '#lib/features/ask-about-this/ask-thread.svelte.ts';
	import {
		closeAskDialog,
		getAskDialogExcerpt,
		getAskDialogMessageId,
		getAskDialogOpen,
		getAskError,
		getAskStreamContent,
		getAskStreaming,
		getAskThread,
		removeAskExcerpt,
	} from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';

	// closeAskDialog() intentionally leaves the thread, message id and excerpt intact; every
	// render path must gate on the open flag plus this resolution guard, since openAskDialog
	// resets them for the next session.
	const message = $derived.by(() => {
		const id = getAskDialogMessageId();
		return id ? findDisplayedMessage(id) : undefined;
	});
	const thread = $derived(getAskThread());
	const excerpt = $derived(getAskDialogExcerpt());
	const streaming = $derived(getAskStreaming());
	const streamContent = $derived(getAskStreamContent());
	const error = $derived(getAskError());
	const lastUserContent = $derived.by(() => {
		const entries = getAskThread();
		for (let i = entries.length - 1; i >= 0; i--) {
			if (entries[i].role === 'user') return entries[i].content;
		}
		return null;
	});

	let input = $state('');
	let threadPane = $state<HTMLDivElement>();

	// Abort before close (design R6): the in-flight run must be torn down against its own
	// controller before the store resets, so no answer can commit into the next session.
	// The composer draft is deliberately retained across closes, including across excerpts.
	function closeDialog(): void {
		abortAskStream();
		closeAskDialog();
	}

	function handleOpenChange(details: { open: boolean }): void {
		if (!details.open) closeDialog();
	}

	// Close on act-line or story switch: the bound message id may not exist in the new line.
	// Previous values update every run (the WorldBuilderContextDialog pattern): this effect also
	// depends on the stories array, so unrelated store writes re-run it, and a frozen baseline
	// would close the dialog on every such run.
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
		if (currentActLineId !== prevActLineId || storyId !== prevStoryId) closeDialog();
		prevActLineId = currentActLineId;
		prevStoryId = storyId;
	});

	// A message leaving the displayed list closes the controlled view without onOpenChange (CONTROLLED.CLOSE), leaking the open flag.
	// The open check must come first: closeAskDialog() increments `generation`, and a read-modify-write
	// inside an effect makes that effect depend on the value it just wrote (Svelte re-schedules the
	// writer), looping forever. Leaving early when closed also keeps the retained message id inert, so
	// background `messages` ticks cannot re-fire the close.
	$effect(() => {
		if (!getAskDialogOpen()) return;
		const id = getAskDialogMessageId();
		if (id && !findDisplayedMessage(id)) closeDialog();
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
			class="bg-surface-50-950 border border-surface-200-800 rounded-xl shadow-2xl w-[95vw] max-w-2xl h-[85dvh] md:h-[80dvh] flex flex-col overflow-hidden outline-none"
		>
			{#if message}
				<header class="flex items-start justify-between gap-4 p-4 border-b border-surface-200-800 shrink-0">
					<div>
						<Dialog.Title class="h4 font-display">{t('chat.ask.title')}</Dialog.Title>
						<Dialog.Description class="text-sm text-surface-500 mt-1">
							{#if excerpt}
								{t('chat.ask.quotedFrom')} · {t('chat.sceneLabel', { sceneNumber: message.sceneNumber })}
							{:else}
								{t('chat.sceneLabel', { sceneNumber: message.sceneNumber })}
							{/if}
						</Dialog.Description>
					</div>
					<button class="btn btn-sm preset-tonal shrink-0" type="button" aria-label={t('chat.ask.close')} onclick={closeDialog}>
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
						class="input flex-1"
						type="text"
						placeholder={t('chat.ask.placeholder')}
						aria-label={t('chat.ask.placeholder')}
						bind:value={input}
						onkeydown={handleKeydown}
					/>
					{#if input}
						<button
							class="btn btn-sm preset-tonal shrink-0"
							type="button"
							aria-label={t('chat.ask.clearInput')}
							onclick={() => (input = '')}
						>
							<Icon name="x" class="size-4" />
						</button>
					{/if}
					<button
						class="btn preset-filled-primary-500 shrink-0"
						type="button"
						disabled={streaming || !input.trim()}
						aria-label={t('chat.send')}
						onclick={handleSend}
					>
						<Icon name="send" class="size-4" />
					</button>
				</div>

				<p class="text-xs text-surface-400-500 text-center pb-2 shrink-0">{t('chat.ask.disclaimer')}</p>
			{/if}
		</Dialog.Content>
	</Dialog.Positioner>
</Dialog>
