import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => {
	const streamText = vi.fn();
	const model = { provider: 'mock', modelId: 'mock-model' };
	const askToolSet = {
		'read-scene': {
			description: 'read a scene',
			inputSchema: {},
			execute: vi.fn(async () => 'Scene text'),
		},
		'query-memories': {
			description: 'query memories',
			inputSchema: {},
			execute: vi.fn(async () => 'Memory text'),
		},
	};
	const buildAskTools = vi.fn(async () => askToolSet);
	const story = { id: 's1', name: 'Test Story', locale: 'en' };
	const suggestTool = {
		description: 'suggest a character name',
		inputSchema: {},
		execute: vi.fn(async () => 'Name suggestion'),
	};
	const getStory = vi.fn(async () => story as typeof story | null);
	const buildSuggestCharacterNameTools = vi.fn(() => ({
		'suggest-character-name': suggestTool,
	}));
	return { streamText, model, askToolSet, buildAskTools, story, suggestTool, getStory, buildSuggestCharacterNameTools };
});

vi.mock('ai', async (importOriginal) => {
	const actual = await importOriginal<typeof import('ai')>();
	return { ...actual, streamText: hoisted.streamText };
});

vi.mock('#lib/ai/provider/provider.ts', () => ({
	createModel: vi.fn(async () => hoisted.model),
}));

vi.mock('#lib/ai/tools/tools.ts', () => ({
	buildAskTools: hoisted.buildAskTools,
}));

vi.mock('#lib/db/stories.ts', () => ({
	getStory: hoisted.getStory,
}));

