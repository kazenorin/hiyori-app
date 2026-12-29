import { describe, it, expect, vi, beforeEach } from 'vitest';

const flags = vi.hoisted(() => ({
	reviewerEnabled: true,
	quickReview: false,
	plotPlannerEnabled: true,
	reevalFrequency: 5,
}));

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string) => key,
	t: (key: string) => key,
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	isReviewerEnabled: () => flags.reviewerEnabled,
	isQuickReview: () => flags.quickReview,
	isPlotPlannerEnabled: () => flags.plotPlannerEnabled,
	getReevaluationFrequency: () => flags.reevalFrequency,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
	isPhraseHighlightingEnabled: () => false,
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

vi.mock('#lib/ai/tools/tools.ts', () => ({
	guardToolsForPhase: (tools: unknown) => tools,
}));

vi.mock('#lib/ai/reviewer-output-parser.ts', () => ({
	reviewerAcceptsAsIs: vi.fn(() => false),
}));

vi.mock('#lib/ai/pipeline/phase-executor.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/pipeline/phase-executor.ts')>();
	return { ...actual, executeStreamingPhase: vi.fn() };
});

import { executeStreamingPhase } from '#lib/ai/pipeline/phase-executor.ts';
import { aggregateMetadataFromPhases } from '#lib/ai/pipeline/phase-executor.ts';
import {
	runReviewerEditorPhases,
	runGamePhases,
	executeGmPhase,
	runGmTemplateFitter,
	type PipelineRunContext,
	type TrackPhase,
} from '#lib/ai/pipeline/runners.ts';
import {
	assertGmDecisions,
	assertGmOutput,
	GM_DECISIONS_MISSING_ERROR,
	GM_OUTPUT_MISSING_ERROR,
} from '#lib/ai/pipeline/gm-output-validation.ts';
import { reviewerAcceptsAsIs } from '#lib/ai/reviewer-output-parser.ts';
import type { PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import type { PhaseMetadata } from '#lib/ai/chat-stream.ts';
import type { ActLineContext } from '#lib/ai/pipeline/types.ts';
import { assembleVariables, createNarrativeOverrides } from '#lib/ai/narrative-types.ts';
import { parseContent } from '#lib/utils/chat-stream-parser/parser.ts';
import { decisionsHeader } from '#lib/definitions/common-headers.ts';

const executeStreamingPhaseMock = vi.mocked(executeStreamingPhase);
const reviewerAcceptsAsIsMock = vi.mocked(reviewerAcceptsAsIs);

function makeMetadata(): StreamResultMetadata {
	return {
		finishReason: 'stop',
		usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
		durationMs: 10,
		models: new Set(['m']),
	};
}

/** Mock implementation: patches state per phase and records which phases ran. */
function mockPhases(patches: Record<string, Partial<PipelineState>>): string[] {
	const ranPhases: string[] = [];
	executeStreamingPhaseMock.mockImplementation(async (params, state) => {
		ranPhases.push(params.phaseName);
		return {
			state: { ...state, ...(patches[params.phaseName] ?? {}) },
			streamState: { content: '', reasoning: null, variables: null },
			metadata: makeMetadata(),
		};
	});
	return ranPhases;
}

function makeActLine(overrides: Partial<ActLineContext> = {}): ActLineContext {
	return {
		id: 'line-1',
		actId: 'act-1',
		name: 'Main Line',
		isMainLine: true,
		createdAt: 0,
		plotMode: 'guidance',
		currentActPhase: null,
		actPhaseBoundaries: [],
		lastPlotGeneration: null,
		actNumber: 1,
		phasePacing: null,
		currentScene: 2,
		...overrides,
	} as ActLineContext;
}

function makeCtx(actLineOverrides: Partial<ActLineContext> = {}, completedScenes = 1): PipelineRunContext {
	return {
		sharedParams: {
			abortSignal: new AbortController().signal,
			callbacks: {
				onPhaseStart: vi.fn(),
				onPhaseStream: vi.fn(),
				onPhaseRetry: vi.fn(),
				onPhaseComplete: vi.fn(),
				onError: vi.fn(),
				onAllComplete: vi.fn(),
			},
			retryConfig: { retryCount: 0, backoffIntervalSeconds: 0 },
		},
		providerConfigs: {
			plotPlanner: undefined,
			writer: undefined,
			reviewer: undefined,
			editor: undefined,
			gameMaster: undefined,
			summarizer: undefined,
			minorTaskAgent: undefined,
		},
		prompts: {
			generalInstructions: '',
			mainChatSystemPrompt: '',
			writerOutputTemplate: '',
			writerRole: '',
			characterNamingRules: '',
			guidanceWriterExtractionPrompt: '',
			phaseEventWriterExtractionPrompt: '',
			epilogueWriterExtractionPrompt: '',
			reliveReconciliationPrompt: '',
			reviewerExtractionPrompt: '',
			quickReviewerExtractionPrompt: '',
			editorExtractionPrompt: '',
			guidancePlotPlannerExtractionPrompt: '',
			phaseEventPlotPlannerExtractionPrompt: '',
			guidanceGameMasterExtractionPrompt: '',
			phaseEventGameMasterExtractionPrompt: '',
		},
		effectiveTargetWordCount: '400',
		currentScene: String(completedScenes + 1),
		completedScenes,
		directorNotes: '',
		skipReviewerEditor: false,
		// runGamePhases carry-forward reads previousScenePlot; other gates ignore content.
		previousScenePlot: 'previous plot',
		tools: undefined,
		story: { storyId: 'story-1', storyName: 'Story', actLine: makeActLine(actLineOverrides) },
		assistant: { messageId: 'msg-1', messageSequence: 1 },
		narrativeOverrides: createNarrativeOverrides(),
		context: {
			worldContent: '',
			actPlot: '',
			previousActSummaries: [],
			summarizationPoint: 0,
			characterProfiles: [],
			actSummaryAtSP: '',
			scenesSections: [],
			plotMode: 'guidance',
		},
		compression: { completedScenes, newActSummary: undefined, attemptCount: 0, successCount: 0 },
	};
}

function makeTrackPhase(): { trackPhase: TrackPhase; tracked: string[] } {
	const tracked: string[] = [];
	const trackPhase: TrackPhase = (phaseName, result) => {
		tracked.push(phaseName);
		return result.state;
	};
	return { trackPhase, tracked };
}

beforeEach(() => {
	vi.clearAllMocks();
	flags.reviewerEnabled = true;
	flags.quickReview = false;
	flags.plotPlannerEnabled = true;
	flags.reevalFrequency = 5;
	reviewerAcceptsAsIsMock.mockReturnValue(false);
});

describe('aggregateMetadataFromPhases', () => {
	const entry = (over: Partial<PhaseMetadata> = {}): PhaseMetadata => ({
		phaseName: 'WRITER',
		model: 'model-a',
		finishReason: 'stop',
		inputTokens: 10,
		outputTokens: 20,
		totalTokens: 30,
		durationMs: 100,
		...over,
	});

	it('returns undefined for an empty list', () => {
		expect(aggregateMetadataFromPhases([])).toBeUndefined();
	});

	it('sums usage and duration across phases and keeps the last finish reason', () => {
		const result = aggregateMetadataFromPhases([
			entry({ phaseName: 'WRITER', finishReason: 'length' }),
			entry({ phaseName: 'EDITOR', model: 'model-b', finishReason: 'stop', cacheReadTokens: 5 }),
		]);
		expect(result).toBeDefined();
		expect(result!.usage.inputTokens).toBe(20);
		expect(result!.usage.outputTokens).toBe(40);
		expect(result!.usage.totalTokens).toBe(60);
		expect(result!.durationMs).toBe(200);
		expect(result!.finishReason).toBe('stop');
		expect(result!.usage.cacheReadTokens).toBe(5);
		expect([...result!.models].sort()).toEqual(['model-a', 'model-b']);
	});

	it('omits unknown models and undefined cache tokens', () => {
		const result = aggregateMetadataFromPhases([entry({ model: 'unknown' })]);
		expect(result!.models.size).toBe(0);
		expect(result!.usage.cacheReadTokens).toBeUndefined();
	});
});

describe('runReviewerEditorPhases resume gates', () => {
	it('runs reviewer and editor on a fresh run', async () => {
		const ran = mockPhases({ REVIEWER: { reviewerOutput: 'review' }, EDITOR: { editorOutput: 'edited', editorVariables: null } });
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = { writerOutput: 'draft' };

		const result = await runReviewerEditorPhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual(['REVIEWER', 'EDITOR']);
		expect(tracked).toEqual(['REVIEWER', 'EDITOR']);
		expect(result.editorOutput).toBe('edited');
	});

	it('skips the reviewer when its output is cached, still runs the editor', async () => {
		const ran = mockPhases({ EDITOR: { editorOutput: 'edited' } });
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = { writerOutput: 'draft', reviewerOutput: 'cached review' };

		const result = await runReviewerEditorPhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual(['EDITOR']);
		expect(tracked).toEqual(['EDITOR']);
		expect(result.editorOutput).toBe('edited');
		expect(result.reviewerOutput).toBe('cached review');
	});

	it('skips both phases when the editor output is cached', async () => {
		const ran = mockPhases({});
		const { trackPhase } = makeTrackPhase();
		const state: PipelineState = { writerOutput: 'draft', reviewerOutput: 'review', editorOutput: 'edited' };

		const result = await runReviewerEditorPhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(result).toBe(state);
	});

	it('seeds editor from cached writer output when the reviewer is disabled', async () => {
		flags.reviewerEnabled = false;
		const ran = mockPhases({});
		const { trackPhase } = makeTrackPhase();
		const state: PipelineState = { writerOutput: 'draft' };

		const result = await runReviewerEditorPhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(result.editorOutput).toBe('draft');
	});

	it('accepts as-is from a cached review without running the editor', async () => {
		reviewerAcceptsAsIsMock.mockReturnValue(true);
		const ran = mockPhases({});
		const { trackPhase } = makeTrackPhase();
		const state: PipelineState = { writerOutput: 'draft', reviewerOutput: 'accept as-is review' };

		const result = await runReviewerEditorPhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(result.editorOutput).toBe('draft');
		expect(result.editorReasoning).toBeNull();
	});
});

describe('runGamePhases resume gates', () => {
	it('runs GM and Plot Planner concurrently on a fresh run', async () => {
		const ran = mockPhases({ GAME_MASTER: { gameMasterOutput: 'gm' }, PLOT_PLANNER: { scenePlot: 'next plot' } });
		const { trackPhase, tracked } = makeTrackPhase();

		const result = await runGamePhases(makeCtx(), {}, trackPhase);

		expect(ran.sort()).toEqual(['GAME_MASTER', 'PLOT_PLANNER']);
		expect(tracked.sort()).toEqual(['GAME_MASTER', 'PLOT_PLANNER']);
		expect(result.scenePlot).toBe('next plot');
	});

	it('forces Plot Planner before GM sequentially on a phase-advance turn even when the re-evaluation frequency has not elapsed', async () => {
		const order: string[] = [];
		const gmBaseStates: PipelineState[] = [];
		executeStreamingPhaseMock.mockImplementation(async (params, state) => {
			order.push(params.phaseName);
			if (params.phaseName === 'GAME_MASTER') gmBaseStates.push(state);
			const patch: Partial<PipelineState> =
				params.phaseName === 'GAME_MASTER' ? { gameMasterOutput: 'gm' } : { scenePlot: 'new phase plan' };
			return {
				state: { ...state, ...patch },
				streamState: { content: '', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});
		const { trackPhase, tracked } = makeTrackPhase();
		flags.reevalFrequency = 5;
		const ctx = makeCtx({ plotMode: 'phaseEvent', lastPlotGeneration: 2 }, 2);
		const state: PipelineState = { advancedToPhase: 'climax' };

		const result = await runGamePhases(ctx, state, trackPhase);

		expect(order).toEqual(['PLOT_PLANNER', 'GAME_MASTER']);
		expect(tracked).toEqual(['PLOT_PLANNER', 'GAME_MASTER']);
		expect(gmBaseStates[0]?.scenePlot).toBe('new phase plan');
		expect(result.scenePlot).toBe('new phase plan');
		expect(result.gameMasterOutput).toBe('gm');
	});

	it('keeps GM and Plot Planner concurrent on non-advance turns', async () => {
		let releaseGm!: () => void;
		let releasePlot!: () => void;
		const gmGate = new Promise<void>((resolve) => (releaseGm = resolve));
		const plotGate = new Promise<void>((resolve) => (releasePlot = resolve));
		const started: string[] = [];
		executeStreamingPhaseMock.mockImplementation(async (params, state) => {
			started.push(params.phaseName);
			if (params.phaseName === 'GAME_MASTER') {
				await gmGate;
				return {
					state: { ...state, gameMasterOutput: 'gm' },
					streamState: { content: '', reasoning: null, variables: null },
					metadata: makeMetadata(),
				};
			}
			await plotGate;
			return {
				state: { ...state, scenePlot: 'plot' },
				streamState: { content: '', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});
		const { trackPhase } = makeTrackPhase();
		flags.reevalFrequency = 5;
		const ctx = makeCtx({ plotMode: 'phaseEvent', lastPlotGeneration: null }, 2);

		const runPromise = runGamePhases(ctx, {}, trackPhase);
		await new Promise((resolve) => setTimeout(resolve, 10));
		const startedBeforeRelease = [...started].sort();
		releaseGm();
		releasePlot();
		const result = await runPromise;

		expect(startedBeforeRelease).toEqual(['GAME_MASTER', 'PLOT_PLANNER']);
		expect(result.gameMasterOutput).toBe('gm');
		expect(result.scenePlot).toBe('plot');
	});

	it('keeps the completed concurrent phase cached when its sibling fails', async () => {
		executeStreamingPhaseMock.mockImplementation(async (params) => {
			if (params.phaseName === 'GAME_MASTER') throw new Error('gm provider down');
			return {
				state: { scenePlot: 'planned anyway' },
				streamState: { content: '', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});
		const { trackPhase, tracked } = makeTrackPhase();

		await expect(runGamePhases(makeCtx(), {}, trackPhase)).rejects.toThrow('gm provider down');
		// The Plot Planner finished before the GM failed; its commit must not be lost.
		expect(tracked).toContain('PLOT_PLANNER');
		expect(tracked).not.toContain('GAME_MASTER');
	});

	it('runs GM only and carries forward the previous plot when the re-evaluation frequency has not elapsed', async () => {
		const ran = mockPhases({ GAME_MASTER: { gameMasterOutput: 'gm' } });
		const { trackPhase } = makeTrackPhase();
		// phaseEvent mode with a recent plot generation: planner must not run
		const ctx = makeCtx({ plotMode: 'phaseEvent', lastPlotGeneration: 1 }, 2);

		const result = await runGamePhases(ctx, {}, trackPhase);

		expect(ran).toEqual(['GAME_MASTER']);
		expect(result.scenePlot).toBe('previous plot');
	});

	it('leaves scenePlot undefined when the Plot Planner is disabled', async () => {
		flags.plotPlannerEnabled = false;
		const ran = mockPhases({ GAME_MASTER: { gameMasterOutput: 'gm' } });
		const { trackPhase } = makeTrackPhase();

		const result = await runGamePhases(makeCtx(), {}, trackPhase);

		expect(ran).toEqual(['GAME_MASTER']);
		expect(result.scenePlot).toBeUndefined();
	});

	it('runs only the Plot Planner when GM output is cached (resume)', async () => {
		const ran = mockPhases({ PLOT_PLANNER: { scenePlot: 'next plot' } });
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = { gameMasterOutput: 'cached gm' };

		const result = await runGamePhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual(['PLOT_PLANNER']);
		expect(tracked).toEqual(['PLOT_PLANNER']);
		expect(result.gameMasterOutput).toBe('cached gm');
		expect(result.scenePlot).toBe('next plot');
	});

	it('reruns GM when cached raw output is blank and no decisions were saved', async () => {
		flags.plotPlannerEnabled = false;
		const ran = mockPhases({
			GAME_MASTER: {
				gameMasterOutput: 'fresh gm',
				gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Play on'] },
			},
		});
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = { gameMasterOutput: ' \n\t ' };

		const result = await runGamePhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual(['GAME_MASTER']);
		expect(tracked).toEqual(['GAME_MASTER']);
		expect(result.gameMasterOutput).toBe('fresh gm');
		expect(result.gameData?.decisions).toEqual(['Play on']);
	});

	it('does not rerun GM when cached raw output is blank but decisions are already valid', async () => {
		flags.plotPlannerEnabled = false;
		const ran = mockPhases({});
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = {
			gameMasterOutput: '   ',
			gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Use the saved choice'] },
		};

		const result = await runGamePhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(tracked).toEqual([]);
		expect(result).toBe(state);
	});

	it('does not rerun GM for non-blank cached raw output whose decisions still need fitting', async () => {
		flags.plotPlannerEnabled = false;
		const ran = mockPhases({});
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = {
			gameMasterOutput: 'non-blank unstructured GM response',
			gameData: { activePlotThreads: [], decisionContext: null, decisions: [] },
		};

		const result = await runGamePhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(tracked).toEqual([]);
		expect(result).toBe(state);
	});

	it('carries forward the plot on resume when GM is cached but the re-evaluation frequency has not elapsed', async () => {
		const ran = mockPhases({});
		const { trackPhase } = makeTrackPhase();
		const ctx = makeCtx({ plotMode: 'phaseEvent', lastPlotGeneration: 1 }, 2);
		const state: PipelineState = { gameMasterOutput: 'cached gm' };

		const result = await runGamePhases(ctx, state, trackPhase);

		expect(ran).toEqual([]);
		expect(result.scenePlot).toBe('previous plot');
	});

	it('leaves scenePlot undefined on resume when GM is cached and the Plot Planner is disabled', async () => {
		flags.plotPlannerEnabled = false;
		const ran = mockPhases({});
		const { trackPhase } = makeTrackPhase();
		const state: PipelineState = { gameMasterOutput: 'cached gm' };

		const result = await runGamePhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(result.scenePlot).toBeUndefined();
	});

	it('keeps the carried-forward empty plot on resume instead of re-running the planner', async () => {
		const ran = mockPhases({});
		const { trackPhase } = makeTrackPhase();
		// GM-only run cached scenePlot = '' (carry-forward); planner must not run again
		const state: PipelineState = { gameMasterOutput: 'cached gm', scenePlot: '' };

		const result = await runGamePhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(result).toBe(state);
	});

	it('skips everything when both outputs are cached', async () => {
		const ran = mockPhases({});
		const { trackPhase } = makeTrackPhase();
		const state: PipelineState = { gameMasterOutput: 'gm', scenePlot: 'plot' };

		const result = await runGamePhases(makeCtx(), state, trackPhase);

		expect(ran).toEqual([]);
		expect(result).toBe(state);
	});
});

describe('runGmTemplateFitter output validation', () => {
	it('skips the fitter when the GM output already yielded decisions', async () => {
		const { trackPhase, tracked } = makeTrackPhase();
		const state: PipelineState = {
			gameMasterOutput: 'GM response with a readable decisions list',
			gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Keep the appointment'] },
		};

		const result = await runGmTemplateFitter(makeCtx(), state, trackPhase);

		expect(executeStreamingPhaseMock).not.toHaveBeenCalled();
		expect(tracked).toEqual([]);
		expect(result).toBe(state);
	});

	it('does not track the phase when validation rejects every attempt', async () => {
		executeStreamingPhaseMock.mockRejectedValueOnce(new Error(GM_DECISIONS_MISSING_ERROR));
		const { trackPhase, tracked } = makeTrackPhase();

		await expect(
			runGmTemplateFitter(
				makeCtx(),
				{ editorOutput: 'Edited scene.', gameMasterOutput: 'unrepairable GM response', gameData: null },
				trackPhase
			)
		).rejects.toThrow(GM_DECISIONS_MISSING_ERROR);
		expect(tracked).toEqual([]);
	});

	it('accepts a fenced repair response with decisions and rejects a candidate without them', async () => {
		let validateState: ((candidate: PipelineState) => void) | undefined;
		const fencedFitterResponse = ['```markdown', `## ${decisionsHeader()}`, '', '- Keep the appointment', '- Bring Sable', '```'].join(
			'\n'
		);

		executeStreamingPhaseMock.mockImplementationOnce(async (params, state) => {
			validateState = params.validateState;
			const parsed = parseContent<Record<string, unknown>>(fencedFitterResponse, params.descriptors);
			const streamState = {
				content: fencedFitterResponse,
				reasoning: null,
				variables: assembleVariables(parsed),
			};
			const candidate = { ...state, ...params.buildStateUpdate(streamState) };
			params.validateState?.(candidate);
			return { state: candidate, streamState, metadata: makeMetadata() };
		});
		const { trackPhase, tracked } = makeTrackPhase();

		const result = await runGmTemplateFitter(
			makeCtx(),
			{ editorOutput: 'Edited scene.', gameMasterOutput: 'unstructured raw GM response', gameData: null },
			trackPhase
		);

		expect(validateState).toBe(assertGmDecisions);
		expect(result.gameData?.decisions).toEqual(['Keep the appointment', 'Bring Sable']);
		expect(tracked).toEqual(['GM_TEMPLATE_FITTER']);
		expect(() => validateState?.(noDecisionsState())).toThrow(GM_DECISIONS_MISSING_ERROR);
		expect(() => validateState?.({ gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Proceed'] } })).not.toThrow();
	});
});

describe('executeGmPhase output validation', () => {
	it('passes a raw-output validator that rejects blank output but allows an unstructured reply to reach the fitter', async () => {
		let validateState: ((candidate: PipelineState) => void) | undefined;
		executeStreamingPhaseMock.mockImplementationOnce(async (params, state) => {
			validateState = params.validateState;
			return {
				state: { ...state, gameMasterOutput: 'unstructured GM reply' },
				streamState: { content: 'unstructured GM reply', reasoning: null, variables: null },
				metadata: makeMetadata(),
			};
		});

		await executeGmPhase(makeCtx(), { editorOutput: 'Edited scene.' });

		expect(validateState).toBe(assertGmOutput);
		expect(() => validateState?.({ gameMasterOutput: ' \n\t ' })).toThrow(GM_OUTPUT_MISSING_ERROR);
		expect(() => validateState?.({ gameMasterOutput: undefined })).toThrow(GM_OUTPUT_MISSING_ERROR);
		expect(() => validateState?.({ gameMasterOutput: 'unstructured GM reply', gameData: null })).not.toThrow();
		expect(() =>
			validateState?.({
				gameMasterOutput: 'GM reply whose headers need fitting',
				gameData: { activePlotThreads: ['An unresolved thread'], decisionContext: null, decisions: [] },
			})
		).not.toThrow();
	});
});

function noDecisionsState(): PipelineState {
	return { gameData: { activePlotThreads: [], decisionContext: null, decisions: [] } };
}
