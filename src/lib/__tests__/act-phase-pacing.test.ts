import { describe, expect, it } from 'vitest';
import {
	PHASE_PACING_REVIEW_MIN_SCENES,
	PHASE_PACING_REVIEW_RATIO,
	parseActPlotPhaseBudgets,
	resolvePhasePacing,
} from '#lib/ai/act-phase-pacing.ts';
import { ACT_PHASE_ORDER, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';

function budgetsFrom(counts: number[]): Record<ActPhase, number> {
	return Object.fromEntries(ACT_PHASE_ORDER.map((phase, index) => [phase, counts[index]])) as Record<ActPhase, number>;
}

const EXPECTED_BUDGETS = budgetsFrom([5, 12, 6, 4, 3]);
const BUDGET_JSON = '{"introduction":5,"rising-action":12,"climax":6,"falling-action":4,"resolution":3}';

function budgetBlock(body: string = BUDGET_JSON, opening: string = '<!-- act-phase-budgets'): string {
	return [opening, body, '-->'].join('\n');
}

describe('parseActPlotPhaseBudgets', () => {
	it('reads the five budgets from the structured HTML comment block', () => {
		const actPlot = [
			'# Act Plot',
			'',
			'## Story Structure',
			'',
			'Some story prose that mentions 99 scenes and five phases.',
			'',
			'<!-- a normal note about the story -->',
			'',
			'<!-- act-phase-budgets',
			BUDGET_JSON,
			'-->',
			'',
			'## Premise',
			'',
			'Unrelated text.',
		].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
	});

	it('accepts the documented block without any surrounding prose', () => {
		expect(parseActPlotPhaseBudgets(budgetBlock())).toEqual(EXPECTED_BUDGETS);
	});

	it('tolerates whitespace around the comment, marker, JSON, and closing delimiter', () => {
		const actPlot = [
			'    <!--   act-phase-budgets   ',
			'',
			'  {',
			'    "resolution": 3,',
			'    "introduction": 5,',
			'    "climax": 6,',
			'    "falling-action": 4,',
			'    "rising-action": 12',
			'  }',
			'',
			'   -->  ',
		].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
		expect(parseActPlotPhaseBudgets(`<!-- act-phase-budgets ${BUDGET_JSON} -->`)).toEqual(EXPECTED_BUDGETS);
	});

	it('uses the block rather than old-style prose allocations elsewhere in the Act Plot', () => {
		const actPlot = [
			'# Act Plot',
			'',
			'### Act Phases',
			'',
			'1. **Introduction phase [Estimated: 50 scenes]:** [Opening.]',
			'2. **Rising-action phase [Estimated: 99 scenes]:** [Escalation.]',
			'3. **Climax phase [Estimated: 77 scenes]:** [Confrontation.]',
			'4. **Falling-action phase [Estimated: 33 scenes]:** [Aftermath.]',
			'5. **Resolution phase [Estimated: 11 scenes]:** [Closing.]',
			'',
			budgetBlock(),
		].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
	});

	it('returns null for old prose-only Act Plots with no structured block', () => {
		const prosePlots = [
			[
				'# Act Plot',
				'### Act Phases',
				'1. **Introduction phase [Estimated: 5 scenes]:** [Opening.]',
				'2. **Rising-action phase [Estimated: 12 scenes]:** [Escalation.]',
				'3. **Climax phase [Estimated: 6 scenes]:** [Confrontation.]',
				'4. **Falling-action phase [Estimated: 4 scenes]:** [Aftermath.]',
				'5. **Resolution phase [Estimated: 3 scenes]:** [Closing.]',
			].join('\n'),
			[
				'# Act Plot',
				'### Act Phases',
				'1. **Introduction phase [5 scenes]: Scenes 1–5**',
				'2. **Rising-action phase [12 scenes]: Scenes 6–17**',
				'3. **Climax phase [6 scenes]: Scenes 18–23**',
				'4. **Falling-action phase [4 scenes]: Scenes 24–27**',
				'5. **Resolution phase [3 scenes]: Scenes 28–30**',
			].join('\n'),
			[
				'# 章節劇情',
				'### 章節階段',
				'1. **鋪陳階段 [預計: 5 個場景]:** [建立世界。]',
				'2. **發展階段 [預計: 12 個場景]:** [加深張力。]',
				'3. **高潮階段 [預計: 6 個場景]:** [決定性對峙。]',
				'4. **收束階段 [預計: 4 個場景]:** [餘波。]',
				'5. **結局階段 [預計: 3 個場景]:** [收束。]',
			].join('\n'),
		];

		for (const actPlot of prosePlots) {
			expect(parseActPlotPhaseBudgets(actPlot)).toBeNull();
		}
	});

	it('returns null for duplicate blocks', () => {
		expect(parseActPlotPhaseBudgets([budgetBlock(), '', budgetBlock()].join('\n'))).toBeNull();
		expect(parseActPlotPhaseBudgets([budgetBlock(), '', budgetBlock('{"introduction":5}')].join('\n'))).toBeNull();
	});

	it('requires the marker at the start of the comment and as the exact marker word', () => {
		expect(parseActPlotPhaseBudgets(['<!--', 'act-phase-budgets', BUDGET_JSON, '-->'].join('\n'))).toBeNull();
		expect(parseActPlotPhaseBudgets(budgetBlock(BUDGET_JSON, '<!-- act-phase-budgets-extra'))).toBeNull();
		expect(parseActPlotPhaseBudgets(budgetBlock(BUDGET_JSON, '<!-- something act-phase-budgets'))).toBeNull();
		expect(parseActPlotPhaseBudgets(['act-phase-budgets', BUDGET_JSON].join('\n'))).toBeNull();
	});

	it('ignores other comments that only mention the marker in prose', () => {
		const actPlot = ['# Act Plot', '<!-- note: act-phase-budgets goes below -->', '', budgetBlock()].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
	});

	it.each([
		['empty body', ''],
		['truncated object', '{"introduction":5,"rising-action":12,"climax":6,"falling-action":4,"resolution":3'],
		['missing value', '{"introduction":5,"rising-action":,"climax":6,"falling-action":4,"resolution":3}'],
		['trailing comma', '{"introduction":5,"rising-action":12,"climax":6,"falling-action":4,"resolution":3,}'],
		['two JSON objects', `${BUDGET_JSON}\n${BUDGET_JSON}`],
		['JSON array', '[5,12,6,4,3]'],
		['JSON null', 'null'],
	])('returns null for a malformed or non-object block body: %s', (_label, body) => {
		expect(parseActPlotPhaseBudgets(budgetBlock(body))).toBeNull();
	});

	it('returns null when the block has no closing delimiter', () => {
		expect(parseActPlotPhaseBudgets(['<!-- act-phase-budgets', BUDGET_JSON].join('\n'))).toBeNull();
	});

	it.each([
		['a missing key', '{"introduction":5,"rising-action":12,"climax":6,"falling-action":4}'],
		['a wrong key', '{"introduction":5,"rising-action":12,"climax":6,"falling-action":4,"ending":3}'],
		['an extra key', '{"introduction":5,"rising-action":12,"climax":6,"falling-action":4,"resolution":3,"epilogue":2}'],
		['no keys', '{}'],
	])('returns null for a budget object with %s', (_label, body) => {
		expect(parseActPlotPhaseBudgets(budgetBlock(body))).toBeNull();
	});

	it.each([
		['zero', 0],
		['negative', -1],
		['fractional', 1.5],
		['string', '5'],
		['boolean', true],
		['null', null],
		['unsafe integer', Number.MAX_SAFE_INTEGER + 1],
	])('returns null for a %s budget value', (_label, value) => {
		const body = JSON.stringify({ ...EXPECTED_BUDGETS, climax: value });
		expect(parseActPlotPhaseBudgets(budgetBlock(body))).toBeNull();
	});

	it('returns null for missing input', () => {
		expect(parseActPlotPhaseBudgets(null)).toBeNull();
		expect(parseActPlotPhaseBudgets(undefined)).toBeNull();
		expect(parseActPlotPhaseBudgets('')).toBeNull();
	});
});

describe('resolvePhasePacing', () => {
	const boundaries: ActPhaseBoundary[] = [
		{ phase: 'introduction', sceneNumber: 1 },
		{ phase: 'rising-action', sceneNumber: 5 },
	];

	it('measures scenes from the recorded phase start rather than the act start', () => {
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', boundaries, 16)).toEqual({
			phase: 'rising-action',
			referenceScenes: 12,
			scenesInPhase: 11,
			overBy: 0,
			graceScenes: 3,
			status: 'within',
		});
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', boundaries, 17)).toMatchObject({
			scenesInPhase: 12,
			overBy: 0,
			status: 'within',
		});
	});

	it('reports an overrun within grace as over, not as a review verdict', () => {
		const pacing = resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', boundaries, 18);

		expect(pacing).toEqual({
			phase: 'rising-action',
			referenceScenes: 12,
			scenesInPhase: 13,
			overBy: 1,
			graceScenes: 3,
			status: 'over',
		});
		expect(pacing.status).not.toBe('review');
	});

	it('raises review only when the overrun reaches max(2, ceil(20% of reference))', () => {
		expect(Math.max(PHASE_PACING_REVIEW_MIN_SCENES, Math.ceil(12 * PHASE_PACING_REVIEW_RATIO))).toBe(3);

		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', boundaries, 19)).toMatchObject({
			scenesInPhase: 14,
			overBy: 2,
			graceScenes: 3,
			status: 'over',
		});
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', boundaries, 20)).toEqual({
			phase: 'rising-action',
			referenceScenes: 12,
			scenesInPhase: 15,
			overBy: 3,
			graceScenes: 3,
			status: 'review',
		});
	});

	it('applies the two-scene minimum grace to small reference allocations', () => {
		const smallBoundaries: ActPhaseBoundary[] = [
			{ phase: 'introduction', sceneNumber: 1 },
			{ phase: 'rising-action', sceneNumber: 20 },
		];

		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'introduction', smallBoundaries, 7)).toMatchObject({
			referenceScenes: 5,
			scenesInPhase: 6,
			overBy: 1,
			graceScenes: PHASE_PACING_REVIEW_MIN_SCENES,
			status: 'over',
		});
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'introduction', smallBoundaries, 8)).toEqual({
			phase: 'introduction',
			referenceScenes: 5,
			scenesInPhase: 7,
			overBy: 2,
			graceScenes: 2,
			status: 'review',
		});
	});

	it('treats a missing or invalid budget as unavailable instead of guessing DEFAULT_ESTIMATE', () => {
		const unreadableBudgets: (Partial<Record<ActPhase, number>> | null)[] = [
			null,
			{ introduction: 5 },
			{ ...EXPECTED_BUDGETS, 'rising-action': 0 },
		];

		for (const budgets of unreadableBudgets) {
			expect(resolvePhasePacing(budgets, 'rising-action', boundaries, 20)).toEqual({
				phase: 'rising-action',
				referenceScenes: null,
				scenesInPhase: 15,
				overBy: null,
				graceScenes: null,
				status: 'unavailable',
			});
		}
	});

	it('does not pretend the act start is the phase start when the boundary is missing', () => {
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'climax', boundaries, 20)).toEqual({
			phase: 'climax',
			referenceScenes: 6,
			scenesInPhase: null,
			overBy: null,
			graceScenes: 2,
			status: 'unavailable',
		});
	});

	it('does not compute scenes before the recorded phase start exists', () => {
		const futureBoundary: ActPhaseBoundary[] = [...boundaries, { phase: 'climax', sceneNumber: 25 }];

		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'climax', futureBoundary, 20)).toEqual({
			phase: 'climax',
			referenceScenes: 6,
			scenesInPhase: null,
			overBy: null,
			graceScenes: 2,
			status: 'unavailable',
		});
	});

	it('keeps the phase and budget facts but has no position when the current scene is missing', () => {
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', boundaries, null)).toEqual({
			phase: 'rising-action',
			referenceScenes: 12,
			scenesInPhase: null,
			overBy: null,
			graceScenes: 3,
			status: 'unavailable',
		});
	});

	it('has no phase or numeric facts when the current phase is missing', () => {
		expect(resolvePhasePacing(EXPECTED_BUDGETS, null, boundaries, 20)).toEqual({
			phase: null,
			referenceScenes: null,
			scenesInPhase: null,
			overBy: null,
			graceScenes: null,
			status: 'unavailable',
		});
	});
});