vi.mock('#lib/ai/tools/suggest-character-name.ts', () => ({
	buildSuggestCharacterNameTools: hoisted.buildSuggestCharacterNameTools,
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	getWriterProviderConfig: vi.fn(),
	getMainProviderConfig: vi.fn(() => undefined),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

import { toolModelMessageSchema } from 'ai';
import { createModel } from '#lib/ai/provider/provider.ts';
import { ls, loadLocaleStrings } from '#lib/localization/index.ts';
import { getWriterProviderConfig } from '#lib/stores/settings.svelte.ts';
import {
	createToolResultMessage,
	runReliveCompile,
	runReliveTurn,
	type ReliveStreamCallbacks,
} from '#lib/features/relive/relive-stream.ts';
import {
	buildReliveActiveTools,
	buildReliveCompileTools,
	finishReliveSchema,
	presentTurnSchema,
	submitCompiledSceneSchema,
} from '#lib/features/relive/relive-tools.ts';
import type { ProviderConfig } from '#lib/stores/settings.svelte.ts';
import type { ModelMessage } from 'ai';

const PROVIDER_CONFIG: ProviderConfig = {
	id: 'p1',
	name: 'Test Provider',
	provider: 'openai',
	apiType: 'responses',
	baseURL: '',
	apiKey: 'k',
	model: 'gpt-test',
	corsBypassEnabled: false,
	wispProxyUrl: '',
	callSettings: {
		temperature: 0.7,
		providerOptions: { openai: { reasoningEffort: 'low' } },
	},
};

type Part = Record<string, unknown>;

interface MockResultOptions {
	responseMessages?: unknown[];
	usage?: {
		inputTokens?: number;
		outputTokens?: number;
		totalTokens?: number;
		inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
	};
	finishReason?: string;
}

function makeStreamResult(parts: readonly Part[], options: MockResultOptions = {}) {
	const responseMessages = options.responseMessages ?? [];
	const usage = options.usage ?? {
		inputTokens: 10,
		outputTokens: 20,
		totalTokens: 30,
		inputTokenDetails: { cacheReadTokens: 4, cacheWriteTokens: 1 },
	};
	return {
		fullStream: (async function* () {
			for (const part of parts) yield part;
		})(),
		responseMessages: Promise.resolve(responseMessages),
		response: Promise.resolve({ messages: responseMessages }),
		usage: Promise.resolve(usage),
		finishReason: Promise.resolve(options.finishReason ?? 'tool-calls'),
	};
}

function chunkedToolParts(toolCallId: string, toolName: string, input: unknown, chunkSize = 5): Part[] {
	const json = JSON.stringify(input);
	const parts: Part[] = [{ type: 'tool-input-start', id: toolCallId, toolName }];
	for (let i = 0; i < json.length; i += chunkSize) {
		parts.push({ type: 'tool-input-delta', id: toolCallId, delta: json.slice(i, i + chunkSize) });
	}
	parts.push({ type: 'tool-call', toolCallId, toolName, input });
	return parts;
}

function makeCallbacks() {
	return {
		onReasoningDelta: vi.fn(),
		onTextDelta: vi.fn(),
		onTextReset: vi.fn(),
	} satisfies ReliveStreamCallbacks;
}

function streamOptionsAt(index: number): Record<string, unknown> {
	const calls = hoisted.streamText.mock.calls as unknown[][];
	return calls[index][0] as Record<string, unknown>;
}

function fieldDescription(schema: unknown, field: string): string | undefined {
	const shape = (schema as { shape?: Record<string, { description?: string }> }).shape;
	return shape?.[field]?.description;
}

const INITIAL_MESSAGES: ModelMessage[] = [{ role: 'user', content: 'HIDDEN CONTEXT' }];

beforeAll(async () => {
	await loadLocaleStrings('en');
});

beforeEach(() => {
	vi.clearAllMocks();
	hoisted.streamText.mockReset();
	vi.mocked(getWriterProviderConfig).mockReturnValue(PROVIDER_CONFIG);
	hoisted.getStory.mockReset().mockResolvedValue(hoisted.story);
	hoisted.buildSuggestCharacterNameTools.mockClear();
});

describe('relive tool definitions', () => {
	it('validates present_turn, finish_relive, and submit_compiled_scene schemas', () => {
		expect(presentTurnSchema.safeParse({ narrativeSegment: 'Prose.', choices: ['a', 'b', 'c', 'd'] }).success).toBe(true);
		expect(presentTurnSchema.safeParse({ narrativeSegment: '', choices: ['a', 'b', 'c', 'd'] }).success).toBe(false);
		expect(presentTurnSchema.safeParse({ narrativeSegment: 'Prose.', choices: ['a', 'b', 'c'] }).success).toBe(false);
		expect(presentTurnSchema.safeParse({ narrativeSegment: 'Prose.', choices: ['a', 'b', 'c', 'd', 'e'] }).success).toBe(false);
		expect(presentTurnSchema.safeParse({ narrativeSegment: 'Prose.', choices: ['a', 'b', '', 'd'] }).success).toBe(false);

		expect(finishReliveSchema.safeParse({ endingSegment: 'End.', outcome: 'original_ending' }).success).toBe(true);
		expect(finishReliveSchema.safeParse({ endingSegment: 'End.', outcome: 'diverged' }).success).toBe(true);
		expect(finishReliveSchema.safeParse({ endingSegment: 'End.', outcome: 'other' }).success).toBe(false);
		expect(finishReliveSchema.safeParse({ endingSegment: '', outcome: 'diverged' }).success).toBe(false);

		expect(submitCompiledSceneSchema.safeParse({ narrativeBody: 'Compiled.', cg: 'Shot.' }).success).toBe(true);
		expect(submitCompiledSceneSchema.safeParse({ narrativeBody: '', cg: 'Shot.' }).success).toBe(false);
		expect(submitCompiledSceneSchema.safeParse({ narrativeBody: 'Compiled.', cg: '' }).success).toBe(true);
	});

	it('builds active tools combining ask tools with non-executing HITL tools', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		expect(hoisted.buildAskTools).toHaveBeenCalledWith('s1', { id: 'l1', actId: 'a1' });
		expect(hoisted.buildSuggestCharacterNameTools).toHaveBeenCalledWith({ story: hoisted.story });
		expect(Object.keys(tools).sort()).toEqual([
			'evaluate-risk',
			'finish_relive',
			'present_turn',
			'query-memories',
			'read-scene',
			'suggest-character-name',
		]);
		expect(tools['present_turn'].execute).toBeUndefined();
		expect(tools['finish_relive'].execute).toBeUndefined();
		expect(typeof tools['evaluate-risk'].execute).toBe('function');
		expect(tools['evaluate-risk'].description).toBe(ls('tools.evaluateRisk.description'));
		expect(tools['read-scene'].execute).toBe(hoisted.askToolSet['read-scene'].execute);
		expect(tools['suggest-character-name']).toBe(hoisted.suggestTool);
		expect(tools['present_turn'].description).toBe(ls('relive.tools.presentTurn.description'));
	});

	it('builds compile tools with only submit_compiled_scene as the terminating tool', async () => {
		const tools = await buildReliveCompileTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		expect(Object.keys(tools).sort()).toEqual(['query-memories', 'read-scene', 'submit_compiled_scene']);
		expect(tools['submit_compiled_scene'].execute).toBeUndefined();
		expect(tools['evaluate-risk']).toBeUndefined();
		expect(tools['suggest-character-name']).toBeUndefined();
		expect(hoisted.buildSuggestCharacterNameTools).not.toHaveBeenCalled();
		expect(tools['read-scene'].execute).toBe(hoisted.askToolSet['read-scene'].execute);
		expect(tools['submit_compiled_scene'].description).toBe(ls('relive.tools.submitCompiledScene.description'));
	});

	it('omits finish_relive when allowFinish is false', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } }, { allowFinish: false });
		expect(Object.keys(tools).sort()).toEqual(['evaluate-risk', 'present_turn', 'query-memories', 'read-scene', 'suggest-character-name']);
		expect(tools['finish_relive']).toBeUndefined();
		expect(typeof tools['evaluate-risk'].execute).toBe('function');
		expect(hoisted.buildSuggestCharacterNameTools).toHaveBeenCalledWith({ story: hoisted.story });
		expect(tools['suggest-character-name']).toBe(hoisted.suggestTool);
	});

	it('omits suggest-character-name when the story lookup returns null', async () => {
		hoisted.getStory.mockResolvedValueOnce(null);
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		expect(tools['suggest-character-name']).toBeUndefined();
		expect(hoisted.buildSuggestCharacterNameTools).not.toHaveBeenCalled();
	});

	it('omits read-scene on Scene 1 while keeping read-distant-scene, and keeps read-scene on later scenes', async () => {
		const askToolsWithDistant = {
			'read-scene': hoisted.askToolSet['read-scene'],
			'read-distant-scene': {
				description: 'read a distant scene',
				inputSchema: {},
				execute: vi.fn(async () => 'Distant scene text'),
			},
			'query-memories': hoisted.askToolSet['query-memories'],
		};
		hoisted.buildAskTools.mockResolvedValueOnce(askToolsWithDistant).mockResolvedValueOnce(askToolsWithDistant);

		const sceneOne = await buildReliveActiveTools({
			storyId: 's1',
			actLine: { id: 'l1', actId: 'a1' },
			currentSceneNumber: 1,
		});
		expect(Object.keys(sceneOne).sort()).toEqual([
			'evaluate-risk',
			'finish_relive',
			'present_turn',
			'query-memories',
			'read-distant-scene',
			'suggest-character-name',
		]);

		const sceneTwo = await buildReliveActiveTools({
			storyId: 's1',
			actLine: { id: 'l1', actId: 'a1' },
			currentSceneNumber: 2,
		});
		expect(Object.keys(sceneTwo).sort()).toEqual([
			'evaluate-risk',
			'finish_relive',
			'present_turn',
			'query-memories',
			'read-distant-scene',
			'read-scene',
			'suggest-character-name',
		]);

		const compileSceneOne = await buildReliveCompileTools({
			storyId: 's1',
			actLine: { id: 'l1', actId: 'a1' },
			currentSceneNumber: 1,
		});
		expect(Object.keys(compileSceneOne).sort()).toEqual(['query-memories', 'submit_compiled_scene']);
	});

	it('populates parameter descriptions dynamically in the active locale', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const compileTools = await buildReliveCompileTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });

		expect(fieldDescription(tools['present_turn'].inputSchema, 'narrativeSegment')).toBe(
			ls('relive.tools.presentTurn.parameters.narrativeSegment')
		);
		expect(fieldDescription(tools['present_turn'].inputSchema, 'choices')).toBe(ls('relive.tools.presentTurn.parameters.choices'));
		expect(fieldDescription(tools['finish_relive'].inputSchema, 'endingSegment')).toBe(
			ls('relive.tools.finishRelive.parameters.endingSegment')
		);
		expect(fieldDescription(tools['finish_relive'].inputSchema, 'outcome')).toBe(ls('relive.tools.finishRelive.parameters.outcome'));
		expect(fieldDescription(compileTools['submit_compiled_scene'].inputSchema, 'narrativeBody')).toBe(
			ls('relive.tools.submitCompiledScene.parameters.narrativeBody')
		);
		expect(fieldDescription(compileTools['submit_compiled_scene'].inputSchema, 'cg')).toBe(
			ls('relive.tools.submitCompiledScene.parameters.cg')
		);

		const enNarrativeDescription = fieldDescription(tools['present_turn'].inputSchema, 'narrativeSegment');
		await loadLocaleStrings('zh-Hant-HK');
		try {
			const zhTools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
			const zhCompileTools = await buildReliveCompileTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
			const zhNarrativeDescription = fieldDescription(zhTools['present_turn'].inputSchema, 'narrativeSegment');
			expect(zhNarrativeDescription).toBe(ls('relive.tools.presentTurn.parameters.narrativeSegment'));
			expect(zhNarrativeDescription).not.toBe(enNarrativeDescription);
			expect(fieldDescription(zhTools['finish_relive'].inputSchema, 'outcome')).toBe(ls('relive.tools.finishRelive.parameters.outcome'));
			expect(fieldDescription(zhCompileTools['submit_compiled_scene'].inputSchema, 'cg')).toBe(
				ls('relive.tools.submitCompiledScene.parameters.cg')
			);
		} finally {
			await loadLocaleStrings('en');
		}
	});
});

