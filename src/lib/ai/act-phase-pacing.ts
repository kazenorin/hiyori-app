import { ACT_PHASE_ORDER, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';
import { getLocalizedActPhase } from '#lib/definitions/pipeline-prompts.ts';
import { ls } from '#lib/localization/index.ts';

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

const MARKDOWN_HEADING = /^[ \t]*#{1,6}(?:[ \t]+|$)/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(.*)$/;

function escapeRegex(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function phaseBudgetsHeadingPattern(header: string): RegExp {
	return new RegExp(
		`^[ \\t]*#{1,6}[ \\t]+${escapeRegex(header)}[ \\t]*(?:[:：][ \\t]*)?(?:\\([^()\\n]{1,40}\\)|（[^（）\\n]{1,40}）)?[ \\t]*(?:[:：][ \\t]*)?(?:#+[ \\t]*)?(?:[:：][ \\t]*)?$`,
		'i'
	);
}

/**
 * Read the five ActPhase allocations from the localized phase-budgets Markdown section.
 * The section heading must contain the active-locale `pipeline.headers.phaseBudgets` text, and its
 * list items must use the active-locale ActPhase labels. Scanning stops at the next Markdown
 * heading. Returns null unless exactly one section lists every phase once as a safe positive integer.
 */
export function parseActPlotPhaseBudgets(actPlot: string | null | undefined): Record<ActPhase, number> | null {
	if (!actPlot) return null;

	const header = ls('pipeline.headers.phaseBudgets').trim();
	if (!header) return null;

	const lines = actPlot.split(/\r?\n/);
	const headingPattern = phaseBudgetsHeadingPattern(header);
	let headingIndex = -1;
	for (let index = 0; index < lines.length; index++) {
		if (!headingPattern.test(lines[index])) continue;
		if (headingIndex !== -1) return null;
		headingIndex = index;
	}
	if (headingIndex === -1) return null;

	const phaseByLabel = new Map<string, ActPhase>();
	for (const phase of ACT_PHASE_ORDER) {
		const label = getLocalizedActPhase(phase).trim().toLowerCase();
		if (!label) return null;
		phaseByLabel.set(label, phase);
	}
	if (phaseByLabel.size !== ACT_PHASE_ORDER.length) return null;

	const allocations = new Map<ActPhase, number>();
	for (let index = headingIndex + 1; index < lines.length; index++) {
		const line = lines[index];
		if (MARKDOWN_HEADING.test(line)) break;

		const item = LIST_ITEM.exec(line);
		if (!item) continue;

		const content = item[1].replace(/\*\*/g, '').trim();
		const separator = content.search(/[:：]/);
		if (separator === -1) continue;

		const label = content.slice(0, separator).trim().toLowerCase();
		const valueText = content.slice(separator + 1).trim();
		const phase = phaseByLabel.get(label);
		if (!phase) {
			if (/^\d+$/.test(valueText)) return null;
			continue;
		}

		if (allocations.has(phase)) return null;
		if (!/^\d+$/.test(valueText)) return null;
		const value = Number(valueText);
		if (!isPositiveInteger(value)) return null;
		allocations.set(phase, value);
	}

	if (allocations.size !== ACT_PHASE_ORDER.length) return null;

	const budgets = {} as Record<ActPhase, number>;
	for (const phase of ACT_PHASE_ORDER) {
		const value = allocations.get(phase);
		if (value === undefined) return null;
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
