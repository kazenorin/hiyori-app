import { type ToolSet } from 'ai';
import { ls } from '#lib/localization/index.ts';
import {
	buildEditorFitterMessages,
	buildGmFitterMessages,
	buildPhaseMessages,
	editorHasTemplateMetadata,
	fullOutput,
	hasUpcomingScenePlot,
	mergeGameData,
	mergeVariables,
	applyNarrativeOverrides,
} from './message-builder';
import {
	getReevaluationFrequency,
	isInventoryAvailable,
	isMemoryAvailable,
	isPhraseHighlightingEnabled,
	isPlotPlannerEnabled,
	isQuickReview,
	isReviewerEnabled,
} from '#lib/stores/settings.svelte.ts';
import {
	ACT_PHASE_ORDER,
	type ActPhase,
	type EndingType,
	type GameDataFields,
	type NarrativeOverrides,
	type NarrativeVariables,
	type PlotMode,
} from '../narrative-types';
import { getActPhaseIndex } from '../narrative-types';
import { formatPhasePacingSection } from '#lib/definitions/phase-pacing-section.ts';
import { formatEndingAlignmentSection } from '#lib/definitions/ending-alignment-section.ts';
import { scoreEndingAlignment, type EndingAlignmentEntry, type EndingAlignmentResult } from '../ending-alignment-scoring';
import { parseActPlotPhaseBudgets, resolvePhasePacing, shouldRefreshPlanForReview, type PhasePacing } from '../act-phase-pacing';
import { resolveCommonHeaderPlaceholders, sectionFormat, summaryHeader } from '#lib/definitions/common-headers.ts';
import {
	writerOpeningSceneNote,
	writerProvidedScenes,
	writerProvidedSummary,
	writerProvidedUpcomingScenePlotGuidance,
	writerProvidedUpcomingScenePlotPhaseEvent,
	writerProvidedTurnOfEvents,
	writerTurnOfEventsReinforcementPhrase,
	writerProvidedDirectorNotes,
	writerDirectorNotesReinforcementPhrase,
	writerClosingSceneRules,
	writerReadSceneToolInstruction,
	writerReadDistantSceneToolInstruction,
	writerSkipPreviousSceneRead,
	writerPhaseAdvancement,
	writerActEndPhaseEvent,
	writerActEndGuidance,
	phaseEventActiveReferenceHeader,
	phaseEventFullPlanHeader,
	phaseEventNewPhasePlanHeader,
	phaseEventPhaseTransitionHeader,
	phaseEventResolvedHeader,
	phaseEventTurnUpdatesHeader,
	phasePacingHeader,
} from '#lib/definitions/pipeline-prompts.ts';
import {
	acceptAsIsLabel,
	editorTemplateFitterExtractionPrompt,
	gameMasterInventoryToolsInstruction,
	gameMasterLookupToolsNote,
	gameMasterRecordChangesStep,
	getLocalizedActPhase,
	gmTemplateFitterExtractionPrompt,
	plotPlannerInventoryToolsInstruction,
	plotPlannerMemoryToolsInstruction,
	quickReviewerInventoryToolsInstruction,
	quickReviewerMemoryToolsInstruction,
	recommendationLabel,
	reviewerInventoryToolsInstruction,
	reviewerMemoryToolsInstruction,
	resolveSharedSystemPrompt,
	templateFitterSystemPrompt,
	totalViolationsLabel,
	writerInventoryToolsInstruction,
	writerMemoryToolsInstruction,
	writerScenePrioritiesHeader,
} from '#lib/definitions/pipeline-prompts.ts';
import type {
	AssistantContext,
	PipelineCallbacks,
	PipelineContext,
	PipelineProviderConfigs,
	PipelineState,
	ProfileCompressionState,
	ReliveReconciliationPayload,
	StoryContext,
} from './types';
import { executeStreamingPhase, updateState } from './phase-executor';
import type { StreamResultMetadata } from '../streaming';
import type { StreamState } from '../chat-callbacks';
import { variablesToMarkdown } from '../template-renderer';
import { extractImportantPhrases } from '../important-phrases-extractor';
import { guardToolsForPhase } from '#lib/ai/tools/tools.ts';
import {
	formatActPhaseBoundariesSection,
	gmNewPhasePlanSection,
	gmPhaseTransitionSection,
	phaseEventTurnUpdatesSection,
	plotPlannerPhaseTransitionSection,
	SECTION,
} from '#lib/definitions/pipeline-sections.ts';
import { getPhaseEventTransitionKind, type PhaseEventRunTracker, type PhaseEventTransition } from '../phase-event-status';
import { allowAdvancePhaseTools, type PhaseAdvanceTracker } from '#lib/ai/tools/advance-phase.ts';
import { parsePhaseEvents } from '../phase-event-parser';
import { stripLegacyScenePlotEstimate } from '../scene-plot-legacy-estimate';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';
import { log } from '#lib/logging/logger.ts';
import { reviewerAcceptsAsIs } from '../reviewer-output-parser';
import { assertGmDecisions, assertGmOutput } from './gm-output-validation';
import {
	getEditorDescriptors,
	getEditorTemplateFitterDescriptors,
	getGameMasterDescriptors,
	getGmTemplateFitterDescriptors,
	getNarrativeDescriptors,
	getPlotPlannerDescriptors,
	getReviewerDescriptors,
} from '../descriptors';

export const defaultTargetWordCount = 400;

function indentLines(text: string, prefix: string): string {
	return text
		.split(/\r?\n/)
		.map((line) => (line ? prefix + line : line))
		.join('\n');
}

function substituteToolsLine(source: string, name: string, value: string, available: boolean): string {
	const pattern = new RegExp(`^([ \t]*){{${name}}}[ \t]*\r?\n`, 'gm');
	if (!available) return source.replace(pattern, '');
	return source.replace(pattern, (_match: string, indent: string) => indentLines(value.trimEnd(), indent) + '\n');
}

function substituteCharacterNamingRules(source: string, rules: string): string {
	const trimmed = rules.trim();
	return substituteToolsLine(source, 'characterNamingRules', trimmed, trimmed.length > 0).replaceAll('{{characterNamingRules}}', trimmed);
}

function resolvePromptHeaderPlaceholders(text: string): string {
	return resolveCommonHeaderPlaceholders(text)
		.replaceAll('{{phaseEventActiveReferenceHeader}}', phaseEventActiveReferenceHeader())
		.replaceAll('{{phaseEventFullPlanHeader}}', phaseEventFullPlanHeader())
		.replaceAll('{{phaseEventResolvedHeader}}', phaseEventResolvedHeader())
		.replaceAll('{{phasePacingHeader}}', phasePacingHeader());
}

