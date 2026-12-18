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
const LEGACY_PHASE_LINE = /^([^[:：\n]+?)\s*(?:\[([^\]\n]+)\]|【([^】\n]+)】)\s*[:：]/;

const CANONICAL_ENGLISH_PHASE_LABELS: Readonly<Record<string, ActPhase>> = {
	introduction: 'introduction',
	'rising-action': 'rising-action',
	'rising action': 'rising-action',
	climax: 'climax',
	'falling-action': 'falling-action',
	'falling action': 'falling-action',
	resolution: 'resolution',
};

function escapeRegex(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function phaseBudgetsHeadingPattern(header: string): RegExp {
	return new RegExp(
		`^[ \\t]*#{1,6}[ \\t]+${escapeRegex(header)}[ \\t]*(?:[:：][ \\t]*)?(?:\\([^()\\n]{1,40}\\)|（[^（）\\n]{1,40}）)?[ \\t]*(?:[:：][ \\t]*)?(?:#+[ \\t]*)?(?:[:：][ \\t]*)?$`,
		'i'
	);
}

function normalizePhaseLabel(raw: string): string {
	return raw
		.trim()
		.toLowerCase()
		.replace(/(?:\s+phase|階段)$/i, '')
		.trim();
}

function parseLegacyActPlotPhaseBudgets(
	lines: readonly string[],
	activeLocalePhaseByLabel: ReadonlyMap<string, ActPhase>
): Record<ActPhase, number> | null {
	const phaseByLabel = new Map<string, ActPhase>(activeLocalePhaseByLabel);
	for (const [label, phase] of Object.entries(CANONICAL_ENGLISH_PHASE_LABELS)) {
		phaseByLabel.set(label, phase);
	}

	const allocations = new Map<ActPhase, number>();
	for (const line of lines) {
		const item = LIST_ITEM.exec(line);
		if (!item) continue;

		const content = item[1].replace(/\*\*/g, '').trim();
		const match = LEGACY_PHASE_LINE.exec(content);
		if (!match) continue;

		const phase = phaseByLabel.get(normalizePhaseLabel(match[1]));
		if (!phase) continue;

		if (allocations.has(phase)) return null;

		const bracketText = (match[2] ?? match[3] ?? '').trim();
		if (/(?:^|\s)-\d/.test(bracketText)) return null;
		const numbers = bracketText.match(/\d+/g);
		if (!numbers || numbers.length !== 1) return null;

		const value = Number(numbers[0]);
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

/**
 * Read the five ActPhase allocations from the localized phase-budgets Markdown section, falling
 * back to legacy `[Estimated: N scenes]` / `[N scenes]` prose lines only when no Phase Budgets
 * heading exists. When a Phase Budgets heading is present, scanning stays strict and stops at the
 * next Markdown heading. Returns null unless all five phases resolve once to safe positive integers.
 */
export function parseActPlotPhaseBudgets(actPlot: string | null | undefined): Record<ActPhase, number> | null {
	if (!actPlot) return null;

	const header = ls('pipeline.headers.phaseBudgets').trim();
	if (!header) return null;

	const phaseByLabel = new Map<string, ActPhase>();
	for (const phase of ACT_PHASE_ORDER) {
		const label = normalizePhaseLabel(getLocalizedActPhase(phase));
		if (!label) return null;
		phaseByLabel.set(label, phase);
	}
	if (phaseByLabel.size !== ACT_PHASE_ORDER.length) return null;

	const lines = actPlot.split(/\r?\n/);
	const headingPattern = phaseBudgetsHeadingPattern(header);
	let headingIndex = -1;
	for (let index = 0; index < lines.length; index++) {
		if (!headingPattern.test(lines[index])) continue;
		if (headingIndex !== -1) return null;
		headingIndex = index;
	}
	if (headingIndex === -1) {
		return parseLegacyActPlotPhaseBudgets(lines, phaseByLabel);
	}

	const allocations = new Map<ActPhase, number>();
	for (let index = headingIndex + 1; index < lines.length; index++) {
		const line = lines[index];
		if (MARKDOWN_HEADING.test(line)) break;

		const item = LIST_ITEM.exec(line);
		if (!item) continue;

		const content = item[1].replace(/\*\*/g, '').trim();
		const separator = content.search(/[:：]/);
		if (separator === -1) continue;

		const label = normalizePhaseLabel(content.slice(0, separator));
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
	let phaseStartIsSeeded = false;
	if (phase) {
		for (const boundary of boundaries ?? []) {
			if (boundary.phase === phase && isPositiveInteger(boundary.sceneNumber)) {
				phaseStart = boundary.sceneNumber;
				phaseStartIsSeeded = boundary.isSeeded ?? (boundary.phase === 'introduction' && boundary.sceneNumber === 1);
			}
		}
	}

	const scenesInPhase =
		phaseStart !== null && isPositiveInteger(currentScene) && phaseStart <= currentScene
			? currentScene - phaseStart + (phaseStartIsSeeded ? 1 : 0)
			: null;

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

/**
 * Trigger a single Plot Planner refresh when a phase enters `review` and no plan has been
 * generated since `review` started (`completedScenes - (overBy - graceScenes)`).
 */
export function shouldRefreshPlanForReview(
	pacing: PhasePacing | null | undefined,
	completedScenes: number,
	lastPlotGeneration: number | null
): boolean {
	if (!pacing || pacing.status !== 'review' || pacing.overBy === null || pacing.graceScenes === null) return false;
	if (lastPlotGeneration === null || !Number.isSafeInteger(completedScenes) || completedScenes < 0) return false;
	const reviewStartCompletedScenes = completedScenes - (pacing.overBy - pacing.graceScenes);
	return lastPlotGeneration < reviewStartCompletedScenes;
}
