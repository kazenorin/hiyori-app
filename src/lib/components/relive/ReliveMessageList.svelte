<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import MetadataPanel from '#lib/components/MetadataPanel.svelte';
	import ReadAloudButton from '#lib/components/chat/ReadAloudButton.svelte';
	import ReasoningAccordion from '#lib/components/chat/ReasoningAccordion.svelte';
	import Spinner from '#lib/components/ui/Spinner.svelte';
	import { isNearBottom, scrollToBottom } from '#lib/utils/scroll.ts';
	import type { ReliveSessionStatus, ReliveTurn } from '#lib/db/relive-sessions.ts';
	import { buildReliveTurnTTSPassage } from '#lib/features/relive/relive-tts.ts';

	interface Props {
		turns: ReliveTurn[];
		isStreaming: boolean;
		streamingText: string;
		streamingReasoning: string;
		status: ReliveSessionStatus;
		error: string | null;
		characterNames?: string[];
		canManageLastTurn: boolean;
		onRegenerateLastTurn: () => void;
		onDeleteLastTurn: () => void;
		onRetry: () => void;
		onReturnToRelive?: () => void;
		onCompileFinished?: () => void;
		ttsVisible?: boolean;
		ttsHasVoice?: boolean;
		playingTurnId?: string | null;
		onReadTurn?: (turn: ReliveTurn) => void;
		onStopReading?: () => void;
	}

	let {
		turns,
		isStreaming,
		streamingText,
		streamingReasoning,
		status,
		error,
		characterNames = [],
		canManageLastTurn,
		onRegenerateLastTurn,
		onDeleteLastTurn,
		onRetry,
		onReturnToRelive,
		onCompileFinished,
		ttsVisible = false,
		ttsHasVoice = false,
		playingTurnId = null,
		onReadTurn,
		onStopReading,
	}: Props = $props();

	let feedEl = $state<HTMLDivElement | null>(null);
	let isPinned = $state(true);

	$effect(() => {
		void turns.length;
		void turns.at(-1)?.text;
		void streamingText;
		void streamingReasoning;
		if (!feedEl || !isPinned) return;
		scrollToBottom(feedEl);
	});

	function handleScroll() {
		if (!feedEl) return;
		isPinned = isNearBottom(feedEl);
	}

	const readableTurnsById = $derived.by(() => {
		const map: Record<string, boolean> = {};
		if (!ttsVisible) return map;
		for (const turn of turns) {
			if (buildReliveTurnTTSPassage(turn)) {
				map[turn.id] = true;
			}
		}
		return map;
	});

	function isLastTurnActions(index: number): boolean {
		return index === turns.length - 1 && canManageLastTurn && !isStreaming;
	}

	function isPlayingTurn(turn: ReliveTurn): boolean {
		return playingTurnId === turn.id;
	}

	function showTurnRead(turn: ReliveTurn): boolean {
		return Boolean(readableTurnsById[turn.id]) && (!isStreaming || (isPlayingTurn(turn) && Boolean(onStopReading)));
	}
</script>