/** Act Phase Boundaries section text for phaseEvent extraction prompts (empty in guidance mode). */
function resolveActPhaseBoundaries(boundaries: ActPhaseBoundary[]): string {
	return formatActPhaseBoundariesSection(boundaries).join('\n');
}

interface EffectivePhaseContext {
	currentActPhase: ActPhase | null;
	actPhaseBoundaries: ActPhaseBoundary[];
	phasePacing: PhasePacing | null;
	sceneNumber: number;
}

/** Resolve the phase context a same-turn advance takes effect in, without mutating the shared prefix. */
function resolveEffectivePhaseContext(ctx: PipelineRunContext, advancedToPhase: ActPhase | undefined): EffectivePhaseContext {
	const actLine = ctx.story.actLine;
	const sceneNumber = actLine.currentScene ?? (Number(ctx.currentScene) || ctx.completedScenes + 1);
	if (actLine.plotMode !== 'phaseEvent' || !advancedToPhase) {
		return {
			currentActPhase: actLine.currentActPhase,
			actPhaseBoundaries: actLine.actPhaseBoundaries,
			phasePacing: actLine.phasePacing,
			sceneNumber,
		};
	}
	const actPhaseBoundaries =
		actLine.actPhaseBoundaries.at(-1)?.phase === advancedToPhase
			? actLine.actPhaseBoundaries
			: [...actLine.actPhaseBoundaries, { phase: advancedToPhase, sceneNumber, isSeeded: false }];
	const phasePacing = resolvePhasePacing(parseActPlotPhaseBudgets(ctx.context.actPlot), advancedToPhase, actPhaseBoundaries, sceneNumber);
	return { currentActPhase: advancedToPhase, actPhaseBoundaries, phasePacing, sceneNumber };
}

/** Resolve the phase the story advanced from when a same-turn advance is pending. */
function resolvePreviousPhase(ctx: PipelineRunContext, advancedToPhase: ActPhase): ActPhase {
	if (ctx.story.actLine.currentActPhase) return ctx.story.actLine.currentActPhase;
	const advancedIndex = ACT_PHASE_ORDER.indexOf(advancedToPhase);
	return advancedIndex > 0 ? ACT_PHASE_ORDER[advancedIndex - 1]! : 'introduction';
}

/**
 * Combine persisted pre-turn alignment entries with same-turn Writer transitions. Same-turn
 * transitions keep their pre-advance `actPhase` weight even when `advance-phase` moved the
 * narrative stage; returns null when alignment guidance is disabled for this context.
 */
function resolveEffectiveEndingAlignment(
	ctx: PipelineRunContext,
	transitions?: readonly PhaseEventTransition[]
): EndingAlignmentResult | null {
	const actLine = ctx.story.actLine;
	if (actLine.endingAlignmentEntries == null) return null;
	const combined: EndingAlignmentEntry[] = [...actLine.endingAlignmentEntries];
	for (const transition of transitions ?? []) {
		if (!transition.endingAlignment) continue;
		const transitionKind = getPhaseEventTransitionKind(transition.toStatus);
		if (!transitionKind) continue;
		combined.push({
			actPhase: transition.actPhase ?? actLine.currentActPhase,
			alignment: transition.endingAlignment.alignment,
			points: transition.endingAlignment.points,
			transitionKind,
		});
	}
	return scoreEndingAlignment(combined);
}

export interface GmExtractionTemplateParams {
	currentScene: string;
	currentActPhase?: string;
	inventoryToolsInstruction: string;
	inventoryAvailable: boolean;
	recordChangesStep?: string;
}

export function resolveGmExtractionPrompt(base: string, params: GmExtractionTemplateParams): string {
	let resolved = base.replaceAll('{{currentScene}}', params.currentScene).replaceAll('{{currentActPhase}}', params.currentActPhase ?? '');
	resolved = substituteToolsLine(resolved, 'additionalRules', '', false);
	resolved = substituteToolsLine(resolved, 'inventoryToolsInstruction', params.inventoryToolsInstruction, params.inventoryAvailable);
	resolved = substituteToolsLine(
		resolved,
		'gmRecordChangesStep',
		params.inventoryAvailable ? (params.recordChangesStep ?? gameMasterRecordChangesStep()) : '',
		params.inventoryAvailable
	);
	return resolved;
}

function resolveGmExtractionPromptForContext(
	ctx: PipelineRunContext,
	advancedToPhase?: ActPhase,
	transitions?: readonly PhaseEventTransition[],
	gmTools?: ToolSet
): string {
	const base =
		ctx.story.actLine.plotMode === 'phaseEvent'
			? ctx.prompts.phaseEventGameMasterExtractionPrompt
			: ctx.prompts.guidanceGameMasterExtractionPrompt;
	const effective = resolveEffectivePhaseContext(ctx, advancedToPhase);
	const endingAlignment = resolveEffectiveEndingAlignment(ctx, transitions);
	const hasInventoryTools = gmTools !== undefined && 'query-inventory' in gmTools && 'update-inventory' in gmTools;
	const inventoryAvailable = isInventoryAvailable() && hasInventoryTools;
	const nextPhaseLabel = getLocalizedActPhase(advancedToPhase ?? effective.currentActPhase ?? 'introduction');
	return resolvePromptHeaderPlaceholders(
		resolveGmExtractionPrompt(base, {
			currentScene: ctx.currentScene,
			currentActPhase: effective.currentActPhase ? getLocalizedActPhase(effective.currentActPhase) : '',
			inventoryToolsInstruction: gameMasterInventoryToolsInstruction(),
			inventoryAvailable,
			recordChangesStep: gameMasterRecordChangesStep(),
		})
			.replaceAll('{{gmLookupToolsNote}}', gmTools !== undefined && Object.keys(gmTools).length > 0 ? gameMasterLookupToolsNote() : '')
			.replaceAll('{{actPhaseBoundaries}}', resolveActPhaseBoundaries(effective.actPhaseBoundaries))
			.replaceAll('{{phasePacing}}', formatPhasePacingSection(effective.phasePacing, 'gameMaster'))
			.replaceAll('{{endingAlignment}}', formatEndingAlignmentSection(endingAlignment, effective.currentActPhase, 'gameMaster'))
	)
		.replaceAll('{{phaseEventTurnUpdatesHeader}}', phaseEventTurnUpdatesHeader(ctx.currentScene))
		.replaceAll('{{phaseEventPhaseTransitionHeader}}', phaseEventPhaseTransitionHeader(ctx.currentScene))
		.replaceAll('{{phaseEventNewPhasePlanHeader}}', phaseEventNewPhasePlanHeader(nextPhaseLabel))
		.replace(/(?:\r?\n){3,}/g, '\n\n');
}

