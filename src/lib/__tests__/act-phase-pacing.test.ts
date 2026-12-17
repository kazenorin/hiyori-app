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

const EN_TEMPLATE_LINES = [
	'1. **Introduction phase [Estimated: 5 scenes]:** [Establish the setting, main characters, and the central conflict while hinting at what is at stake.]',
	'2. **Rising-action phase [Estimated: 12 scenes]:** [Introduce escalating challenges, deepen tensions, and reveal complications that push the characters toward a major turning point.]',
	'3. **Climax phase [Estimated: 6 scenes]:** [Present the story’s most intense moment, where the main conflict reaches a decisive confrontation or critical choice.]',
	'4. **Falling-action phase [Estimated: 4 scenes]:** [Show the immediate consequences of the climax as tension begins to settle and the aftermath unfolds.]',
	'5. **Resolution phase [Estimated: 3 scenes]:** [Tie up remaining loose ends, clarify the final state of the world and characters, and provide a sense of closure.]',
];

const OBSERVED_MODEL_LINES = [
	'1. **Introduction phase [5 scenes]: Scenes 1–5**',
	'2. **Rising-action phase [12 scenes]: Scenes 6–17**',
	'3. **Climax phase [6 scenes]: Scenes 18–23**',
	'4. **Falling-action phase [4 scenes]: Scenes 24–27**',
	'5. **Resolution phase [3 scenes]: Scenes 28–30**',
];

const ZH_TEMPLATE_LINES = [
	'1. **鋪陳階段 [預計: 5 個場景]:** [建立世界、主要角色和核心衝突，同時暗示利害關係。]',
	'2. **發展階段 [預計: 12 個場景]:** [引入逐步升級的挑戰，加深張力，揭示將角色推向重大轉折點的複雜情況。]',
	'3. **高潮階段 [預計: 6 個場景]:** [呈現故事最緊張的時刻，核心衝突達到決定性對峙或關鍵抉擇。]',
	'4. **收束階段 [預計: 4 個場景]:** [展現高潮的直接後果，隨著張力開始平息，餘波隨之展開。]',
	'5. **結局階段 [預計: 3 個場景]:** [收合剩餘的伏筆，釐清世界和角色的最終狀態，並提供收束感。]',
];

function withActPhasesSection(lines: string[], heading = '### Act Phases'): string {
	return ['# Act Plot', '', heading, '', ...lines].join('\n');
}

