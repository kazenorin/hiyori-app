import { beforeEach, describe, expect, it, vi } from 'vitest';

const streamChatResponse = vi.fn();
vi.mock('#lib/ai/chat-stream.ts', () => ({ streamChatResponse: (...args: unknown[]) => streamChatResponse(...args) }));
vi.mock('#lib/fs/prompts.ts', () => ({
	askSystemPromptLoader: { loadByStory: vi.fn().mockResolvedValue('SYSTEM'), loadDefault: vi.fn().mockResolvedValue('SYSTEM') },
	askContextTemplateLoader: {
		loadByStory: vi.fn().mockResolvedValue('{{sceneContext}}{{excerpt}}\n\nAnswer from this context only.'),
		loadDefault: vi.fn().mockResolvedValue('{{sceneContext}}{{excerpt}}\n\nAnswer from this context only.'),
	},
}));
vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getGameMasterProviderConfig: vi.fn((): { id: string; provider: string; model: string } | undefined => ({
		id: 'p1',
		provider: 'openai',
		model: 'g',
	})),
}));
vi.mock('#lib/stores/stories.svelte.ts', () => ({
	getActiveStory: () => ({ id: 's1', name: 'Story' }),
	getActiveActLine: () => ({ id: 'l1', actId: 'a1' }),
}));
vi.mock('#lib/ai/world-generator/ensure-world-file.ts', () => ({ ensureWorldFile: vi.fn().mockResolvedValue('WORLD DOC') }));
const mocks = vi.hoisted(() => ({ askTools: { 'read-scene': { sentinel: true } } }));
vi.mock('#lib/ai/tools/tools.ts', () => ({ buildAskTools: vi.fn().mockResolvedValue(mocks.askTools) }));
const dbMocks = vi.hoisted(() => ({
	traceActLineChain: vi.fn(),
	getActShortSummary: vi.fn(),
}));
vi.mock('#lib/db/acts.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/acts.ts')>()),
	traceActLineChain: dbMocks.traceActLineChain,
}));
vi.mock('#lib/db/act-lines.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/db/act-lines.ts')>()),
	getActShortSummary: dbMocks.getActShortSummary,
}));

import { abortAskStream, sendAskQuestion } from '#lib/features/ask-about-this/ask-thread.svelte.ts';
import {
	activateAskSession,
	clearAskSessions,
	closeAskDialog,
	getAskActiveSessionId,
	getAskError,
	getAskSessions,
	getAskStreamContent,
	getAskStreaming,
	getAskThread,
	openAskDialog,
} from '#lib/features/ask-about-this/ask-dialog-state.svelte.ts';
import { getGameMasterProviderConfig } from '#lib/stores/settings.svelte.ts';
import { buildAskTools } from '#lib/ai/tools/tools.ts';
import { ensureWorldFile } from '#lib/ai/world-generator/ensure-world-file.ts';
import type { UIMessage } from '#lib/ai/chat/types.ts';

const message: UIMessage = { id: 'm1', role: 'assistant', content: 'body', sceneNumber: 3 };

