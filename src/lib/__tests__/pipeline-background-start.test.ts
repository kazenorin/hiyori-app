import { describe, it, expect, vi, beforeEach } from 'vitest';

// Provider prompt caches are only populated once a request completes, so a background
// chain started concurrently with the Writer misses the shared Tier 0–2 prefix cache.
// These tests pin the per-mode ordering: parallelAfterWriter waits for the Writer,
// parallelWithWriter starts immediately, singleThreaded waits for the GM template fitter.

const order: string[] = [];
let writerDeferred: { promise: Promise<void>; resolve: () => void };
let reconciliationDeferred: { promise: Promise<void>; resolve: () => void };
let writerBehavior: 'resolve' | 'throw' = 'resolve';
let gmFitterDeferred: { promise: Promise<void>; resolve: () => void };
let effectiveMode: 'singleThreaded' | 'parallelAfterWriter' | 'parallelWithWriter' = 'parallelAfterWriter';

function makeDeferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => (resolve = r));
	return { promise, resolve };
}

vi.mock('#lib/localization/index.ts', () => ({ ls: (k: string) => k, t: (k: string) => k }));
vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: { parallelRun: 'auto' },
	isReviewerEnabled: () => true,
	isQuickReview: () => false,
	isPlotPlannerEnabled: () => true,
	getReevaluationFrequency: () => 5,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
	isPhraseHighlightingEnabled: () => false,
}));
vi.mock('#lib/ai/chat/pipeline-config.ts', () => ({
	buildPipelineProviderConfigs: () => ({}),
	resolveParallelRunMode: () => effectiveMode,
}));
vi.mock('#lib/ai/tools/tools.ts', () => ({ buildTools: vi.fn(async () => ({})) }));
vi.mock('#lib/ai/pipeline/prompt-loader.ts', () => ({
	loadPrompts: vi.fn(async () => new Proxy({}, { get: () => '' })),
}));
vi.mock('#lib/ai/pipeline/phase-executor.ts', () => ({
	aggregateMetadata: (_a: unknown, b: unknown) => b,
	aggregateMetadataFromPhases: () => undefined,
}));

vi.mock('#lib/ai/pipeline/runners.ts', () => ({
	defaultTargetWordCount: 400,
	getEndingLabel: () => 'ending',
	maybeExtractImportantPhrases: vi.fn(),
	runWriterPhase: vi.fn(async (_ctx: unknown, state: Record<string, unknown>) => {
		order.push('writer-start');
		await writerDeferred.promise;
		if (writerBehavior === 'throw') throw new Error('writer provider down');
		order.push('writer-end');
		return { ...state, writerOutput: 'draft' };
	}),
	runReconciliationPhase: vi.fn(async (_ctx: unknown, state: Record<string, unknown>) => {
		order.push('reconciliation-start');
		await reconciliationDeferred.promise;
		order.push('reconciliation-end');
		return { ...state, writerOutput: 'locked draft', editorOutput: 'locked draft' };
	}),
	runReviewerEditorPhases: vi.fn(async (_ctx: unknown, state: Record<string, unknown>) => {
		order.push('reviewer-editor');
		return { ...state, editorOutput: 'edited' };
	}),
	runEditorTemplateFitter: vi.fn(async (_ctx: unknown, state: Record<string, unknown>) => state),
	runGamePhases: vi.fn(async (_ctx: unknown, state: Record<string, unknown>) => {
		order.push('game');
		return {
			...state,
			gameMasterOutput: 'gm',
			scenePlot: 'plot',
			gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Continue'] },
		};
	}),
	runGmTemplateFitter: vi.fn(async (_ctx: unknown, state: Record<string, unknown>) => {
		order.push('gm-fitter-start');
		await gmFitterDeferred.promise;
		order.push('gm-fitter-end');
		return state;
	}),
}));

vi.mock('#lib/ai/pipeline/summarizer.ts', () => ({
	runBackgroundPhases: vi.fn(async () => {
		order.push('background-start');
		return {};
	}),
}));

