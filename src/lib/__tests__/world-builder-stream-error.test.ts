import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string) => {
		const labels: Record<string, string> = {
			'common.headers.requirements': 'Requirements',
			'common.labels.requirementCategories.must': 'Must',
		};
		return labels[key] ?? key;
	},
	loadLocaleStrings: vi.fn(async () => {}),
}));

// Mock the streaming layer so no real LLM call is made
vi.mock('#lib/ai/chat-stream.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/chat-stream.ts')>();
	return { ...actual, streamChatResponse: vi.fn() };
});

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: { locale: 'en' },
	getMainProviderConfig: vi.fn(() => ({
		id: 'test',
		name: 'Test Provider',
		provider: 'openai',
		apiType: 'responses',
		baseURL: 'http://localhost:11434/v1',
		apiKey: 'test-key',
		model: 'test-model',
	})),
	getProviderOptions: vi.fn(() => ({})),
	getMemoryProviderConfig: vi.fn(() => undefined),
	isMemoryAvailable: vi.fn(() => false),
	isInventoryAvailable: vi.fn(() => false),
}));

vi.mock('#lib/features/memory/index.ts', () => ({ Memory: class {} }));
vi.mock('#lib/stores/stories.svelte.ts', () => ({ getActiveStoryId: () => null }));
vi.mock('#lib/db/inventory.ts', () => ({ deleteInventoryByMessages: vi.fn(async () => {}) }));

vi.mock('#lib/logging/chat-logger.ts', () => ({
	logWorldBuilderChat: vi.fn(async () => {}),
	generateWorldBuilderLogFilename: vi.fn(() => 'wb-test.log'),
}));

vi.mock('#lib/fs/prompts.ts', () => {
	const loader = () => ({ loadDefault: vi.fn(async () => 'prompt'), loadByStory: vi.fn(async () => 'prompt') });
	return {
		actPlotInterviewSystemPromptLoader: loader(),
		generalInstructionsLoader: loader(),
		worldBuilderSystemPromptLoader: loader(),
		worldPreTemplateDiscoveryLoader: loader(),
		highFantasyTemplateLoader: loader(),
		modernSliceOfLifeTemplateLoader: loader(),
		sciFiTemplateLoader: loader(),
		urbanFantasyTemplateLoader: loader(),
	};
});

import {
	enterWorldBuilderMode,
	sendWorldBuilderMessage,
	getError,
	getMessages,
	getCurrentActivity,
	getRequirementsBlock,
	getWbPhase,
	exitWorldBuilderMode,
	requestStart,
	saveRequirementsBlock,
	getReadyToCreate,
	getWorldContent,
	getIsStreaming,
	getIsCompilingWorld,
	handleRecordRequirement,
	stopStreaming,
} from '#lib/features/world-builder/world-builder.svelte.ts';
import { streamChatResponse } from '#lib/ai/chat-stream.ts';
import { createStreamAccumulator } from '#lib/ai/chat-callbacks.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import { ERR_PROVIDER_UNREACHABLE } from '#lib/definitions/error-messages.ts';
import type { ToolSet } from 'ai';

const metadata: StreamResultMetadata = {
	finishReason: 'stop',
	usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
	durationMs: 10,
	models: new Set(['test-model']),
};

/** Simulate executeStream behavior: errors are delivered via callbacks, never thrown. */
function mockStreamError(streamError: Error): void {
	(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
		const accumulator = createStreamAccumulator(onUpdate);
		accumulator.callbacks.onError(streamError);
		return accumulator;
	});
}

function mockStreamSuccess(content: string): void {
	(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
		const accumulator = createStreamAccumulator(onUpdate);
		accumulator.callbacks.onTextDelta(content);
		accumulator.callbacks.onComplete(metadata);
		return accumulator;
	});
}

function mockStreamSuccessWithReasoning(): void {
	(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
		const accumulator = createStreamAccumulator(onUpdate);
		accumulator.callbacks.onReasoningDelta!('Because the city is layered.');
		accumulator.callbacks.onTextDelta('Hi there!');
		accumulator.callbacks.onComplete(metadata);
		return accumulator;
	});
}

function mockStreamAbortAfterPartial(): void {
	(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
		const accumulator = createStreamAccumulator(onUpdate);
		accumulator.callbacks.onReasoningDelta!('Partial thought');
		accumulator.callbacks.onTextDelta('Partial answer');
		accumulator.callbacks.onError(new DOMException('Aborted', 'AbortError'));
		return accumulator;
	});
}