<div bind:this={feedEl} class="flex-1 overflow-y-auto p-3 md:p-4 lg:p-6 min-w-0" onscroll={handleScroll}>
	<div class="px-2 md:px-4 lg:px-8 space-y-3 md:space-y-4">
		{#if turns.length === 0 && !isStreaming && !error}
			<div class="flex flex-col items-center justify-center py-24 text-center gap-4">
				<div class="flex items-center justify-center size-12 rounded-full bg-primary-500/10 text-primary-600-400">
					<Icon name="history" class="size-6" aria-hidden="true" />
				</div>
				<div>
					<h2 class="h2 font-display text-surface-700-300 mb-2">{t('chat.relive.empty.title')}</h2>
					<p class="text-surface-400-500 max-w-md mx-auto">{t('chat.relive.empty.description')}</p>
				</div>
				<button type="button" class="btn preset-filled-primary-500 min-h-11 gap-1.5" onclick={onRetry}>
					<Icon name="regenerate" class="size-4" aria-hidden="true" />
					{t('chat.relive.turnActions.retry')}
				</button>
			</div>
		{/if}

		{#each turns as turn, index (turn.id)}
			{#if turn.role === 'player'}
				<div class="flex justify-end">
					<div class="max-w-[90%] md:max-w-[80%] min-w-0 rounded-(--radius-container) bg-primary-100-900 p-3 md:p-5">
						<div class="leading-relaxed text-primary-900-100 min-w-0">
							<MarkdownContent content={turn.text} />
						</div>
						{#if index === turns.length - 1 && canManageLastTurn && !isStreaming}
							<div class="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-primary-200-800">
								<button
									type="button"
									class="flex items-center gap-1 text-xs text-primary-400-500 hover:text-primary-700-300 transition-colors py-1 px-1.5"
									title={t('chat.relive.turnActions.regenerate')}
									onclick={onRegenerateLastTurn}
								>
									<Icon name="regenerate" class="w-3.5 h-3.5" />
									{t('chat.relive.turnActions.regenerate')}
								</button>
								<button
									type="button"
									class="flex items-center gap-1 text-xs text-error-500 hover:text-error-700-300 transition-colors py-1 px-1.5"
									title={t('chat.relive.turnActions.delete')}
									onclick={onDeleteLastTurn}
								>
									<Icon name="trash" class="w-3.5 h-3.5" />
									{t('chat.relive.turnActions.delete')}
								</button>
							</div>
						{/if}
					</div>
				</div>
			{:else}
				<div class="rounded-(--radius-container) bg-surface-50-950 p-3 md:p-5 shadow-message border border-surface-200-800">
					{#if turn.reasoning}
						<ReasoningAccordion label={t('chat.reasoning')} value={`reasoning-${turn.id}`}>
							{turn.reasoning}
						</ReasoningAccordion>
					{/if}
					<div class="leading-relaxed text-surface-800-200">
						<MarkdownContent content={turn.text} {characterNames} />
					</div>
					{#if turn.endingOutcome}
						<div class="mt-3">
							{#if turn.endingOutcome === 'original_ending'}
								<span class="inline-flex items-center gap-1.5 badge preset-tonal-success text-xs">
									<Icon name="check-circle" class="size-3.5" aria-hidden="true" />
									{t('chat.relive.status.originalEnding')}
								</span>
							{:else}
								<span class="inline-flex items-center gap-1.5 badge preset-tonal-warning text-xs">
									<Icon name="fork" class="size-3.5" aria-hidden="true" />
									{t('chat.relive.status.diverged')}
								</span>
							{/if}
						</div>
					{/if}
					{#if turn.metadata}
						<MetadataPanel metadata={turn.metadata} />
					{/if}
					{#if isLastTurnActions(index) || showTurnRead(turn)}
						<div class="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-surface-200-800">
							{#if isLastTurnActions(index) && turn.endingOutcome && onCompileFinished && status === 'active'}
								<button type="button" class="btn btn-sm preset-filled-primary-500 gap-1.5" onclick={onCompileFinished}>
									<Icon name="sparkles" class="size-3.5" aria-hidden="true" />
									{t('chat.relive.header.compileScene')}
								</button>
							{/if}
							{#if showTurnRead(turn)}
								<ReadAloudButton
									class="py-1 px-1.5"
									isPlaying={isPlayingTurn(turn) && Boolean(onStopReading)}
									hasVoice={ttsHasVoice && Boolean(onReadTurn)}
									onRead={() => onReadTurn?.(turn)}
									onStop={() => onStopReading?.()}
								/>
							{/if}
							{#if isLastTurnActions(index)}
								<button
									type="button"
									class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-surface-700-300 transition-colors py-1 px-1.5"
									title={t('chat.relive.turnActions.regenerate')}
									onclick={onRegenerateLastTurn}
								>
									<Icon name="regenerate" class="w-3.5 h-3.5" />
									{t('chat.relive.turnActions.regenerate')}
								</button>
								<button
									type="button"
									class="flex items-center gap-1 text-xs text-surface-400-500 hover:text-error-500 transition-colors py-1 px-1.5"
									title={t('chat.relive.turnActions.delete')}
									onclick={onDeleteLastTurn}
								>
									<Icon name="trash" class="w-3.5 h-3.5" />
									{t('chat.relive.turnActions.delete')}
								</button>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
		{/each}

		{#if status === 'compiling' && isStreaming}
			<div class="rounded-(--radius-container) bg-surface-50-950 p-3 md:p-5 shadow-message border border-surface-200-800 space-y-3">
				<div class="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-surface-500" role="status" aria-live="polite">
					<Icon name="loader-circle" class="size-4 animate-spin text-primary-500" aria-hidden="true" />
					<span>{t('chat.relive.status.compilingCohesive')}</span>
				</div>
				{#if streamingReasoning}
					<ReasoningAccordion label={t('chat.reasoning')} value="compiling-reasoning">
						{streamingReasoning}
					</ReasoningAccordion>
				{/if}
				{#if streamingText}
					<div class="leading-relaxed text-surface-800-200">
						<MarkdownContent content={streamingText} {characterNames} />
						<span data-streaming-cursor class="inline-block w-2 h-5 bg-primary-500 animate-pulse rounded-sm mt-2"></span>
					</div>
				{:else}
					<div class="flex items-center gap-2 text-sm text-surface-500">
						<Spinner size="xs" />
						<span>{t('chat.relive.status.compiling')}</span>
					</div>
				{/if}
			</div>
		{:else if isStreaming && status === 'active'}
			<div class="rounded-(--radius-container) bg-surface-50-950 p-3 md:p-5 shadow-message border border-surface-200-800">
				{#if streamingReasoning}
					<ReasoningAccordion label={t('chat.reasoning')} value="streaming-reasoning">
						{streamingReasoning}
					</ReasoningAccordion>
				{/if}
				{#if streamingText}
					<div class="leading-relaxed text-surface-800-200">
						<MarkdownContent content={streamingText} {characterNames} />
						<span data-streaming-cursor class="inline-block w-2 h-5 bg-primary-500 animate-pulse rounded-sm mt-2"></span>
					</div>
				{:else}
					<div class="flex items-center gap-2 text-sm text-surface-500 py-1" role="status" aria-live="polite">
						<Spinner size="xs" />
						<span>{t('chat.relive.status.responding')}</span>
						<span data-streaming-cursor class="inline-block w-2 h-4 bg-primary-500 animate-pulse rounded-sm"></span>
					</div>
				{/if}
			</div>
		{/if}

		{#if error}
			<div class="rounded-(--radius-container) bg-error-100-900 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
				<div class="flex items-start gap-2 flex-1 min-w-0">
					<Icon name="triangle-alert" class="size-5 shrink-0 text-error-500 mt-0.5" aria-hidden="true" />
					<p class="text-sm text-error-700-300 break-words">{error}</p>
				</div>
				<div class="flex flex-col sm:flex-row gap-2 shrink-0">
					{#if status === 'compiling' && !isStreaming && onReturnToRelive}
						<button type="button" class="btn btn-sm preset-tonal gap-1.5 min-h-11 sm:min-h-0" onclick={onReturnToRelive}>
							<Icon name="history" class="size-3.5" aria-hidden="true" />
							{t('chat.relive.preview.continueReliving')}
						</button>
					{/if}
					<button type="button" class="btn btn-sm preset-tonal gap-1.5 min-h-11 sm:min-h-0" onclick={onRetry}>
						<Icon name="regenerate" class="size-3.5" aria-hidden="true" />
						{t('chat.relive.turnActions.retry')}
					</button>
				</div>
			</div>
		{/if}
	</div>
</div>