import { runPipeline } from '#lib/ai/pipeline/index.ts';
import { GM_DECISIONS_MISSING_ERROR } from '#lib/ai/pipeline/gm-output-validation.ts';
import { runBackgroundPhases } from '#lib/ai/pipeline/summarizer.ts';
import {
	runEditorTemplateFitter,
	runGmTemplateFitter,
	runReconciliationPhase,
	runReviewerEditorPhases,
	runWriterPhase,
} from '#lib/ai/pipeline/runners.ts';
import type { PipelineInput } from '#lib/ai/pipeline/types.ts';

const runBackgroundPhasesMock = vi.mocked(runBackgroundPhases);
const runWriterPhaseMock = vi.mocked(runWriterPhase);
const runReconciliationPhaseMock = vi.mocked(runReconciliationPhase);
const runReviewerEditorPhasesMock = vi.mocked(runReviewerEditorPhases);
const runEditorTemplateFitterMock = vi.mocked(runEditorTemplateFitter);

const RECONCILIATION = { sceneTitle: 'Title', background: '', narrativeBody: 'Body', cg: '' };

function makeInput(initialState?: Record<string, unknown>, reliveReconciliation?: typeof RECONCILIATION): PipelineInput {
	return {
		execution: {
			abortSignal: new AbortController().signal,
			callbacks: {
				onPhaseStart: vi.fn(),
				onPhaseStream: vi.fn(),
				onPhaseRetry: vi.fn(),
				onPhaseComplete: vi.fn(),
				onError: vi.fn(),
				onAllComplete: vi.fn(),
			},
		},
		story: { storyId: 'story-1', storyName: 'Story', actLine: { id: 'line-1' } },
		assistant: { messageId: 'msg-1', messageSequence: 1 },
		completedScenes: 15,
		player: { playerResponse: 'continue', playerMessageId: 'player-1' },
		context: {},
		initialState,
		...(reliveReconciliation && { reliveReconciliation }),
	} as unknown as PipelineInput;
}

/** Flush pending microtasks so started-but-unawaited phases register their order. */
async function flush(): Promise<void> {
	for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
	order.length = 0;
	writerBehavior = 'resolve';
	effectiveMode = 'parallelAfterWriter';
	writerDeferred = makeDeferred();
	reconciliationDeferred = makeDeferred();
	reconciliationDeferred.resolve();
	gmFitterDeferred = makeDeferred();
	gmFitterDeferred.resolve();
	vi.clearAllMocks();
});

describe('runPipeline background-phase start ordering', () => {
	it('does not start the background chain until the Writer completes', async () => {
		const run = runPipeline(makeInput());
		await flush();
		expect(order).toContain('writer-start');
		expect(order).not.toContain('writer-end');
		expect(runBackgroundPhasesMock).not.toHaveBeenCalled();

		writerDeferred.resolve();
		await flush();
		expect(order).toContain('writer-end');
		expect(runBackgroundPhasesMock).toHaveBeenCalledTimes(1);
		expect(order.indexOf('background-start')).toBeGreaterThan(order.indexOf('writer-end'));

		await run;
		expect(order.indexOf('background-start')).toBeLessThan(order.indexOf('reviewer-editor'));
	});

	it('starts the background chain immediately when the Writer output is cached (resume)', async () => {
		const run = runPipeline(makeInput({ writerOutput: 'cached draft' }));
		await flush();
		expect(runWriterPhaseMock).not.toHaveBeenCalled();
		expect(runBackgroundPhasesMock).toHaveBeenCalledTimes(1);
		await run;
		expect(order.indexOf('background-start')).toBeLessThan(order.indexOf('reviewer-editor'));
	});

	it('does not start the background chain when the Writer fails', async () => {
		writerBehavior = 'throw';
		const run = runPipeline(makeInput());
		writerDeferred.resolve();
		await expect(run).rejects.toThrow('writer provider down');
		expect(runBackgroundPhasesMock).not.toHaveBeenCalled();
	});
});