describe('world builder stream error handling', () => {
	beforeEach(() => {
		exitWorldBuilderMode();
		vi.clearAllMocks();
	});

	it('surfaces a provider-unreachable error and removes the empty message when the provider cannot be reached', async () => {
		mockStreamError(new Error('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:11434') }));

		await sendWorldBuilderMessage('hello');

		expect(getError()).toBe(ERR_PROVIDER_UNREACHABLE);
		// The empty assistant placeholder must be removed; only the user message remains
		const messages = getMessages();
		expect(messages).toHaveLength(1);
		expect(messages[0].role).toBe('user');
	});

	it('surfaces non-network errors and removes the empty message', async () => {
		mockStreamError(new Error('something went wrong'));

		await sendWorldBuilderMessage('hello');

		expect(getError()).toBe('something went wrong');
		expect(getMessages()).toHaveLength(1);
		expect(getCurrentActivity()).toBe('error');
	});

	it('keeps the assistant message and sets no error on success', async () => {
		mockStreamSuccess('Hi there!');

		await sendWorldBuilderMessage('hello');

		expect(getError()).toBeNull();
		const messages = getMessages();
		expect(messages).toHaveLength(2);
		expect(messages[1].role).toBe('assistant');
		expect(messages[1].content).toContain('Hi there!');
	});

	it('stores reasoning and metadata on a completed assistant message', async () => {
		mockStreamSuccessWithReasoning();
		await sendWorldBuilderMessage('hello');

		const message = getMessages().at(-1)!;
		expect(message.reasoning).toBe('Because the city is layered.');
		expect(message.metadata?.model).toBe('test-model');
		expect(message.metadata?.inputTokens).toBe(1);
		expect(message.status).toBe('complete');
		expect(getCurrentActivity()).toBeNull();
	});

	it('keeps partial reasoning and marks an aborted response stopped', async () => {
		mockStreamAbortAfterPartial();
		await sendWorldBuilderMessage('hello');

		const message = getMessages().at(-1)!;
		expect(message.content).toBe('Partial answer');
		expect(message.reasoning).toBe('Partial thought');
		expect(message.status).toBe('stopped');
		expect(getCurrentActivity()).toBe('stopped');
	});

	it('derives activity from reasoning, text, and requirement tool events', async () => {
		let accumulator!: ReturnType<typeof createStreamAccumulator>;
		let finish!: (value: ReturnType<typeof createStreamAccumulator>) => void;
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
			accumulator = createStreamAccumulator(onUpdate);
			return new Promise((resolve) => {
				finish = resolve;
				queueMicrotask(() => accumulator.callbacks.onReasoningDelta!('thinking'));
			});
		});

		const pending = sendWorldBuilderMessage('hello');
		await vi.waitFor(() => expect(getMessages().at(-1)?.reasoning).toBe('thinking'));
		expect(getCurrentActivity()).toBe('thinking');
		expect(getMessages().at(-1)?.status).toBe('streaming');

		await handleRecordRequirement('must', 'A');
		expect(getCurrentActivity()).toBe('recordingRequirements');

		accumulator.callbacks.onTextDelta('answer');
		expect(getCurrentActivity()).toBe('writing');

		accumulator.callbacks.onComplete(metadata);
		finish(accumulator);
		await pending;
		expect(getCurrentActivity()).toBeNull();
	});

	it('ignores stale callbacks and completion after exit without disrupting a replacement stream', async () => {
		const streams: Array<{
			accumulator: ReturnType<typeof createStreamAccumulator>;
			finish: (value: ReturnType<typeof createStreamAccumulator>) => void;
		}> = [];
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
			const accumulator = createStreamAccumulator(onUpdate);
			return new Promise((resolve) => {
				streams.push({ accumulator, finish: resolve });
			});
		});

		const stalePending = sendWorldBuilderMessage('hello');
		await vi.waitFor(() => expect(streams).toHaveLength(1));
		const stale = streams[0];
		exitWorldBuilderMode();

		stale.accumulator.callbacks.onTextDelta('late');
		expect(getMessages()).toEqual([]);
		stale.accumulator.callbacks.onComplete(metadata);

		const replacementPending = sendWorldBuilderMessage('replacement');
		await vi.waitFor(() => expect(streams).toHaveLength(2));
		const replacement = streams[1];
		replacement.accumulator.callbacks.onReasoningDelta!('fresh');

		stale.finish(stale.accumulator);
		await stalePending;

		expect(getMessages()).toHaveLength(2);
		expect(getMessages()[1]).toMatchObject({ content: '', reasoning: 'fresh', status: 'streaming' });
		expect(getCurrentActivity()).toBe('thinking');
		stopStreaming();
		expect(vi.mocked(streamChatResponse).mock.calls[1][2].aborted).toBe(true);

		replacement.accumulator.callbacks.onError(new DOMException('Aborted', 'AbortError'));
		replacement.finish(replacement.accumulator);
		await replacementPending;
	});

	it('ignores stale callbacks and abort settlement after exit', async () => {
		let accumulator!: ReturnType<typeof createStreamAccumulator>;
		let finish!: (value: ReturnType<typeof createStreamAccumulator>) => void;
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
			accumulator = createStreamAccumulator(onUpdate);
			return new Promise((resolve) => {
				finish = resolve;
			});
		});

		const pending = sendWorldBuilderMessage('hello');
		await vi.waitFor(() => expect(accumulator).toBeDefined());
		exitWorldBuilderMode();

		accumulator.callbacks.onTextDelta('late');
		expect(getMessages()).toEqual([]);
		accumulator.callbacks.onError(new DOMException('Aborted', 'AbortError'));
		finish(accumulator);
		await pending;

		expect(getMessages()).toEqual([]);
		expect(getCurrentActivity()).toBeNull();
		expect(getError()).toBeNull();
	});

	it('injects the current requirements block into the next response', async () => {
		await handleRecordRequirement('must', 'A');
		mockStreamSuccess('Hi');

		await sendWorldBuilderMessage('hello');

		const history = vi.mocked(streamChatResponse).mock.calls[0][1] as Array<{ role: string; content: string }>;
		expect(history.some((message) => message.content.includes('common.descriptions.requirements'))).toBe(true);
		expect(history.some((message) => message.content.includes('- **Must:** A'))).toBe(true);
	});

	it('invalidates a compiled world document after requirements change', async () => {
		mockStreamSuccess('COMPILED WORLD');
		await requestStart();
		expect(getReadyToCreate()).toBe(true);
		expect(getWorldContent()).toBe('COMPILED WORLD');

		await saveRequirementsBlock('- **Must:** Changed');

		expect(getReadyToCreate()).toBe(false);
		expect(getWorldContent()).toBeNull();
	});

	it('binds stream tools to their originating session after replacement', async () => {
		const streams: Array<{
			accumulator: ReturnType<typeof createStreamAccumulator>;
			finish: (value: ReturnType<typeof createStreamAccumulator>) => void;
			tools: ToolSet;
		}> = [];
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(
			async (_sys, _hist, _signal, onUpdate, _onError, _providerConfig, tools) => {
				const accumulator = createStreamAccumulator(onUpdate);
				return new Promise((resolve) => {
					streams.push({ accumulator, finish: resolve, tools });
				});
			}
		);

		const staleEntry = enterWorldBuilderMode();
		await vi.waitFor(() => expect(streams).toHaveLength(1));
		const stale = streams[0];
		exitWorldBuilderMode();

		mockStreamSuccess('replacement');
		await enterWorldBuilderMode();

		const callContext = { toolCallId: 'stale-tool', messages: [], abortSignal: undefined, context: {} } as never;
		await stale.tools['record-requirement'].execute!({ category: 'must', requirement: 'Stale requirement' }, callContext);
		await stale.tools['select-world-template'].execute!({ templateId: 'high-fantasy' }, callContext);

		expect(getRequirementsBlock()).toBe('');
		expect(getWbPhase()).toBe('pre-template');

		stale.accumulator.callbacks.onError(new DOMException('Aborted', 'AbortError'));
		stale.finish(stale.accumulator);
		await staleEntry;
	});

	it('does not let a stale hidden compile disrupt or install output into a replacement session', async () => {
		const streams: Array<{
			accumulator: ReturnType<typeof createStreamAccumulator>;
			finish: (value: ReturnType<typeof createStreamAccumulator>) => void;
		}> = [];
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_sys, _hist, _signal, onUpdate) => {
			const accumulator = createStreamAccumulator(onUpdate);
			return new Promise((resolve) => {
				streams.push({ accumulator, finish: resolve });
			});
		});

		const staleCompile = requestStart();
		await vi.waitFor(() => expect(streams).toHaveLength(1));
		const stale = streams[0];
		exitWorldBuilderMode();

		const replacementResponse = sendWorldBuilderMessage('replacement');
		await vi.waitFor(() => expect(streams).toHaveLength(2));
		const replacement = streams[1];
		stale.accumulator.callbacks.onTextDelta('STALE WORLD');
		stale.accumulator.callbacks.onComplete(metadata);
		stale.finish(stale.accumulator);
		await staleCompile;

		expect(getIsStreaming()).toBe(true);
		expect(getIsCompilingWorld()).toBe(false);
		expect(getReadyToCreate()).toBe(false);
		expect(getWorldContent()).toBeNull();
		expect(getMessages()[1]).toMatchObject({ content: '', status: 'streaming' });
		stopStreaming();
		expect(vi.mocked(streamChatResponse).mock.calls[1][2].aborted).toBe(true);

		replacement.accumulator.callbacks.onError(new DOMException('Aborted', 'AbortError'));
		replacement.finish(replacement.accumulator);
		await replacementResponse;
	});
});