describe('parseActPlotPhaseBudgets', () => {
	it('reads the five numbered EN template allocations without picking up other counts', () => {
		const actPlot = [
			'# Act Plot',
			'',
			'## Story Structure',
			'',
			'- **Target Scenes:** [35-50 scenes recommended]',
			'- **Target Word Count per Scene:** [400-500 words]',
			'- **Estimated Total Words:** [14,000-25,000 words]',
			'',
			'### Act Phases',
			'',
			...EN_TEMPLATE_LINES,
		].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
	});

	it('ignores a plain target-scenes line and other allocation-like lines outside the section', () => {
		const actPlot = [
			'# Act Plot',
			'',
			'## Story Structure',
			'',
			'- **Target Scenes:** [30 scenes]',
			'1. **Prelude note [9 scenes]:** [Not a phase allocation.]',
			'',
			'### Act Phases',
			'',
			...EN_TEMPLATE_LINES,
		].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
	});

	it.each([
		['same-level', '### Story Notes'],
		['same-level with leading spaces', '   ### Story Notes'],
		['higher-level', '## Premise'],
		['lower-level', '#### Pacing notes'],
	])('stops scanning at a %s heading after the Act Phases section', (_level, heading) => {
		const actPlot = [
			'# Act Plot',
			'',
			'### Act Phases',
			'',
			...EN_TEMPLATE_LINES,
			'',
			heading,
			'',
			'- **Target Scenes:** [30 scenes]',
			'1. **Bonus episode [9 scenes]:** [Not a phase allocation.]',
		].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(EXPECTED_BUDGETS);
	});

	it('stops scanning at a lower-level heading inside the Act Phases section', () => {
		const actPlot = [
			'# Act Plot',
			'',
			'### Act Phases',
			'',
			...EN_TEMPLATE_LINES.slice(0, 2),
			'#### Pacing notes',
			'',
			...EN_TEMPLATE_LINES.slice(2),
		].join('\n');

		expect(parseActPlotPhaseBudgets(actPlot)).toBeNull();
	});

	it.each([
		['leading spaces', '   ### Act Phases'],
		['trailing colon', '### Act Phases:'],
		['trailing hash suffix', '### Act Phases ###'],
		['short parenthetical', '### Act Phases (pacing)'],
		['parenthetical with trailing colon', '### Act Phases (pacing):'],
		['colon then parenthetical', '### Act Phases: (pacing)'],
		['combined suffix', '### Act Phases (pacing) ###'],
		['zh full-width colon', '### 章節階段：'],
		['zh parenthetical', '### 章節階段（節奏）'],
	])('accepts the Act Phases heading variant: %s', (_name, heading) => {
		expect(parseActPlotPhaseBudgets(withActPhasesSection(EN_TEMPLATE_LINES, heading))).toEqual(EXPECTED_BUDGETS);
	});

	it('reads the observed bare `[N scenes]` model output in phase order', () => {
		expect(parseActPlotPhaseBudgets(withActPhasesSection(OBSERVED_MODEL_LINES))).toEqual(EXPECTED_BUDGETS);
	});

	it('reads the zh-Hant-HK template allocations', () => {
		expect(parseActPlotPhaseBudgets(withActPhasesSection(ZH_TEMPLATE_LINES, '### 章節階段'))).toEqual(EXPECTED_BUDGETS);
	});

	it('accepts bulleted phase lines with singular or plural scene units', () => {
		const actPlot = withActPhasesSection([
			'- **Introduction phase [Estimated: 3 scenes]:** [Opening.]',
			'* **Rising-action phase [7 scenes]:** [Tension.]',
			'+ **Climax phase [4 scenes]:** [Confrontation.]',
			'- **Falling-action phase [2 scenes]:** [Aftermath.]',
			'* **Resolution phase [1 scene]:** [Closing.]',
		]);

		expect(parseActPlotPhaseBudgets(actPlot)).toEqual(budgetsFrom([3, 7, 4, 2, 1]));
	});

	it('returns null rather than inventing counts for unfilled template placeholders', () => {
		const onePlaceholder = EN_TEMPLATE_LINES.map((line) => (line === EN_TEMPLATE_LINES[1] ? line.replace('12 scenes', 'X scenes') : line));
		expect(parseActPlotPhaseBudgets(withActPhasesSection(onePlaceholder))).toBeNull();

		const allPlaceholders = EN_TEMPLATE_LINES.map((line) => line.replace(/\d+(?= scenes)/, 'X'));
		expect(parseActPlotPhaseBudgets(withActPhasesSection(allPlaceholders))).toBeNull();
	});

	it('requires exactly five allocations', () => {
		expect(parseActPlotPhaseBudgets(withActPhasesSection(EN_TEMPLATE_LINES.slice(0, 4)))).toBeNull();

		const sixLines = withActPhasesSection([...EN_TEMPLATE_LINES, '6. **Epilogue phase [2 scenes]:** [Extra.]']);
		expect(parseActPlotPhaseBudgets(sixLines)).toBeNull();
	});

	it('returns null for a malformed or missing phase line even when an outside line could fill the gap', () => {
		const malformed = [
			withActPhasesSection(
				EN_TEMPLATE_LINES.map((line) => (line === EN_TEMPLATE_LINES[1] ? line.replace('12 scenes', 'twelve scenes') : line))
			),
			'',
			'## Notes',
			'',
			'1. **Extra episode [12 scenes]:** [Must not fill the gap.]',
		].join('\n');
		expect(parseActPlotPhaseBudgets(malformed)).toBeNull();

		const missing = [
			withActPhasesSection(EN_TEMPLATE_LINES.slice(0, 4)),
			'',
			'## Notes',
			'',
			'1. **Extra episode [3 scenes]:** [Must not fill the gap.]',
		].join('\n');
		expect(parseActPlotPhaseBudgets(missing)).toBeNull();
	});

	it('rejects zero, negative, and fractional allocations', () => {
		for (const allocation of ['0 scenes', '-3 scenes', '2.5 scenes']) {
			const actPlot = withActPhasesSection(
				EN_TEMPLATE_LINES.map((line) => (line === EN_TEMPLATE_LINES[1] ? line.replace('12 scenes', allocation) : line))
			);
			expect(parseActPlotPhaseBudgets(actPlot)).toBeNull();
		}
	});

	it('does not scan arbitrary numbers in prose or unrelated brackets', () => {
		const prose = withActPhasesSection([
			'The story needs about 12 scenes of rising action and 8 scenes of climax.',
			'Scene 5 begins the climax; we may write 20 scenes in total.',
			'',
			'- **Target Scenes:** [35-50 scenes recommended]',
			'- **Estimated Total Words:** [14,000-25,000 words]',
		]);

		expect(parseActPlotPhaseBudgets(prose)).toBeNull();
	});

	it('only scans numbered or bulleted lines and requires a scene unit in the bracket', () => {
		const unnumbered = withActPhasesSection(EN_TEMPLATE_LINES.map((line) => line.replace(/^\d+\.\s*/, '')));
		expect(parseActPlotPhaseBudgets(unnumbered)).toBeNull();

		const noSceneUnit = withActPhasesSection(EN_TEMPLATE_LINES.map((line) => line.replace(/ scenes?/, '')));
		expect(parseActPlotPhaseBudgets(noSceneUnit)).toBeNull();
	});

	it('returns null when the Act Phases section heading is missing', () => {
		expect(parseActPlotPhaseBudgets(EN_TEMPLATE_LINES.join('\n'))).toBeNull();
	});

	it('returns null for an unrecognized Act Phases heading', () => {
		expect(parseActPlotPhaseBudgets(withActPhasesSection(EN_TEMPLATE_LINES, '### Act Phases Overview'))).toBeNull();
		expect(parseActPlotPhaseBudgets(withActPhasesSection(EN_TEMPLATE_LINES, '### 章節階段備註'))).toBeNull();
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