describe('runReliveTurn', () => {
	it('streams present_turn prose live from tool-input-delta and returns validated call + metadata', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const input = {
			narrativeSegment: 'You breathe in.\n"Again," she says.',
			choices: ['Step forward.', 'Wait.', 'Turn away.', 'Ask a question.'],
		};
		const responseMessages = [
			{
				role: 'assistant',
				content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'present_turn', input }],
			},
		];
		const parts: Part[] = [
			{ type: 'reasoning-delta', id: 'r1', text: 'Considering the scene...' },
			...chunkedToolParts('call-1', 'present_turn', input),
		];
		hoisted.streamText.mockReturnValueOnce(makeStreamResult(parts, { responseMessages }));
		const callbacks = makeCallbacks();
		const controller = new AbortController();
		const messages: ModelMessage[] = [...INITIAL_MESSAGES];

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages,
			tools,
			providerConfig: PROVIDER_CONFIG,
			abortSignal: controller.signal,
			callbacks,
		});

		expect(result.toolCallId).toBe('call-1');
		expect(result.toolName).toBe('present_turn');
		expect(result.input).toEqual(input);
		expect(result.modelMessages).toEqual([...INITIAL_MESSAGES, ...responseMessages]);
		expect(messages).toEqual(INITIAL_MESSAGES);

		const deltas = callbacks.onTextDelta.mock.calls.map((call) => call[0] as string);
		expect(deltas.length).toBeGreaterThan(1);
		expect(deltas.join('')).toBe(input.narrativeSegment);
		expect(callbacks.onReasoningDelta).toHaveBeenCalledWith('Considering the scene...');
		expect(callbacks.onTextReset).not.toHaveBeenCalled();

		expect(result.metadata.model).toBe(PROVIDER_CONFIG.model);
		expect(result.metadata.finishReason).toBe('tool-calls');
		expect(result.metadata.inputTokens).toBe(10);
		expect(result.metadata.outputTokens).toBe(20);
		expect(result.metadata.totalTokens).toBe(30);
		expect(result.metadata.cacheReadTokens).toBe(4);
		expect(result.metadata.cacheWriteTokens).toBe(1);
		expect(typeof result.metadata.durationMs).toBe('number');

		const options = streamOptionsAt(0);
		expect(options.model).toBe(hoisted.model);
		expect(options.instructions).toBe('SYSTEM');
		expect(options.messages).toEqual(INITIAL_MESSAGES);
		expect(options.tools).toBe(tools);
		expect(options.abortSignal).toBe(controller.signal);
		expect(options.temperature).toBe(0.7);
		expect(options.providerOptions).toEqual({ openai: { reasoningEffort: 'low' } });
		expect(typeof options.stopWhen).toBe('function');
		expect(createModel).toHaveBeenCalledWith(PROVIDER_CONFIG);
	});

	it('streams finish_relive prose live and resolves the writer provider config by default', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const input = { endingSegment: 'The fog lifts over the lane.', outcome: 'diverged' };
		const parts = chunkedToolParts('call-2', 'finish_relive', input, 4);
		hoisted.streamText.mockReturnValueOnce(makeStreamResult(parts));
		const callbacks = makeCallbacks();

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			callbacks,
		});

		expect(result.toolCallId).toBe('call-2');
		expect(result.toolName).toBe('finish_relive');
		expect(result.input).toEqual(input);
		const deltas = callbacks.onTextDelta.mock.calls.map((call) => call[0] as string);
		expect(deltas.join('')).toBe(input.endingSegment);
		expect(streamOptionsAt(0).model).toBe(hoisted.model);
		expect(result.metadata.model).toBe(PROVIDER_CONFIG.model);
	});

	it.each([
		{
			name: 'present_turn',
			input: { narrativeSegment: 'Complete prose on the tool call.', choices: ['a', 'b', 'c', 'd'] },
			expectedProse: 'Complete prose on the tool call.',
		},
		{
			name: 'finish_relive',
			input: { endingSegment: 'Complete ending on the tool call.', outcome: 'original_ending' },
			expectedProse: 'Complete ending on the tool call.',
		},
	])('renders full prose on completion when no tool-input-delta arrives ($name)', async ({ name, input, expectedProse }) => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const parts: Part[] = [
			{ type: 'tool-input-start', id: 'call-3', toolName: name },
			{ type: 'tool-call', toolCallId: 'call-3', toolName: name, input },
		];
		hoisted.streamText.mockReturnValueOnce(makeStreamResult(parts));
		const callbacks = makeCallbacks();

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(result.toolName).toBe(name);
		expect(callbacks.onTextDelta).toHaveBeenCalledTimes(1);
		expect(callbacks.onTextDelta).toHaveBeenCalledWith(expectedProse);
		expect(callbacks.onTextReset).not.toHaveBeenCalled();
	});

	it('ignores auto-executed read-only tools and captures the following present_turn', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const input = { narrativeSegment: 'After checking the scene.', choices: ['a', 'b', 'c', 'd'] };
		const readSceneJson = '{"sceneNumber":1}';
		const parts: Part[] = [
			{ type: 'tool-input-start', id: 'read-1', toolName: 'read-scene' },
			{ type: 'tool-input-delta', id: 'read-1', delta: readSceneJson },
			{ type: 'tool-call', toolCallId: 'read-1', toolName: 'read-scene', input: { sceneNumber: 1 } },
			{ type: 'tool-result', toolCallId: 'read-1', toolName: 'read-scene', input: { sceneNumber: 1 }, output: 'Scene text' },
			...chunkedToolParts('call-4', 'present_turn', input),
		];
		hoisted.streamText.mockReturnValueOnce(makeStreamResult(parts));
		const callbacks = makeCallbacks();

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(result.toolName).toBe('present_turn');
		expect(result.toolCallId).toBe('call-4');
		expect(result.input).toEqual(input);
		expect(callbacks.onTextDelta.mock.calls.map((call) => call[0] as string).join('')).toBe(input.narrativeSegment);
		expect(streamOptionsAt(0).tools).toMatchObject({
			'read-scene': expect.any(Object),
			present_turn: expect.any(Object),
			finish_relive: expect.any(Object),
		});
	});

	it('executes evaluate-risk in a tool loop before present_turn', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const executeEvaluateRisk = tools['evaluate-risk'].execute as (input: { riskLevel: number }) => Promise<{ result: string }>;
		const riskOutput = await executeEvaluateRisk({ riskLevel: 6 });
		expect(riskOutput).toEqual({ result: expect.any(String) });
		expect(riskOutput.result).not.toBe('');

		const input = { narrativeSegment: 'After rolling for risk.', choices: ['a', 'b', 'c', 'd'] };
		const parts: Part[] = [
			{ type: 'tool-input-start', id: 'risk-1', toolName: 'evaluate-risk' },
			{ type: 'tool-input-delta', id: 'risk-1', delta: '{"riskLevel":6}' },
			{ type: 'tool-call', toolCallId: 'risk-1', toolName: 'evaluate-risk', input: { riskLevel: 6 } },
			{ type: 'tool-result', toolCallId: 'risk-1', toolName: 'evaluate-risk', input: { riskLevel: 6 }, output: riskOutput },
			{ type: 'start-step' },
			...chunkedToolParts('call-risk', 'present_turn', input),
		];
		hoisted.streamText.mockReturnValueOnce(makeStreamResult(parts));
		const callbacks = makeCallbacks();

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(result.toolName).toBe('present_turn');
		expect(result.toolCallId).toBe('call-risk');
		expect(result.input).toEqual(input);
		expect(callbacks.onTextDelta.mock.calls.map((call) => call[0] as string).join('')).toBe(input.narrativeSegment);
		expect(streamOptionsAt(0).tools).toMatchObject({
			'evaluate-risk': expect.any(Object),
			present_turn: expect.any(Object),
		});
	});

	it('recovers from a missing tool call and malformed args via hidden corrective user messages', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const badPresent = { narrativeSegment: 'Too few choices.', choices: ['a', 'b', 'c'] };
		const goodPresent = { narrativeSegment: 'Recovered prose.', choices: ['a', 'b', 'c', 'd'] };
		const firstResponse = [{ role: 'assistant', content: 'I wrote prose outside tools.' }];
		const secondResponse = [
			{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'bad-1', toolName: 'present_turn', input: badPresent }] },
		];
		const thirdResponse = [
			{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'good-1', toolName: 'present_turn', input: goodPresent }] },
		];

		hoisted.streamText
			.mockReturnValueOnce(makeStreamResult([{ type: 'text-delta', id: 't1', text: 'Plain prose.' }], { responseMessages: firstResponse }))
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('bad-1', 'present_turn', badPresent), { responseMessages: secondResponse }))
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('good-1', 'present_turn', goodPresent), { responseMessages: thirdResponse }));
		const callbacks = makeCallbacks();

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(hoisted.streamText).toHaveBeenCalledTimes(3);
		expect(result.toolCallId).toBe('good-1');
		expect(result.input).toEqual(goodPresent);

		const firstMessages = streamOptionsAt(0).messages as ModelMessage[];
		const secondMessages = streamOptionsAt(1).messages as ModelMessage[];
		const thirdMessages = streamOptionsAt(2).messages as ModelMessage[];
		expect(firstMessages).toEqual(INITIAL_MESSAGES);
		expect(secondMessages).toEqual([
			...INITIAL_MESSAGES,
			{ role: 'assistant', content: 'I wrote prose outside tools.' },
			{ role: 'user', content: ls('relive.recovery.activeMissingTool') },
		]);
		expect(thirdMessages).toHaveLength(3);
		expect(thirdMessages[1]).toEqual({ role: 'assistant', content: 'I wrote prose outside tools.' });
		expect(thirdMessages[2].role).toBe('user');
		const invalidContent = thirdMessages[2].content as string;
		expect(invalidContent).toContain(ls('relive.recovery.activeMissingTool'));
		expect(invalidContent).toContain('present_turn');
		expect(invalidContent).toContain('invalid');
		expect(invalidContent).toContain('choices');
		for (const retryMessages of [secondMessages, thirdMessages]) {
			expect(retryMessages.some((m, i) => i > 0 && m.role === 'user' && retryMessages[i - 1].role === 'user')).toBe(false);
		}

		// Corrective prompts remain scratch-only and are never persisted into the returned history.
		expect(result.modelMessages).toEqual([...INITIAL_MESSAGES, ...thirdResponse]);
		expect(callbacks.onTextReset).toHaveBeenCalledTimes(2);
	});

	it('uses turn-one recovery messages when finish_relive is unavailable', async () => {
		const tools = await buildReliveActiveTools(
			{ storyId: 's1', actLine: { id: 'l1', actId: 'a1' }, currentSceneNumber: 1 },
			{ allowFinish: false }
		);
		const badPresent = { narrativeSegment: 'Too few choices.', choices: ['a'] };
		const goodPresent = { narrativeSegment: 'Recovered opening.', choices: ['a', 'b', 'c', 'd'] };
		const firstResponse = [{ role: 'assistant', content: 'Prose outside tools.' }];
		const secondResponse = [
			{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'bad-1', toolName: 'present_turn', input: badPresent }] },
		];
		const thirdResponse = [
			{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'good-1', toolName: 'present_turn', input: goodPresent }] },
		];

		hoisted.streamText
			.mockReturnValueOnce(makeStreamResult([{ type: 'text-delta', id: 't1', text: 'Plain prose.' }], { responseMessages: firstResponse }))
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('bad-1', 'present_turn', badPresent), { responseMessages: secondResponse }))
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('good-1', 'present_turn', goodPresent), { responseMessages: thirdResponse }));
		const callbacks = makeCallbacks();

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(result.toolName).toBe('present_turn');
		expect(result.toolCallId).toBe('good-1');
		expect(hoisted.streamText).toHaveBeenCalledTimes(3);

		const secondMessages = streamOptionsAt(1).messages as ModelMessage[];
		expect(secondMessages).toEqual([
			...INITIAL_MESSAGES,
			{ role: 'assistant', content: 'Prose outside tools.' },
			{ role: 'user', content: ls('relive.recovery.turnOneMissingTool') },
		]);
		expect(secondMessages[2].content).not.toBe(ls('relive.recovery.activeMissingTool'));

		const thirdMessages = streamOptionsAt(2).messages as ModelMessage[];
		const parsed = presentTurnSchema.safeParse(badPresent);
		const issue = parsed.success
			? ''
			: parsed.error.issues.map((entry) => `${entry.path.map(String).join('.') || 'input'}: ${entry.message}`).join('; ');
		expect(thirdMessages[2]).toEqual({
			role: 'user',
			content: `${ls('relive.recovery.turnOneMissingTool')}\n\n${ls('relive.recovery.turnOneInvalidTool', {
				toolName: 'present_turn',
				error: issue,
			})}`,
		});
		expect(thirdMessages[2].content).not.toContain('finish_relive');
	});

	it('rejects a hallucinated finish_relive when the tool is absent and reports present_turn as the only expected tool', async () => {
		const tools = await buildReliveActiveTools(
			{ storyId: 's1', actLine: { id: 'l1', actId: 'a1' }, currentSceneNumber: 2 },
			{ allowFinish: false }
		);
		const finishInput = { endingSegment: 'Premature ending.', outcome: 'original_ending' };

		hoisted.streamText
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('finish-1', 'finish_relive', finishInput)))
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('finish-2', 'finish_relive', finishInput)))
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('finish-3', 'finish_relive', finishInput)));
		const callbacks = makeCallbacks();

		await expect(
			runReliveTurn({
				systemPrompt: 'SYSTEM',
				messages: INITIAL_MESSAGES,
				tools,
				providerConfig: PROVIDER_CONFIG,
				callbacks,
			})
		).rejects.toThrow('Relive turn failed after 3 attempts (2 recovery attempts): no valid `present_turn` tool call was produced');

		expect(hoisted.streamText).toHaveBeenCalledTimes(3);
		expect(callbacks.onTextDelta).not.toHaveBeenCalled();
		const secondMessages = streamOptionsAt(1).messages as ModelMessage[];
		expect(secondMessages).toEqual([{ role: 'user', content: `HIDDEN CONTEXT\n\n${ls('relive.recovery.turnOneMissingTool')}` }]);
	});

	it('preserves multi-message shared-prefix inputs across retries and returned modelMessages', async () => {
		const tools = await buildReliveActiveTools({
			storyId: 's1',
			actLine: { id: 'l1', actId: 'a1' },
			currentSceneNumber: 2,
		});
		const prefixMessages: ModelMessage[] = [
			{ role: 'user', content: '# World Content\n\n---\n\nWORLD' },
			{ role: 'user', content: '# Act Plot\n\n---\n\nPLOT' },
			{ role: 'user', content: '## Original Scene to Relive\n\n### Narrative Body\n\nScene prose.' },
			{ role: 'user', content: '# Your Role\n\nROLE PROMPT' },
		];
		const input = { narrativeSegment: 'Opening prose.', choices: ['a', 'b', 'c', 'd'] };
		const firstResponse = [{ role: 'assistant', content: 'Prose outside tools.' }];
		const secondResponse = [{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'present_turn', input }] }];

		hoisted.streamText
			.mockReturnValueOnce(makeStreamResult([{ type: 'text-delta', id: 't1', text: 'Plain prose.' }], { responseMessages: firstResponse }))
			.mockReturnValueOnce(makeStreamResult(chunkedToolParts('call-1', 'present_turn', input), { responseMessages: secondResponse }));

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: prefixMessages,
			tools,
			providerConfig: PROVIDER_CONFIG,
		});

		const firstMessages = streamOptionsAt(0).messages as ModelMessage[];
		const secondMessages = streamOptionsAt(1).messages as ModelMessage[];
		expect(firstMessages).toEqual(prefixMessages);
		expect(secondMessages).toEqual([
			...prefixMessages,
			{ role: 'assistant', content: 'Prose outside tools.' },
			{ role: 'user', content: ls('relive.recovery.activeMissingTool') },
		]);
		expect(result.modelMessages).toEqual([...prefixMessages, ...secondResponse]);
		expect(result.modelMessages.slice(0, prefixMessages.length)).toEqual(prefixMessages);
	});

	it('ignores invalid tool calls and resets per-step stream state when streamText auto-loops into the next step', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const badInput = { narrativeSegment: 'Invalid draft prose.', choices: ['a', 'b'] };
		const goodInput = { narrativeSegment: 'Final step prose.', choices: ['w', 'x', 'y', 'z'] };
		const badJson = JSON.stringify(badInput);
		const parts: Part[] = [
			{ type: 'start-step' },
			{ type: 'tool-input-start', id: 'bad-1', toolName: 'present_turn' },
			{ type: 'tool-input-delta', id: 'bad-1', delta: badJson.slice(0, 30) },
			{ type: 'tool-input-delta', id: 'bad-1', delta: badJson.slice(30) },
			{ type: 'tool-call', toolCallId: 'bad-1', toolName: 'present_turn', input: badInput, invalid: true },
			{ type: 'tool-error', toolCallId: 'bad-1', toolName: 'present_turn', input: badInput, error: 'invalid input' },
			{ type: 'start-step' },
			{ type: 'tool-input-start', id: 'good-1', toolName: 'present_turn' },
			{ type: 'tool-call', toolCallId: 'good-1', toolName: 'present_turn', input: goodInput },
		];
		const responseMessages = [
			{
				role: 'assistant',
				content: [{ type: 'tool-call', toolCallId: 'bad-1', toolName: 'present_turn', input: badInput, invalid: true }],
			},
			{
				role: 'tool',
				content: [
					{
						type: 'tool-result',
						toolCallId: 'bad-1',
						toolName: 'present_turn',
						output: { type: 'error-text', value: 'invalid input' },
					},
				],
			},
			{
				role: 'assistant',
				content: [{ type: 'tool-call', toolCallId: 'good-1', toolName: 'present_turn', input: goodInput }],
			},
		];
		hoisted.streamText.mockReturnValueOnce(makeStreamResult(parts, { responseMessages }));
		const callbacks = makeCallbacks();
		let streamedText = '';
		callbacks.onTextDelta.mockImplementation((delta: string) => {
			streamedText += delta;
		});
		callbacks.onTextReset.mockImplementation(() => {
			streamedText = '';
		});

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(hoisted.streamText).toHaveBeenCalledTimes(1);
		expect(result.toolCallId).toBe('good-1');
		expect(result.toolName).toBe('present_turn');
		expect(result.input).toEqual(goodInput);
		expect(callbacks.onTextReset).toHaveBeenCalledTimes(1);
		expect(streamedText).toBe(goodInput.narrativeSegment);
		expect(callbacks.onTextDelta).toHaveBeenLastCalledWith(goodInput.narrativeSegment);
	});

	it('scopes the streaming prose extractor to the streaming tool prose field', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const input = { narrativeSegment: 'Scoped prose.', choices: ['a', 'b', 'c', 'd'] };
		const rawJson = JSON.stringify({ endingSegment: 'WRONG FIELD', ...input });
		const parts: Part[] = [
			{ type: 'tool-input-start', id: 'call-scoped', toolName: 'present_turn' },
			...Array.from({ length: Math.ceil(rawJson.length / 6) }, (_, index) => ({
				type: 'tool-input-delta',
				id: 'call-scoped',
				delta: rawJson.slice(index * 6, index * 6 + 6),
			})),
			{ type: 'tool-call', toolCallId: 'call-scoped', toolName: 'present_turn', input },
		];
		hoisted.streamText.mockReturnValueOnce(makeStreamResult(parts));
		const callbacks = makeCallbacks();

		const result = await runReliveTurn({
			systemPrompt: 'SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(result.toolCallId).toBe('call-scoped');
		const deltas = callbacks.onTextDelta.mock.calls.map((call) => call[0] as string);
		expect(deltas.join('')).toBe(input.narrativeSegment);
		expect(deltas.join('')).not.toContain('WRONG FIELD');
	});

	it('throws a clear error after exhausting the 2 recovery attempts', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		hoisted.streamText
			.mockReturnValueOnce(makeStreamResult([]))
			.mockReturnValueOnce(makeStreamResult([]))
			.mockReturnValueOnce(makeStreamResult([]));
		const callbacks = makeCallbacks();

		await expect(
			runReliveTurn({
				systemPrompt: 'SYSTEM',
				messages: INITIAL_MESSAGES,
				tools,
				providerConfig: PROVIDER_CONFIG,
				callbacks,
			})
		).rejects.toThrow(/Relive turn failed after 3 attempts \(2 recovery attempts\)/);

		expect(hoisted.streamText).toHaveBeenCalledTimes(3);
		expect(callbacks.onTextReset).toHaveBeenCalledTimes(2);
		const secondMessages = streamOptionsAt(1).messages as ModelMessage[];
		const thirdMessages = streamOptionsAt(2).messages as ModelMessage[];
		expect(secondMessages).toHaveLength(1);
		expect(secondMessages[0]).toEqual({
			role: 'user',
			content: `HIDDEN CONTEXT\n\n${ls('relive.recovery.activeMissingTool')}`,
		});
		expect(thirdMessages).toHaveLength(1);
		expect(thirdMessages[0].role).toBe('user');
		expect(thirdMessages[0].content as string).toContain(ls('relive.recovery.activeMissingTool'));
	});

	it('rejects immediately when the abort signal is already aborted', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const controller = new AbortController();
		controller.abort();

		await expect(
			runReliveTurn({
				systemPrompt: 'SYSTEM',
				messages: INITIAL_MESSAGES,
				tools,
				providerConfig: PROVIDER_CONFIG,
				abortSignal: controller.signal,
			})
		).rejects.toMatchObject({ name: 'AbortError' });

		expect(hoisted.streamText).not.toHaveBeenCalled();
		expect(createModel).not.toHaveBeenCalled();
	});

	it('propagates AbortSignal cancellation mid-stream without retrying', async () => {
		const tools = await buildReliveActiveTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const controller = new AbortController();
		const partial: Part[] = [
			{ type: 'tool-input-start', id: 'call-abort', toolName: 'present_turn' },
			{ type: 'tool-input-delta', id: 'call-abort', delta: '{"narrativeSegment":"Half' },
		];
		hoisted.streamText.mockReturnValueOnce({
			fullStream: (async function* () {
				for (const part of partial) yield part;
				controller.abort();
			})(),
			responseMessages: Promise.resolve([]),
			response: Promise.resolve({ messages: [] }),
			usage: Promise.resolve({ inputTokens: 0, outputTokens: 0, totalTokens: 0 }),
			finishReason: Promise.resolve('stop'),
		});

		await expect(
			runReliveTurn({
				systemPrompt: 'SYSTEM',
				messages: INITIAL_MESSAGES,
				tools,
				providerConfig: PROVIDER_CONFIG,
				abortSignal: controller.signal,
			})
		).rejects.toMatchObject({ name: 'AbortError' });

		expect(hoisted.streamText).toHaveBeenCalledTimes(1);
		expect(streamOptionsAt(0).abortSignal).toBe(controller.signal);
	});
});

