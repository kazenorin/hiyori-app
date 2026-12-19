import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
	invoke: vi.fn(async () => {}),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
	fileLog: vi.fn(async () => {}),
}));

vi.mock('ai', () => ({
	tool: vi.fn((definition) => definition),
}));

vi.mock('#lib/localization/index.ts', () => ({
	ls: vi.fn((key: string) => key),
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: { phaseAdvancementThreshold: 7, playerDivergenceThreshold: 6 },
}));

vi.mock('#lib/db/act-lines.ts', () => ({
	recordActPhaseTransition: vi.fn(async () => {}),
}));

import type { PhasePacing } from '#lib/ai/act-phase-pacing.ts';
import type { ActLineContext } from '#lib/ai/pipeline/types.ts';
import {
	allowAdvancePhaseTools,
	buildAdvancePhaseTools,
	createAdvancePhaseTool,
	createPhaseAdvanceTracker,
	evaluateAdvanceGating,
	type GatingMetrics,
} from '#lib/ai/tools/advance-phase.ts';
import { recordActPhaseTransition } from '#lib/db/act-lines.ts';

const MILESTONE_THRESHOLD = 7;
const DIVERGENCE_THRESHOLD = 6;

function makePacing(overrides: Partial<PhasePacing> = {}): PhasePacing {
	return {
		phase: 'rising-action',
		referenceScenes: 12,
		scenesInPhase: 4,
		overBy: 0,
		graceScenes: 3,
		status: 'within',
		...overrides,
	};
}

function makeActLine(phasePacing: PhasePacing | null, overrides: Partial<ActLineContext> = {}): ActLineContext {
	return {
		id: 'line-1',
		actId: 'act-1',
		name: 'Main line',
		isMainLine: true,
		createdAt: 0,
		plotMode: 'phaseEvent',
		currentActPhase: 'rising-action',
		actPhaseBoundaries: [{ phase: 'rising-action', sceneNumber: 6 }],
		lastPlotGeneration: null,
		actNumber: 1,
		phasePacing,
		currentScene: 9,
		...overrides,
	};
}

function makeMetrics(overrides: Partial<GatingMetrics> = {}): GatingMetrics {
	return {
		justification: 'The phase work is done',
		numberOfPhaseEventsElaborated: 1,
		narrativeCompletionScore: MILESTONE_THRESHOLD,
		playerDivergenceScore: DIVERGENCE_THRESHOLD,
		...overrides,
	};
}

const LATE_OVERRUN: PhasePacing = {
	phase: 'rising-action',
	referenceScenes: 12,
	scenesInPhase: 18,
	overBy: 6,
	graceScenes: 3,
	status: 'review',
};

describe('evaluateAdvanceGating', () => {
	it('requires at least one elaborated event even when both scores are perfect', () => {
		expect(
			evaluateAdvanceGating(
				makeMetrics({ numberOfPhaseEventsElaborated: 0, narrativeCompletionScore: 10, playerDivergenceScore: 10 }),
				MILESTONE_THRESHOLD,
				DIVERGENCE_THRESHOLD
			)
		).toBe(false);
	});

	it('accepts a single qualifying score alongside an elaborated event', () => {
		expect(evaluateAdvanceGating(makeMetrics({ playerDivergenceScore: 0 }), MILESTONE_THRESHOLD, DIVERGENCE_THRESHOLD)).toBe(true);
		expect(evaluateAdvanceGating(makeMetrics({ narrativeCompletionScore: 0 }), MILESTONE_THRESHOLD, DIVERGENCE_THRESHOLD)).toBe(true);
	});

	it('blocks when both scores miss their thresholds', () => {
		for (const overrides of [
			{ narrativeCompletionScore: 6.9, playerDivergenceScore: 5.9 },
			{ narrativeCompletionScore: 0, playerDivergenceScore: 0 },
		]) {
			expect(evaluateAdvanceGating(makeMetrics(overrides), MILESTONE_THRESHOLD, DIVERGENCE_THRESHOLD)).toBe(false);
		}
	});
});

