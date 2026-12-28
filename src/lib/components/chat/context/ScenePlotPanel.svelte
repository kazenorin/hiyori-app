<script lang="ts">
	import { t } from '#lib/i18n/index.ts';
	import MarkdownContent from '#lib/components/MarkdownContent.svelte';
	import { log } from '#lib/logging/logger.ts';
	import { toaster } from '#lib/stores/toaster.svelte.ts';
	import { getIsBusy, getMessages, updateMessageInState } from '#lib/ai/chat.svelte.ts';
	import { getActiveActLine, getActiveActLineId } from '#lib/stores/stories.svelte.ts';
	import { getDefaultPlotMode, isPlotPlannerEnabled } from '#lib/stores/settings.svelte.ts';
	import { getLastSceneNumber, getLatestPhaseTransitionSequence, getMessageSequence } from '#lib/db/act-lines.ts';
	import { getPhaseEventTransitionsForCurrentPhase } from '#lib/db/phase-event-statuses.ts';
	import { updateMessageFields } from '#lib/db/messages.ts';
	import { resolveScenePlot, resolveScenePlotStatusSequence } from '#lib/features/context-manager.ts';
	import { findScenePlotMessage } from '#lib/ai/chat/message-queries.ts';
	import { stripLegacyScenePlotEstimate } from '#lib/ai/scene-plot-legacy-estimate.ts';
	import { segmentPhaseEventsForDisplay } from '#lib/ai/phase-event-parser.ts';
	import {
		getUnmatchedResolvedPhaseEventStates,
		reconcilePhaseEventStates,
		reducePhaseEventTransitions,
		type PhaseEventTransition,
		type ResolvedPhaseEventState,
	} from '#lib/ai/phase-event-status.ts';
	import { phaseEventEventLabel } from '#lib/definitions/pipeline-prompts.ts';

	interface Props {
		messageId: string;
	}

	let { messageId }: Props = $props();

	const clicked = $derived(getMessages().find((m) => m.id === messageId));
	// Resolve the same way run-manager.ts:595 does, or the panel would disagree with the pipeline.
	const plotMode = $derived(getActiveActLine()?.plotMode ?? getDefaultPlotMode());
	const plannerEnabled = $derived(isPlotPlannerEnabled());
	const messageCount = $derived(getMessages().length);
	const ownerMessageId = $derived(
		plotMode === 'phaseEvent' && clicked ? (findScenePlotMessage(getMessages(), clicked.sceneNumber, plotMode)?.id ?? null) : null
	);
	const isBusy = $derived(getIsBusy());

	let lastSceneNumber = $state<number | null>(null);
	let latestPhaseTransitionSeq = $state<number>(0);
	let ownerSeqForPanel = $state<number | null>(null);
	let phaseEventStates = $state<ResolvedPhaseEventState[]>([]);
	let loaded = $state(false);
	let loadError = $state(false);
	let editing = $state(false);
	let draft = $state('');
	let saving = $state(false);
	let loadGeneration = 0;
	let loadedScope = '';

	$effect(() => {
		const actLineId = getActiveActLineId();
		const targetMessageId = messageId;
		const mode = plotMode;
		const ownerId = ownerMessageId;
		// Track primitive triggers rather than reading `getMessages()` directly here: streaming
		// mutates `messages[idx]` on every chunk, which would otherwise re-run this effect and
		// flash the loading state continuously.
		void messageCount;
		void isBusy;
		const generation = ++loadGeneration;
		const scope = `${actLineId ?? ''}:${targetMessageId}:${mode}`;
		if (scope !== loadedScope) {
			loadedScope = scope;
			loaded = false;
			editing = false;
			latestPhaseTransitionSeq = 0;
			ownerSeqForPanel = null;
			phaseEventStates = [];
		}
		loadError = false;
		if (actLineId === null) return;
		void loadPanelData(actLineId, targetMessageId, ownerId, mode, generation);
	});

	async function loadPanelData(
		actLineId: string,
		targetMessageId: string,
		ownerMessageId: string | null,
		mode: 'guidance' | 'phaseEvent',
		generation: number
	): Promise<void> {
		try {
			const [latestScene, tipTransitionSeq, clickedSeq, fetchedOwnerSeq] = await Promise.all([
				getLastSceneNumber(actLineId),
				mode === 'phaseEvent' ? getLatestPhaseTransitionSequence(actLineId) : Promise.resolve(0),
				mode === 'phaseEvent' ? getMessageSequence(actLineId, targetMessageId) : Promise.resolve(null),
				mode === 'phaseEvent' && ownerMessageId && ownerMessageId !== targetMessageId
					? getMessageSequence(actLineId, ownerMessageId)
					: Promise.resolve(null),
			]);
			const resolvedOwnerSeq = ownerMessageId === targetMessageId ? clickedSeq : fetchedOwnerSeq;
			const isRetired = resolvedOwnerSeq !== null && resolvedOwnerSeq < tipTransitionSeq;
			let transitions: PhaseEventTransition[] = [];
			if (mode === 'phaseEvent') {
				if (resolvedOwnerSeq !== null && !isRetired) {
					const targetSeq = resolveScenePlotStatusSequence(clickedSeq, resolvedOwnerSeq);
					if (targetSeq !== null) {
						transitions = await getPhaseEventTransitionsForCurrentPhase(actLineId, {
							upToSequence: targetSeq,
							phaseBoundaryAtOrBefore: resolvedOwnerSeq,
						});
					}
				} else if (clickedSeq !== null && clickedSeq >= tipTransitionSeq) {
					transitions = await getPhaseEventTransitionsForCurrentPhase(actLineId, {
						upToSequence: clickedSeq,
						phaseBoundaryAtOrBefore: clickedSeq,
					});
				}
			}
			if (generation !== loadGeneration) return;
			lastSceneNumber = latestScene;
			latestPhaseTransitionSeq = tipTransitionSeq;
			ownerSeqForPanel = resolvedOwnerSeq;
			phaseEventStates = reducePhaseEventTransitions(transitions);
		} catch (err) {
			if (generation !== loadGeneration) return;
			loadError = true;
			await log.error('context-manager', 'Failed to load scene plot context', err);
		} finally {
			if (generation === loadGeneration) loaded = true;
		}
	}

	const plot = $derived.by(() => {
		if (!clicked || !loaded || loadError) return null;
		if (plotMode === 'phaseEvent' && ownerSeqForPanel !== null && ownerSeqForPanel < latestPhaseTransitionSeq) return null;
		return resolveScenePlot(
			getMessages(),
			clicked.sceneNumber,
			plotMode,
			lastSceneNumber,
			plotMode === 'phaseEvent' ? { minSequence: latestPhaseTransitionSeq } : undefined
		);
	});
	const scenePlot = $derived(plot ? stripLegacyScenePlotEstimate(plot.scenePlot) : '');
	const segmented = $derived(plotMode === 'phaseEvent' && !editing && scenePlot ? segmentPhaseEventsForDisplay(scenePlot) : null);
	const hasParsedEvents = $derived((segmented?.events.length ?? 0) > 0);
	const reconciledStates = $derived(
		segmented && hasParsedEvents
			? reconcilePhaseEventStates(segmented.events, phaseEventStates)
			: new Map<string, ResolvedPhaseEventState>()
	);
	const unmatchedResolvedStates = $derived(
		plotMode === 'phaseEvent' && !editing
			? getUnmatchedResolvedPhaseEventStates(segmented?.events ?? [], phaseEventStates)
			: []
	);
	const eventLabel = $derived(hasParsedEvents ? phaseEventEventLabel() : '');

	function startEdit(): void {
		if (getIsBusy() || !plot?.editable) return;
		draft = scenePlot;
		editing = true;
	}

	function handleKeydown(e: KeyboardEvent): void {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
			e.preventDefault();
			void save();
		}
	}

	async function save(): Promise<void> {
		if (!plot) return;
		if (saving) return;
		const targetId = plot.messageId;
		const scenePlot = draft;
		saving = true;
		try {
			await updateMessageFields(targetId, { scenePlot });
			updateMessageInState(targetId, { scenePlot });
			editing = false;
		} catch (err) {
			await log.error('context-manager', 'Failed to save scene plot', err);
			toaster.error({ title: t('chat.context.saveFailed') });
		} finally {
			saving = false;
		}
	}