function resolveSummarizedScenes(summarizedScenes: number) {
	return summarizedScenes > 0 ? writerProvidedSummary(summarizedScenes) : '';
}

function resolveTurnOfEvents(previousTurnOfEvents: string | undefined) {
	return previousTurnOfEvents ? '\n' + writerProvidedTurnOfEvents().trim() : '';
}

function resolveDirectorNotes(directorNotes: string) {
	return directorNotes ? '\n' + writerProvidedDirectorNotes().trim() : '';
}

/**
 * The per-scene priority block, or '' when nothing applies. Returning '' lets substituteToolsLine
 * remove the placeholder line entirely, so neither an empty heading nor orphan whitespace survives
 * into the rendered prompt.
 */
function resolveScenePriorities(actEndInstruction: string, previousTurnOfEvents: string | undefined, directorNotes: string): string {
	const lines = [
		actEndInstruction.trim(),
		previousTurnOfEvents ? writerTurnOfEventsReinforcementPhrase().trim() : '',
		directorNotes ? writerDirectorNotesReinforcementPhrase().trim() : '',
	].filter((line) => line.length > 0);
	return lines.length === 0 ? '' : `${sectionFormat(writerScenePrioritiesHeader(), 2)}${lines.join('\n')}`.trimEnd();
}

function resolveCurrentActPhase(ctx: PipelineRunContext) {
	return ctx.story.actLine.currentActPhase ? getLocalizedActPhase(ctx.story.actLine.currentActPhase) : '';
}

function resolveActEndInstruction(plotMode: PlotMode): string {
	if (plotMode === 'phaseEvent') return '';
	const params = {
		closingSceneRules: writerClosingSceneRules().trim(),
		endingTypeInstructions: ls('tools.endAct.endingTypeInstructions').trim(),
	};
	return '\n' + writerActEndGuidance(params).trim();
}

function resolvePhaseEventActConclusion(): string {
	return writerActEndPhaseEvent({
		closingSceneRules: writerClosingSceneRules().trim(),
		endingTypeInstructions: ls('tools.endAct.endingTypeInstructions').trim(),
	}).trim();
}

function isActEndPhase(actPhase: ActPhase | null): boolean {
	const phaseIndex = actPhase ? getActPhaseIndex(actPhase) : -1;
	const minIndex = getActPhaseIndex('falling-action');
	return phaseIndex >= minIndex;
}

function buildWriterStyleExtractionPrompt(ctx: PipelineRunContext, writerTaskPrompt: string, epilogueEndingType?: string): string {
	const previousSceneNumber = ctx.completedScenes;
	// Coverage of the frozen # Summaries snapshot, not of the scenes written so far: the
	// prompt must claim exactly what the snapshot covers (0 => no Summaries message at all).
	const summarizedScenes = ctx.context.summarizationPoint;
	const previousTurnOfEvents = ctx.previousTurnOfEvents;
	const directorNotes = ctx.directorNotes;
	const isPhaseEvent = ctx.story.actLine.plotMode === 'phaseEvent';
	const isOpeningScene = ctx.completedScenes === 0;
	const isFirstActOpeningScene = isOpeningScene && ctx.story.actLine.actNumber === 1;
	const showUpcomingScenePlot = hasUpcomingScenePlot(ctx.context);
	const currentActPhaseLabel = resolveCurrentActPhase(ctx);
	const upcomingScenePlotBullet = isPhaseEvent
		? writerProvidedUpcomingScenePlotPhaseEvent(currentActPhaseLabel)
		: writerProvidedUpcomingScenePlotGuidance(ctx.currentScene);

	const pacing = ctx.story.actLine.phasePacing;
	const endingAlignment =
		ctx.story.actLine.endingAlignmentEntries != null ? scoreEndingAlignment(ctx.story.actLine.endingAlignmentEntries) : null;
	const unavailableLabel = ls('pipeline.phasePacing.labels.unavailable');
	const legacyProgress = pacing?.scenesInPhase != null ? String(pacing.scenesInPhase) : unavailableLabel;
	const legacyEstimate = pacing?.referenceScenes != null ? String(pacing.referenceScenes) : unavailableLabel;
	const legacyEarly = pacing?.referenceScenes != null ? String(Math.max(1, Math.floor(pacing.referenceScenes * 0.3))) : unavailableLabel;
	const legacyLate = pacing?.referenceScenes != null ? String(Math.max(2, Math.floor(pacing.referenceScenes * 0.7))) : unavailableLabel;

	const applyWriterSubstitutions = (template: string) =>
		resolvePromptHeaderPlaceholders(
			template
				.replaceAll('{{previousScene}}', String(previousSceneNumber))
				.replaceAll('{{currentScene}}', ctx.currentScene)
				.replaceAll('{{providedSummary}}', resolveSummarizedScenes(summarizedScenes))
				.replaceAll('{{providedTurnOfEvents}}', resolveTurnOfEvents(previousTurnOfEvents))
				.replaceAll('{{providedDirectorNotes}}', resolveDirectorNotes(directorNotes))
				.replaceAll('{{currentActPhase}}', currentActPhaseLabel)
				.replaceAll('{{phasePacing}}', formatPhasePacingSection(pacing, 'writer'))
				.replaceAll('{{endingAlignment}}', formatEndingAlignmentSection(endingAlignment, ctx.story.actLine.currentActPhase, 'writer'))
				.replaceAll('{{currentActPhaseProgress}}', legacyProgress)
				.replaceAll('{{estimatedPhaseLength}}', legacyEstimate)
				.replaceAll('{{earlyPhaseThreshold}}', legacyEarly)
				.replaceAll('{{latePhaseThreshold}}', legacyLate)
		);

	const baseExtractionPrompt = substituteCharacterNamingRules(
		`${ctx.prompts.writerRole.trimEnd()}\n\n${writerTaskPrompt.trimStart()}`,
		ctx.prompts.characterNamingRules
	);

	let writerExtractionPrompt = applyWriterSubstitutions(baseExtractionPrompt)
		.replaceAll('{{targetWordCount}}', ctx.effectiveTargetWordCount)
		.replaceAll('{{writerOutputTemplate}}', ctx.prompts.writerOutputTemplate)
		.replaceAll('{{actPhaseBoundaries}}', resolveActPhaseBoundaries(ctx.story.actLine.actPhaseBoundaries))
		.replaceAll('{{endingType}}', epilogueEndingType ?? '');
	const isReadSceneAvailable = !isOpeningScene && (ctx.tools === undefined || 'read-scene' in ctx.tools);
	const isReadDistantSceneAvailable = ctx.tools !== undefined ? 'read-distant-scene' in ctx.tools : ctx.story.actLine.actNumber > 1;
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'readSceneToolInstruction',
		writerReadSceneToolInstruction(),
		isReadSceneAvailable
	);
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'readDistantSceneToolInstruction',
		writerReadDistantSceneToolInstruction(),
		isReadDistantSceneAvailable
	);
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'memoryToolsInstruction',
		writerMemoryToolsInstruction(),
		isMemoryAvailable() && !isFirstActOpeningScene
	);
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'inventoryToolsInstruction',
		writerInventoryToolsInstruction(),
		isInventoryAvailable() && !isFirstActOpeningScene
	);
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'providedScenes',
		writerProvidedScenes(previousSceneNumber),
		!isOpeningScene
	);
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'providedUpcomingScenePlot',
		upcomingScenePlotBullet,
		showUpcomingScenePlot
	);
	writerExtractionPrompt = substituteToolsLine(writerExtractionPrompt, 'openingSceneNote', writerOpeningSceneNote(), isOpeningScene);
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'skipPreviousSceneRead',
		writerSkipPreviousSceneRead(previousSceneNumber),
		!isOpeningScene
	);
	const currentActPhase = ctx.story.actLine.currentActPhase ?? null;
	const isAdvancePhaseAvailable =
		ctx.tools !== undefined ? 'advance-phase' in ctx.tools : allowAdvancePhaseTools(ctx.story.actLine.plotMode, currentActPhase, pacing);
	const isEndActAvailable = ctx.tools !== undefined ? 'end-act' in ctx.tools : true;
	const showActConclusion = isPhaseEvent && isActEndPhase(currentActPhase) && isEndActAvailable;
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'phaseAdvancement',
		writerPhaseAdvancement(currentActPhaseLabel, showActConclusion).trim(),
		isPhaseEvent && isAdvancePhaseAvailable
	);
	writerExtractionPrompt = substituteToolsLine(
		writerExtractionPrompt,
		'actConclusion',
		resolvePhaseEventActConclusion(),
		showActConclusion
	);
	const scenePriorities = resolveScenePriorities(resolveActEndInstruction(ctx.story.actLine.plotMode), previousTurnOfEvents, directorNotes);
	writerExtractionPrompt = substituteToolsLine(writerExtractionPrompt, 'scenePriorities', scenePriorities, scenePriorities.length > 0);
	return writerExtractionPrompt.replace(/(?:\r?\n){3,}/g, '\n\n');
}