describe('allowAdvancePhaseTools', () => {
	it('offers the tool only after roughly half the real reference allocation is used', () => {
		const beforeHalf = makePacing({ scenesInPhase: 5, overBy: 0, status: 'within' });
		const atHalf = makePacing({ scenesInPhase: 6, overBy: 0, status: 'within' });

		expect(allowAdvancePhaseTools('phaseEvent', 'rising-action', beforeHalf)).toBe(false);
		expect(allowAdvancePhaseTools('phaseEvent', 'rising-action', atHalf)).toBe(true);
	});

	it('recomputes the threshold from the reference instead of a fixed scene count', () => {
		expect(
			allowAdvancePhaseTools(
				'phaseEvent',
				'rising-action',
				makePacing({ referenceScenes: 20, scenesInPhase: 9, overBy: 0, status: 'within' })
			)
		).toBe(false);
		expect(
			allowAdvancePhaseTools(
				'phaseEvent',
				'rising-action',
				makePacing({ referenceScenes: 20, scenesInPhase: 10, overBy: 0, status: 'within' })
			)
		).toBe(true);
	});

	it('does not withhold the tool behind a fake count when pacing is unavailable', () => {
		const unavailable = makePacing({
			referenceScenes: null,
			scenesInPhase: null,
			overBy: null,
			graceScenes: null,
			status: 'unavailable',
		});

		expect(allowAdvancePhaseTools('phaseEvent', 'introduction', unavailable)).toBe(true);
		expect(allowAdvancePhaseTools('phaseEvent', 'rising-action', null)).toBe(true);
		expect(
			allowAdvancePhaseTools(
				'phaseEvent',
				'rising-action',
				makePacing({ referenceScenes: null, scenesInPhase: 1, overBy: null, graceScenes: null, status: 'unavailable' })
			)
		).toBe(true);
	});

	it('ignores a pacing snapshot that belongs to another phase', () => {
		expect(
			allowAdvancePhaseTools('phaseEvent', 'climax', makePacing({ phase: 'rising-action', scenesInPhase: 20, overBy: 8, status: 'review' }))
		).toBe(true);
	});

	it('stays off outside phaseEvent mode and in the terminal resolution phase', () => {
		expect(allowAdvancePhaseTools('guidance', 'rising-action', makePacing({ scenesInPhase: 12 }))).toBe(false);
		expect(allowAdvancePhaseTools('phaseEvent', 'resolution', null)).toBe(false);
		expect(
			allowAdvancePhaseTools(
				'phaseEvent',
				'resolution',
				makePacing({ phase: 'resolution', scenesInPhase: 12, overBy: 9, status: 'review' })
			)
		).toBe(false);
	});
});