describe('runPipeline parallelWithWriter mode', () => {
	it('starts the background chain before the Writer completes', async () => {
		effectiveMode = 'parallelWithWriter';
		const run = runPipeline(makeInput());
		await flush();
		expect(order).toContain('writer-start');
		expect(order).not.toContain('writer-end');
		expect(runBackgroundPhasesMock).toHaveBeenCalledTimes(1);
		expect(order.indexOf('background-start')).toBeLessThan(order.indexOf('writer-start'));
		writerDeferred.resolve();
		await run;
	});

	it('starts the background chain even when the Writer later fails', async () => {
		effectiveMode = 'parallelWithWriter';
		writerBehavior = 'throw';
		const run = runPipeline(makeInput());
		await flush();
		expect(runBackgroundPhasesMock).toHaveBeenCalledTimes(1);
		writerDeferred.resolve();
		await expect(run).rejects.toThrow('writer provider down');
	});
});

describe('runPipeline singleThreaded mode', () => {
	it('does not start the background chain until the GM template fitter completes', async () => {
		effectiveMode = 'singleThreaded';
		gmFitterDeferred = makeDeferred();
		const run = runPipeline(makeInput());
		await flush();
		writerDeferred.resolve();
		await flush();
		expect(order).toContain('gm-fitter-start');
		expect(order).not.toContain('gm-fitter-end');
		expect(runBackgroundPhasesMock).not.toHaveBeenCalled();

		gmFitterDeferred.resolve();
		await run;
		expect(runBackgroundPhasesMock).toHaveBeenCalledTimes(1);
		expect(order.indexOf('background-start')).toBeGreaterThan(order.indexOf('gm-fitter-end'));
	});
});

describe('runPipeline Game Master decision guard', () => {
	it('rejects the run instead of finalizing when no decisions were produced', async () => {
		const input = makeInput();
		vi.mocked(runGmTemplateFitter).mockImplementationOnce(async (_ctx, state) => ({ ...state, gameData: null }));

		const run = runPipeline(input);
		writerDeferred.resolve();

		await expect(run).rejects.toThrow(GM_DECISIONS_MISSING_ERROR);
		expect(input.execution.callbacks.onAllComplete).not.toHaveBeenCalled();
	});
});

describe('runPipeline relive reconciliation phase', () => {
	it('runs RECONCILIATION instead of Writer/Reviewer/Editor, skips Editor Template Fitter, and starts background phases after it', async () => {
		reconciliationDeferred = makeDeferred();
		const run = runPipeline(makeInput(undefined, RECONCILIATION));
		await flush();
		expect(runReconciliationPhaseMock).toHaveBeenCalledTimes(1);
		expect(order).toContain('reconciliation-start');
		expect(order).not.toContain('reconciliation-end');
		expect(runBackgroundPhasesMock).not.toHaveBeenCalled();

		reconciliationDeferred.resolve();
		await flush();
		expect(order).toContain('reconciliation-end');
		expect(runBackgroundPhasesMock).toHaveBeenCalledTimes(1);
		expect(order.indexOf('background-start')).toBeGreaterThan(order.indexOf('reconciliation-end'));

		await run;
		expect(runWriterPhaseMock).not.toHaveBeenCalled();
		expect(runReviewerEditorPhasesMock).not.toHaveBeenCalled();
		expect(runEditorTemplateFitterMock).not.toHaveBeenCalled();
		expect(order).toContain('game');
	});

	it('seeds editor output from a legacy cached writer output on reconciliation resume without running reconciliation again', async () => {
		vi.mocked(runReviewerEditorPhases).mockImplementationOnce(async (_ctx, state) => ({
			...state,
			editorOutput: state.writerOutput,
		}));
		const run = runPipeline(makeInput({ writerOutput: 'cached locked draft' }, RECONCILIATION));
		await run;
		expect(runReconciliationPhaseMock).not.toHaveBeenCalled();
		expect(runWriterPhaseMock).not.toHaveBeenCalled();
		expect(runReviewerEditorPhasesMock).toHaveBeenCalledTimes(1);
		expect(runEditorTemplateFitterMock).not.toHaveBeenCalled();
	});
});
