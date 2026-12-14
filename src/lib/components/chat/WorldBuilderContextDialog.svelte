<script lang="ts">
	import { untrack } from 'svelte';
	import { Dialog } from '@skeletonlabs/skeleton-svelte';
	import { ArrowLeft, X } from '@lucide/svelte';
	import { t } from '#lib/i18n/index.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import ReasoningAccordion from '#lib/components/chat/ReasoningAccordion.svelte';
	import WorldBuilderRequirementsPanel from '#lib/components/chat/WorldBuilderRequirementsPanel.svelte';
	import {
		closeWorldBuilderDialog,
		getWorldBuilderDialogMessageId,
		getWorldBuilderDialogOpen,
		getWorldBuilderDialogSelection,
		setWorldBuilderDialogSelection,
	} from './world-builder-dialog-state.svelte.ts';
	import {
		getActPlotInterview,
		getCurrentActivity,
		getInterviewActLineId,
		getIsActive,
		getIsStreaming,
		getMessages,
	} from '#lib/features/world-builder/world-builder.svelte.ts';

	const message = $derived.by(() => {
		const id = getWorldBuilderDialogMessageId();
		return id ? getMessages().find((item) => item.id === id) : undefined;
	});
	const selection = $derived(getWorldBuilderDialogSelection());
	const streaming = $derived(getIsStreaming() && message?.status === 'streaming' && message === getMessages().at(-1));
	const activity = $derived(getCurrentActivity());
	const interview = $derived(getActPlotInterview());
	const title = $derived(interview ? t('chat.actPlotInterview') : t('chat.worldBuilder'));
	const cacheReadPct = $derived(
		message?.metadata?.cacheReadTokens && message.metadata.inputTokens > 0
			? Math.round((message.metadata.cacheReadTokens / message.metadata.inputTokens) * 100)
			: null
	);

	function handleOpenChange(details: { open: boolean }): void {
		if (!details.open) closeWorldBuilderDialog();
	}

	function formatTokens(n: number): string {
		if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
		if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k';
		return String(n);
	}

	function formatDuration(ms: number): string {
		return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms';
	}

	let contentEl = $state<HTMLDivElement | null>(null);
	let pinnedToBottom = false;

	function handleContentScroll(): void {
		if (!contentEl) return;
		pinnedToBottom = contentEl.scrollHeight - contentEl.scrollTop - contentEl.clientHeight < 48;
	}

	$effect(() => {
		if (selection === 'requirements') return;
		const el = contentEl;
		if (!el) return;
		const isLive = untrack(() => streaming);
		requestAnimationFrame(() => {
			pinnedToBottom = isLive;
			el.scrollTop = pinnedToBottom ? el.scrollHeight : 0;
		});
	});

	$effect(() => {
		if (selection === 'requirements') return;
		void message?.content;
		void message?.reasoning;
		requestAnimationFrame(() => {
			if (pinnedToBottom && contentEl) contentEl.scrollTop = contentEl.scrollHeight;
		});
	});

	let previousStreaming = false;
	$effect(() => {
		const isLive = streaming;
		const wasLive = previousStreaming;
		previousStreaming = isLive;
		if (selection === 'requirements' || isLive === wasLive) return;
		const el = contentEl;
		if (!el) return;
		requestAnimationFrame(() => {
			pinnedToBottom = isLive;
			el.scrollTop = isLive ? el.scrollHeight : 0;
		});
	});

	let previousActive: boolean | null = null;
	let previousInterview = false;
	let previousActLineId: string | null | undefined;
	$effect(() => {
		const active = getIsActive();
		const interview = getActPlotInterview();
		const actLineId = getInterviewActLineId();
		if (previousActive === null) {
			previousActive = active;
			previousInterview = interview;
			previousActLineId = actLineId;
			return;
		}
		if (!active || interview !== previousInterview || actLineId !== previousActLineId) closeWorldBuilderDialog();
		previousActive = active;
		previousInterview = interview;
		previousActLineId = actLineId;
	});

	$effect(() => {
		const id = getWorldBuilderDialogMessageId();
		if (id && !getMessages().some((item) => item.id === id)) closeWorldBuilderDialog();
	});
</script>

