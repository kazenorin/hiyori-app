import { ls } from '#lib/localization/index.ts';
import type { ToolSet } from 'ai';
import { tool } from 'ai';
import { z } from 'zod';
import { ACT_PHASE_ORDER, type ActPhase } from '#lib/ai/narrative-types.ts';
import { getNextActPhase } from '#lib/ai/narrative-types.ts';
import type { PhasePacing } from '#lib/ai/act-phase-pacing.ts';
import { getLocalizedActPhase } from '#lib/definitions/pipeline-prompts.ts';
import { actWithNumberLabel } from '#lib/definitions/common-labels.ts';
import { settings } from '#lib/stores/settings.svelte.ts';
import type { ActLineContext } from '#lib/ai/pipeline/types.ts';
import { log } from './utils';

const ADVANCE_TOOL_REFERENCE_FACTOR = 0.5;

// Types & Schemas

function formatActPhaseDescription(actPhase: ActPhase): string {
	return `\`${actPhase}\`: ${getLocalizedActPhase(actPhase)}`;
}

/**
 * Base schema for phase transition tools. Built as a factory (not a module constant)
 * because `ls()` resolves against a locale cache populated at runtime by
 * `loadLocaleStrings()`, so it must be called at build time, not import time.
 */
function getBaseSchema() {
	return z.object({
		currentPhase: z.enum(ACT_PHASE_ORDER).describe(ls('tools.advancePhase.parameters.currentPhase')),
		nextPhase: z.enum(ACT_PHASE_ORDER).describe(ls('tools.advancePhase.parameters.nextPhase')),
	});
}

/**
 * Schema factory for narrative gating evaluation metrics.
 */
function getGatingSchema(actNumber: number) {
	return z.object({
		justification: z.string().describe(ls('tools.advancePhase.parameters.justification', { actWithNumber: actWithNumberLabel(actNumber) })),
		numberOfPhaseEventsElaborated: z.number().int().min(0).describe(ls('tools.advancePhase.parameters.numberOfPhaseEventsElaborated')),
		narrativeCompletionScore: z.number().min(0).max(10).describe(ls('tools.advancePhase.parameters.narrativeCompletionScore')),
		playerDivergenceScore: z.number().min(0).max(10).describe(ls('tools.advancePhase.parameters.playerDivergenceScore')),
	});
}

// Derived automatically from Zod to ensure single source of truth
export type GatingMetrics = z.infer<ReturnType<typeof getGatingSchema>>;

/** Run-scoped holder for a validated phase advance, committed when the run finalizes. */
export interface PhaseAdvanceTracker {
	getAdvancedToPhase(): ActPhase | undefined;
	recordAdvance(phase: ActPhase): void;
	reset(): void;
}

export function createPhaseAdvanceTracker(): PhaseAdvanceTracker {
	let advancedToPhase: ActPhase | undefined;
	return {
		getAdvancedToPhase: () => advancedToPhase,
		recordAdvance: (phase: ActPhase) => {
			advancedToPhase = phase;
		},
		reset: () => {
			advancedToPhase = undefined;
		},
	};
}

/**
 * Creates the dynamic schema depending on whether gating evaluation metrics are enabled.
 * When gating is active, the tool schema requires the LLM to supply reasoning and score metrics.
 */
function getAdvancePhaseSchema(gatingSchema: ReturnType<typeof getGatingSchema>, gatingEnabled: boolean) {
	if (!gatingEnabled) return getBaseSchema();
	return getBaseSchema().extend(gatingSchema.shape);
}

function isUsableSceneCount(value: number | null | undefined): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Evaluates whether model-supplied narrative evidence earns advancement. The rule is identical
 * for every phase position and pacing status: an elaborated event plus at least one qualifying
 * score. Pacing allocations never decide success.
 */
export function evaluateAdvanceGating(metrics: GatingMetrics, milestoneThreshold: number, divergenceThreshold: number): boolean {
	return (
		metrics.numberOfPhaseEventsElaborated >= 1 &&
		(metrics.narrativeCompletionScore >= milestoneThreshold || metrics.playerDivergenceScore >= divergenceThreshold)
	);
}

/**
 * Evaluates whether narrative progress meets criteria to advance to the next phase.
 */
async function passesGating(
	metrics: GatingMetrics,
	actLine: ActLineContext,
	milestoneThreshold: number,
	divergenceThreshold: number
): Promise<boolean> {
	const { justification, numberOfPhaseEventsElaborated, narrativeCompletionScore, playerDivergenceScore } = metrics;
	const shouldAdvance = evaluateAdvanceGating(metrics, milestoneThreshold, divergenceThreshold);
	const pacing = actLine.phasePacing;

	await log(
		`advance-phase assessment (justification: ${justification}) | ` +
			`eventsElaborated=${numberOfPhaseEventsElaborated} ` +
			`narrativeScore=${narrativeCompletionScore}/${milestoneThreshold} ` +
			`divergenceScore=${playerDivergenceScore}/${divergenceThreshold} ` +
			`pacingStatus=${pacing?.status ?? 'unavailable'} ` +
			`referenceScenes=${pacing?.referenceScenes ?? 'unavailable'} ` +
			`scenesInPhase=${pacing?.scenesInPhase ?? 'unavailable'} ` +
			`overBy=${pacing?.overBy ?? 'unavailable'} → ${shouldAdvance ? 'ADVANCE' : 'BLOCKED'}`
	);

	return shouldAdvance;
}

