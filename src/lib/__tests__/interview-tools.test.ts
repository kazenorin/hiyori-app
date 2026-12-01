import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import { setFileSystem, getFileSystem } from '#lib/fs/file-system.ts';
import { readRequirementsBlock, writeRequirementsBlock } from '#lib/fs/requirements-files.ts';

const { mockGenerateActPlot } = vi.hoisted(() => ({ mockGenerateActPlot: vi.fn() }));

vi.mock('#lib/ai/act-plot/act-plot-generator.ts', () => ({ generateActPlot: mockGenerateActPlot }));

vi.mock('#lib/fs/story-folders.ts', () => ({
	resolveStoryFolder: vi.fn(async () => '/story'),
}));

vi.mock('#lib/ai/card-output-path.ts', () => ({
	getLineDir: vi.fn(async () => '/story/act-1/main-line'),
}));

vi.mock('#lib/db/acts.ts', () => ({
	getActNumber: vi.fn(async () => 1),
}));

// Mock the streaming layer so no real LLM call is made; `tools` is the 7th argument.
vi.mock('#lib/ai/chat-stream.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/chat-stream.ts')>();
	return { ...actual, streamChatResponse: vi.fn() };
});

// Stub the name tool so the test asserts interview wiring, not name-engine internals.
vi.mock('#lib/ai/tools/suggest-character-name.ts', () => ({
	buildSuggestCharacterNameTools: vi.fn((ctx: unknown) => ({ 'suggest-character-name': { description: 'stub', ctx } })),
}));

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string) => key,
	loadLocaleStrings: vi.fn(async () => {}),
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: { locale: 'en', targetWordCount: 400 },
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

// Keep interview transcript persistence out of the database.
vi.mock('#lib/db/messages.ts', () => ({
	createMessage: vi.fn(async () => {}),
}));

vi.mock('#lib/db/act-lines.ts', () => ({
	getNextPremisesSequence: vi.fn(async () => 1),
	addMessageToPremises: vi.fn(async () => {}),
	getPremisesMessages: vi.fn(async () => []),
	getActLine: vi.fn(async () => ({ id: 'line-1', actId: 'act-1', isMainLine: true })),
	removeMessagesFromPremises: vi.fn(async () => {}),
}));

import {
	enterActPlotInterviewMode,
	enterWorldBuilderMode,
	exitWorldBuilderMode,
	getError,
	getMessages,
	getRequirementsBlock,
	getRequirementsLoaded,
	getRequirementsLoadError,
	getRequirementsOperationPending,
	getIsStreaming,
	regenerateLastWorldBuilderResponse,
	handleRecordRequirement,
	saveRequirementsBlock,
	retryRequirementsLoad,
	sendWorldBuilderMessage,
} from '#lib/features/world-builder/world-builder.svelte.ts';
import { streamChatResponse, type MessageMetadata } from '#lib/ai/chat-stream.ts';
import { createMessage } from '#lib/db/messages.ts';
import { addMessageToPremises, getActLine, getPremisesMessages } from '#lib/db/act-lines.ts';
import { buildSuggestCharacterNameTools } from '#lib/ai/tools/suggest-character-name.ts';
import { createStreamAccumulator } from '#lib/ai/chat-callbacks.ts';
import type { StreamResultMetadata } from '#lib/ai/streaming.ts';
import type { ToolSet } from 'ai';
import { ensureActPlot } from '#lib/ai/act-plot/index.ts';
import { loadLocaleStrings } from '#lib/localization/index.ts';
import { getMainProviderConfig } from '#lib/stores/settings.svelte.ts';

const streamMetadata: StreamResultMetadata = {
	finishReason: 'stop',
	usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
	durationMs: 10,
	models: new Set(['test-model']),
};

const metadata: MessageMetadata = {
	model: 'test-model',
	finishReason: 'stop',
	inputTokens: 1,
	outputTokens: 1,
	totalTokens: 2,
	durationMs: 10,
};

/** Resolve the stream immediately so the interview turn finishes without a provider. */
function stubStream(): void {
	(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_s, _h, _sig, onUpdate) => {
		const accumulator = createStreamAccumulator(onUpdate);
		accumulator.callbacks.onComplete(streamMetadata);
		return accumulator;
	});
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