function mockSuccess(content: string) {
	streamChatResponse.mockImplementation(async (_sys, _hist, _signal, onStateUpdate) => {
		onStateUpdate({ content: 'par', reasoning: null, variables: null });
		return { state: { content }, resultMetadata: Promise.resolve({}) };
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	dbMocks.traceActLineChain.mockImplementation(async () => [
		{ actLineId: 'l0', actNumber: 1, isMainLine: true },
		{ actLineId: 'l1', actNumber: 2, isMainLine: true },
	]);
	dbMocks.getActShortSummary.mockImplementation(async (actLineId: string) => (actLineId === 'l0' ? 'The gate fell.' : null));
	clearAskSessions();
	openAskDialog('m1', 'Sera paused.');
});

describe('sendAskQuestion', () => {
	it('sends hidden context first, then the visible thread', async () => {
		mockSuccess('Because of the trial.');
		await sendAskQuestion({ message, excerpt: 'Sera paused.', question: 'Why?' });
		const [systemPrompt, history] = streamChatResponse.mock.calls[0];
		expect(systemPrompt).toBe('SYSTEM');
		expect(history[0].role).toBe('user');
		expect(history[0].content).toContain('> Sera paused.');
		expect(history[0].content).toContain('WORLD DOC');
		expect(history[1]).toEqual({ role: 'user', content: 'Why?' });
		expect(streamChatResponse.mock.calls[0][6]).toBe(mocks.askTools);
		expect(streamChatResponse.mock.calls[0][7]).toEqual([]);
		expect(getAskThread().map((e) => e.role)).toEqual(['user', 'assistant']);
	});

	it('answers without tools and without an excerpt block when both are unavailable', async () => {
		vi.mocked(buildAskTools).mockRejectedValueOnce(new Error('no act line context'));
		mockSuccess('Answer.');
		await sendAskQuestion({ message, excerpt: '', question: 'q' });
		const [, history] = streamChatResponse.mock.calls[0];
		expect(history[0].content).toContain('WORLD DOC');
		expect(history[0].content).not.toContain('ask.headers.quotedExcerpt');
		expect(streamChatResponse.mock.calls[0][6]).toBeUndefined();
		expect(getAskError()).toBe(null);
		expect(getAskThread().at(-1)).toEqual({ role: 'assistant', content: 'Answer.' });
	});

	it('answers without the world document when its generation fails', async () => {
		vi.mocked(ensureWorldFile).mockRejectedValueOnce(new Error('no main provider configured'));
		mockSuccess('Answer anyway.');
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		const [, history] = streamChatResponse.mock.calls[0];
		expect(history[0].content).not.toContain('WORLD DOC');
		expect(history[0].content).not.toContain('common.headers.worldContent');
		expect(getAskError()).toBe(null);
		expect(getAskThread().at(-1)).toEqual({ role: 'assistant', content: 'Answer anyway.' });
	});

	it('commits the final answer and clears stream content', async () => {
		mockSuccess('Answer.');
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		expect(getAskThread().at(-1)).toEqual({ role: 'assistant', content: 'Answer.' });
		expect(getAskStreamContent()).toBe('');
	});

	it('sets the error state when the stream rejects', async () => {
		streamChatResponse.mockRejectedValue(new Error('network down'));
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		expect(getAskError()).not.toBeNull();
		expect(getAskThread().map((e) => e.role)).toEqual(['user']);
	});

	it('keeps the question and reports an error when no provider is configured', async () => {
		vi.mocked(getGameMasterProviderConfig).mockReturnValueOnce(undefined);
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		expect(getAskThread().at(-1)).toEqual({ role: 'user', content: 'q' });
		expect(getAskError()).not.toBeNull();
		expect(streamChatResponse.mock.calls.length).toBe(0);
	});

	it('resend does not duplicate the question', async () => {
		mockSuccess('A1');
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		mockSuccess('A2');
		await sendAskQuestion({ message, excerpt: 'x', question: 'q', resend: true });
		expect(getAskThread().filter((e) => e.role === 'user')).toHaveLength(1);
	});

	it('discards stream writes after the dialog was closed and reopened', async () => {
		const settled = Promise.withResolvers<object>();
		let capturedUpdate: ((state: { content: string; reasoning: null; variables: null }) => void) | null = null;
		streamChatResponse.mockImplementation(async (_s, _h, _sig, onStateUpdate) => {
			capturedUpdate = onStateUpdate;
			return { state: { content: 'stale' }, resultMetadata: settled.promise };
		});
		const pending = sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		await vi.waitFor(() => expect(capturedUpdate).not.toBeNull());
		closeAskDialog();
		openAskDialog('m1', 'new excerpt');
		(capturedUpdate as unknown as (s: { content: string; reasoning: null; variables: null }) => void)({
			content: 'stale',
			reasoning: null,
			variables: null,
		});
		settled.resolve({});
		await pending;
		expect(getAskStreamContent()).toBe('');
		expect(getAskThread()).toEqual([]);
	});

	it('a superseded same-generation success does not commit into the newer thread', async () => {
		const firstSettled = Promise.withResolvers<object>();
		streamChatResponse.mockImplementationOnce(async () => ({
			state: { content: 'first' },
			resultMetadata: firstSettled.promise,
		}));
		const first = sendAskQuestion({ message, excerpt: 'x', question: 'q1' });
		await vi.waitFor(() => expect(streamChatResponse.mock.calls.length).toBe(1));
		const secondSettled = Promise.withResolvers<object>();
		streamChatResponse.mockImplementationOnce(async () => ({
			state: { content: 'second' },
			resultMetadata: secondSettled.promise,
		}));
		const second = sendAskQuestion({ message, excerpt: 'x', question: 'q2' });
		await vi.waitFor(() => expect(streamChatResponse.mock.calls.length).toBe(2));
		firstSettled.resolve({});
		await first;
		expect(getAskThread().filter((e) => e.role === 'assistant')).toEqual([]);
		expect(getAskStreaming()).toBe(true);
		secondSettled.resolve({});
		await second;
		expect(getAskThread().filter((e) => e.role === 'assistant')).toEqual([{ role: 'assistant', content: 'second' }]);
	});

	it('a superseded same-generation request does not clear the newer request’s streaming flag', async () => {
		let firstSignal: AbortSignal | undefined;
		streamChatResponse.mockImplementationOnce(async (_s, _h, signal) => {
			firstSignal = signal;
			return {
				state: { content: 'first' },
				resultMetadata: new Promise((_, reject) => {
					signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
				}),
			};
		});
		const first = sendAskQuestion({ message, excerpt: 'x', question: 'q1' });
		await vi.waitFor(() => expect(firstSignal).toBeDefined());
		const secondSettled = Promise.withResolvers<object>();
		streamChatResponse.mockImplementationOnce(async () => ({
			state: { content: 'second' },
			resultMetadata: secondSettled.promise,
		}));
		const second = sendAskQuestion({ message, excerpt: 'x', question: 'q2' });
		await vi.waitFor(() => expect(firstSignal?.aborted).toBe(true));
		await first;
		expect(getAskStreaming()).toBe(true);
		secondSettled.resolve({});
		await second;
		expect(getAskStreaming()).toBe(false);
		expect(getAskThread().filter((e) => e.role === 'assistant')).toEqual([{ role: 'assistant', content: 'second' }]);
	});

	it('a superseded request that fails does not surface an error in the newer session', async () => {
		let firstReject: ((e: unknown) => void) | null = null;
		streamChatResponse.mockImplementationOnce(async () => ({
			state: { content: '' },
			resultMetadata: new Promise((_, reject) => {
				firstReject = reject;
			}),
		}));
		const first = sendAskQuestion({ message, excerpt: 'x', question: 'q1' });
		await vi.waitFor(() => expect(firstReject).not.toBeNull());
		const secondSettled = Promise.withResolvers<object>();
		streamChatResponse.mockImplementationOnce(async () => ({
			state: { content: 'second' },
			resultMetadata: secondSettled.promise,
		}));
		const second = sendAskQuestion({ message, excerpt: 'x', question: 'q2' });
		(firstReject as unknown as (e: unknown) => void)(new Error('late failure'));
		await first;
		expect(getAskError()).toBe(null);
		secondSettled.resolve({});
		await second;
	});
});

describe('session history', () => {
	it("records the source message's scene number on the promoted session", async () => {
		mockSuccess('Answer.');
		openAskDialog('m1', 'Sera paused.');
		await sendAskQuestion({ message, excerpt: 'Sera paused.', question: 'Which scene?' });
		expect(getAskSessions()).toHaveLength(1);
		expect(getAskSessions()[0].sceneNumber).toBe(3);
	});

	it('reactivating an older session sends its own hidden context, previous thread and follow-up question', async () => {
		const firstMessage: UIMessage = { id: 'm1', role: 'assistant', content: 'FIRST_SCENE_BODY', sceneNumber: 3 };
		const secondMessage: UIMessage = { id: 'm2', role: 'assistant', content: 'SECOND_SCENE_BODY', sceneNumber: 8 };

		mockSuccess('First answer.');
		openAskDialog('m1', 'first excerpt', 3);
		await sendAskQuestion({ message: firstMessage, excerpt: 'first excerpt', question: 'First question?' });
		const firstId = getAskActiveSessionId();
		if (!firstId) throw new Error('first session missing');

		mockSuccess('Second answer.');
		openAskDialog('m2', 'second excerpt', 8);
		await sendAskQuestion({ message: secondMessage, excerpt: 'second excerpt', question: 'Second question?' });
		expect(streamChatResponse).toHaveBeenCalledTimes(2);

		expect(activateAskSession(firstId)).toBe(true);
		mockSuccess('Follow-up answer.');
		await sendAskQuestion({ message: firstMessage, excerpt: 'first excerpt', question: 'Follow-up?' });

		const [, history] = streamChatResponse.mock.calls[2];
		expect(history[0].role).toBe('user');
		expect(history[0].content).toContain('FIRST_SCENE_BODY');
		expect(history[0].content).not.toContain('SECOND_SCENE_BODY');
		expect(history[0].content).toContain('> first excerpt');
		expect(history[0].content).not.toContain('> second excerpt');
		expect(history.slice(1)).toEqual([
			{ role: 'user', content: 'First question?' },
			{ role: 'assistant', content: 'First answer.' },
			{ role: 'user', content: 'Follow-up?' },
		]);
		expect(getAskThread()).toEqual([
			{ role: 'user', content: 'First question?' },
			{ role: 'assistant', content: 'First answer.' },
			{ role: 'user', content: 'Follow-up?' },
			{ role: 'assistant', content: 'Follow-up answer.' },
		]);
		expect(getAskSessions().map((session) => session.id)).toEqual([firstId, expect.any(String)]);
	});

	it('a mid-stream session switch discards late chunks and a late success for the newly active session', async () => {
		mockSuccess('First answer.');
		openAskDialog('m1', 'first excerpt');
		await sendAskQuestion({ message, excerpt: 'first excerpt', question: 'First question?' });
		const firstId = getAskActiveSessionId();
		if (!firstId) throw new Error('first session missing');

		mockSuccess('Second answer.');
		openAskDialog('m2', 'second excerpt');
		await sendAskQuestion({ message: { ...message, id: 'm2' }, excerpt: 'second excerpt', question: 'Second question?' });
		const secondId = getAskActiveSessionId();
		if (!secondId) throw new Error('second session missing');

		const settled = Promise.withResolvers<object>();
		let capturedUpdate: ((state: { content: string; reasoning: null; variables: null }) => void) | null = null;
		streamChatResponse.mockImplementation(async (_s, _h, _sig, onStateUpdate) => {
			capturedUpdate = onStateUpdate;
			return { state: { content: 'late answer' }, resultMetadata: settled.promise };
		});
		const pending = sendAskQuestion({
			message: { ...message, id: 'm2' },
			excerpt: 'second excerpt',
			question: 'Mid-stream question?',
		});
		await vi.waitFor(() => expect(capturedUpdate).not.toBeNull());

		abortAskStream();
		expect(activateAskSession(firstId)).toBe(true);
		(capturedUpdate as unknown as (s: { content: string; reasoning: null; variables: null }) => void)({
			content: 'stale chunk',
			reasoning: null,
			variables: null,
		});
		settled.resolve({});
		await pending;

		expect(getAskActiveSessionId()).toBe(firstId);
		expect(getAskStreamContent()).toBe('');
		expect(getAskStreaming()).toBe(false);
		expect(getAskError()).toBe(null);
		expect(getAskThread()).toEqual([
			{ role: 'user', content: 'First question?' },
			{ role: 'assistant', content: 'First answer.' },
		]);
	});

	it('a mid-stream session switch prevents a late stream error from surfacing in the newly active session', async () => {
		mockSuccess('First answer.');
		openAskDialog('m1', 'first excerpt');
		await sendAskQuestion({ message, excerpt: 'first excerpt', question: 'First question?' });
		const firstId = getAskActiveSessionId();
		if (!firstId) throw new Error('first session missing');

		mockSuccess('Second answer.');
		openAskDialog('m2', 'second excerpt');
		await sendAskQuestion({ message: { ...message, id: 'm2' }, excerpt: 'second excerpt', question: 'Second question?' });

		let rejectStream: ((error: unknown) => void) | null = null;
		streamChatResponse.mockImplementationOnce(async () => ({
			state: { content: '' },
			resultMetadata: new Promise((_, reject) => {
				rejectStream = reject;
			}),
		}));
		const pending = sendAskQuestion({
			message: { ...message, id: 'm2' },
			excerpt: 'second excerpt',
			question: 'Mid-stream question?',
		});
		await vi.waitFor(() => expect(rejectStream).not.toBeNull());

		abortAskStream();
		expect(activateAskSession(firstId)).toBe(true);
		(rejectStream as unknown as (error: unknown) => void)(new Error('late failure'));
		await pending;

		expect(getAskActiveSessionId()).toBe(firstId);
		expect(getAskError()).toBe(null);
		expect(getAskStreaming()).toBe(false);
		expect(getAskThread()).toEqual([
			{ role: 'user', content: 'First question?' },
			{ role: 'assistant', content: 'First answer.' },
		]);
	});
});

describe('previous act summaries', () => {
	it('folds the lineage summaries into the hidden context', async () => {
		mockSuccess('Answer.');
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		const [, history] = streamChatResponse.mock.calls[0];
		expect(history[0].content).toContain('common.headers.storySoFar');
		expect(history[0].content).toContain('The gate fell.');
		expect(dbMocks.getActShortSummary).toHaveBeenCalledTimes(1);
		expect(dbMocks.getActShortSummary).toHaveBeenCalledWith('l0');
	});

	it('omits the section when no ancestor has a summary', async () => {
		dbMocks.traceActLineChain.mockResolvedValueOnce([{ actLineId: 'l1', actNumber: 1, isMainLine: true }]);
		mockSuccess('Answer.');
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		const [, history] = streamChatResponse.mock.calls[0];
		expect(history[0].content).not.toContain('common.headers.storySoFar');
	});

	it('answers without the section when the lineage lookup fails', async () => {
		dbMocks.traceActLineChain.mockRejectedValueOnce(new Error('db down'));
		mockSuccess('Answer anyway.');
		await sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		const [, history] = streamChatResponse.mock.calls[0];
		expect(history[0].content).not.toContain('common.headers.storySoFar');
		expect(getAskError()).toBe(null);
		expect(getAskThread().at(-1)).toEqual({ role: 'assistant', content: 'Answer anyway.' });
	});
});

describe('abortAskStream', () => {
	it('aborts the in-flight signal', async () => {
		let capturedSignal: AbortSignal | undefined;
		streamChatResponse.mockImplementation(async (_s, _h, signal) => {
			capturedSignal = signal;
			return { state: { content: '' }, resultMetadata: Promise.resolve({}) };
		});
		const pending = sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		abortAskStream();
		await pending;
		expect(capturedSignal?.aborted).toBe(true);
	});

	it('abortAskStream clears the streaming flag immediately', async () => {
		streamChatResponse.mockImplementation(async (_s, _h, signal) => ({
			state: { content: '' },
			resultMetadata: signal.aborted
				? Promise.reject(new DOMException('Aborted', 'AbortError'))
				: new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))),
		}));
		const pending = sendAskQuestion({ message, excerpt: 'x', question: 'q' });
		await vi.waitFor(() => expect(getAskStreaming()).toBe(true));
		abortAskStream();
		expect(getAskStreaming()).toBe(false);
		await pending;
	});
});