describe('runReliveCompile', () => {
	it('streams submit_compiled_scene prose live and returns the compiled scene', async () => {
		const tools = await buildReliveCompileTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const input = { narrativeBody: 'The full relived scene.', cg: 'Updated single-line CG.' };
		const responseMessages = [
			{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'compile-1', toolName: 'submit_compiled_scene', input }] },
		];
		hoisted.streamText.mockReturnValueOnce(
			makeStreamResult(chunkedToolParts('compile-1', 'submit_compiled_scene', input, 4), { responseMessages })
		);
		const callbacks = makeCallbacks();

		const result = await runReliveCompile({
			systemPrompt: 'COMPILE SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(result.toolCallId).toBe('compile-1');
		expect(result.toolName).toBe('submit_compiled_scene');
		expect(result.input).toEqual(input);
		expect(result.modelMessages).toEqual([...INITIAL_MESSAGES, ...responseMessages]);
		const deltas = callbacks.onTextDelta.mock.calls.map((call) => call[0] as string);
		expect(deltas.join('')).toBe(input.narrativeBody);
		expect(streamOptionsAt(0).instructions).toBe('COMPILE SYSTEM');
		expect(streamOptionsAt(0).tools).toBe(tools);
		expect(Object.keys(streamOptionsAt(0).tools as Record<string, unknown>).sort()).toEqual([
			'query-memories',
			'read-scene',
			'submit_compiled_scene',
		]);
	});

	it('recovers from missing and malformed submit_compiled_scene calls in compile mode', async () => {
		const tools = await buildReliveCompileTools({ storyId: 's1', actLine: { id: 'l1', actId: 'a1' } });
		const badCompile = { narrativeBody: '', cg: 'CG' };
		const goodCompile = { narrativeBody: 'Compiled scene.', cg: 'CG line.' };

		hoisted.streamText
			.mockReturnValueOnce(makeStreamResult([]))
			.mockReturnValueOnce(
				makeStreamResult([{ type: 'tool-call', toolCallId: 'bad-compile', toolName: 'submit_compiled_scene', input: badCompile }])
			)
			.mockReturnValueOnce(
				makeStreamResult([{ type: 'tool-call', toolCallId: 'good-compile', toolName: 'submit_compiled_scene', input: goodCompile }])
			);
		const callbacks = makeCallbacks();

		const result = await runReliveCompile({
			systemPrompt: 'COMPILE SYSTEM',
			messages: INITIAL_MESSAGES,
			tools,
			providerConfig: PROVIDER_CONFIG,
			callbacks,
		});

		expect(hoisted.streamText).toHaveBeenCalledTimes(3);
		expect(result.input).toEqual(goodCompile);
		const secondMessages = streamOptionsAt(1).messages as ModelMessage[];
		expect(secondMessages).toHaveLength(1);
		expect(secondMessages[0].role).toBe('user');
		expect(secondMessages[0].content as string).toContain(ls('relive.recovery.compileMissingTool'));
		const thirdMessages = streamOptionsAt(2).messages as ModelMessage[];
		expect(thirdMessages).toHaveLength(1);
		expect(thirdMessages[0].role).toBe('user');
		const invalidContent = thirdMessages[0].content as string;
		expect(invalidContent).toContain('submit_compiled_scene');
		expect(invalidContent).toContain('narrativeBody');
		expect(callbacks.onTextReset).toHaveBeenCalledTimes(2);
	});
});

describe('createToolResultMessage', () => {
	it('builds the AI SDK v7 tool message shape for a text result', () => {
		const message = createToolResultMessage('call-1', 'present_turn', 'The player picks option 2.');
		expect(message).toEqual({
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-1',
					toolName: 'present_turn',
					output: { type: 'text', value: 'The player picks option 2.' },
				},
			],
		});
		expect(toolModelMessageSchema.safeParse(message).success).toBe(true);
	});

	it('builds a JSON output for structured results', () => {
		const message = createToolResultMessage('call-2', 'present_turn', { selectedChoice: 2, customResponse: null });
		expect(message).toEqual({
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-2',
					toolName: 'present_turn',
					output: { type: 'json', value: { selectedChoice: 2, customResponse: null } },
				},
			],
		});
		expect(toolModelMessageSchema.safeParse(message).success).toBe(true);
	});
});