function deferredValue<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
}

async function flushMicrotasks(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
}

function pauseNextSidecarWrite(): { started: Promise<void>; release: () => void } {
	const fileSystem = getFileSystem();
	const write = fileSystem.writeTextFileEnsuringDir.bind(fileSystem);
	const started = deferred();
	const released = deferred();
	vi.spyOn(fileSystem, 'writeTextFileEnsuringDir').mockImplementationOnce(async (path, content, options) => {
		started.resolve();
		await released.promise;
		await write(path, content, options);
	});
	return { started: started.promise, release: released.resolve };
}

const streamToolNames = (): string[] => {
	const calls = (streamChatResponse as ReturnType<typeof vi.fn>).mock.calls;
	const tools = calls[calls.length - 1][6] as ToolSet | undefined;
	return tools ? Object.keys(tools) : [];
};

const LINE_DIR = '/story/act-1/main-line';
const storyRow = { id: 'story-1', name: 'Story One', locale: 'en', createdAt: 0, updatedAt: 0 };

describe('interview tool exposure', () => {
	beforeEach(() => {
		exitWorldBuilderMode();
		vi.clearAllMocks();
		setFileSystem(new InMemoryFileSystem());
		stubStream();
		mockGenerateActPlot.mockResolvedValue('PLOT');
	});

	it('persists assistant reasoning and metadata for Act Plot interviews', async () => {
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_s, _h, _sig, onUpdate) => {
			const accumulator = createStreamAccumulator(onUpdate);
			accumulator.callbacks.onReasoningDelta!('thought');
			accumulator.callbacks.onTextDelta('answer');
			accumulator.callbacks.onComplete(streamMetadata);
			return accumulator;
		});

		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });

		expect(createMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				role: 'assistant',
				content: 'answer',
				reasoning: 'thought',
				metadata: expect.stringContaining('"model":"test-model"'),
			})
		);
	});

	it('restores reasoning and parsed metadata when resuming premises', async () => {
		vi.mocked(getPremisesMessages).mockResolvedValueOnce([
			{
				id: 'message-1',
				role: 'assistant',
				content: 'answer',
				reasoning: 'thought',
				metadata: JSON.stringify(metadata),
				createdAt: 0,
			},
		]);

		await enterActPlotInterviewMode({
			actLineId: 'line-1',
			worldContent: '# World',
			story: storyRow,
			resumeFromPremises: true,
		});

		expect(getMessages()[0]).toMatchObject({
			id: 'message-1',
			reasoning: 'thought',
			metadata: expect.objectContaining({ model: 'test-model' }),
			status: 'complete',
		});
		expect(streamChatResponse).not.toHaveBeenCalled();
	});

	it('persists reasoning when an Act Plot response aborts before visible text', async () => {
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_s, _h, _sig, onUpdate) => {
			const accumulator = createStreamAccumulator(onUpdate);
			accumulator.callbacks.onReasoningDelta!('thought');
			accumulator.callbacks.onError(new DOMException('Aborted', 'AbortError'));
			return accumulator;
		});

		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });

		expect(createMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				role: 'assistant',
				content: '',
				reasoning: 'thought',
			})
		);
	});

	it('gives the act-plot interview the suggest-character-name tool alongside record-requirement', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });

		expect(streamToolNames()).toEqual(expect.arrayContaining(['record-requirement', 'suggest-character-name']));
		// The tool resolves its prompt override from the story, so it must receive the row.
		expect(buildSuggestCharacterNameTools).toHaveBeenCalledWith({ story: storyRow });
	});

	it('blocks initial streaming when no story context can resolve the requirements sidecar', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World' });

		expect(getRequirementsLoaded()).toBe(false);
		expect(getRequirementsLoadError()).toBe(true);
		expect(streamChatResponse).not.toHaveBeenCalled();
		expect(buildSuggestCharacterNameTools).not.toHaveBeenCalled();
	});

	it('keeps suggest-character-name out of the world-builder interview', async () => {
		await enterWorldBuilderMode();

		expect(streamToolNames()).toContain('record-requirement');
		expect(streamToolNames()).not.toContain('suggest-character-name');
	});

	it('loads the existing requirements block before the first interview response', async () => {
		await writeRequirementsBlock(LINE_DIR, '- **Must:** A');

		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });

		expect(getRequirementsBlock()).toBe('- **Must:** A');
		expect(getRequirementsLoaded()).toBe(true);
	});

	it('saves the exact block and deletes an empty sidecar', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });

		await saveRequirementsBlock('- **Should:** B\n  details\n');
		expect(await readRequirementsBlock(LINE_DIR)).toBe('- **Should:** B\n  details\n');

		await saveRequirementsBlock('   \n ');
		expect(await readRequirementsBlock(LINE_DIR)).toBe('');
	});

	it('keeps the canonical block unchanged when the sidecar write fails', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		const before = getRequirementsBlock();
		vi.spyOn(getFileSystem(), 'writeTextFileEnsuringDir').mockRejectedValueOnce(new Error('write failed'));

		await expect(saveRequirementsBlock('- **Must:** Changed')).rejects.toThrow('write failed');
		expect(getRequirementsBlock()).toBe(before);
	});

	it('never overwrites or deletes a sidecar that failed to load', async () => {
		await writeRequirementsBlock(LINE_DIR, '- **Must:** Original');
		vi.spyOn(getFileSystem(), 'readTextFileIfExists').mockRejectedValueOnce(new Error('read failed'));
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		const write = vi.spyOn(getFileSystem(), 'writeTextFileEnsuringDir');
		const remove = vi.spyOn(getFileSystem(), 'remove');

		const results = await Promise.allSettled([saveRequirementsBlock('- **Must:** Changed'), saveRequirementsBlock('   \n ')]);

		expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected']);
		expect(write).not.toHaveBeenCalled();
		expect(remove).not.toHaveBeenCalled();
		expect(await readRequirementsBlock(LINE_DIR)).toBe('- **Must:** Original');
	});

	it('does not apply a stale Act Plot save to a newer interview session', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		const pausedWrite = pauseNextSidecarWrite();
		const pendingSave = saveRequirementsBlock('- **Must:** Old');
		await pausedWrite.started;

		exitWorldBuilderMode();
		await writeRequirementsBlock(LINE_DIR, '- **Must:** New');
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		expect(getRequirementsBlock()).toBe('- **Must:** New');

		pausedWrite.release();
		await pendingSave;

		expect(getRequirementsBlock()).toBe('- **Must:** New');
	});

	it('does not apply a stale recorded requirement to a newer interview session', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		const pausedWrite = pauseNextSidecarWrite();
		const pendingRecord = handleRecordRequirement('must', 'Old');
		await pausedWrite.started;

		exitWorldBuilderMode();
		await writeRequirementsBlock(LINE_DIR, '- **Must:** New');
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		expect(getRequirementsBlock()).toBe('- **Must:** New');

		pausedWrite.release();
		await pendingRecord;

		expect(getRequirementsBlock()).toBe('- **Must:** New');
	});

	it('blocks streaming on read failure and retries without losing the session', async () => {
		vi.spyOn(getFileSystem(), 'readTextFileIfExists').mockRejectedValueOnce(new Error('read failed'));

		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });

		expect(getRequirementsLoaded()).toBe(false);
		expect(getRequirementsLoadError()).toBe(true);
		expect(getError()).not.toBeNull();
		await sendWorldBuilderMessage('Should not send');
		expect(getMessages()).toEqual([]);
		expect(streamChatResponse).not.toHaveBeenCalled();

		await retryRequirementsLoad();

		expect(getRequirementsLoaded()).toBe(true);
		expect(getError()).toBeNull();
		expect(streamChatResponse).toHaveBeenCalledTimes(1);
	});

	it('loads requirements on retry without streaming when premises already exist', async () => {
		const premise = { id: 'premise-1', role: 'user' as const, content: 'Existing premise', createdAt: 0 };
		const uiPremise = { id: 'premise-1', role: 'user', content: 'Existing premise' };
		vi.mocked(getPremisesMessages).mockResolvedValueOnce([premise]);
		vi.spyOn(getFileSystem(), 'readTextFileIfExists').mockRejectedValueOnce(new Error('read failed'));

		await enterActPlotInterviewMode({
			actLineId: 'line-1',
			worldContent: '# World',
			story: storyRow,
			resumeFromPremises: true,
		});
		expect(getRequirementsLoaded()).toBe(false);
		expect(getMessages()).toEqual([uiPremise]);

		await retryRequirementsLoad();

		expect(getRequirementsLoaded()).toBe(true);
		expect(getRequirementsLoadError()).toBe(false);
		expect(streamChatResponse).not.toHaveBeenCalled();
		expect(getMessages()).toEqual([uiPremise]);
	});

	it('waits for a pending Requirements save before constructing the next interview prompt', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		vi.mocked(streamChatResponse).mockClear();
		const pausedWrite = pauseNextSidecarWrite();
		const pendingSave = saveRequirementsBlock('- **Must:** Saved before send');
		await pausedWrite.started;

		expect(getRequirementsOperationPending()).toBe(true);
		const pendingSend = sendWorldBuilderMessage('next turn');
		await flushMicrotasks();
		expect(streamChatResponse).not.toHaveBeenCalled();

		pausedWrite.release();
		await pendingSave;
		await pendingSend;

		expect(getRequirementsOperationPending()).toBe(false);
		const history = vi.mocked(streamChatResponse).mock.calls[0][1] as Array<{ content: string }>;
		expect(history.some((message) => message.content.includes('- **Must:** Saved before send'))).toBe(true);
	});

	it('rechecks streaming after the Requirements barrier so competing starters cannot overlap', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		await sendWorldBuilderMessage('second turn');
		vi.mocked(streamChatResponse).mockClear();

		const pausedWrite = pauseNextSidecarWrite();
		const pendingSave = saveRequirementsBlock('- **Must:** Saved before regenerate');
		await pausedWrite.started;

		const streams: Array<{
			accumulator: ReturnType<typeof createStreamAccumulator>;
			finish: (value: ReturnType<typeof createStreamAccumulator>) => void;
		}> = [];
		(streamChatResponse as ReturnType<typeof vi.fn>).mockImplementation(async (_s, _h, _sig, onUpdate) => {
			const accumulator = createStreamAccumulator(onUpdate);
			return new Promise((resolve) => {
				streams.push({ accumulator, finish: resolve });
			});
		});

		const first = regenerateLastWorldBuilderResponse();
		const second = regenerateLastWorldBuilderResponse();
		await flushMicrotasks();
		expect(streamChatResponse).not.toHaveBeenCalled();

		pausedWrite.release();
		await pendingSave;
		await vi.waitFor(() => expect(streams.length).toBeGreaterThan(0));
		await flushMicrotasks();
		expect(getIsStreaming()).toBe(true);

		for (const stream of streams) {
			stream.accumulator.callbacks.onError(new DOMException('Aborted', 'AbortError'));
			stream.finish(stream.accumulator);
		}
		await Promise.all([first, second]);

		expect(streams).toHaveLength(1);
	});

	it('waits for a pending Requirements save before Act Plot generation reads the sidecar', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		const pausedWrite = pauseNextSidecarWrite();
		const pendingSave = saveRequirementsBlock('- **Must:** Saved before generation');
		await pausedWrite.started;

		const pendingGeneration = ensureActPlot({
			story: storyRow,
			actLine: { id: 'line-1', actId: 'act-1', isMainLine: true } as never,
			actNumber: 1,
			worldContent: '# World',
		});
		await flushMicrotasks();
		expect(mockGenerateActPlot).not.toHaveBeenCalled();

		pausedWrite.release();
		await pendingSave;
		await pendingGeneration;

		expect(mockGenerateActPlot.mock.calls[0][0].requirements).toBe('- **Must:** Saved before generation');
		expect(await readRequirementsBlock(LINE_DIR)).toBe('');
	});

	it('queues a Requirements save behind Act Plot generation so the newer sidecar is retained', async () => {
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# World', story: storyRow });
		await saveRequirementsBlock('- **Must:** Included in plot');
		const generationStarted = deferred();
		const releaseGeneration = deferred();
		mockGenerateActPlot.mockImplementationOnce(async () => {
			generationStarted.resolve();
			await releaseGeneration.promise;
			return 'PLOT';
		});

		const pendingGeneration = ensureActPlot({
			story: storyRow,
			actLine: { id: 'line-1', actId: 'act-1', isMainLine: true } as never,
			actNumber: 1,
			worldContent: '# World',
		});
		await generationStarted.promise;
		const write = vi.spyOn(getFileSystem(), 'writeTextFileEnsuringDir');
		const pendingSave = saveRequirementsBlock('- **Must:** Saved after generation started');
		await flushMicrotasks();
		expect(write).not.toHaveBeenCalled();

		releaseGeneration.resolve();
		await pendingGeneration;
		await pendingSave;

		expect(mockGenerateActPlot.mock.calls[0][0].requirements).toBe('- **Must:** Included in plot');
		expect(await readRequirementsBlock(LINE_DIR)).toBe('- **Must:** Saved after generation started');
		expect(getRequirementsBlock()).toBe('- **Must:** Saved after generation started');
	});

	it('preserves fork context across failed Requirements loads and consumes it on retry', async () => {
		const read = vi
			.spyOn(getFileSystem(), 'readTextFileIfExists')
			.mockRejectedValueOnce(new Error('first read failed'))
			.mockRejectedValueOnce(new Error('retry read failed'));

		await enterActPlotInterviewMode({
			actLineId: 'line-1',
			worldContent: '# World',
			story: storyRow,
			forkContext: {
				actSummary: 'The prior act ended at the gate.',
				narrativeBody: 'Ari crossed the gate.',
				sceneNumber: 3,
				sceneTitle: 'The Gate',
			},
		});
		expect(getMessages()).toEqual([]);
		expect(streamChatResponse).not.toHaveBeenCalled();

		await retryRequirementsLoad();
		expect(streamChatResponse).not.toHaveBeenCalled();
		await retryRequirementsLoad();
		expect(streamChatResponse).toHaveBeenCalledTimes(1);

		const history = vi.mocked(streamChatResponse).mock.calls[0][1] as Array<{ content: string }>;
		expect(history.some((message) => message.content.includes('The prior act ended at the gate.'))).toBe(true);
		expect(history.some((message) => message.content.includes('Ari crossed the gate.'))).toBe(true);
		const userMessages = getMessages().filter((message) => message.role === 'user');
		expect(userMessages).toHaveLength(1);
		expect(userMessages[0].content).toContain('The prior act ended at the gate.');
		expect(userMessages[0].content).toContain('Ari crossed the gate.');
		expect(read).toHaveBeenCalledTimes(3);
	});

	it('preserves fork input when the provider is missing until a later retry', async () => {
		vi.mocked(getMainProviderConfig).mockReturnValueOnce(undefined);

		await enterActPlotInterviewMode({
			actLineId: 'line-1',
			worldContent: '# World',
			story: storyRow,
			forkContext: {
				actSummary: 'The prior act ended at the gate.',
				narrativeBody: 'Ari crossed the gate.',
				sceneNumber: 3,
				sceneTitle: 'The Gate',
			},
		});
		expect(getMessages()).toEqual([]);
		expect(streamChatResponse).not.toHaveBeenCalled();

		await retryRequirementsLoad();

		expect(streamChatResponse).toHaveBeenCalledTimes(1);
		const history = vi.mocked(streamChatResponse).mock.calls[0][1] as Array<{ content: string }>;
		expect(history.some((message) => message.content.includes('The prior act ended at the gate.'))).toBe(true);
		expect(history.some((message) => message.content.includes('Ari crossed the gate.'))).toBe(true);
		expect(getMessages().filter((message) => message.role === 'user')).toHaveLength(1);
	});

	it('ignores a stale World Builder entry after a replacement session starts', async () => {
		const localeGate = deferredValue<void>();
		vi.mocked(loadLocaleStrings).mockImplementationOnce(() => localeGate.promise);
		const staleEntry = enterWorldBuilderMode();
		await enterWorldBuilderMode();
		const replacementMessages = getMessages();

		localeGate.resolve(undefined);
		await staleEntry;

		expect(streamChatResponse).toHaveBeenCalledTimes(1);
		expect(getMessages()).toEqual(replacementMessages);
	});

	it('ignores a stale Act Plot entry after a replacement session starts', async () => {
		const localeGate = deferredValue<void>();
		vi.mocked(loadLocaleStrings).mockImplementationOnce(() => localeGate.promise);
		const staleEntry = enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# Old', story: storyRow });
		await enterActPlotInterviewMode({ actLineId: 'line-2', worldContent: '# New', story: storyRow });
		const replacementMessages = getMessages();

		localeGate.resolve(undefined);
		await staleEntry;

		expect(streamChatResponse).toHaveBeenCalledTimes(1);
		expect(getMessages()).toEqual(replacementMessages);
	});

	it('ignores stale premise loading instead of replacing a newer session transcript', async () => {
		const premisesGate = deferredValue<Awaited<ReturnType<typeof getPremisesMessages>>>();
		vi.mocked(getPremisesMessages).mockImplementationOnce(() => premisesGate.promise);
		const staleEntry = enterActPlotInterviewMode({
			actLineId: 'line-1',
			worldContent: '# Old',
			story: storyRow,
			resumeFromPremises: true,
		});
		await vi.waitFor(() => expect(getPremisesMessages).toHaveBeenCalledTimes(1));
		await enterActPlotInterviewMode({ actLineId: 'line-2', worldContent: '# New', story: storyRow });
		const replacementMessages = getMessages();

		premisesGate.resolve([{ id: 'stale-premise', role: 'user', content: 'Stale transcript', createdAt: 0 }]);
		await staleEntry;

		expect(streamChatResponse).toHaveBeenCalledTimes(1);
		expect(getMessages()).toEqual(replacementMessages);
	});

	it('does not let a stale Requirements retry load or stream into a replacement session', async () => {
		const retryGate = deferredValue<string | undefined>();
		const read = vi
			.spyOn(getFileSystem(), 'readTextFileIfExists')
			.mockRejectedValueOnce(new Error('initial read failed'))
			.mockImplementationOnce(() => retryGate.promise)
			.mockRejectedValueOnce(new Error('replacement read failed'));
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# Old', story: storyRow });
		const staleRetry = retryRequirementsLoad();
		await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));

		await enterActPlotInterviewMode({ actLineId: 'line-2', worldContent: '# New', story: storyRow });
		retryGate.resolve('- **Must:** Stale');
		await staleRetry;

		expect(streamChatResponse).not.toHaveBeenCalled();
		expect(getMessages()).toEqual([]);
		expect(getRequirementsBlock()).toBe('');
		expect(getRequirementsLoadError()).toBe(true);
	});

	it('persists an in-flight response to its captured act line after a session switch', async () => {
		const persistenceGate = deferred();
		vi.mocked(createMessage).mockImplementationOnce(async () => {
			await persistenceGate.promise;
			return { id: 'old-user', role: 'user', content: 'old user message', createdAt: 0 };
		});
		await enterActPlotInterviewMode({ actLineId: 'line-1', worldContent: '# Old', story: storyRow });
		vi.mocked(streamChatResponse).mockClear();
		const oldResponse = sendWorldBuilderMessage('old user message');
		await vi.waitFor(() => expect(createMessage).toHaveBeenCalledTimes(1));
		const oldUserId = vi.mocked(createMessage).mock.calls[0][0].id;

		vi.mocked(getActLine).mockResolvedValueOnce({
			id: 'line-2',
			actId: 'act-2',
			name: 'Line 2',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'guidance',
		});
		exitWorldBuilderMode();
		await enterActPlotInterviewMode({ actLineId: 'line-2', worldContent: '# New', story: storyRow });
		persistenceGate.resolve();
		await oldResponse;

		expect(addMessageToPremises).toHaveBeenCalledWith('line-1', oldUserId, 1);
		expect(addMessageToPremises).not.toHaveBeenCalledWith('line-2', oldUserId, 1);
	});
});