// --- buildStateUpdate functions ---

function resolveWriterTurnPatch(
	phaseEventTracker?: PhaseEventRunTracker,
	phaseAdvanceTracker?: PhaseAdvanceTracker
): Partial<PipelineState> {
	const turnTransitions = phaseEventTracker?.getTransitions() ?? [];
	const advancedToPhase = phaseAdvanceTracker?.getAdvancedToPhase();
	return {
		...(turnTransitions.length > 0 ? { phaseEventTransitions: turnTransitions } : {}),
		...(advancedToPhase ? { advancedToPhase } : {}),
	};
}

function buildWriterStateUpdate(
	overrides: NarrativeOverrides,
	phaseEventTracker?: PhaseEventRunTracker,
	phaseAdvanceTracker?: PhaseAdvanceTracker
): (ss: StreamState) => Partial<PipelineState> {
	return (ss: StreamState): Partial<PipelineState> => {
		const effectiveSs: StreamState = { ...ss, variables: applyNarrativeOverrides(ss.variables, overrides) };
		const turnPatch = resolveWriterTurnPatch(phaseEventTracker, phaseAdvanceTracker);
		const writerVariables = effectiveSs.variables;
		const writerOutput = fullOutput(effectiveSs);
		if (isReviewerEnabled()) {
			return { writerOutput, writerVariables, ...turnPatch };
		}
		return {
			writerOutput,
			writerVariables,
			editorOutput: writerOutput,
			editorVariables: writerVariables,
			editorReasoning: effectiveSs.reasoning,
			...turnPatch,
		};
	};
}

function buildReconciliationStateUpdate(
	overrides: NarrativeOverrides,
	reliveReconciliation: ReliveReconciliationPayload,
	phaseEventTracker?: PhaseEventRunTracker,
	phaseAdvanceTracker?: PhaseAdvanceTracker
): (ss: StreamState) => Partial<PipelineState> {
	return (ss: StreamState): Partial<PipelineState> => {
		const effectiveSs: StreamState = { ...ss, variables: applyNarrativeOverrides(ss.variables, overrides) };
		const turnPatch = resolveWriterTurnPatch(phaseEventTracker, phaseAdvanceTracker);
		const writerVariables = lockReconciliationVariables(effectiveSs.variables, reliveReconciliation);
		const writerOutput = variablesToMarkdown(writerVariables);
		return {
			writerOutput,
			writerVariables,
			editorOutput: writerOutput,
			editorVariables: writerVariables,
			editorReasoning: effectiveSs.reasoning,
			...turnPatch,
		};
	};
}

function normalizeOptionalField(value: string): string | null {
	return value.trim().length > 0 ? value : null;
}

function lockReconciliationVariables(
	variables: NarrativeVariables | null,
	reliveReconciliation: ReliveReconciliationPayload
): NarrativeVariables {
	return {
		sceneTitle: normalizeOptionalField(reliveReconciliation.sceneTitle),
		background: normalizeOptionalField(reliveReconciliation.background),
		narrativeBody: reliveReconciliation.narrativeBody,
		turnOfEvents: null,
		cg: normalizeOptionalField(reliveReconciliation.cg),
		gameData: variables?.gameData ?? null,
	};
}

function substituteReconciliationSceneFields(template: string, reliveReconciliation: ReliveReconciliationPayload): string {
	const replacements: Record<string, string> = {
		sceneTitle: reliveReconciliation.sceneTitle,
		background: reliveReconciliation.background,
		narrativeBody: reliveReconciliation.narrativeBody,
		cg: reliveReconciliation.cg,
	};
	return template.replace(/\{\{(sceneTitle|background|narrativeBody|cg)}}/g, (_match, key: string) => replacements[key] ?? '');
}

