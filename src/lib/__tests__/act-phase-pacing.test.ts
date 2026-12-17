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

		it('returns null for old prose-only phase allocation text', () => {
			const oldProse = [
				'# Act Plot',
				'### Act Phases',
				'1. **Introduction phase [Estimated: 5 scenes]:** [Opening.]',
				'2. **Rising-action phase [Estimated: 12 scenes]:** [Escalation.]',
				'3. **Climax phase [Estimated: 6 scenes]:** [Confrontation.]',
				'4. **Falling-action phase [Estimated: 4 scenes]:** [Aftermath.]',
				'5. **Resolution phase [Estimated: 3 scenes]:** [Closing.]',
			].join('\n');

			expect(parseActPlotPhaseBudgets(oldProse)).toBeNull();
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