describe('createAdvancePhaseTool', () => {
	const input = {
		currentPhase: 'rising-action',
		nextPhase: 'climax',
		justification: 'The phase work is done',
		numberOfPhaseEventsElaborated: 1,
		narrativeCompletionScore: MILESTONE_THRESHOLD,
		playerDivergenceScore: DIVERGENCE_THRESHOLD,
	} as const;

	const PHASE_POSITIONS: { label: string; pacing: PhasePacing | null }[] = [
		{ label: 'early within the allocation', pacing: makePacing({ scenesInPhase: 1, overBy: 0, status: 'within' }) },
		{ label: 'mid within the allocation', pacing: makePacing({ scenesInPhase: 4, overBy: 0, status: 'within' }) },
		{ label: 'late and over the allocation', pacing: makePacing({ scenesInPhase: 13, overBy: 1, status: 'over' }) },
		{ label: 'over-budget in review', pacing: LATE_OVERRUN },
		{
			label: 'pacing unavailable',
			pacing: makePacing({ referenceScenes: null, scenesInPhase: null, overBy: null, graceScenes: null, status: 'unavailable' }),
		},
		{ label: 'no pacing snapshot', pacing: null },
	];

	beforeEach(() => {
		vi.clearAllMocks();
	});

	function executeTool(toolDef: ReturnType<typeof createAdvancePhaseTool>, toolInput: Record<string, unknown>) {
		const execute = toolDef.execute as unknown as (input: Record<string, unknown>, options: unknown) => Promise<{ result: string }>;
		return execute(toolInput, {});
	}

	it.each(PHASE_POSITIONS)('makes the same decision from identical evidence at $label', async ({ pacing }) => {
		const blocked = createAdvancePhaseTool(makeActLine(pacing), createPhaseAdvanceTracker());
		expect(await executeTool(blocked, { ...input, numberOfPhaseEventsElaborated: 0 })).toEqual({
			result: 'tools.advancePhase.messages.advancementBlocked',
		});

		const narrativeOnly = createAdvancePhaseTool(makeActLine(pacing), createPhaseAdvanceTracker());
		expect(await executeTool(narrativeOnly, { ...input, playerDivergenceScore: 0 })).toEqual({
			result: 'tools.advancePhase.messages.success',
		});

		const divergenceOnly = createAdvancePhaseTool(makeActLine(pacing), createPhaseAdvanceTracker());
		expect(await executeTool(divergenceOnly, { ...input, narrativeCompletionScore: 0 })).toEqual({
			result: 'tools.advancePhase.messages.success',
		});

		const bothWeak = createAdvancePhaseTool(makeActLine(pacing), createPhaseAdvanceTracker());
		expect(await executeTool(bothWeak, { ...input, narrativeCompletionScore: 6.9, playerDivergenceScore: 5.9 })).toEqual({
			result: 'tools.advancePhase.messages.advancementBlocked',
		});
	});

	it('blocks an over-budget transition when narrative evidence is missing and records nothing', async () => {
		const tracker = createPhaseAdvanceTracker();
		const toolDef = createAdvancePhaseTool(makeActLine(LATE_OVERRUN), tracker);
		const result = await executeTool(toolDef, { ...input, numberOfPhaseEventsElaborated: 0 });

		expect(result).toEqual({ result: 'tools.advancePhase.messages.advancementBlocked' });
		expect(tracker.getAdvancedToPhase()).toBeUndefined();
		expect(recordActPhaseTransition).not.toHaveBeenCalled();
	});

	it('records the transition in the tracker without writing SQLite when the Writer supplies sufficient narrative evidence', async () => {
		const tracker = createPhaseAdvanceTracker();
		const toolDef = createAdvancePhaseTool(makeActLine(LATE_OVERRUN), tracker);
		const result = await executeTool(toolDef, input);

		expect(result).toEqual({ result: 'tools.advancePhase.messages.success' });
		expect(tracker.getAdvancedToPhase()).toBe('climax');
		expect(recordActPhaseTransition).not.toHaveBeenCalled();
	});

	it('rejects a duplicate advance within the same turn and allows re-advance after reset', async () => {
		const tracker = createPhaseAdvanceTracker();
		const toolDef = createAdvancePhaseTool(makeActLine(LATE_OVERRUN), tracker);

		expect(await executeTool(toolDef, input)).toEqual({ result: 'tools.advancePhase.messages.success' });
		expect(await executeTool(toolDef, input)).toEqual({ result: 'tools.advancePhase.messages.alreadyAdvanced' });
		expect(tracker.getAdvancedToPhase()).toBe('climax');
		expect(recordActPhaseTransition).not.toHaveBeenCalled();

		tracker.reset();
		expect(tracker.getAdvancedToPhase()).toBeUndefined();
		expect(await executeTool(toolDef, input)).toEqual({ result: 'tools.advancePhase.messages.success' });
		expect(tracker.getAdvancedToPhase()).toBe('climax');
		expect(recordActPhaseTransition).not.toHaveBeenCalled();
	});

	it('exposes the tracker-backed advance-phase tool via buildAdvancePhaseTools', async () => {
		const tracker = createPhaseAdvanceTracker();
		const tools = buildAdvancePhaseTools(makeActLine(LATE_OVERRUN), tracker);
		const toolDef = tools['advance-phase'] as unknown as ReturnType<typeof createAdvancePhaseTool>;

		const result = await executeTool(toolDef, input);

		expect(result).toEqual({ result: 'tools.advancePhase.messages.success' });
		expect(tracker.getAdvancedToPhase()).toBe('climax');
		expect(recordActPhaseTransition).not.toHaveBeenCalled();
	});
});