function withReconciliationStreamLock(callbacks: PipelineCallbacks, reliveReconciliation: ReliveReconciliationPayload): PipelineCallbacks {
	const lockedMarkdown = variablesToMarkdown(lockReconciliationVariables(null, reliveReconciliation));
	return {
		...callbacks,
		onPhaseStream: (phase, streamState) => {
			if (phase !== 'RECONCILIATION') {
				callbacks.onPhaseStream(phase, streamState);
				return;
			}
			const variables = lockReconciliationVariables(streamState.variables, reliveReconciliation);
			callbacks.onPhaseStream(phase, {
				...streamState,
				content: lockedMarkdown,
				variables,
			});
		},
	};
}

function buildEditorStateUpdate(ss: StreamState): Partial<PipelineState> {
	return {
		editorOutput: fullOutput(ss),
		editorVariables: ss.variables,
		editorReasoning: ss.reasoning,
	};
}

function buildGmStateUpdate(ss: StreamState): Partial<PipelineState> {
	return {
		gameMasterOutput: ss.content,
		gameData: ss.variables?.gameData ?? null,
	};
}

function buildPlotPlannerStateUpdate() {
	return (ss: StreamState): Partial<PipelineState> => ({ scenePlot: ss.content });
}

function buildEditorFitterStateUpdate(originalVars: NarrativeVariables | null, currentEditorOutput: string) {
	return (ss: StreamState): Partial<PipelineState> => {
		const merged = mergeVariables(originalVars, ss.variables);
		return {
			editorVariables: merged,
			editorOutput: merged ? variablesToMarkdown(merged) : currentEditorOutput,
		};
	};
}

function buildGmFitterStateUpdate(originalGameData: GameDataFields | null) {
	return (ss: StreamState): Partial<PipelineState> => {
		const merged = mergeGameData(originalGameData, ss.variables?.gameData ?? null);
		return { gameData: merged };
	};
}

// --- Phase runner context ---

export interface PipelinePrompts {
	generalInstructions: string;
	mainChatSystemPrompt: string;
	writerOutputTemplate: string;
	writerRole: string;
	characterNamingRules: string;
	guidanceWriterExtractionPrompt: string;
	phaseEventWriterExtractionPrompt: string;
	epilogueWriterExtractionPrompt: string;
	reliveReconciliationPrompt: string;
	reviewerExtractionPrompt: string;
	quickReviewerExtractionPrompt: string;
	editorExtractionPrompt: string;
	guidancePlotPlannerExtractionPrompt: string;
	phaseEventPlotPlannerExtractionPrompt: string;
	guidanceGameMasterExtractionPrompt: string;
	phaseEventGameMasterExtractionPrompt: string;
}

export interface PipelineRunContext {
	sharedParams: {
		abortSignal: AbortSignal;
		callbacks: PipelineCallbacks;
		retryConfig: { retryCount: number; backoffIntervalSeconds: number };
	};
	providerConfigs: PipelineProviderConfigs;
	prompts: PipelinePrompts;
	effectiveTargetWordCount: string;
	currentScene: string;
	completedScenes: number;
	directorNotes: string;
	reliveReconciliation?: ReliveReconciliationPayload;
	previousScenePlot?: string;
	previousTurnOfEvents?: string;
	tools?: ToolSet;
	story: StoryContext;
	assistant: AssistantContext;
	narrativeOverrides: NarrativeOverrides;
	/** Run-scoped Phase Event transition tracker reset on each Writer retry attempt. */
	phaseEventTracker?: PhaseEventRunTracker;
	/** Run-scoped deferred phase-advance tracker reset on each Writer retry attempt. */
	phaseAdvanceTracker?: PhaseAdvanceTracker;
	/** Shared-prefix context (Tiers 0–2) reused by every phase this run. */
	context: PipelineContext;
	compression: ProfileCompressionState;
}

/**
 * Records a completed phase (metadata aggregation) and returns the new state.
 * May be async: the pipeline wraps this to persist the phase cache after
 * every completed phase.
 */
export type TrackPhase = (
	phaseName: string,
	result: { state: PipelineState; metadata: StreamResultMetadata },
	model?: string
) => PipelineState | Promise<PipelineState>;

// --- Phase runner functions ---

export async function runWriterPhase(
	ctx: PipelineRunContext,
	state: PipelineState,
	trackPhase: TrackPhase,
	epilogueEndingType?: string
): Promise<PipelineState> {
	const isPhaseEvent = ctx.story.actLine.plotMode === 'phaseEvent';
	const writerTaskPrompt = epilogueEndingType
		? ctx.prompts.epilogueWriterExtractionPrompt
		: isPhaseEvent
			? ctx.prompts.phaseEventWriterExtractionPrompt
			: ctx.prompts.guidanceWriterExtractionPrompt;
	const writerExtractionPrompt = buildWriterStyleExtractionPrompt(ctx, writerTaskPrompt, epilogueEndingType);

	const result = await executeStreamingPhase(
		{
			phaseName: 'WRITER',
			systemPrompt: resolveSharedSystemPrompt(ctx.prompts),
			...ctx.sharedParams,
			tools: guardToolsForPhase(ctx.tools, 'WRITER'),
			descriptors: getNarrativeDescriptors(),
			messages: buildPhaseMessages(ctx.context, [], writerExtractionPrompt, ctx.directorNotes, {
				phaseEventsTail: 'activeOutcomes',
			}),
			providerConfig: ctx.providerConfigs.writer,
			onAttemptStart: () => {
				ctx.phaseEventTracker?.resetTurn();
				ctx.phaseAdvanceTracker?.reset();
			},
			buildStateUpdate: buildWriterStateUpdate(ctx.narrativeOverrides, ctx.phaseEventTracker, ctx.phaseAdvanceTracker),
		},
		state
	);
	return trackPhase('WRITER', result, ctx.providerConfigs.writer?.model);
}

export async function runReconciliationPhase(
	ctx: PipelineRunContext,
	state: PipelineState,
	trackPhase: TrackPhase
): Promise<PipelineState> {
	const { reliveReconciliation } = ctx;
	if (!reliveReconciliation) {
		throw new Error('Relive reconciliation payload is required for the RECONCILIATION phase.');
	}
	const extractionPrompt = substituteReconciliationSceneFields(
		buildWriterStyleExtractionPrompt(ctx, ctx.prompts.reliveReconciliationPrompt),
		reliveReconciliation
	);

	const result = await executeStreamingPhase(
		{
			phaseName: 'RECONCILIATION',
			systemPrompt: resolveSharedSystemPrompt(ctx.prompts),
			...ctx.sharedParams,
			callbacks: withReconciliationStreamLock(ctx.sharedParams.callbacks, reliveReconciliation),
			tools: guardToolsForPhase(ctx.tools, 'RECONCILIATION'),
			descriptors: getNarrativeDescriptors(),
			messages: buildPhaseMessages(ctx.context, [], extractionPrompt, ctx.directorNotes, {
				phaseEventsTail: 'activeOutcomes',
			}),
			providerConfig: ctx.providerConfigs.writer,
			onAttemptStart: () => {
				ctx.phaseEventTracker?.resetTurn();
				ctx.phaseAdvanceTracker?.reset();
			},
			buildStateUpdate: buildReconciliationStateUpdate(
				ctx.narrativeOverrides,
				reliveReconciliation,
				ctx.phaseEventTracker,
				ctx.phaseAdvanceTracker
			),
			allowEmptyText: true,
		},
		state
	);
	return trackPhase('RECONCILIATION', result, ctx.providerConfigs.writer?.model);
}

