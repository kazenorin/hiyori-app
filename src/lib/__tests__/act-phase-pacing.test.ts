import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

import {
	PHASE_PACING_REVIEW_MIN_SCENES,
	PHASE_PACING_REVIEW_RATIO,
	parseActPlotPhaseBudgets,
	resolvePhasePacing,
	shouldRefreshPlanForReview,
} from '#lib/ai/act-phase-pacing.ts';
import { ACT_PHASE_ORDER, type ActPhase } from '#lib/ai/narrative-types.ts';
import type { ActPhaseBoundary } from '#lib/db/act-lines.ts';
import { getLocalizedActPhase } from '#lib/definitions/pipeline-prompts.ts';
import { loadLocaleStrings, ls } from '#lib/localization/index.ts';

function budgetsFrom(counts: number[]): Record<ActPhase, number> {
	return Object.fromEntries(ACT_PHASE_ORDER.map((phase, index) => [phase, counts[index]])) as Record<ActPhase, number>;
}

const EXPECTED_BUDGETS = budgetsFrom([5, 12, 6, 4, 3]);
const LOCALES = ['en', 'zh-Hant-HK'] as const;
type Locale = (typeof LOCALES)[number];
type BudgetValues = Record<ActPhase, string | number>;

function phaseBudgetLines(values: BudgetValues = EXPECTED_BUDGETS): string[] {
	return ACT_PHASE_ORDER.map((phase) => `- **${getLocalizedActPhase(phase)}:** ${values[phase]}`);
}

function phaseBudgetsHeading(): string {
	return `### ${ls('pipeline.headers.phaseBudgets')}`;
}

function phaseBudgetsSection(values: BudgetValues = EXPECTED_BUDGETS, heading: string = phaseBudgetsHeading()): string {
	return [heading, '', ...phaseBudgetLines(values)].join('\n');
}

