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

const ACT_PHASES_HEADING =
	/^[ \t]*#{1,6}[ \t]+(?:Act[ \t]+Phases|章節階段)[ \t]*(?:[:：][ \t]*)?(?:\([^()\n]{1,40}\)|（[^（）\n]{1,40}）)?[ \t]*(?:[:：][ \t]*)?#*[ \t]*$/i;
const MARKDOWN_HEADING = /^[ \t]*#{1,6}[ \t]+\S/;
const PHASE_ALLOCATION_LINE = /^\s*(?:\d+[.)]|[-*+])[ \t]+.*?\[\s*(?:[^[\]\d:：\n]{1,32}[:：]\s*)?(\d+)\s*(?:scenes?|(?:個)?場景)\s*\]/i;

/**
 * Read the five phase allocations from numbered or bulleted lines in the Act Phases section, such as
 * `1. **Introduction phase [Estimated: 5 scenes]:** ...`, `2. **Rising-action phase [12 scenes]: ...**`,
 * or `1. **鋪陳階段 [預計: 5 個場景]:** ...`. Scanning starts at the `### Act Phases` /
 * `### 章節階段` heading and stops at the next Markdown heading of any level. Returns null unless
 * exactly five positive integers appear there in phase order; anything else is unreadable.
 */
export function parseActPlotPhaseBudgets(actPlot: string | null | undefined): Record<ActPhase, number> | null {
	if (!actPlot) return null;

	const allocations: number[] = [];
	let inActPhases = false;
	for (const line of actPlot.split(/\r?\n/)) {
		if (!inActPhases) {
			if (ACT_PHASES_HEADING.test(line)) inActPhases = true;
			continue;
		}

		if (MARKDOWN_HEADING.test(line)) break;

		const match = PHASE_ALLOCATION_LINE.exec(line);
		if (!match) continue;

		const scenes = Number(match[1]);
		if (!Number.isSafeInteger(scenes) || scenes <= 0) return null;
		allocations.push(scenes);
	}

	if (!inActPhases || allocations.length !== ACT_PHASE_ORDER.length) return null;

	const budgets = {} as Record<ActPhase, number>;
	for (const [index, phase] of ACT_PHASE_ORDER.entries()) {
		budgets[phase] = allocations[index];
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