export function getEndingLabel(endingType: EndingType): string {
	const labels: Record<EndingType, string> = {
		good: ls('common.descriptions.endings.good'),
		bad: ls('common.descriptions.endings.bad'),
		bittersweet: ls('common.descriptions.endings.bittersweet'),
		alternative: ls('common.descriptions.endings.alternative'),
	};
	return labels[endingType];
}

/**
 * Seed editor output from writer output (reviewer disabled or "accept as-is").
 * On a fresh run the writer's buildStateUpdate already did this; on resume the
 * writer output may come from the phase cache, so seed defensively.
 */
function seedEditorFromWriter(state: PipelineState): PipelineState {
	if (state.editorOutput !== undefined) return state;
	return updateState(state, {
		editorOutput: state.writerOutput,
		editorVariables: state.writerVariables ?? null,
		editorReasoning: null,
	});
}

export async function runReviewerEditorPhases(
	ctx: PipelineRunContext,
	state: PipelineState,
	trackPhase: TrackPhase
): Promise<PipelineState> {
	if (ctx.reliveReconciliation) {
		return seedEditorFromWriter(state);
	}

	if (!isReviewerEnabled()) {
		state = seedEditorFromWriter(state);
		ctx.sharedParams.callbacks.onPhaseStart('EDITOR');
		ctx.sharedParams.callbacks.onPhaseComplete('EDITOR', state);
		return state;
	}

	if (state.reviewerOutput === undefined) {
		const isFirstActOpeningScene = ctx.completedScenes === 0 && ctx.story.actLine.actNumber === 1;
		let reviewerExtraction = resolvePromptHeaderPlaceholders(
			(isQuickReview() ? ctx.prompts.quickReviewerExtractionPrompt : ctx.prompts.reviewerExtractionPrompt)
				.replaceAll('{{currentScene}}', ctx.currentScene)
				.replaceAll('{{acceptAsIs}}', acceptAsIsLabel())
				.replaceAll('{{summary}}', summaryHeader())
				.replaceAll('{{totalViolations}}', totalViolationsLabel())
				.replaceAll('{{recommendation}}', recommendationLabel())
				.replaceAll('{{actPhaseBoundaries}}', resolveActPhaseBoundaries(ctx.story.actLine.actPhaseBoundaries))
		);
		reviewerExtraction = substituteToolsLine(
			reviewerExtraction,
			'memoryToolsInstruction',
			isQuickReview() ? quickReviewerMemoryToolsInstruction() : reviewerMemoryToolsInstruction(),
			isMemoryAvailable() && !isFirstActOpeningScene
		);
		reviewerExtraction = substituteToolsLine(
			reviewerExtraction,
			'inventoryToolsInstruction',
			isQuickReview() ? quickReviewerInventoryToolsInstruction() : reviewerInventoryToolsInstruction(),
			isInventoryAvailable() && !isFirstActOpeningScene
		);
		reviewerExtraction = reviewerExtraction.replace(/(?:\r?\n){3,}/g, '\n\n');
		const reviewerResult = await executeStreamingPhase(
			{
				phaseName: 'REVIEWER',
				systemPrompt: resolveSharedSystemPrompt(ctx.prompts),
				...ctx.sharedParams,
				tools: guardToolsForPhase(ctx.tools, 'REVIEWER'),
				descriptors: getReviewerDescriptors(),
				messages: buildPhaseMessages(
					ctx.context,
					state.writerOutput ? [SECTION.WRITER_OUTPUT + state.writerOutput] : [],
					reviewerExtraction,
					ctx.directorNotes
				),
				providerConfig: ctx.providerConfigs.reviewer,
				buildStateUpdate: (ss) => ({ reviewerOutput: ss.content }),
			},
			state
		);
		state = await trackPhase('REVIEWER', reviewerResult, ctx.providerConfigs.reviewer?.model);
	}

	if (reviewerAcceptsAsIs(state.reviewerOutput)) {
		state = seedEditorFromWriter(state);
		ctx.sharedParams.callbacks.onPhaseStart('EDITOR');
		ctx.sharedParams.callbacks.onPhaseComplete('EDITOR', state);
	} else if (state.editorOutput === undefined) {
		const editorExtraction = resolvePromptHeaderPlaceholders(
			ctx.prompts.editorExtractionPrompt
				.replaceAll('{{currentScene}}', ctx.currentScene)
				.replaceAll('{{targetWordCount}}', ctx.effectiveTargetWordCount)
				.replaceAll('{{writerOutputTemplate}}', ctx.prompts.writerOutputTemplate)
				.replaceAll('{{actPhaseBoundaries}}', resolveActPhaseBoundaries(ctx.story.actLine.actPhaseBoundaries))
		).replace(/(?:\r?\n){3,}/g, '\n\n');
		const editorResult = await executeStreamingPhase(
			{
				phaseName: 'EDITOR',
				systemPrompt: resolveSharedSystemPrompt(ctx.prompts),
				...ctx.sharedParams,
				tools: guardToolsForPhase(ctx.tools, 'EDITOR'),
				descriptors: getEditorDescriptors(),
				messages: buildPhaseMessages(
					ctx.context,
					[
						...(state.writerOutput ? [SECTION.WRITER_OUTPUT + state.writerOutput] : []),
						...(state.reviewerOutput ? [SECTION.REVIEWER_OUTPUT + state.reviewerOutput] : []),
					],
					editorExtraction,
					ctx.directorNotes
				),
				providerConfig: ctx.providerConfigs.editor,
				buildStateUpdate: buildEditorStateUpdate,
			},
			state
		);
		state = await trackPhase('EDITOR', editorResult, ctx.providerConfigs.editor?.model);
	}

	return state;
}

