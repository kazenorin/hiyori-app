import { ACT_PHASE_ORDER, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';

export const PHASE_PACING_REVIEW_MIN_SCENES = 2;
export const PHASE_PACING_REVIEW_RATIO = 0.2;

export type PhasePacingStatus = 'unavailable' | 'within' | 'over' | 'review';

export interface PhasePacing {
	phase: ActPhase | null;
	referenceScenes: number | null;
	scenesInPhase: number | null;
	overBy: number | null;
	graceScenes: number | null;
	status: PhasePacingStatus;
}

const BUDGET_BLOCK_MARKER = /<!--[ \t]*act-phase-budgets(?![A-Za-z0-9_-])/g;

/**
 * Read the five ActPhase allocations from the locale-independent `act-phase-budgets` HTML comment.
 * The comment's first line starts with `<!-- act-phase-budgets`; its body must be exactly one JSON
 * object followed by `-->`. Returns null unless there is exactly one block and its object has
 * exactly the five ActPhase keys, each with a safe positive integer value.
 */
export function parseActPlotPhaseBudgets(actPlot: string | null | undefined): Record<ActPhase, number> | null {
	if (!actPlot) return null;

	const markerMatches = [...actPlot.matchAll(BUDGET_BLOCK_MARKER)];
	if (markerMatches.length !== 1) return null;

	const markerMatch = markerMatches[0];
	const bodyStart = (markerMatch.index ?? 0) + markerMatch[0].length;
	const bodyEnd = actPlot.indexOf('-->', bodyStart);
	if (bodyEnd === -1) return null;

	let parsed: unknown;
	try {
		parsed = JSON.parse(actPlot.slice(bodyStart, bodyEnd).trim());
	} catch {
		return null;
	}

	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
	const record = parsed as Record<string, unknown>;
	if (Object.keys(record).length !== ACT_PHASE_ORDER.length) return null;

	const budgets = {} as Record<ActPhase, number>;
	for (const phase of ACT_PHASE_ORDER) {
		if (!Object.prototype.hasOwnProperty.call(record, phase)) return null;
		const value = record[phase];
		if (typeof value !== 'number' || !isPositiveInteger(value)) return null;
		budgets[phase] = value;
	}
	return budgets;
}

function isPositiveInteger(value: number | null | undefined): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * Compare the scenes elapsed since the current phase's recorded start with that phase's
 * allocation. A missing phase, start boundary, budget, or scene is unavailable rather than
 * a zero/estimated position. `graceScenes` is the overrun at which review begins.
 */
export function resolvePhasePacing(
	budgets: Readonly<Partial<Record<ActPhase, number>>> | null | undefined,
	currentPhase: ActPhase | null | undefined,
	boundaries: readonly ActPhaseBoundary[] | null | undefined,
	currentScene: number | null | undefined
): PhasePacing {
	const phase = currentPhase && ACT_PHASE_ORDER.includes(currentPhase) ? currentPhase : null;

	let referenceScenes: number | null = null;
	let graceScenes: number | null = null;
	if (phase) {
		const budget = budgets?.[phase];
		if (isPositiveInteger(budget)) {
			referenceScenes = budget;
			graceScenes = Math.max(PHASE_PACING_REVIEW_MIN_SCENES, Math.ceil(budget * PHASE_PACING_REVIEW_RATIO));
		}
	}

	let phaseStart: number | null = null;
	if (phase) {
		for (const boundary of boundaries ?? []) {
			if (boundary.phase === phase && isPositiveInteger(boundary.sceneNumber)) {
				phaseStart = boundary.sceneNumber;
			}
		}
	}

	const scenesInPhase =
		phaseStart !== null && isPositiveInteger(currentScene) && phaseStart <= currentScene ? currentScene - phaseStart : null;

	const overBy = referenceScenes !== null && scenesInPhase !== null ? Math.max(0, scenesInPhase - referenceScenes) : null;

	let status: PhasePacingStatus = 'unavailable';
	if (referenceScenes !== null && scenesInPhase !== null && overBy !== null && graceScenes !== null) {
		status = overBy === 0 ? 'within' : overBy >= graceScenes ? 'review' : 'over';
	}

	return {
		phase,
		referenceScenes,
		scenesInPhase,
		overBy,
		graceScenes,
		status,
	};
}