<Dialog open={getWorldBuilderDialogOpen() && message !== undefined} onOpenChange={handleOpenChange}>
	<Dialog.Backdrop class="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm" />
	<Dialog.Positioner class="fixed inset-0 z-50 flex items-center justify-center p-2 md:p-4">
		<Dialog.Content
			class="bg-surface-50-950 border border-surface-200-800 rounded-xl shadow-2xl w-[95vw] max-w-4xl h-[90dvh] md:h-[85dvh] flex flex-col overflow-hidden outline-none"
		>
			{#if message}
				<div class="md:hidden flex items-center gap-2 p-2 border-b border-surface-200-800 shrink-0">
					<button
						class="btn btn-sm preset-tonal shrink-0 min-h-11 px-2"
						type="button"
						aria-label={t('settings.back')}
						onclick={closeWorldBuilderDialog}
					>
						<ArrowLeft size={18} />
					</button>
					<div class="flex items-center gap-1 overflow-x-auto whitespace-nowrap">
						<button
							class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm shrink-0 transition-colors {selection === 'phase'
								? 'bg-primary-500 text-white'
								: 'text-surface-500 hover:bg-surface-200-800'}"
							type="button"
							aria-current={selection === 'phase' ? 'true' : undefined}
							onclick={() => setWorldBuilderDialogSelection('phase')}
						>
							<Icon name={interview ? 'compass' : 'sparkles'} class="size-4 shrink-0" aria-hidden="true" />
							{title}
						</button>
						<button
							class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm shrink-0 transition-colors {selection ===
							'requirements'
								? 'bg-primary-500 text-white'
								: 'text-surface-500 hover:bg-surface-200-800'}"
							type="button"
							aria-current={selection === 'requirements' ? 'true' : undefined}
							onclick={() => setWorldBuilderDialogSelection('requirements')}
						>
							<Icon name="sliders-horizontal" class="size-4 shrink-0" aria-hidden="true" />
							{t('chat.context.requirements')}
						</button>
					</div>
				</div>

				<div class="flex flex-1 min-h-0">
					<nav class="hidden md:flex flex-col w-56 shrink-0 border-r border-surface-200-800 p-3 gap-1 overflow-y-auto">
						<button
							class="flex items-center gap-2 px-3 py-2 rounded-(--radius-base) text-sm text-left transition-colors {selection === 'phase'
								? 'bg-surface-200-800 text-primary-600-400 font-medium'
								: 'text-surface-500 hover:bg-surface-200-800'}"
							type="button"
							aria-current={selection === 'phase' ? 'true' : undefined}
							onclick={() => setWorldBuilderDialogSelection('phase')}
						>
							<Icon name={interview ? 'compass' : 'sparkles'} class="size-4 shrink-0" aria-hidden="true" />
							{title}
						</button>
						<hr class="my-2 border-surface-200-800" />
						<button
							class="flex items-center gap-2 px-3 py-2 rounded-(--radius-base) text-sm text-left transition-colors {selection ===
							'requirements'
								? 'bg-surface-200-800 text-primary-600-400 font-medium'
								: 'text-surface-500 hover:bg-surface-200-800'}"
							type="button"
							aria-current={selection === 'requirements' ? 'true' : undefined}
							onclick={() => setWorldBuilderDialogSelection('requirements')}
						>
							<Icon name="sliders-horizontal" class="size-4 shrink-0" aria-hidden="true" />
							{t('chat.context.requirements')}
						</button>
					</nav>

					<div class="flex-1 flex flex-col min-w-0">
						<header class="flex items-start justify-between gap-4 p-4 border-b border-surface-200-800 shrink-0">
							<div>
								<Dialog.Title class="h4 font-display">
									{selection === 'requirements' ? t('chat.context.requirements') : title}
								</Dialog.Title>
								<Dialog.Description class="text-sm text-surface-500 mt-1">
									{t('chat.context.singlePhaseSession')}
								</Dialog.Description>
							</div>
							<button
								class="hidden md:inline-flex btn btn-sm preset-tonal shrink-0"
								type="button"
								aria-label={t('settings.close')}
								onclick={closeWorldBuilderDialog}
							>
								<X size={16} />
							</button>
						</header>
						<div class="flex-1 overflow-y-auto p-4 md:p-6" bind:this={contentEl} onscroll={handleContentScroll}>
							{#key selection}
								{#if selection === 'requirements'}
									<WorldBuilderRequirementsPanel />
								{:else}
									{#if message.metadata}
										<div
											class="flex flex-wrap items-center gap-x-3 gap-y-1 pb-2.5 mb-3 border-b border-surface-200-800 text-[11px] font-mono text-surface-400-500"
										>
											<span class="truncate">{message.metadata.model}</span>
											<span class="opacity-30">&middot;</span>
											<span>{formatTokens(message.metadata.inputTokens)} in / {formatTokens(message.metadata.outputTokens)} out</span>
											<span class="opacity-30">&middot;</span>
											<span>{formatDuration(message.metadata.durationMs)}</span>
											{#if cacheReadPct !== null}
												<span class="opacity-30">&middot;</span>
												<span>cache {cacheReadPct}%</span>
											{/if}
										</div>
									{/if}

									{#if streaming}
										<div
											class="mb-3 rounded-(--radius-base) border border-primary-500/35 bg-primary-500/10 p-3 text-xs text-primary-700-300"
											role="status"
											aria-live="polite"
										>
											{activity === 'recordingRequirements'
												? t('chat.context.recordingRequirements')
												: activity === 'writing'
													? t('chat.context.writingResponse')
													: t('chat.context.thinking')}
										</div>
									{:else if message.status === 'stopped'}
										<div
											class="mb-3 rounded-(--radius-base) border border-warning-500/35 bg-warning-100-900 p-3 text-xs text-warning-700-300"
											role="status"
										>
											{t('chat.context.responseStopped')}
										</div>
									{/if}

									{#key message.id}
										{#if message.reasoning}
											<ReasoningAccordion label={t('chat.reasoning')} value="reasoning" defaultOpen={streaming}>
												{message.reasoning}
											</ReasoningAccordion>
										{/if}
									{/key}

									<div class="leading-relaxed text-surface-800-200">
										<MarkdownContent content={message.content} />
									</div>
								{/if}
							{/key}
						</div>
					</div>
				</div>
			{/if}
		</Dialog.Content>
	</Dialog.Positioner>
</Dialog>