export async function runEditorTemplateFitter(
	ctx: PipelineRunContext,
	state: PipelineState,
	trackPhase: TrackPhase
): Promise<PipelineState> {
	if (Boolean(ctx.reliveReconciliation) || editorHasTemplateMetadata(state.editorVariables) || !state.editorOutput) return state;

	const result = await executeStreamingPhase(
		{
			phaseName: 'TEMPLATE_FITTER',
			systemPrompt: templateFitterSystemPrompt(),
			...ctx.sharedParams,
			tools: undefined,
			descriptors: getEditorTemplateFitterDescriptors(),
			messages: buildEditorFitterMessages(
				state.editorOutput ?? '',
				ctx.prompts.writerOutputTemplate,
				editorTemplateFitterExtractionPrompt()
			),
			providerConfig: ctx.providerConfigs.minorTaskAgent,
			buildStateUpdate: buildEditorFitterStateUpdate(state.editorVariables ?? null, state.editorOutput),
		},
		state
	);
	return trackPhase('EDITOR_TEMPLATE_FITTER', result, ctx.providerConfigs.minorTaskAgent?.model);
}

export function maybeExtractImportantPhrases(state: PipelineState, callbacks: PipelineCallbacks): void {
	if (!isPhraseHighlightingEnabled()) return;
	const narrativeBody = state.editorVariables?.narrativeBody;
	if (!narrativeBody || narrativeBody.trim().length === 0) return;

	extractImportantPhrases(narrativeBody)
		.then((phrases) => {
			if (phrases.length > 0) {
				callbacks.onPhrasesExtracted?.(phrases);
			}
		})
		.catch(async (err) => {
			await log.error('pipeline', 'Important phrases extraction failed', err);
		});
}

/** Plot Planner extraction prompt: selects the guidance/phaseEvent variant, then resolves scene/phase and tool placeholders. */
function resolvePlotPlannerExtractionPromptForContext(
	ctx: PipelineRunContext,
	advancedToPhase?: ActPhase,
	transitions?: readonly PhaseEventTransition[]
): string {
	const isPhaseEvent = ctx.story.actLine.plotMode === 'phaseEvent';
	const isFirstActOpeningScene = ctx.completedScenes === 0 && ctx.story.actLine.actNumber === 1;
	const effective = resolveEffectivePhaseContext(ctx, advancedToPhase);
	const endingAlignment = resolveEffectiveEndingAlignment(ctx, transitions);
	const base = isPhaseEvent
		? ctx.prompts.phaseEventPlotPlannerExtractionPrompt.replaceAll(
				'{{currentActPhase}}',
				getLocalizedActPhase(effective.currentActPhase ?? 'introduction')
			)
		: ctx.prompts.guidancePlotPlannerExtractionPrompt.replaceAll('{{currentScene}}', ctx.currentScene);
	let resolved = resolvePromptHeaderPlaceholders(
		substituteCharacterNamingRules(base, ctx.prompts.characterNamingRules)
			.replaceAll('{{targetWordCount}}', ctx.effectiveTargetWordCount)
			.replaceAll('{{actPhaseBoundaries}}', resolveActPhaseBoundaries(effective.actPhaseBoundaries))
			.replaceAll('{{phasePacing}}', formatPhasePacingSection(effective.phasePacing, 'plotPlanner'))
			.replaceAll('{{endingAlignment}}', formatEndingAlignmentSection(endingAlignment, effective.currentActPhase, 'plotPlanner'))
	)
		.replaceAll('{{phaseEventTurnUpdatesHeader}}', phaseEventTurnUpdatesHeader(ctx.currentScene))
		.replaceAll('{{phaseEventPhaseTransitionHeader}}', phaseEventPhaseTransitionHeader(ctx.currentScene));
	resolved = substituteToolsLine(
		resolved,
		'memoryToolsInstruction',
		plotPlannerMemoryToolsInstruction(),
		isMemoryAvailable() && !isFirstActOpeningScene
	);
	resolved = substituteToolsLine(
		resolved,
		'inventoryToolsInstruction',
		plotPlannerInventoryToolsInstruction(),
		isInventoryAvailable() && !isFirstActOpeningScene
	);
	return resolved.replace(/(?:\r?\n){3,}/g, '\n\n');
}

export async function runGamePhases(ctx: PipelineRunContext, state: PipelineState, trackPhase: TrackPhase): Promise<PipelineState> {
	// Resume gates: outputs already present in state are skipped. A blank cached GM output
	// without decisions is an invalid legacy cache, so the GM phase runs again.
	const gmPending = state.gameMasterOutput === undefined || (!state.gameMasterOutput.trim() && !state.gameData?.decisions?.length);
	const plotPlannerPending = state.scenePlot === undefined;
	if (!gmPending && !plotPlannerPending) return state;

	const advancedToPhase = ctx.story.actLine.plotMode === 'phaseEvent' ? state.advancedToPhase : undefined;
	const plotPlannerShouldRun =
		isPlotPlannerEnabled() &&
		(ctx.story.actLine.plotMode === 'guidance' ||
			advancedToPhase !== undefined ||
			ctx.story.actLine.lastPlotGeneration == null ||
			ctx.completedScenes - ctx.story.actLine.lastPlotGeneration >= getReevaluationFrequency() ||
			shouldRefreshPlanForReview(ctx.story.actLine.phasePacing, ctx.completedScenes, ctx.story.actLine.lastPlotGeneration));

	const runPlotPlanner = plotPlannerPending && plotPlannerShouldRun;

	if (advancedToPhase && gmPending && runPlotPlanner) {
		// A same-turn advance retires the old phase plan: plan the new phase first and
		// commit its redacted handoff before the GM starts.
		const plotResult = await executePlotPlannerPhase(ctx, state);
		state = await trackPhase('PLOT_PLANNER', plotResult, ctx.providerConfigs.plotPlanner?.model);
		const gmResult = await executeGmPhase(ctx, state);
		state = await trackPhase('GAME_MASTER', gmResult, ctx.providerConfigs.gameMaster?.model);
		return state;
	}

	if (gmPending && runPlotPlanner) {
		const gmPromise = executeGmPhase(ctx, state);
		const plotPromise = executePlotPlannerPhase(ctx, state);

		// Track each phase as soon as it completes so an interruption or failure
		// of the sibling phase cannot lose the completed one's cached output.
		const gmSettled = gmPromise.then((r) => trackPhase('GAME_MASTER', r, ctx.providerConfigs.gameMaster?.model)).catch(() => {});
		const plotSettled = plotPromise.then((r) => trackPhase('PLOT_PLANNER', r, ctx.providerConfigs.plotPlanner?.model)).catch(() => {});

		try {
			const [gmResult, plotResult] = await Promise.all([gmPromise, plotPromise]);
			await gmSettled;
			await plotSettled;
			return updateState(gmResult.state, { scenePlot: plotResult.state.scenePlot });
		} catch (err) {
			// Let the successful sibling's cache commit finish before propagating.
			await Promise.allSettled([gmSettled, plotSettled]);
			throw err;
		}
	}

	if (gmPending) {
		const gmResult = await executeGmPhase(ctx, state);
		state = await trackPhase('GAME_MASTER', gmResult, ctx.providerConfigs.gameMaster?.model);
	} else if (runPlotPlanner) {
		// GM already completed (resumed from cache); only the Plot Planner remains
		const plotResult = await executePlotPlannerPhase(ctx, state);
		state = updateState(state, { scenePlot: plotResult.state.scenePlot });
		await trackPhase('PLOT_PLANNER', plotResult, ctx.providerConfigs.plotPlanner?.model);
		return state;
	}

	// Plot Planner does not run (disabled, or re-evaluation frequency not elapsed):
	// when the feature is enabled, carry forward the previous scene plot.
	if (plotPlannerPending && isPlotPlannerEnabled() && !advancedToPhase) {
		state = updateState(state, { scenePlot: ctx.previousScenePlot ?? '' });
	}
	return state;
}

