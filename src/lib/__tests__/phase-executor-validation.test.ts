import { beforeEach, describe, expect, it, vi } from 'vitest';

const { streamWithRetryMock } = vi.hoisted(() => ({ streamWithRetryMock: vi.fn() }));

vi.mock('#lib/ai/chat-stream.ts', () => ({
	DEFAULT_RETRY_CONFIG: { retryCount: 2, backoffIntervalSeconds: 0 },
	streamWithRetry: streamWithRetryMock,
}));
vi.mock('#lib/ai/provider/provider.ts', () => ({ createModel: vi.fn() }));

import { executeStreamingPhase } from '#lib/ai/pipeline/phase-executor.ts';
import { assertGmDecisions, assertGmOutput, GM_DECISIONS_MISSING_ERROR } from '#lib/ai/pipeline/gm-output-validation.ts';
import type { PipelineState } from '#lib/ai/pipeline/types.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import type { StreamState } from '#lib/ai/chat-callbacks.ts';

const METADATA: StreamResultMetadata = {
	finishReason: 'stop',
	usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
	durationMs: 10,
	models: new Set(['test-model']),
};

const STREAM_STATE: StreamState = { content: 'model output', reasoning: null, variables: null };

function makeCallbacks() {
	return {
		onPhaseStart: vi.fn(),
		onPhaseStream: vi.fn(),
		onPhaseRetry: vi.fn(),
		onPhaseComplete: vi.fn(),
		onError: vi.fn(),
		onAllComplete: vi.fn(),
	};
}

function makeParams(overrides: Record<string, unknown> = {}) {
	return {
		phaseName: 'TEMPLATE_FITTER' as const,
		systemPrompt: '',
		messages: [],
		providerConfig: { id: 'test', model: 'test-model' } as never,
		abortSignal: new AbortController().signal,
		tools: undefined,
		callbacks: makeCallbacks(),
		retryConfig: { retryCount: 2, backoffIntervalSeconds: 0 },
		descriptors: [],
		buildStateUpdate: () => ({}),
		validateState: assertGmDecisions,
		...overrides,
	};
}

function noDecisions(): PipelineState {
	return { gameData: { activePlotThreads: [], decisionContext: null, decisions: [] } };
}

beforeEach(() => {
	streamWithRetryMock.mockReset();
	streamWithRetryMock.mockResolvedValue({
		state: STREAM_STATE,
		resultMetadata: Promise.resolve(METADATA),
	});
});

describe('executeStreamingPhase pre-commit validation', () => {
	it('retries invalid candidates within the existing budget and commits only the accepted candidate', async () => {
		const callbacks = makeCallbacks();
		let attempt = 0;

		const result = await executeStreamingPhase(
			{
				...makeParams({ callbacks }),
				buildStateUpdate: (): Partial<PipelineState> => {
					attempt++;
					if (attempt < 3) return { ...noDecisions(), scenePlot: 'rejected attempt' };
					return { gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Proceed'] } };
				},
			},
			{ editorOutput: 'existing output' }
		);

		expect(streamWithRetryMock).toHaveBeenCalledTimes(3);
		const requestedBudgets = streamWithRetryMock.mock.calls.map(
			(call) => (call[2] as { retryConfig: { retryCount: number } }).retryConfig.retryCount
		);
		expect(requestedBudgets).toEqual([2, 1, 0]);
		expect(callbacks.onPhaseStart).toHaveBeenCalledTimes(3);
		expect(callbacks.onPhaseComplete).toHaveBeenCalledTimes(1);
		expect(callbacks.onPhaseComplete.mock.calls[0][1].gameData?.decisions).toEqual(['Proceed']);
		expect(callbacks.onError).not.toHaveBeenCalled();
		expect(result.state.gameData?.decisions).toEqual(['Proceed']);
		expect(result.state.editorOutput).toBe('existing output');
		// Invalid candidates must not leak into the state used for the next attempt.
		expect(result.state.scenePlot).toBeUndefined();
	});

	it('throws after validation exhausts the budget without emitting completion', async () => {
		const callbacks = makeCallbacks();
		const validateState = vi.fn(assertGmDecisions);

		const run = executeStreamingPhase(
			{
				...makeParams({
					callbacks,
					validateState,
					retryConfig: { retryCount: 1, backoffIntervalSeconds: 0 },
					buildStateUpdate: noDecisions,
				}),
			},
			{ editorOutput: 'existing output' }
		);

		await expect(run).rejects.toThrow(GM_DECISIONS_MISSING_ERROR);

		expect(streamWithRetryMock).toHaveBeenCalledTimes(2);
		expect(validateState).toHaveBeenCalledTimes(2);
		expect(validateState.mock.calls[0][0]).toMatchObject({
			editorOutput: 'existing output',
			gameData: { decisions: [] },
		});
		expect(callbacks.onPhaseStart).toHaveBeenCalledTimes(2);
		expect(callbacks.onPhaseComplete).not.toHaveBeenCalled();
		expect(callbacks.onError).toHaveBeenCalledTimes(1);
		expect(callbacks.onError).toHaveBeenCalledWith('TEMPLATE_FITTER', expect.any(Error));
	});

	it('retries a blank Game Master response and accepts non-blank output with no decisions', async () => {
		const callbacks = makeCallbacks();
		let attempt = 0;

		const result = await executeStreamingPhase(
			{
				...makeParams({
					callbacks,
					phaseName: 'GAME_MASTER' as const,
					validateState: assertGmOutput,
				}),
				buildStateUpdate: (): Partial<PipelineState> => {
					attempt++;
					if (attempt === 1) {
						return {
							gameMasterOutput: ' \n\t ',
							gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Not accepted'] },
						};
					}
					return {
						gameMasterOutput: 'unstructured GM reply',
						gameData: { activePlotThreads: ['An unresolved thread'], decisionContext: null, decisions: [] },
					};
				},
			},
			{}
		);

		expect(streamWithRetryMock).toHaveBeenCalledTimes(2);
		expect(callbacks.onPhaseComplete).toHaveBeenCalledTimes(1);
		expect(callbacks.onPhaseComplete.mock.calls[0][1]).toMatchObject({
			gameMasterOutput: 'unstructured GM reply',
			gameData: { decisions: [] },
		});
		expect(callbacks.onError).not.toHaveBeenCalled();
		expect(result.state.gameMasterOutput).toBe('unstructured GM reply');
	});
});