/**
 * Factory function creating the `advance-phase` tool bound to a specific ActLine context.
 */
export function createAdvancePhaseTool(actLine: ActLineContext, tracker: PhaseAdvanceTracker) {
	const currentPhase = actLine.currentActPhase;
	const actNumber = actLine.actNumber;
	const milestoneThreshold = settings.phaseAdvancementThreshold;
	const divergenceThreshold = settings.playerDivergenceThreshold;
	const gatingEnabled = milestoneThreshold > 0;

	const gatingSchema = getGatingSchema(actNumber);
	const inputSchema = getAdvancePhaseSchema(gatingSchema, gatingEnabled);

	return tool({
		description: ls('tools.advancePhase.description', {
			introduction: formatActPhaseDescription('introduction'),
			risingAction: formatActPhaseDescription('rising-action'),
			climax: formatActPhaseDescription('climax'),
			fallingAction: formatActPhaseDescription('falling-action'),
			resolution: formatActPhaseDescription('resolution'),
		}),
		inputSchema,
		execute: async (input): Promise<{ result: string }> => {
			// Guard 1: Prevent duplicate phase transitions within a single turn execution
			if (tracker.getAdvancedToPhase() !== undefined) {
				await log('advance-phase triggered: already advanced');
				return { result: ls('tools.advancePhase.messages.alreadyAdvanced') };
			}

			const effectiveCurrentPhase = currentPhase ?? input.currentPhase;

			// Guard 2: Terminal phase check
			const nextPhase = getNextActPhase(effectiveCurrentPhase);
			if (!nextPhase) {
				await log('advance-phase triggered: terminal phase');
				return { result: ls('tools.advancePhase.messages.terminalPhase') };
			}

			// Guard 3: Validate LLM parameters against system state
			if (input.currentPhase !== effectiveCurrentPhase) {
				await log(`advance-phase mismatch: current (LLM: ${input.currentPhase}, actual: ${effectiveCurrentPhase})`);
				return {
					result: ls('tools.advancePhase.messages.phaseMismatch.current', {
						actual: formatActPhaseDescription(effectiveCurrentPhase),
						provided: formatActPhaseDescription(input.currentPhase),
					}),
				};
			}

			if (input.nextPhase !== nextPhase) {
				await log(`advance-phase mismatch: next (LLM: ${input.nextPhase}, expected: ${nextPhase})`);
				return {
					result: ls('tools.advancePhase.messages.phaseMismatch.next', {
						actual: formatActPhaseDescription(effectiveCurrentPhase),
						expected: formatActPhaseDescription(nextPhase),
						provided: formatActPhaseDescription(input.nextPhase),
					}),
				};
			}

			// Guard 4: Evaluate narrative gating thresholds type-safely without unsafe casting
			if (gatingEnabled) {
				const gatingMetrics = gatingSchema.parse(input);
				const shouldAdvance = await passesGating(gatingMetrics, actLine, milestoneThreshold, divergenceThreshold);
				if (!shouldAdvance) {
					return { result: ls('tools.advancePhase.messages.advancementBlocked') };
				}
			}

			// Transition state commit
			tracker.recordAdvance(nextPhase);
			await log(`advance-phase triggered: advancing to ${nextPhase}`);

			return {
				result: ls('tools.advancePhase.messages.success', {
					current: formatActPhaseDescription(effectiveCurrentPhase),
					next: formatActPhaseDescription(nextPhase),
				}),
			};
		},
	});
}

/**
 * Determines whether the advance phase tool should be provided to the LLM for the current turn.
 * Enabled only in 'phaseEvent' plot mode, before 'resolution', and after roughly half the phase's
 * reference allocation. Without a trustworthy pacing snapshot it stays available: the choice alone
 * cannot advance a phase because the content gate still decides.
 */
export function allowAdvancePhaseTools(plotMode: string, actPhase: ActPhase | null, pacing: PhasePacing | null | undefined): boolean {
	if (plotMode !== 'phaseEvent' || actPhase === 'resolution') return false;
	const referenceScenes = pacing?.referenceScenes ?? null;
	const scenesInPhase = pacing?.scenesInPhase ?? null;
	if (
		!pacing ||
		pacing.phase !== actPhase ||
		pacing.status === 'unavailable' ||
		referenceScenes === null ||
		!Number.isSafeInteger(referenceScenes) ||
		referenceScenes <= 0 ||
		!isUsableSceneCount(scenesInPhase)
	) {
		return true;
	}

	const threshold = Math.max(1, Math.floor(referenceScenes * ADVANCE_TOOL_REFERENCE_FACTOR));
	return scenesInPhase >= threshold;
}

export function buildAdvancePhaseTools(actLine: ActLineContext, tracker: PhaseAdvanceTracker): ToolSet {
	return {
		'advance-phase': createAdvancePhaseTool(actLine, tracker),
	};
}