export async function runGmTemplateFitter(ctx: PipelineRunContext, state: PipelineState, trackPhase: TrackPhase): Promise<PipelineState> {
	if (state.gameData?.decisions?.length || !state.gameMasterOutput) return state;

	const result = await executeStreamingPhase(
		{
			phaseName: 'TEMPLATE_FITTER',
			systemPrompt: templateFitterSystemPrompt(),
			...ctx.sharedParams,
			tools: undefined,
			descriptors: getGmTemplateFitterDescriptors(),
			messages: buildGmFitterMessages(state.editorOutput ?? '', state.gameMasterOutput ?? '', gmTemplateFitterExtractionPrompt()),
			providerConfig: ctx.providerConfigs.minorTaskAgent,
			buildStateUpdate: buildGmFitterStateUpdate(state.gameData ?? null),
			validateState: assertGmDecisions,
		},
		state
	);
	return trackPhase('GM_TEMPLATE_FITTER', result, ctx.providerConfigs.minorTaskAgent?.model);
}

function buildGamePhasePriorOutputs(ctx: PipelineRunContext, state: PipelineState): string[] {
	const outputs: string[] = [];
	if (state.editorOutput) outputs.push(SECTION.EDITOR_OUTPUT + state.editorOutput);
	if (ctx.story.actLine.plotMode === 'phaseEvent' && state.phaseEventTransitions?.length) {
		const updatesSection = phaseEventTurnUpdatesSection(ctx.currentScene, state.phaseEventTransitions);
		if (updatesSection) outputs.push(updatesSection);
	}
	return outputs;
}

export function executeGmPhase(ctx: PipelineRunContext, state: PipelineState) {
	const advancedToPhase = ctx.story.actLine.plotMode === 'phaseEvent' ? state.advancedToPhase : undefined;
	const priorOutputs = buildGamePhasePriorOutputs(ctx, state);
	if (advancedToPhase) {
		const previousPhase = resolvePreviousPhase(ctx, advancedToPhase);
		priorOutputs.push(resolveGmPhaseTransitionSection(ctx, state, previousPhase, advancedToPhase));
	}
	const gmTools = guardToolsForPhase(ctx.tools, 'GAME_MASTER');
	return executeStreamingPhase(
		{
			phaseName: 'GAME_MASTER',
			systemPrompt: resolveSharedSystemPrompt(ctx.prompts),
			...ctx.sharedParams,
			tools: gmTools,
			descriptors: getGameMasterDescriptors(),
			messages: buildPhaseMessages(
				ctx.context,
				priorOutputs,
				resolveGmExtractionPromptForContext(ctx, advancedToPhase, state.phaseEventTransitions, gmTools),
				ctx.directorNotes
			),
			providerConfig: ctx.providerConfigs.gameMaster,
			buildStateUpdate: buildGmStateUpdate,
			validateState: assertGmOutput,
		},
		state
	);
}

function resolveGmPhaseTransitionSection(
	ctx: PipelineRunContext,
	state: PipelineState,
	previousPhase: ActPhase,
	advancedToPhase: ActPhase
): string {
	if (state.scenePlot) {
		const parsed = parsePhaseEvents(stripLegacyScenePlotEstimate(state.scenePlot));
		if (parsed.events.length > 0 && parsed.redactedFieldCount > 0) {
			const planSection = gmNewPhasePlanSection(ctx.currentScene, previousPhase, advancedToPhase, parsed.summaryMarkdown);
			if (planSection) return planSection;
		}
	}
	return gmPhaseTransitionSection(ctx.currentScene, previousPhase, advancedToPhase);
}

function executePlotPlannerPhase(ctx: PipelineRunContext, state: PipelineState) {
	const advancedToPhase = ctx.story.actLine.plotMode === 'phaseEvent' ? state.advancedToPhase : undefined;
	const priorOutputs = buildGamePhasePriorOutputs(ctx, state);
	let messages: ReturnType<typeof buildPhaseMessages>;
	if (advancedToPhase) {
		const previousPhase = resolvePreviousPhase(ctx, advancedToPhase);
		messages = buildPhaseMessages(
			ctx.context,
			[...priorOutputs, plotPlannerPhaseTransitionSection(ctx.currentScene, previousPhase, advancedToPhase)],
			resolvePlotPlannerExtractionPromptForContext(ctx, advancedToPhase, state.phaseEventTransitions),
			ctx.directorNotes,
			{ phaseEventsTail: 'none' }
		);
	} else {
		messages = buildPhaseMessages(
			ctx.context,
			priorOutputs,
			resolvePlotPlannerExtractionPromptForContext(ctx, undefined, state.phaseEventTransitions),
			ctx.directorNotes,
			{
				phaseEventsTail: 'full',
			}
		);
	}
	return executeStreamingPhase(
		{
			phaseName: 'PLOT_PLANNER',
			systemPrompt: resolveSharedSystemPrompt(ctx.prompts),
			...ctx.sharedParams,
			tools: guardToolsForPhase(ctx.tools, 'PLOT_PLANNER'),
			descriptors: getPlotPlannerDescriptors(),
			messages,
			providerConfig: ctx.providerConfigs.plotPlanner,
			buildStateUpdate: buildPlotPlannerStateUpdate(),
		},
		state
	);
}