</script>

{#if !clicked || loadError}
	<p class="text-sm text-error-500">{t('chat.context.loadFailed')}</p>
{:else if !loaded}
	<p class="text-sm text-surface-500">{t('chat.context.loading')}</p>
{:else if !plot && unmatchedResolvedStates.length === 0}
	<p class="text-sm text-surface-500">
		{plannerEnabled ? t('chat.context.noScenePlot') : t('chat.context.noScenePlotPlannerOff')}
	</p>
{:else}
	<div class="space-y-3">
		{#if plot}
			<div class="flex items-center justify-between gap-2">
				<p class="text-xs text-surface-500">{t('chat.sceneLabel', { sceneNumber: plot.ownerSceneNumber })}</p>
				{#if plot.editable && !editing}
					<button class="btn preset-tonal text-xs py-1 px-3 shrink-0" type="button" disabled={getIsBusy() || saving} onclick={startEdit}>
						{t('chat.edit')}
					</button>
				{/if}
			</div>

			{#if clicked && plot.ownerSceneNumber !== clicked.sceneNumber}
				<p class="text-sm text-surface-500">
					{t('chat.context.sceneMismatchNote', {
						ownerSceneNumber: plot.ownerSceneNumber,
						clickedSceneNumber: clicked.sceneNumber,
					})}
				</p>
			{/if}

			{#if !plot.editable}
				<p class="text-sm text-warning-600-400">{t('chat.context.scenePlotReadOnly')}</p>
			{/if}

			{#if editing}
				<textarea class="input w-full resize-y text-sm leading-relaxed min-h-32" rows="8" bind:value={draft} onkeydown={handleKeydown}
				></textarea>
				<div class="flex gap-2 mt-3 pt-3 border-t border-surface-200-800">
					<button class="btn preset-filled-primary-500 text-xs py-1 px-3" type="button" disabled={saving} onclick={save}>
						{t('chat.save')}
					</button>
					<button class="btn preset-tonal text-xs py-1 px-3" type="button" disabled={saving} onclick={() => (editing = false)}>
						{t('chat.cancel')}
					</button>
				</div>
			{:else if segmented && hasParsedEvents}
				<div class="leading-relaxed text-surface-800-200 space-y-2">
					{#each segmented.blocks as block, blockIndex (blockIndex)}
						{#if block.type === 'markdown'}
							<MarkdownContent content={block.content} />
						{:else}
							<ul class="list-disc pl-5 mb-3 space-y-2">
								{#each block.items as item, itemIndex (itemIndex)}
									{#if item.kind === 'event'}
										{const status = $derived(reconciledStates.get(item.entry.normalizedTitle))}
										<li class="leading-relaxed">
											<div class="flex flex-wrap items-center gap-2">
												<span>
													<strong class="font-semibold text-primary-900-100">{eventLabel}:</strong>
													{item.entry.title}
												</span>
												{#if status?.status === 'active'}
													<span class="badge preset-tonal-warning text-xs">
														{t('chat.context.phaseEventStatusActive', {
															sceneNumber: status.activatedScene ?? status.updatedScene,
														})}
													</span>
												{:else if status?.status === 'resolved'}
													<span class="badge preset-tonal-success text-xs">
														{t('chat.context.phaseEventStatusResolved', {
															sceneNumber: status.resolvedScene ?? status.updatedScene,
														})}
													</span>
												{/if}
											</div>
											{#if item.rawBodyMarkdown}
												<div class="mt-1">
													<MarkdownContent content={item.rawBodyMarkdown} />
												</div>
											{/if}
										</li>
									{:else}
										<li class="leading-relaxed">
											<MarkdownContent content={item.rawMarkdown} />
										</li>
									{/if}
								{/each}
							</ul>
						{/if}
					{/each}
				</div>
			{:else}
				<div class="leading-relaxed text-surface-800-200">
					<MarkdownContent content={scenePlot} />
				</div>
			{/if}
		{/if}

		{#if !editing && unmatchedResolvedStates.length > 0}
			<div class={plot ? 'pt-3 border-t border-surface-200-800 space-y-1.5' : 'space-y-1.5'}>
				<p class="text-xs font-medium text-surface-600-400">{t('chat.context.resolvedPhaseEventsHeading')}</p>
				<ul class="space-y-1">
					{#each unmatchedResolvedStates as resolved (resolved.normalizedTitle)}
						<li class="flex flex-wrap items-center gap-2 text-sm text-surface-800-200">
							<span>{resolved.title}</span>
							<span class="badge preset-tonal-success text-xs">
								{t('chat.context.phaseEventStatusResolved', {
									sceneNumber: resolved.resolvedScene ?? resolved.updatedScene,
								})}
							</span>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</div>
{/if}