describe('parseActPlotPhaseBudgets', () => {
	describe.each(LOCALES)('%s locale', (locale) => {
		beforeEach(async () => {
			await loadLocaleStrings(locale);
		});

		it('reads the five budgets from the localized Markdown section', () => {
			const actPlot = [
				'# Act Plot',
				'',
				'## Story Structure',
				'',
				'- **Target Scenes:** [35-50 scenes recommended]',
				'',
				phaseBudgetsSection(),
				'',
				'## Premise',
				'',
				'Unrelated prose outside the section.',
			].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
		});

		it('tolerates leading spaces and trailing colon/hash on the heading', () => {
			const header = ls('pipeline.headers.phaseBudgets');
			const headings = [
				`  ### ${header}`,
				`### ${header}:`,
				`### ${header} #`,
				`### ${header}: ###`,
				`### ${header} (pacing)`,
				`## ${header}`,
				`#### ${header}`,
			];

			for (const heading of headings) {
				expect(parseActPlotPhaseBudgets(phaseBudgetsSection(EXPECTED_BUDGETS, heading))).toEqual(EXPECTED_BUDGETS);
			}
		});

		it('tolerates whitespace and bold placement around budget list items', () => {
			const lines = ACT_PHASE_ORDER.map((phase) => `  *  **${getLocalizedActPhase(phase)}**:   ${EXPECTED_BUDGETS[phase]}  `);
			const actPlot = [phaseBudgetsHeading(), '', ...lines].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
		});

		it('ignores unrelated prose and allocation-like lines outside the section', () => {
			const actPlot = [
				'# Act Plot',
				'',
				'Prose before the section mentions 99 scenes and 12 phases.',
				'- **Unrelated note:** 99',
				'',
				phaseBudgetsSection(),
				'',
				'## Next section',
				'',
				'Prose after the section mentions 42 scenes.',
				'- **Unrelated note:** 42',
			].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
		});

		it('tolerates unrelated prose and non-budget list notes inside the section', () => {
			const lines = phaseBudgetLines();
			const actPlot = [
				phaseBudgetsHeading(),
				'',
				'These budgets are soft pacing references, not deadlines.',
				'- **Note:** they may be exceeded freely.',
				'',
				...lines.slice(0, 2),
				'',
				'Another prose line between entries.',
				'',
				...lines.slice(2),
			].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
		});

		it.each([
			['zero', 0],
			['negative', -1],
			['fractional', 1.5],
			['non-numeric', 'many'],
			['trailing text', '5 scenes'],
			['unsafe integer', Number.MAX_SAFE_INTEGER + 1],
		])('returns null for a %s budget value', (_label, value) => {
			expect(parseActPlotPhaseBudgets(phaseBudgetsSection({ ...EXPECTED_BUDGETS, climax: value }))).toBeNull();
		});

		it('returns null for duplicate phase entries', () => {
			const lines = [...phaseBudgetLines(), `- **${getLocalizedActPhase('introduction')}:** 99`];
			const actPlot = [phaseBudgetsHeading(), '', ...lines].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toBeNull();
		});

		it('returns null when a phase entry is missing', () => {
			const actPlot = [phaseBudgetsHeading(), '', ...phaseBudgetLines().slice(0, -1)].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toBeNull();
		});

		it('returns null for an extra unknown phase entry', () => {
			const actPlot = [phaseBudgetsHeading(), '', ...phaseBudgetLines(), '- **Epilogue:** 2'].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toBeNull();
		});

		it('returns null when phase labels or the heading use another locale', async () => {
			const otherLocale: Locale = locale === 'en' ? 'zh-Hant-HK' : 'en';
			const currentHeading = ls('pipeline.headers.phaseBudgets');

			await loadLocaleStrings(otherLocale);
			const otherHeading = ls('pipeline.headers.phaseBudgets');
			const otherLocaleLines = phaseBudgetLines();
			await loadLocaleStrings(locale);

			const wrongLabels = [`### ${currentHeading}`, '', ...otherLocaleLines].join('\n');
			expect(parseActPlotPhaseBudgets(wrongLabels)).toBeNull();

			const wrongHeading = [`### ${otherHeading}`, '', ...phaseBudgetLines()].join('\n');
			expect(parseActPlotPhaseBudgets(wrongHeading)).toBeNull();
		});

		it('returns null for a legacy JSON-only budget comment', () => {
			const legacy = ['<!-- act-phase-budgets', JSON.stringify(EXPECTED_BUDGETS), '-->'].join('\n');

			expect(parseActPlotPhaseBudgets(legacy)).toBeNull();
		});

		it('tolerates an optional trailing phase suffix on budget list labels', () => {
			const suffix = locale === 'en' ? ' phase' : '階段';
			const lines = ACT_PHASE_ORDER.map((phase) => `- **${getLocalizedActPhase(phase)}${suffix}:** ${EXPECTED_BUDGETS[phase]}`);
			const actPlot = [phaseBudgetsHeading(), '', ...lines].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
		});

		it('does not fall back to legacy prose when a Phase Budgets heading is present but malformed', () => {
			const actPlot = [
				'# Act Plot',
				'',
				phaseBudgetsHeading(),
				'',
				`- **${getLocalizedActPhase('introduction')}:** 5`,
				'',
				'### Act Phases',
				'1. **Introduction phase [Estimated: 5 scenes]:** [Opening.]',
				'2. **Rising-action phase [Estimated: 12 scenes]:** [Escalation.]',
				'3. **Climax phase [Estimated: 6 scenes]:** [Confrontation.]',
				'4. **Falling-action phase [Estimated: 4 scenes]:** [Aftermath.]',
				'5. **Resolution phase [Estimated: 3 scenes]:** [Closing.]',
			].join('\n');

			expect(parseActPlotPhaseBudgets(actPlot)).toBeNull();
		});

		it('falls back to legacy prose phase allocations when no Phase Budgets heading exists', () => {
			const oldProseEn = [
				'# Act Plot',
				'### Act Phases',
				'1. **Introduction phase [Estimated: 5 scenes]:** [Opening.]',
				'2. **Rising-action phase [12 scenes]:** [Escalation.]',
				'3. **Climax phase [Estimated: 6 scenes]:** [Confrontation.]',
				'4. **Falling-action phase [Estimated: 4 scenes]:** [Aftermath.]',
				'5. **Resolution phase [Estimated: 3 scenes]:** [Closing.]',
			].join('\n');

			expect(parseActPlotPhaseBudgets(oldProseEn)).toEqual(EXPECTED_BUDGETS);

			const oldProseZh = [
				'# 章節劇情',
				'### 章節階段',
				'1. **鋪陳階段 [預計: 5 個場景]:** [建立世界。]',
				'2. **發展階段 [12 個場景]:** [引入挑戰。]',
				'3. **高潮階段 [預計: 6 個場景]:** [對峙。]',
				'4. **收束階段 [預計: 4 個場景]:** [餘波。]',
				'5. **結局階段 [預計: 3 個場景]:** [收尾。]',
			].join('\n');

			if (locale === 'zh-Hant-HK') {
				expect(parseActPlotPhaseBudgets(oldProseZh)).toEqual(EXPECTED_BUDGETS);
			}

			const rangedProse = oldProseEn.replace('[Estimated: 5 scenes]', '[Estimated: 5-8 scenes]');
			expect(parseActPlotPhaseBudgets(rangedProse)).toBeNull();
		});

		it('returns null when the localized Phase Budgets heading is missing', () => {
			expect(parseActPlotPhaseBudgets(phaseBudgetLines().join('\n'))).toBeNull();
		});

		it('returns null for missing input', () => {
			expect(parseActPlotPhaseBudgets(null)).toBeNull();
			expect(parseActPlotPhaseBudgets(undefined)).toBeNull();
			expect(parseActPlotPhaseBudgets('')).toBeNull();
		});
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

	it('counts seeded introduction boundaries inclusively from scene 1 and applies the two-scene minimum grace', () => {
		const smallBoundaries: ActPhaseBoundary[] = [
			{ phase: 'introduction', sceneNumber: 1, isSeeded: true },
			{ phase: 'rising-action', sceneNumber: 20, isSeeded: false },
		];

		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'introduction', smallBoundaries, 1)).toEqual({
			phase: 'introduction',
			referenceScenes: 5,
			scenesInPhase: 1,
			overBy: 0,
			graceScenes: PHASE_PACING_REVIEW_MIN_SCENES,
			status: 'within',
		});
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'introduction', smallBoundaries, 5)).toMatchObject({
			referenceScenes: 5,
			scenesInPhase: 5,
			overBy: 0,
			graceScenes: PHASE_PACING_REVIEW_MIN_SCENES,
			status: 'within',
		});
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'introduction', smallBoundaries, 6)).toMatchObject({
			referenceScenes: 5,
			scenesInPhase: 6,
			overBy: 1,
			graceScenes: PHASE_PACING_REVIEW_MIN_SCENES,
			status: 'over',
		});
		expect(resolvePhasePacing(EXPECTED_BUDGETS, 'introduction', smallBoundaries, 7)).toEqual({
			phase: 'introduction',
			referenceScenes: 5,
			scenesInPhase: 7,
			overBy: 2,
			graceScenes: 2,
			status: 'review',
		});
	});

	it('differentiates seeded vs non-seeded boundaries at the same sceneNumber', () => {
		expect(
			resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', [{ phase: 'rising-action', sceneNumber: 5, isSeeded: true }], 5)
		).toMatchObject({ scenesInPhase: 1, status: 'within' });
		expect(
			resolvePhasePacing(EXPECTED_BUDGETS, 'rising-action', [{ phase: 'rising-action', sceneNumber: 5, isSeeded: false }], 6)
		).toMatchObject({ scenesInPhase: 1, status: 'within' });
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

describe('shouldRefreshPlanForReview', () => {
	it('triggers once when entering review if the last plan predates review start', () => {
		const reviewAtScene20 = {
			phase: 'rising-action' as const,
			referenceScenes: 12,
			scenesInPhase: 15,
			overBy: 3,
			graceScenes: 3,
			status: 'review' as const,
		};
		expect(shouldRefreshPlanForReview(reviewAtScene20, 19, 15)).toBe(true);
		expect(shouldRefreshPlanForReview(reviewAtScene20, 19, 19)).toBe(false);

		const reviewNextTurn = { ...reviewAtScene20, scenesInPhase: 16, overBy: 4 };
		expect(shouldRefreshPlanForReview(reviewNextTurn, 20, 19)).toBe(false);
		expect(shouldRefreshPlanForReview(reviewNextTurn, 20, 15)).toBe(true);
	});

	it('returns false outside review or when lastPlotGeneration is null', () => {
		expect(
			shouldRefreshPlanForReview(
				{ phase: 'rising-action', referenceScenes: 12, scenesInPhase: 14, overBy: 2, graceScenes: 3, status: 'over' },
				18,
				15
			)
		).toBe(false);
		expect(
			shouldRefreshPlanForReview(
				{ phase: 'rising-action', referenceScenes: 12, scenesInPhase: 12, overBy: 0, graceScenes: 3, status: 'within' },
				16,
				5
			)
		).toBe(false);
		expect(
			shouldRefreshPlanForReview(
				{ phase: 'rising-action', referenceScenes: 12, scenesInPhase: 15, overBy: 3, graceScenes: 3, status: 'review' },
				19,
				null
			)
		).toBe(false);
	});
});
