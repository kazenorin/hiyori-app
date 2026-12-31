import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestDatabase } from '../../helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';
import type { ModelMessage } from 'ai';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import type { ReliveSessionRecord, ReliveTurn } from '#lib/db/relive-sessions.ts';
import type { MessageMetadata } from '#lib/ai/chat-stream.ts';
import { ls } from '#lib/localization/index.ts';

let testDb: ReturnType<typeof createTestDatabase>;
let randomSpy: ReturnType<typeof vi.spyOn>;

const hoisted = vi.hoisted(() => {
	const applyReliveToLatestScene = vi.fn(async () => {});
	const runReliveTurn = vi.fn();
	const runReliveCompile = vi.fn();
	const makeToolResultMessage = (toolCallId: string, toolName: string, output: unknown) => ({
		role: 'tool',
		content: [
			{
				type: 'tool-result',
				toolCallId,
				toolName,
				output: typeof output === 'string' ? { type: 'text', value: output } : { type: 'json', value: output },
			},
		],
	});
	const createToolResultMessage = vi.fn(makeToolResultMessage);
	const buildReliveActiveTools = vi.fn(async () => ({}));
	const buildReliveCompileTools = vi.fn(async () => ({}));
	const buildReliveInitialMessages = vi.fn(async (_params: unknown) => ({
		systemPrompt: 'SYSTEM PROMPT',
		messages: [{ role: 'user', content: 'CONTEXT' }] as ModelMessage[],
	}));
	const ensureWorldFile = vi.fn(async () => 'WORLD CONTENT');
	const readActPlotIfExists = vi.fn(async () => '');
	const loadActLineMessagesFromDB = vi.fn(async () => [] as UIMessage[]);
	const getProfilesAtScene = vi.fn(async () => [] as unknown[]);
	const loadLocaleStrings = vi.fn(async () => {});
	const setActiveLocale = vi.fn();
	const resolveRelivePromptHeaders = vi.fn((text: string) =>
		text
			.replaceAll('{{originalSceneHeader}}', 'Original Scene to Relive')
			.replaceAll('{{narrativeBodyHeader}}', 'Narrative Body')
			.replaceAll('{{cgHeader}}', 'CG')
			.replaceAll('{{worldContentHeader}}', 'World Content')
			.replaceAll('{{directorNotesHeader}}', "Director's Notes")
	);
	const buildReliveTurnDirectorNoteMessage = vi.fn((note: string) => (note ? `## Director's Notes\n\nTURN_NOTE:${note}` : ''));
	const isDirectorModeEnabled = vi.fn((): boolean => false);
	return {
		applyReliveToLatestScene,
		runReliveTurn,
		runReliveCompile,
		makeToolResultMessage,
		createToolResultMessage,
		buildReliveActiveTools,
		buildReliveCompileTools,
		buildReliveInitialMessages,
		ensureWorldFile,
		readActPlotIfExists,
		loadActLineMessagesFromDB,
		getProfilesAtScene,
		loadLocaleStrings,
		setActiveLocale,
		resolveRelivePromptHeaders,
		buildReliveTurnDirectorNoteMessage,
		isDirectorModeEnabled,
	};
});

vi.mock('#lib/db/database.ts', () => ({
	initDatabase: vi.fn(async () => testDb),
	getDatabase: vi.fn(() => testDb),
}));

vi.mock('#lib/ai/chat.svelte.ts', () => ({
	applyReliveToLatestScene: hoisted.applyReliveToLatestScene,
}));

vi.mock('#lib/features/relive/relive-stream.ts', () => ({
	runReliveTurn: hoisted.runReliveTurn,
	runReliveCompile: hoisted.runReliveCompile,
	createToolResultMessage: hoisted.createToolResultMessage,
}));

vi.mock('#lib/features/relive/relive-tools.ts', () => ({
	buildReliveActiveTools: hoisted.buildReliveActiveTools,
	buildReliveCompileTools: hoisted.buildReliveCompileTools,
}));

vi.mock('#lib/features/relive/relive-context.ts', () => ({
	buildReliveInitialMessages: hoisted.buildReliveInitialMessages,
	buildReliveTurnDirectorNoteMessage: hoisted.buildReliveTurnDirectorNoteMessage,
	resolveRelivePromptHeaders: hoisted.resolveRelivePromptHeaders,
}));

vi.mock('#lib/fs/prompts.ts', () => ({
	reliveCompilePromptLoader: {
		loadByStory: vi.fn(async () => 'COMPILE PROMPT {{originalSceneHeader}} {{narrativeBodyHeader}} {{cgHeader}} {{worldContentHeader}}'),
		loadDefault: vi.fn(async () => 'COMPILE PROMPT {{originalSceneHeader}} {{narrativeBodyHeader}} {{cgHeader}} {{worldContentHeader}}'),
	},
}));

vi.mock('#lib/ai/world-generator/ensure-world-file.ts', () => ({
	ensureWorldFile: hoisted.ensureWorldFile,
}));

vi.mock('#lib/ai/act-plot/index.ts', () => ({
	readActPlotIfExists: hoisted.readActPlotIfExists,
}));

vi.mock('#lib/ai/chat/persistence.ts', () => ({
	loadActLineMessagesFromDB: hoisted.loadActLineMessagesFromDB,
}));

vi.mock('#lib/db/character-profiles.ts', () => ({
	getProfilesAtScene: hoisted.getProfilesAtScene,
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: {
		summarizationPointInterval: 2,
		characterProfileImportanceThreshold: 2,
		characterProfileMaxIncluded: 10,
	},
	isDirectorModeEnabled: hoisted.isDirectorModeEnabled,
}));

vi.mock('#lib/fs/prompt-loader.ts', () => ({
	setActiveLocale: hoisted.setActiveLocale,
}));

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string, params?: Record<string, string | number>) => {
		if (key === 'relive.turn.playerResponseResult' && params) {
			return `${key}:${String(params.response)}`;
		}
		return key;
	},
	loadLocaleStrings: hoisted.loadLocaleStrings,
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
}));

import * as dbStories from '#lib/db/stories.ts';
import * as dbActs from '#lib/db/acts.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbMessages from '#lib/db/messages.ts';
import * as dbReliveSessions from '#lib/db/relive-sessions.ts';
import * as dbDirectorNotes from '#lib/db/director-notes.ts';
import type { DirectorNote } from '#lib/db/director-notes.ts';
import * as store from '#lib/features/relive/relive.svelte.ts';

const STORY_ID = 'story-1';
const ACT_ID = 'act-1';
const LINE = 'line-1';

const METADATA: MessageMetadata = {
	model: 'test-model',
	finishReason: 'tool-calls',
	inputTokens: 10,
	outputTokens: 20,
	totalTokens: 30,
	durationMs: 5,
};

const SCENE_VARS = {
	sceneTitle: 'The Door',
	background: 'A dim hallway.',
	narrativeBody: 'She opened the door.',
	turnOfEvents: null,
	cg: 'cg-door',
	gameData: null,
};

function targetMessage(id = 'm1'): UIMessage {
	return {
		id,
		role: 'assistant',
		content: 'She opened the door.',
		sceneNumber: 1,
		variables: SCENE_VARS,
	};
}

async function seedStoryLine(): Promise<void> {
	const story = await dbStories.createStory(STORY_ID, 'Test Story', 'en');
	const act = await dbActs.createAct(ACT_ID, story.id, 'Act 1', 1);
	await dbActLines.createActLine(LINE, act.id, 'Main Line', true);
}

async function addMessage(
	id: string,
	role: 'user' | 'assistant',
	content: string,
	sceneNumber: number,
	variables?: typeof SCENE_VARS
): Promise<void> {
	await dbMessages.createMessage({
		id,
		role,
		content,
		sceneNumber,
		...(variables ? { variables: variables as never } : {}),
	});
	const sequence = (await dbActLines.getNextSequence(LINE)) ?? 1;
	await dbActLines.addMessageToLine(LINE, id, sequence);
}

type TurnScript =
	| {
			kind: 'present';
			toolCallId: string;
			narrativeSegment: string;
			choices: string[];
	  }
	| {
			kind: 'finish';
			toolCallId: string;
			endingSegment: string;
			outcome: 'original_ending' | 'diverged';
	  }
	| { kind: 'error'; error: Error };

function queueTurns(scripts: TurnScript[]): void {
	const queue = [...scripts];
	hoisted.runReliveTurn.mockImplementation(
		async (options: {
			messages: ModelMessage[];
			callbacks?: { onReasoningDelta?: (text: string) => void; onTextDelta?: (text: string) => void };
		}) => {
			const script = queue.shift();
			if (!script) throw new Error('Unexpected runReliveTurn call');
			if (script.kind === 'error') throw script.error;
			if (script.kind === 'present') {
				const input = { narrativeSegment: script.narrativeSegment, choices: script.choices };
				options.callbacks?.onReasoningDelta?.(`thinking-${script.toolCallId}`);
				options.callbacks?.onTextDelta?.(script.narrativeSegment);
				const response = {
					role: 'assistant',
					content: [{ type: 'tool-call', toolCallId: script.toolCallId, toolName: 'present_turn', input }],
				};
				return {
					toolCallId: script.toolCallId,
					toolName: 'present_turn',
					input,
					modelMessages: [...options.messages, response],
					metadata: METADATA,
				};
			}
			const input = { endingSegment: script.endingSegment, outcome: script.outcome };
			options.callbacks?.onReasoningDelta?.(`thinking-${script.toolCallId}`);
			options.callbacks?.onTextDelta?.(script.endingSegment);
			const response = {
				role: 'assistant',
				content: [{ type: 'tool-call', toolCallId: script.toolCallId, toolName: 'finish_relive', input }],
			};
			return {
				toolCallId: script.toolCallId,
				toolName: 'finish_relive',
				input,
				modelMessages: [...options.messages, response],
				metadata: METADATA,
			};
		}
	);
}

type CompileScript = { narrativeBody: string; cg: string } | { error: Error };

function queueCompiles(scripts: CompileScript[]): void {
	const queue = [...scripts];
	let callIndex = 0;
	hoisted.runReliveCompile.mockImplementation(
		async (options: { messages: ModelMessage[]; callbacks?: { onTextDelta?: (text: string) => void } }) => {
			const script = queue.shift();
			if (!script) throw new Error('Unexpected runReliveCompile call');
			if ('error' in script) throw script.error;
			callIndex += 1;
			const toolCallId = `compile-${callIndex}`;
			const input = { narrativeBody: script.narrativeBody, cg: script.cg };
			options.callbacks?.onTextDelta?.(script.narrativeBody);
			const response = {
				role: 'assistant',
				content: [{ type: 'tool-call', toolCallId, toolName: 'submit_compiled_scene', input }],
			};
			return {
				toolCallId,
				toolName: 'submit_compiled_scene',
				input,
				modelMessages: [...options.messages, response],
				metadata: METADATA,
			};
		}
	);
}

function makeStoredSession(overrides: Partial<ReliveSessionRecord> = {}): ReliveSessionRecord {
	return {
		actLineId: LINE,
		storyId: STORY_ID,
		targetMessageId: 'm1',
		quotedExcerpt: 'She opened the door.',
		originalScene: {
			sceneTitle: 'The Door',
			background: 'A dim hallway.',
			narrativeBody: 'She opened the door.',
			cg: 'cg-door',
		},
		status: 'active',
		modelMessages: [
			{ role: 'system', content: 'SYSTEM PROMPT' },
			{ role: 'user', content: 'CONTEXT' },
		],
		turns: [],
		compiledOutput: null,
		createdAt: 1000,
		updatedAt: 1000,
		...overrides,
	};
}

function narratorTurn(id: string, text: string, choices: string[], toolCallId: string, before: number): ReliveTurn {
	return {
		id,
		role: 'narrator',
		text,
		choices,
		toolCallId,
		modelMessageCountBeforeTurn: before,
	};
}

function makeParallelReadFixtures() {
	const input = { narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] };
	const parallelAssistant: ModelMessage = {
		role: 'assistant',
		content: [
			{ type: 'tool-call', toolCallId: 'read-1', toolName: 'read-scene', input: { sceneNumber: 1 } },
			{ type: 'tool-call', toolCallId: 'call-p1', toolName: 'present_turn', input },
		],
	};
	const readResult: ModelMessage = {
		role: 'tool',
		content: [{ type: 'tool-result', toolCallId: 'read-1', toolName: 'read-scene', output: { type: 'text', value: 'Scene text' } }],
	};
	const syntheticP1: ModelMessage = {
		role: 'tool',
		content: [
			{
				type: 'tool-result',
				toolCallId: 'call-p1',
				toolName: 'present_turn',
				output: { type: 'text', value: ls('relive.compile.toolResults.finishEarly') },
			},
		],
	};
	return { input, parallelAssistant, readResult, syntheticP1 };
}

function toolResultsFor(messages: readonly ModelMessage[], toolCallId: string) {
	return messages.flatMap((message) =>
		message.role === 'tool' && Array.isArray(message.content)
			? message.content.filter((part) => part.type === 'tool-result' && part.toolCallId === toolCallId)
			: []
	);
}

beforeEach(async () => {
	testDb = createTestDatabase();
	await runMigrations();
	await store.discardReliveSession();
	vi.clearAllMocks();
	hoisted.applyReliveToLatestScene.mockReset().mockResolvedValue(undefined);
	hoisted.runReliveTurn.mockReset();
	hoisted.runReliveCompile.mockReset();
	hoisted.createToolResultMessage.mockReset().mockImplementation(hoisted.makeToolResultMessage);
	hoisted.buildReliveActiveTools.mockReset().mockResolvedValue({});
	hoisted.buildReliveCompileTools.mockReset().mockResolvedValue({});
	hoisted.buildReliveInitialMessages.mockReset().mockResolvedValue({
		systemPrompt: 'SYSTEM PROMPT',
		messages: [{ role: 'user', content: 'CONTEXT' }],
	});
	hoisted.ensureWorldFile.mockReset().mockResolvedValue('WORLD CONTENT');
	hoisted.readActPlotIfExists.mockReset().mockResolvedValue('');
	hoisted.loadActLineMessagesFromDB.mockReset().mockResolvedValue([]);
	hoisted.getProfilesAtScene.mockReset().mockResolvedValue([]);
	hoisted.isDirectorModeEnabled.mockReset().mockReturnValue(false);
	hoisted.buildReliveTurnDirectorNoteMessage.mockClear();
	randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.999999);
	await seedStoryLine();
	await addMessage('m1', 'assistant', 'She opened the door.', 1, SCENE_VARS);
});

afterEach(() => {
	randomSpy.mockRestore();
	testDb.close();
});

describe('shuffleChoices', () => {
	it('preserves all elements, does not mutate the input, and shuffles deterministically with a supplied RNG', () => {
		const input = ['A', 'B', 'C', 'D'];
		const values = [0.99, 0.5, 0.1];
		const random = () => values.shift()!;

		const shuffled = store.shuffleChoices(input, random);

		expect(shuffled).toEqual(['C', 'A', 'B', 'D']);
		expect([...shuffled].sort()).toEqual([...input].sort());
		expect(input).toEqual(['A', 'B', 'C', 'D']);
		expect(shuffled).not.toBe(input);
	});

	it('defaults to Math.random and returns a new array', () => {
		randomSpy.mockReturnValue(0);
		const input = ['A', 'B', 'C', 'D'];
		const shuffled = store.shuffleChoices(input);

		expect(shuffled).toEqual(['B', 'C', 'D', 'A']);
		expect(input).toEqual(['A', 'B', 'C', 'D']);
	});
});

describe('relive store — session lifecycle', () => {
	it('starts a session and persists the opening present_turn eagerly', async () => {
		queueTurns([
			{
				kind: 'present',
				toolCallId: 'call-1',
				narrativeSegment: 'Opening prose.',
				choices: ['A', 'B', 'C', 'D'],
			},
		]);

		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: targetMessage(),
			quotedExcerpt: 'She opened the door.',
		});

		expect(store.getIsReliveActive()).toBe(true);
		expect(store.getReliveActLineId()).toBe(LINE);
		expect(store.getReliveStoryId()).toBe(STORY_ID);
		expect(store.getReliveTargetMessageId()).toBe('m1');
		expect(store.getReliveOriginalScene()).toEqual({
			sceneTitle: 'The Door',
			background: 'A dim hallway.',
			narrativeBody: 'She opened the door.',
			cg: 'cg-door',
		});
		expect(store.getReliveQuotedExcerpt()).toBe('She opened the door.');
		expect(store.getReliveStatus()).toBe('active');
		expect(store.getIsReliveStreaming()).toBe(false);
		expect(store.getReliveStreamingText()).toBe('');
		expect(store.getReliveStreamingReasoning()).toBe('');
		expect(store.getReliveError()).toBeNull();
		expect(store.getReliveCompiledOutput()).toBeNull();
		expect(store.getReliveTurns()).toHaveLength(1);
		expect(store.getReliveTurns()[0]).toMatchObject({
			role: 'narrator',
			text: 'Opening prose.',
			choices: ['A', 'B', 'C', 'D'],
			toolCallId: 'call-1',
			reasoning: 'thinking-call-1',
			metadata: METADATA,
			modelMessageCountBeforeTurn: 2,
		});
		expect(store.getReliveCurrentChoices()).toEqual(['A', 'B', 'C', 'D']);
		expect(store.getCanFinishReliveEarly()).toBe(true);
		expect(store.getCanCompileFinishedRelive()).toBe(false);
		expect(store.getCanManageLastReliveTurn()).toBe(true);

		expect(hoisted.runReliveTurn).toHaveBeenCalledTimes(1);
		const options = hoisted.runReliveTurn.mock.calls[0]![0] as { systemPrompt: string; messages: ModelMessage[] };
		expect(options.systemPrompt).toBe('SYSTEM PROMPT');
		expect(options.messages).toEqual([{ role: 'user', content: 'CONTEXT' }]);
		expect(hoisted.buildReliveActiveTools).toHaveBeenCalledWith({
			storyId: STORY_ID,
			actLine: { id: LINE, actId: ACT_ID },
			currentSceneNumber: 1,
		});

		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted).not.toBeNull();
		expect(persisted!.status).toBe('active');
		expect(persisted!.turns).toHaveLength(1);
		expect(persisted!.turns[0]).toMatchObject({ role: 'narrator', text: 'Opening prose.', choices: ['A', 'B', 'C', 'D'] });
		expect(persisted!.modelMessages).toHaveLength(3);
		expect(persisted!.modelMessages[0]).toEqual({ role: 'system', content: 'SYSTEM PROMPT' });
	});

	it('stores shuffled choices on the narrator turn without mutating modelMessages', async () => {
		queueTurns([
			{
				kind: 'present',
				toolCallId: 'call-1',
				narrativeSegment: 'Opening prose.',
				choices: ['A', 'B', 'C', 'D'],
			},
		]);
		randomSpy.mockReturnValue(0);

		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: targetMessage(),
		});

		const expectedChoices = store.shuffleChoices(['A', 'B', 'C', 'D'], () => 0);
		expect(expectedChoices).toEqual(['B', 'C', 'D', 'A']);
		expect(store.getReliveTurns()[0].choices).toEqual(expectedChoices);
		expect(store.getReliveCurrentChoices()).toEqual(expectedChoices);

		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.turns[0].choices).toEqual(expectedChoices);
		const modelMessages = persisted!.modelMessages as Array<{ role: string; content?: unknown }>;
		const assistant = modelMessages.find((message) => message.role === 'assistant') as {
			content: Array<Record<string, unknown>>;
		};
		expect(assistant.content[0].input).toEqual({
			narrativeSegment: 'Opening prose.',
			choices: ['A', 'B', 'C', 'D'],
		});
	});

	it('submits choices and custom text, persisting player turns and tool results', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'After A.', choices: ['E', 'F', 'G', 'H'] },
			{ kind: 'present', toolCallId: 'call-3', narrativeSegment: 'After custom.', choices: ['I', 'J', 'K', 'L'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		store.setReliveInputDraft('typed but replaced');
		await store.submitReliveResponse('  A  ');

		expect(store.getReliveInputDraft()).toBe('');
		expect(store.getReliveTurns()).toHaveLength(3);
		const firstPlayer = store.getReliveTurns()[1];
		expect(firstPlayer).toMatchObject({
			role: 'player',
			text: 'A',
			toolCallId: 'call-1',
			modelMessageCountBeforeTurn: 3,
		});
		expect(store.getReliveCurrentChoices()).toEqual(['E', 'F', 'G', 'H']);
		const secondCall = hoisted.runReliveTurn.mock.calls[1]![0] as { messages: ModelMessage[] };
		expect(secondCall.messages[secondCall.messages.length - 1]).toEqual({
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-1',
					toolName: 'present_turn',
					output: { type: 'text', value: ls('relive.turn.playerResponseResult', { response: 'A' }) },
				},
			],
		});

		await store.submitReliveResponse('I do something else');

		expect(store.getReliveTurns()).toHaveLength(5);
		expect(store.getReliveTurns()[3]).toMatchObject({
			role: 'player',
			text: 'I do something else',
			toolCallId: 'call-2',
			modelMessageCountBeforeTurn: 5,
		});
		expect(store.getReliveCurrentChoices()).toEqual(['I', 'J', 'K', 'L']);
		const thirdCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(thirdCall.messages[thirdCall.messages.length - 1]).toMatchObject({
			role: 'tool',
			content: [
				expect.objectContaining({
					toolName: 'present_turn',
					toolCallId: 'call-2',
					output: { type: 'text', value: ls('relive.turn.playerResponseResult', { response: 'I do something else' }) },
				}),
			],
		});

		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.turns).toHaveLength(5);
		expect(persisted!.turns[3].text).toBe('I do something else');

		await store.submitReliveResponse('   ');
		expect(store.getReliveTurns()).toHaveLength(5);
	});

	it('deletes the last narrator and its prompting player turn, restoring previous choices', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Second.', choices: ['E', 'F', 'G', 'H'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.submitReliveResponse('A');

		await store.deleteLastReliveTurn();

		expect(store.getReliveTurns()).toHaveLength(1);
		expect(store.getReliveTurns()[0].text).toBe('Opening.');
		expect(store.getReliveCurrentChoices()).toEqual(['A', 'B', 'C', 'D']);
		let persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.turns).toHaveLength(1);
		expect(persisted!.modelMessages).toHaveLength(3);
		expect((persisted!.modelMessages[2] as { content: unknown[] }).content).toEqual([
			expect.objectContaining({ toolCallId: 'call-1', toolName: 'present_turn' }),
		]);

		await store.deleteLastReliveTurn();

		expect(store.getReliveTurns()).toHaveLength(0);
		expect(store.getReliveCurrentChoices()).toEqual([]);
		expect(store.getCanManageLastReliveTurn()).toBe(false);
		persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.turns).toHaveLength(0);
		expect(persisted!.modelMessages).toHaveLength(2);
	});

	it('deletes an orphaned player turn after a failed narrator generation', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'error', error: new Error('provider unavailable') },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		await store.submitReliveResponse('A');
		expect(store.getReliveTurns()).toHaveLength(2);
		expect(store.getReliveTurns()[1].role).toBe('player');
		expect(store.getReliveError()).toContain('provider unavailable');

		await store.deleteLastReliveTurn();

		expect(store.getReliveTurns()).toHaveLength(1);
		expect(store.getReliveError()).toBeNull();
		expect(store.getReliveCurrentChoices()).toEqual(['A', 'B', 'C', 'D']);
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.turns).toHaveLength(1);
		expect(persisted!.modelMessages).toHaveLength(3);
	});

	it('regenerates only the last narrator turn while keeping the player response', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Second.', choices: ['E', 'F', 'G', 'H'] },
			{ kind: 'present', toolCallId: 'call-3', narrativeSegment: 'Regenerated.', choices: ['U', 'V', 'W', 'X'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.submitReliveResponse('A');

		await store.regenerateLastReliveTurn();

		const turns = store.getReliveTurns();
		expect(turns).toHaveLength(3);
		expect(turns[1]).toMatchObject({ role: 'player', text: 'A', toolCallId: 'call-1' });
		expect(turns[2]).toMatchObject({
			role: 'narrator',
			text: 'Regenerated.',
			choices: ['U', 'V', 'W', 'X'],
			toolCallId: 'call-3',
			modelMessageCountBeforeTurn: 4,
		});
		expect(store.getReliveCurrentChoices()).toEqual(['U', 'V', 'W', 'X']);
		const regenCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(regenCall.messages[regenCall.messages.length - 1]).toMatchObject({ role: 'tool' });
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.turns).toHaveLength(3);
		expect(persisted!.turns[2].text).toBe('Regenerated.');
	});

	it('retries a failed narrator generation from the kept player turn', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'error', error: new Error('network failed') },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Recovered.', choices: ['E', 'F', 'G', 'H'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.submitReliveResponse('A');
		expect(store.getReliveError()).toContain('network failed');

		await store.retryReliveAction();

		expect(store.getReliveError()).toBeNull();
		const turns = store.getReliveTurns();
		expect(turns).toHaveLength(3);
		expect(turns[1]).toMatchObject({ role: 'player', text: 'A', toolCallId: 'call-1' });
		expect(turns[2]).toMatchObject({ role: 'narrator', text: 'Recovered.', toolCallId: 'call-2' });
		const retryCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(retryCall.messages[retryCall.messages.length - 1]).toMatchObject({ role: 'tool' });
	});

	it('leaves relive mode without deleting the session, syncs the paused session, and resumes full state from SQLite', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Second.', choices: ['E', 'F', 'G', 'H'] },
			{ kind: 'present', toolCallId: 'call-3', narrativeSegment: 'Resumed.', choices: ['I', 'J', 'K', 'L'] },
		]);
		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: targetMessage(),
			quotedExcerpt: 'She opened the door.',
		});
		await store.submitReliveResponse('A');

		store.leaveReliveMode();
		expect(store.getIsReliveActive()).toBe(false);
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();

		await store.syncPausedReliveSession(LINE);
		const paused = store.getPausedReliveSession();
		expect(paused).not.toBeNull();
		expect(paused!.actLineId).toBe(LINE);
		expect(paused!.targetMessageId).toBe('m1');
		expect(paused!.turns).toHaveLength(3);

		const stored = (await dbReliveSessions.getReliveSessionForActLine(LINE))!;
		await dbReliveSessions.upsertReliveSession({
			...stored,
			modelMessages: [{ role: 'system', content: 'COLD SYSTEM PROMPT' }, ...stored.modelMessages.slice(1)],
		});

		const resumed = await store.resumeReliveSession(LINE);
		expect(resumed).toBe(true);
		expect(store.getIsReliveActive()).toBe(true);
		expect(store.getPausedReliveSession()).toBeNull();
		expect(store.getReliveActLineId()).toBe(LINE);
		expect(store.getReliveStoryId()).toBe(STORY_ID);
		expect(store.getReliveTargetMessageId()).toBe('m1');
		expect(store.getReliveStatus()).toBe('active');
		expect(store.getReliveQuotedExcerpt()).toBe('She opened the door.');
		expect(store.getReliveOriginalScene()).toEqual({
			sceneTitle: 'The Door',
			background: 'A dim hallway.',
			narrativeBody: 'She opened the door.',
			cg: 'cg-door',
		});
		expect(store.getReliveTurns()).toHaveLength(3);
		expect(store.getReliveCurrentChoices()).toEqual(['E', 'F', 'G', 'H']);
		expect(store.getIsReliveStreaming()).toBe(false);

		await store.submitReliveResponse('B');
		const resumedCall = hoisted.runReliveTurn.mock.calls[2]![0] as { systemPrompt: string; messages: ModelMessage[] };
		expect(resumedCall.systemPrompt).toBe('COLD SYSTEM PROMPT');
		expect(resumedCall.messages).toHaveLength(5);
		expect(hoisted.buildReliveActiveTools).toHaveBeenLastCalledWith({
			storyId: STORY_ID,
			actLine: { id: LINE, actId: ACT_ID },
			currentSceneNumber: 1,
		});
		expect(store.getReliveTurns()).toHaveLength(5);
		expect(store.getReliveCurrentChoices()).toEqual(['I', 'J', 'K', 'L']);
	});

	it('auto-discards a stale paused session when the target message is no longer latest', async () => {
		await dbReliveSessions.upsertReliveSession(makeStoredSession());
		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()).not.toBeNull();

		await addMessage('m2', 'user', 'I step forward.', 1);
		await addMessage('m3', 'assistant', 'The hallway stretches.', 2, SCENE_VARS);

		await store.syncPausedReliveSession(LINE);

		expect(store.getPausedReliveSession()).toBeNull();
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).toBeNull();
	});

	it('auto-discards a paused session when the act line has ended', async () => {
		await dbReliveSessions.upsertReliveSession(makeStoredSession());
		await dbActLines.recordEnding(LINE, { messageId: 'm1', messageSequence: 1 }, 'good');

		await store.syncPausedReliveSession(LINE);

		expect(store.getPausedReliveSession()).toBeNull();
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).toBeNull();
	});

	it('clears the paused session when syncing a null act line', async () => {
		await dbReliveSessions.upsertReliveSession(makeStoredSession());
		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()).not.toBeNull();

		await store.syncPausedReliveSession(null);

		expect(store.getPausedReliveSession()).toBeNull();
	});

	it('discards an active session row and resets state', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		await store.discardReliveSession();

		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).toBeNull();
		expect(store.getIsReliveActive()).toBe(false);
		expect(store.getReliveActLineId()).toBeNull();
		expect(store.getReliveStoryId()).toBeNull();
		expect(store.getReliveTargetMessageId()).toBeNull();
		expect(store.getReliveOriginalScene()).toBeNull();
		expect(store.getReliveQuotedExcerpt()).toBeNull();
		expect(store.getReliveTurns()).toHaveLength(0);
		expect(store.getReliveCompiledOutput()).toBeNull();
		expect(store.getReliveError()).toBeNull();
		expect(store.getPausedReliveSession()).toBeNull();
	});

	it('discards a paused session row by act line id', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		store.leaveReliveMode();
		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()).not.toBeNull();

		await store.discardReliveSession(LINE);

		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).toBeNull();
		expect(store.getPausedReliveSession()).toBeNull();
	});

	it('resumes a persisted session with zero turns by triggering the opening turn', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Fresh opening.', choices: ['A', 'B', 'C', 'D'] }]);
		await dbReliveSessions.upsertReliveSession(makeStoredSession({ turns: [] }));

		const resumed = await store.resumeReliveSession(LINE);

		expect(resumed).toBe(true);
		expect(store.getReliveTurns()).toHaveLength(1);
		expect(store.getReliveTurns()[0].text).toBe('Fresh opening.');
		const call = hoisted.runReliveTurn.mock.calls[0]![0] as { systemPrompt: string; messages: ModelMessage[] };
		expect(call.systemPrompt).toBe('SYSTEM PROMPT');
		expect(call.messages).toEqual([{ role: 'user', content: 'CONTEXT' }]);
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.turns).toHaveLength(1);
	});

	it('resets an interrupted compiling session back to active when turns have not ended', async () => {
		const firstTurn = narratorTurn('n1', 'Opening.', ['A', 'B', 'C', 'D'], 'call-1', 2);
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				status: 'compiling',
				turns: [firstTurn],
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'CONTEXT' },
					{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'present_turn', input: {} }] },
				],
			})
		);

		const resumed = await store.resumeReliveSession(LINE);

		expect(resumed).toBe(true);
		expect(store.getReliveStatus()).toBe('active');
		expect(store.getReliveCurrentChoices()).toEqual(['A', 'B', 'C', 'D']);
		expect(hoisted.runReliveTurn).not.toHaveBeenCalled();
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.status).toBe('active');
	});

	it('re-triggers compilation on resume when an interrupted compiling session has ended', async () => {
		const endingTurn: ReliveTurn = {
			id: 'n1',
			role: 'narrator',
			text: 'The end.',
			endingOutcome: 'original_ending',
			modelMessageCountBeforeTurn: 2,
		};
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				status: 'compiling',
				turns: [endingTurn],
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'CONTEXT' },
					{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-finish', toolName: 'finish_relive', input: {} }] },
				],
			})
		);
		queueCompiles([{ narrativeBody: 'Compiled after resume.', cg: 'cg-resumed' }]);

		const resumed = await store.resumeReliveSession(LINE);

		expect(resumed).toBe(true);
		expect(store.getReliveStatus()).toBe('preview');
		expect(store.getReliveCompiledOutput()).toEqual({ narrativeBody: 'Compiled after resume.', cg: 'cg-resumed' });
		expect(hoisted.runReliveCompile).toHaveBeenCalledTimes(1);
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.status).toBe('preview');
		expect(persisted!.compiledOutput).toEqual({ narrativeBody: 'Compiled after resume.', cg: 'cg-resumed' });
	});

	it('does not allow submitting or reporting can-submit when the last turn is a player turn or an ending turn', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'error', error: new Error('provider down') },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		expect(store.getCanSubmitReliveResponse()).toBe(true);

		await store.submitReliveResponse('A');
		expect(store.getReliveTurns().at(-1)?.role).toBe('player');
		expect(store.getCanSubmitReliveResponse()).toBe(false);
		await store.submitReliveResponse('B');
		expect(store.getReliveTurns()).toHaveLength(2);
		expect(store.getReliveTurns().at(-1)?.text).toBe('A');
		expect(hoisted.runReliveTurn).toHaveBeenCalledTimes(2);

		const endingTurn: ReliveTurn = {
			id: 'n-ending',
			role: 'narrator',
			text: 'The end.',
			endingOutcome: 'original_ending',
			modelMessageCountBeforeTurn: 2,
		};
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				status: 'active',
				turns: [endingTurn],
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'CONTEXT' },
					{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-finish', toolName: 'finish_relive', input: {} }] },
				],
			})
		);
		await store.resumeReliveSession(LINE);
		expect(store.getReliveStatus()).toBe('active');
		expect(store.getCanSubmitReliveResponse()).toBe(false);
		await store.submitReliveResponse('C');
		expect(store.getReliveTurns()).toHaveLength(1);
		expect(hoisted.runReliveTurn).toHaveBeenCalledTimes(2);
	});

	it('discards a corrupted persisted session with empty modelMessages instead of running a turn', async () => {
		await dbReliveSessions.upsertReliveSession(makeStoredSession({ modelMessages: [] }));

		const resumed = await store.resumeReliveSession(LINE);

		expect(resumed).toBe(false);
		expect(store.getIsReliveActive()).toBe(false);
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).toBeNull();
		expect(hoisted.runReliveTurn).not.toHaveBeenCalled();
	});

	it('uses trimmed narrativeBody from variables or falls back to message content for the original scene', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		const message = {
			...targetMessage(),
			content: 'Raw fallback scene text.',
			variables: { ...SCENE_VARS, narrativeBody: '   ' },
		};

		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message });

		expect(store.getReliveOriginalScene()?.narrativeBody).toBe('Raw fallback scene text.');
	});

	it('clears the paused session immediately when its row is deleted from anywhere', async () => {
		await dbReliveSessions.upsertReliveSession(makeStoredSession());
		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()).not.toBeNull();

		await dbReliveSessions.deleteReliveSessionForActLine(LINE);
		expect(store.getPausedReliveSession()).toBeNull();

		await dbReliveSessions.upsertReliveSession(makeStoredSession());
		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()).not.toBeNull();

		await dbReliveSessions.deleteReliveSessionsForAct(ACT_ID);
		expect(store.getPausedReliveSession()).toBeNull();

		await dbReliveSessions.upsertReliveSession(makeStoredSession());
		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()).not.toBeNull();

		await dbReliveSessions.deleteReliveSessionsForStory(STORY_ID);
		expect(store.getPausedReliveSession()).toBeNull();
	});
});

describe('relive store — finish, compilation, and apply', () => {
	it('auto-transitions finish_relive to compiling then preview', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'finish', toolCallId: 'call-finish', endingSegment: 'The ending.', outcome: 'diverged' },
		]);
		queueCompiles([{ narrativeBody: 'Compiled final scene.', cg: 'cg-final' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		await store.submitReliveResponse('A');

		expect(store.getReliveStatus()).toBe('preview');
		expect(store.getReliveCompiledOutput()).toEqual({ narrativeBody: 'Compiled final scene.', cg: 'cg-final' });
		expect(store.getReliveCurrentChoices()).toEqual([]);
		expect(store.getCanFinishReliveEarly()).toBe(false);
		expect(store.getCanCompileFinishedRelive()).toBe(false);
		expect(store.getCanManageLastReliveTurn()).toBe(false);
		const turns = store.getReliveTurns();
		expect(turns).toHaveLength(3);
		expect(turns[2]).toMatchObject({
			role: 'narrator',
			text: 'The ending.',
			endingOutcome: 'diverged',
			reasoning: 'thinking-call-finish',
			metadata: METADATA,
			modelMessageCountBeforeTurn: 4,
		});
		expect(turns[2].choices).toBeUndefined();

		expect(hoisted.buildReliveCompileTools).toHaveBeenCalledWith({
			storyId: STORY_ID,
			actLine: { id: LINE, actId: ACT_ID },
			currentSceneNumber: 1,
		});
		const compileOptions = hoisted.runReliveCompile.mock.calls[0]![0] as { systemPrompt: string; messages: ModelMessage[] };
		expect(compileOptions.systemPrompt).toBe('SYSTEM PROMPT');
		expect(compileOptions.messages[compileOptions.messages.length - 1]).toEqual({
			role: 'user',
			content: expect.stringContaining(ls('relive.compile.instructions.afterEnding')),
		});
		expect(compileOptions.messages).toContainEqual(
			expect.objectContaining({
				role: 'tool',
				content: [expect.objectContaining({ toolCallId: 'call-finish', toolName: 'finish_relive' })],
			})
		);

		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.status).toBe('preview');
		expect(persisted!.compiledOutput).toEqual({ narrativeBody: 'Compiled final scene.', cg: 'cg-final' });
		expect(persisted!.turns).toHaveLength(3);
	});

	it('finishes early, compiles, regenerates compilation, and returns from preview to active', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		queueCompiles([
			{ narrativeBody: 'First compile.', cg: 'cg-first' },
			{ narrativeBody: 'Second compile.', cg: 'cg-second' },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		await store.requestCompileRelive(true);

		expect(store.getReliveStatus()).toBe('preview');
		expect(store.getReliveCompiledOutput()).toEqual({ narrativeBody: 'First compile.', cg: 'cg-first' });
		const firstCompileMessages = (hoisted.runReliveCompile.mock.calls[0]![0] as { messages: ModelMessage[] }).messages;
		expect(firstCompileMessages[firstCompileMessages.length - 1]).toEqual({
			role: 'user',
			content: expect.stringContaining(ls('relive.compile.instructions.finishEarly')),
		});
		expect(firstCompileMessages).toContainEqual(
			expect.objectContaining({
				role: 'tool',
				content: [expect.objectContaining({ toolCallId: 'call-1', toolName: 'present_turn' })],
			})
		);

		await store.regenerateCompilation();

		expect(store.getReliveStatus()).toBe('preview');
		expect(store.getReliveCompiledOutput()).toEqual({ narrativeBody: 'Second compile.', cg: 'cg-second' });
		expect(hoisted.runReliveCompile).toHaveBeenCalledTimes(2);
		const secondCompileMessages = (hoisted.runReliveCompile.mock.calls[1]![0] as { messages: ModelMessage[] }).messages;
		expect(secondCompileMessages).toEqual(firstCompileMessages);

		await store.returnFromPreviewToRelive();

		expect(store.getReliveStatus()).toBe('active');
		expect(store.getReliveCompiledOutput()).toBeNull();
		expect(store.getReliveCurrentChoices()).toEqual(['A', 'B', 'C', 'D']);
		expect(store.getCanFinishReliveEarly()).toBe(true);
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.status).toBe('active');
		expect(persisted!.compiledOutput).toBeNull();
		expect(persisted!.turns).toHaveLength(1);
		expect(persisted!.modelMessages).toHaveLength(3);
	});

	it('keeps a failed compilation retryable through retryReliveAction', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		queueCompiles([{ error: new Error('compile failed') }, { narrativeBody: 'Retried compile.', cg: 'cg-retry' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		await store.requestCompileRelive(true);
		expect(store.getReliveStatus()).toBe('compiling');
		expect(store.getReliveError()).toContain('compile failed');
		expect(store.getIsReliveStreaming()).toBe(false);

		await store.retryReliveAction();

		expect(store.getReliveStatus()).toBe('preview');
		expect(store.getReliveError()).toBeNull();
		expect(store.getReliveCompiledOutput()).toEqual({ narrativeBody: 'Retried compile.', cg: 'cg-retry' });
		expect(hoisted.runReliveCompile).toHaveBeenCalledTimes(2);
	});

	it('confirms apply with locked scene title/background plus compiled body/cg and exits relive mode', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		queueCompiles([{ narrativeBody: 'Compiled body.', cg: 'Compiled CG.' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.requestCompileRelive(true);

		await store.confirmApplyRelive();

		expect(hoisted.applyReliveToLatestScene).toHaveBeenCalledExactlyOnceWith(LINE, 'm1', {
			sceneTitle: 'The Door',
			background: 'A dim hallway.',
			narrativeBody: 'Compiled body.',
			cg: 'Compiled CG.',
		});
		expect(store.getIsReliveActive()).toBe(false);
		expect(store.getReliveActLineId()).toBeNull();
		expect(store.getReliveTurns()).toHaveLength(0);
		expect(store.getReliveCompiledOutput()).toBeNull();
		expect(store.getPausedReliveSession()).toBeNull();
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).toBeNull();
	});

	it('surfaces an apply failure and keeps the relive preview session intact', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		queueCompiles([{ narrativeBody: 'Compiled body.', cg: 'Compiled CG.' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.requestCompileRelive(true);
		hoisted.applyReliveToLatestScene.mockRejectedValueOnce(new Error('pipeline persistence failed'));

		await expect(store.confirmApplyRelive()).resolves.toBeUndefined();

		expect(store.getReliveError()).toContain('pipeline persistence failed');
		expect(store.getIsReliveActive()).toBe(true);
		expect(store.getReliveStatus()).toBe('preview');
		expect(store.getReliveCompiledOutput()).toEqual({ narrativeBody: 'Compiled body.', cg: 'Compiled CG.' });
		expect(store.getReliveTurns()).toHaveLength(1);
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted).not.toBeNull();
		expect(persisted!.status).toBe('preview');
	});

	it('appends synthetic results only for unanswered terminating calls alongside parallel read-only tool results', async () => {
		const { input, parallelAssistant, readResult } = makeParallelReadFixtures();
		hoisted.runReliveTurn.mockImplementationOnce(async (options: { messages: ModelMessage[] }) => ({
			toolCallId: 'call-p1',
			toolName: 'present_turn',
			input,
			modelMessages: [...options.messages, parallelAssistant, readResult],
			metadata: METADATA,
		}));
		queueCompiles([{ narrativeBody: 'Compiled.', cg: 'cg-compiled' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		await store.requestCompileRelive(true);

		expect(store.getReliveStatus()).toBe('preview');
		const compileMessages = (hoisted.runReliveCompile.mock.calls[0]![0] as { messages: ModelMessage[] }).messages;
		expect(toolResultsFor(compileMessages, 'read-1')).toHaveLength(1);
		expect(toolResultsFor(compileMessages, 'call-p1')).toHaveLength(1);
		expect(toolResultsFor(compileMessages, 'call-p1')[0]).toMatchObject({
			toolCallId: 'call-p1',
			toolName: 'present_turn',
			output: { type: 'text', value: ls('relive.compile.toolResults.finishEarly') },
		});
		expect(compileMessages.at(-1)).toEqual({
			role: 'user',
			content: expect.stringContaining(ls('relive.compile.instructions.finishEarly')),
		});
	});

	it('cold-restart preview keeps parallel read-only tool results and excludes synthetic compile artifacts on return', async () => {
		const { parallelAssistant, readResult, syntheticP1 } = makeParallelReadFixtures();
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				status: 'preview',
				turns: [narratorTurn('n1', 'Opening.', ['A', 'B', 'C', 'D'], 'call-p1', 2)],
				compiledOutput: { narrativeBody: 'Compiled.', cg: 'cg-compiled' },
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'CONTEXT' },
					parallelAssistant,
					readResult,
					syntheticP1,
					{ role: 'user', content: 'COMPILE INSTRUCTION' },
					{
						role: 'assistant',
						content: [{ type: 'tool-call', toolCallId: 'compile-1', toolName: 'submit_compiled_scene', input: {} }],
					},
				],
			})
		);

		expect(await store.resumeReliveSession(LINE)).toBe(true);
		expect(store.getReliveStatus()).toBe('preview');

		await store.returnFromPreviewToRelive();

		expect(store.getReliveStatus()).toBe('active');
		expect(store.getCanSubmitReliveResponse()).toBe(true);
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.modelMessages).toHaveLength(4);
		expect(persisted!.modelMessages[3]).toEqual(readResult);
		expect(persisted!.modelMessages.some((message) => message.role === 'user' && message.content === 'COMPILE INSTRUCTION')).toBe(false);

		queueTurns([{ kind: 'present', toolCallId: 'call-p2', narrativeSegment: 'Next.', choices: ['E', 'F', 'G', 'H'] }]);
		await store.submitReliveResponse('A');
		const nextCall = hoisted.runReliveTurn.mock.calls[0]![0] as { messages: ModelMessage[] };
		expect(nextCall.messages).toHaveLength(4);
		expect(nextCall.messages[3]).toEqual({
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-p1',
					toolName: 'present_turn',
					output: { type: 'text', value: ls('relive.turn.playerResponseResult', { response: 'A' }) },
				},
			],
		});
	});

	it('regenerates compilation from cold-restart preview without duplicating parallel read-only results', async () => {
		const { parallelAssistant, readResult, syntheticP1 } = makeParallelReadFixtures();
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				status: 'preview',
				turns: [narratorTurn('n1', 'Opening.', ['A', 'B', 'C', 'D'], 'call-p1', 2)],
				compiledOutput: { narrativeBody: 'Compiled.', cg: 'cg-compiled' },
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'CONTEXT' },
					parallelAssistant,
					readResult,
					syntheticP1,
					{ role: 'user', content: 'COMPILE INSTRUCTION' },
					{
						role: 'assistant',
						content: [{ type: 'tool-call', toolCallId: 'compile-1', toolName: 'submit_compiled_scene', input: {} }],
					},
				],
			})
		);
		queueCompiles([{ narrativeBody: 'Second compile.', cg: 'cg-second' }]);

		expect(await store.resumeReliveSession(LINE)).toBe(true);
		await store.regenerateCompilation();

		expect(store.getReliveStatus()).toBe('preview');
		expect(store.getReliveCompiledOutput()).toEqual({ narrativeBody: 'Second compile.', cg: 'cg-second' });
		const compileMessages = (hoisted.runReliveCompile.mock.calls[0]![0] as { messages: ModelMessage[] }).messages;
		expect(toolResultsFor(compileMessages, 'read-1')).toHaveLength(1);
		expect(toolResultsFor(compileMessages, 'call-p1')).toHaveLength(1);
		expect(toolResultsFor(compileMessages, 'call-p1')[0]).toMatchObject({
			output: { type: 'text', value: ls('relive.compile.toolResults.finishEarly') },
		});
		expect(compileMessages.at(-1)).toEqual({
			role: 'user',
			content: expect.stringContaining(ls('relive.compile.instructions.finishEarly')),
		});
	});

	it('derives compilation mode from turns on cold-restart regeneration', async () => {
		const endingTurn: ReliveTurn = {
			id: 'n1',
			role: 'narrator',
			text: 'The end.',
			endingOutcome: 'original_ending',
			modelMessageCountBeforeTurn: 2,
		};
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				status: 'preview',
				turns: [endingTurn],
				compiledOutput: { narrativeBody: 'Compiled.', cg: 'cg-compiled' },
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'CONTEXT' },
					{
						role: 'assistant',
						content: [{ type: 'tool-call', toolCallId: 'call-finish', toolName: 'finish_relive', input: {} }],
					},
					{ role: 'user', content: 'COMPILE INSTRUCTION' },
					{
						role: 'assistant',
						content: [{ type: 'tool-call', toolCallId: 'compile-1', toolName: 'submit_compiled_scene', input: {} }],
					},
				],
			})
		);
		queueCompiles([{ narrativeBody: 'Ending compile.', cg: 'cg-ending' }]);

		expect(await store.resumeReliveSession(LINE)).toBe(true);
		await store.regenerateCompilation();

		const compileMessages = (hoisted.runReliveCompile.mock.calls[0]![0] as { messages: ModelMessage[] }).messages;
		expect(compileMessages.at(-1)).toEqual({
			role: 'user',
			content: expect.stringContaining(ls('relive.compile.instructions.afterEnding')),
		});
		expect(compileMessages).toContainEqual(
			expect.objectContaining({
				role: 'tool',
				content: [
					expect.objectContaining({
						toolCallId: 'call-finish',
						output: { type: 'text', value: ls('relive.compile.toolResults.afterEnding') },
					}),
				],
			})
		);
	});
});

describe('relive store — shared-prefix architecture', () => {
	const MULTI_PREFIX: ModelMessage[] = [
		{ role: 'user', content: '# World Content\n\n---\n\nWORLD' },
		{ role: 'user', content: '# Story So Far\n\n---\n\nPRIOR' },
		{ role: 'user', content: '# Act Plot\n\n---\n\nPLOT' },
		{ role: 'user', content: '## Original Scene to Relive\n\n### Narrative Body\n\nScene body.' },
		{ role: 'user', content: '# Your Role\n\nROLE PROMPT' },
	];

	const PROFILE = {
		id: 'p1',
		actLineId: LINE,
		sceneNumber: 1,
		canonicalName: 'sera',
		preferredName: 'Sera',
		aliases: ['Sera'],
		logline: 'A lamplighter.',
		state: null,
		goal: null,
		relationships: null,
		voice: null,
		traits: [],
		sceneDetails: '',
		importance: 1,
		removed: false,
		createdAt: 1,
		updatedAt: 1,
	};

	function sceneMessage(id: string, sceneNumber: number, narrativeBody: string, actSummary?: string): UIMessage {
		return {
			id,
			role: 'assistant',
			content: narrativeBody,
			sceneNumber,
			...(actSummary ? { actSummary } : {}),
			variables: {
				sceneTitle: `${id} title`,
				background: `${id} background`,
				narrativeBody,
				cg: `${id} cg`,
				turnOfEvents: null,
				gameData: null,
			} as UIMessage['variables'],
		};
	}

	it('loads shared-prefix inputs for startReliveSession with prior messages strictly before the target', async () => {
		const actSummary = '# Act Summary\n\n## Scene Summaries\n\n- Scene 2: Old summary.';
		const earlierAssistant = sceneMessage('m3', 3, 'Earlier scene body.', actSummary);
		const earlierPlayer: UIMessage = { id: 'm4', role: 'user', content: 'I chose earlier.', sceneNumber: 4 };
		const target = sceneMessage('target', 5, 'Target narrative body.');
		const afterTarget = sceneMessage('after', 6, 'AFTER TARGET SHOULD NOT APPEAR');

		hoisted.loadActLineMessagesFromDB.mockResolvedValue([earlierAssistant, earlierPlayer, target, afterTarget]);
		hoisted.readActPlotIfExists.mockResolvedValue('ACT PLOT MARKER');
		hoisted.getProfilesAtScene.mockResolvedValue([PROFILE]);
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);

		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: target,
		});

		expect(hoisted.setActiveLocale).toHaveBeenCalledWith('en');
		expect(hoisted.loadLocaleStrings).toHaveBeenCalledWith('en', STORY_ID, 'Test Story');
		expect(hoisted.loadLocaleStrings.mock.invocationCallOrder[0]).toBeLessThan(
			hoisted.buildReliveInitialMessages.mock.invocationCallOrder[0]
		);
		expect(hoisted.loadActLineMessagesFromDB).toHaveBeenCalledWith(LINE);
		expect(hoisted.readActPlotIfExists).toHaveBeenCalledWith(
			expect.objectContaining({ id: STORY_ID, name: 'Test Story' }),
			expect.objectContaining({ id: LINE, actId: ACT_ID }),
			1
		);
		expect(hoisted.getProfilesAtScene).toHaveBeenCalledWith(LINE, 4);

		const initialParams = hoisted.buildReliveInitialMessages.mock.calls[0]![0] as {
			message: UIMessage;
			quotedPassage?: string | null;
			worldContent: string;
			actPlot?: string;
			previousActSummaries: { actNumber: number; summary: string }[];
			summarizationPoint?: number;
			actSummaryAtSP?: string;
			scenesSections?: string[];
			characterProfiles?: string[];
		};
		expect(initialParams.message).toBe(target);
		expect(initialParams.quotedPassage).toBeUndefined();
		expect(initialParams.worldContent).toBe('WORLD CONTENT');
		expect(initialParams.actPlot).toBe('ACT PLOT MARKER');
		expect(initialParams.previousActSummaries).toEqual([]);
		expect(initialParams.summarizationPoint).toBe(2);
		expect(initialParams.actSummaryAtSP).toBe(actSummary);

		const scenesJoined = initialParams.scenesSections!.join('\n');
		expect(scenesJoined).toContain('m3 title');
		expect(scenesJoined).toContain('Earlier scene body.');
		expect(scenesJoined).toContain('I chose earlier.');
		expect(scenesJoined).not.toContain('Target narrative body.');
		expect(scenesJoined).not.toContain('AFTER TARGET SHOULD NOT APPEAR');

		const profilesJoined = initialParams.characterProfiles!.join('\n');
		expect(profilesJoined).toContain('Sera');
		expect(profilesJoined).toContain('A lamplighter.');
		expect(hoisted.buildReliveActiveTools).toHaveBeenCalledWith({
			storyId: STORY_ID,
			actLine: { id: LINE, actId: ACT_ID },
			currentSceneNumber: 5,
		});
	});

	it('builds identical active tool arguments on Turn 1, Turn-1 regeneration, and Turn 2+ for prefix-cache stability', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Regenerated opening.', choices: ['E', 'F', 'G', 'H'] },
			{ kind: 'present', toolCallId: 'call-3', narrativeSegment: 'After response.', choices: ['I', 'J', 'K', 'L'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		const expectedArgs = { storyId: STORY_ID, actLine: { id: LINE, actId: ACT_ID }, currentSceneNumber: 1 };
		expect(hoisted.buildReliveActiveTools).toHaveBeenNthCalledWith(1, expectedArgs);

		await store.regenerateLastReliveTurn();
		expect(hoisted.buildReliveActiveTools).toHaveBeenNthCalledWith(2, expectedArgs);
		expect(store.getReliveTurns()).toHaveLength(1);
		expect(store.getReliveTurns()[0].text).toBe('Regenerated opening.');

		await store.submitReliveResponse('A');
		expect(hoisted.buildReliveActiveTools).toHaveBeenNthCalledWith(3, expectedArgs);
		expect(hoisted.buildReliveActiveTools.mock.calls).toEqual([[expectedArgs], [expectedArgs], [expectedArgs]]);
	});

	it('passes hasPriorPlayerAction false for Scene 1 and true when a later scene follows a user message', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Scene two.', choices: ['E', 'F', 'G', 'H'] },
		]);

		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: targetMessage(),
		});
		const sceneOneParams = hoisted.buildReliveInitialMessages.mock.calls[0]![0] as { hasPriorPlayerAction?: boolean };
		expect(sceneOneParams.hasPriorPlayerAction).toBe(false);

		const priorUser: UIMessage = { id: 'm-user', role: 'user', content: 'I chose earlier.', sceneNumber: 1 };
		const sceneTwoMessage: UIMessage = {
			...targetMessage('m2'),
			sceneNumber: 2,
			content: 'Scene two body.',
			variables: { ...SCENE_VARS, narrativeBody: 'Scene two body.' } as UIMessage['variables'],
		};
		hoisted.loadActLineMessagesFromDB.mockResolvedValue([targetMessage('m1'), priorUser, sceneTwoMessage]);

		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: sceneTwoMessage,
		});
		const sceneTwoParams = hoisted.buildReliveInitialMessages.mock.calls[1]![0] as { hasPriorPlayerAction?: boolean };
		expect(sceneTwoParams.hasPriorPlayerAction).toBe(true);
	});

	it('passes hasPriorPlayerAction false when quotedExcerpt is provided even after a user message', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		const priorUser: UIMessage = { id: 'm-user', role: 'user', content: 'I chose earlier.', sceneNumber: 1 };
		const sceneTwoMessage: UIMessage = {
			...targetMessage('m2'),
			sceneNumber: 2,
			content: 'Scene two body.',
			variables: { ...SCENE_VARS, narrativeBody: 'Scene two body.' } as UIMessage['variables'],
		};
		hoisted.loadActLineMessagesFromDB.mockResolvedValue([targetMessage('m1'), priorUser, sceneTwoMessage]);

		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: sceneTwoMessage,
			quotedExcerpt: 'Scene two body.',
		});

		const params = hoisted.buildReliveInitialMessages.mock.calls[0]![0] as {
			hasPriorPlayerAction?: boolean;
			quotedPassage?: string | null;
		};
		expect(params.hasPriorPlayerAction).toBe(false);
		expect(params.quotedPassage).toBe('Scene two body.');
	});

	it('preserves multi-message shared prefixes across deleteLastReliveTurn, regenerateLastReliveTurn, and resolveCompileBoundary', async () => {
		hoisted.buildReliveInitialMessages.mockResolvedValueOnce({
			systemPrompt: 'SYSTEM PROMPT',
			messages: MULTI_PREFIX,
		});
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Second.', choices: ['E', 'F', 'G', 'H'] },
			{ kind: 'present', toolCallId: 'call-3', narrativeSegment: 'Regenerated.', choices: ['I', 'J', 'K', 'L'] },
		]);
		queueCompiles([{ narrativeBody: 'Compiled.', cg: 'cg-compiled' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		expect(store.getReliveTurns()[0].modelMessageCountBeforeTurn).toBe(6);

		await store.submitReliveResponse('A');
		const turnTwoCall = hoisted.runReliveTurn.mock.calls[1]![0] as { messages: ModelMessage[] };
		expect(turnTwoCall.messages.slice(0, MULTI_PREFIX.length)).toEqual(MULTI_PREFIX);
		expect(store.getReliveTurns()[2].modelMessageCountBeforeTurn).toBe(8);

		await store.regenerateLastReliveTurn();
		const regenCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(regenCall.messages.slice(0, MULTI_PREFIX.length)).toEqual(MULTI_PREFIX);
		expect(regenCall.messages).toHaveLength(MULTI_PREFIX.length + 2);
		expect(store.getReliveTurns()).toHaveLength(3);
		expect(store.getReliveTurns()[2]).toMatchObject({
			role: 'narrator',
			text: 'Regenerated.',
			modelMessageCountBeforeTurn: 8,
		});

		await store.deleteLastReliveTurn();
		expect(store.getReliveTurns()).toHaveLength(1);
		let persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.modelMessages).toHaveLength(7);
		expect((persisted!.modelMessages as ModelMessage[]).slice(1, 1 + MULTI_PREFIX.length)).toEqual(MULTI_PREFIX);

		await store.requestCompileRelive(true);
		expect(store.getReliveStatus()).toBe('preview');
		const compileCall = hoisted.runReliveCompile.mock.calls[0]![0] as { messages: ModelMessage[] };
		expect(compileCall.messages.slice(0, MULTI_PREFIX.length)).toEqual(MULTI_PREFIX);
		const compileInstruction = compileCall.messages.at(-1) as { role: string; content: string };
		expect(compileInstruction.role).toBe('user');
		expect(compileInstruction.content).toContain('COMPILE PROMPT Original Scene to Relive Narrative Body CG World Content');
		expect(compileInstruction.content).toContain(ls('relive.compile.instructions.finishEarly'));
		expect(compileInstruction.content).not.toContain('{{');

		await store.returnFromPreviewToRelive();
		persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.modelMessages).toHaveLength(7);
		expect((persisted!.modelMessages as ModelMessage[]).slice(1, 1 + MULTI_PREFIX.length)).toEqual(MULTI_PREFIX);

		await store.deleteLastReliveTurn();
		expect(store.getReliveTurns()).toHaveLength(0);
		persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.modelMessages).toHaveLength(6);
		expect((persisted!.modelMessages as ModelMessage[]).slice(1)).toEqual(MULTI_PREFIX);
	});

	it('resolveCompileBoundary preserves multi-message prefixes when resuming a cold preview', async () => {
		const { parallelAssistant, readResult } = makeParallelReadFixtures();
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				status: 'preview',
				turns: [narratorTurn('n1', 'Opening.', ['A', 'B', 'C', 'D'], 'call-p1', 6)],
				compiledOutput: { narrativeBody: 'Compiled.', cg: 'cg-compiled' },
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					...MULTI_PREFIX,
					parallelAssistant,
					readResult,
					{ role: 'user', content: 'COMPILE INSTRUCTION' },
					{
						role: 'assistant',
						content: [{ type: 'tool-call', toolCallId: 'compile-1', toolName: 'submit_compiled_scene', input: {} }],
					},
				],
			})
		);

		expect(await store.resumeReliveSession(LINE)).toBe(true);
		expect(store.getReliveStatus()).toBe('preview');
		await store.returnFromPreviewToRelive();

		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.modelMessages).toHaveLength(1 + MULTI_PREFIX.length + 2);
		expect((persisted!.modelMessages as ModelMessage[]).slice(1, 1 + MULTI_PREFIX.length)).toEqual(MULTI_PREFIX);
		expect((persisted!.modelMessages as ModelMessage[])[1 + MULTI_PREFIX.length]).toEqual(parallelAssistant);
		expect((persisted!.modelMessages as ModelMessage[])[1 + MULTI_PREFIX.length + 1]).toEqual(readResult);
	});
});

describe('relive store — scene and single-turn director notes', () => {
	function makeDirectorNote(overrides: Partial<DirectorNote> = {}): DirectorNote {
		return {
			id: 'dn-1',
			actLineId: LINE,
			text: 'Note',
			isActive: true,
			effectiveFromScene: null,
			effectiveToScene: null,
			createdAt: 1,
			...overrides,
		};
	}

	function messageContents(messages: readonly unknown[]): string[] {
		return messages.map((message) => {
			const content = (message as { content?: unknown })?.content;
			return typeof content === 'string' ? content : JSON.stringify(content);
		});
	}

	it('snapshots active Scene N director notes into buildReliveInitialMessages when Director Mode is enabled', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(true);
		await dbDirectorNotes.insertDirectorNote(makeDirectorNote({ id: 'dn-1', text: 'Active everywhere', createdAt: 1 }));
		await dbDirectorNotes.insertDirectorNote(
			makeDirectorNote({ id: 'dn-2', text: 'Active for scene 2', effectiveFromScene: 2, effectiveToScene: 3, createdAt: 2 })
		);
		await dbDirectorNotes.insertDirectorNote(makeDirectorNote({ id: 'dn-3', text: 'Inactive', isActive: false, createdAt: 3 }));
		await dbDirectorNotes.insertDirectorNote(
			makeDirectorNote({ id: 'dn-4', text: 'Future scene only', effectiveFromScene: 5, createdAt: 4 })
		);
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);

		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: { ...targetMessage(), sceneNumber: 2 },
		});

		const params = hoisted.buildReliveInitialMessages.mock.calls[0]![0] as { directorNotes?: string };
		expect(params.directorNotes).toBe('1. Active everywhere\n2. Active for scene 2');
	});

	it('passes empty directorNotes when Director Mode is disabled even if active notes exist', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(false);
		await dbDirectorNotes.insertDirectorNote(makeDirectorNote({ id: 'dn-1', text: 'Active note' }));
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);

		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		const params = hoisted.buildReliveInitialMessages.mock.calls[0]![0] as { directorNotes?: string };
		expect(params.directorNotes).toBe('');
	});

	it('gets, sets, and clears the single-turn director note', () => {
		expect(store.getReliveTurnDirectorNote()).toBe('');
		store.setReliveTurnDirectorNote('Make it tense.');
		expect(store.getReliveTurnDirectorNote()).toBe('Make it tense.');
		store.clearReliveTurnDirectorNote();
		expect(store.getReliveTurnDirectorNote()).toBe('');
	});

	it('resets the turn note on start, resume, leave, discard, and confirm apply', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		store.setReliveTurnDirectorNote('Stale start note');
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		expect(store.getReliveTurnDirectorNote()).toBe('');

		store.setReliveTurnDirectorNote('Stale leave note');
		store.leaveReliveMode();
		expect(store.getReliveTurnDirectorNote()).toBe('');

		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				turns: [narratorTurn('n1', 'Opening.', ['A', 'B', 'C', 'D'], 'call-1', 2)],
				modelMessages: [
					{ role: 'system', content: 'SYSTEM PROMPT' },
					{ role: 'user', content: 'CONTEXT' },
					{ role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'call-1', toolName: 'present_turn', input: {} }] },
				],
			})
		);
		store.setReliveTurnDirectorNote('Stale resume note');
		expect(await store.resumeReliveSession(LINE)).toBe(true);
		expect(store.getReliveTurnDirectorNote()).toBe('');

		store.setReliveTurnDirectorNote('Stale discard note');
		await store.discardReliveSession();
		expect(store.getReliveTurnDirectorNote()).toBe('');

		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		queueCompiles([{ narrativeBody: 'Compiled.', cg: 'cg' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.requestCompileRelive(true);
		store.setReliveTurnDirectorNote('Stale apply note');
		await store.confirmApplyRelive();
		expect(store.getReliveTurnDirectorNote()).toBe('');
	});

	it('injects the turn note only into the request, strips it from persisted modelMessages, clears it, and keeps turn counts exact', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(true);
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'After A.', choices: ['E', 'F', 'G', 'H'] },
			{ kind: 'present', toolCallId: 'call-3', narrativeSegment: 'After B.', choices: ['I', 'J', 'K', 'L'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });

		store.setReliveTurnDirectorNote('  Make it tense  ');
		await store.submitReliveResponse('A');

		const submitCall = hoisted.runReliveTurn.mock.calls[1]![0] as { messages: ModelMessage[] };
		expect(hoisted.buildReliveTurnDirectorNoteMessage).toHaveBeenCalledWith('Make it tense');
		expect(submitCall.messages).toHaveLength(4);
		expect(submitCall.messages.at(-1)).toEqual({
			role: 'user',
			content: hoisted.buildReliveTurnDirectorNoteMessage('Make it tense'),
		});
		expect(store.getReliveTurnDirectorNote()).toBe('');

		const persistedAfterTurnTwo = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persistedAfterTurnTwo!.modelMessages).toHaveLength(5);
		expect(messageContents(persistedAfterTurnTwo!.modelMessages).join('\n')).not.toContain('TURN_NOTE:');
		expect(store.getReliveTurns()[2]).toMatchObject({ role: 'narrator', text: 'After A.', modelMessageCountBeforeTurn: 4 });

		await store.submitReliveResponse('B');
		const nextCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(nextCall.messages).toHaveLength(5);
		expect(messageContents(nextCall.messages).join('\n')).not.toContain('TURN_NOTE:');
		expect(nextCall.messages.at(-1)).toMatchObject({ role: 'tool' });
		expect(store.getReliveTurns()[4]).toMatchObject({ role: 'narrator', text: 'After B.', modelMessageCountBeforeTurn: 6 });

		await store.deleteLastReliveTurn();
		expect(store.getReliveTurns()).toHaveLength(3);
		const persistedAfterDelete = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persistedAfterDelete!.modelMessages).toHaveLength(5);
	});

	it('preserves the turn note on error and re-injects it on retry until success', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(true);
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'error', error: new Error('network failed') },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Recovered.', choices: ['E', 'F', 'G', 'H'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		store.setReliveTurnDirectorNote('Retry direction');

		await store.submitReliveResponse('A');
		expect(store.getReliveError()).toContain('network failed');
		expect(store.getReliveTurnDirectorNote()).toBe('Retry direction');
		const failedCall = hoisted.runReliveTurn.mock.calls[1]![0] as { messages: ModelMessage[] };
		expect(failedCall.messages.at(-1)).toEqual({
			role: 'user',
			content: hoisted.buildReliveTurnDirectorNoteMessage('Retry direction'),
		});

		await store.retryReliveAction();
		const retryCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(retryCall.messages.at(-1)).toEqual({
			role: 'user',
			content: hoisted.buildReliveTurnDirectorNoteMessage('Retry direction'),
		});
		expect(store.getReliveError()).toBeNull();
		expect(store.getReliveTurnDirectorNote()).toBe('');
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(messageContents(persisted!.modelMessages).join('\n')).not.toContain('TURN_NOTE:');
	});

	it('preserves the turn note when generation is stopped, then re-injects it on retry', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(true);
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Recovered.', choices: ['E', 'F', 'G', 'H'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		store.setReliveTurnDirectorNote('Keep me');
		hoisted.runReliveTurn.mockImplementationOnce(async () => {
			store.stopReliveGeneration();
			throw new DOMException('Aborted', 'AbortError');
		});

		await store.submitReliveResponse('A');
		expect(store.getReliveError()).toBeNull();
		expect(store.getReliveTurnDirectorNote()).toBe('Keep me');
		expect(store.getReliveTurns().at(-1)?.role).toBe('player');

		await store.retryReliveAction();
		const retryCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(retryCall.messages.at(-1)).toEqual({
			role: 'user',
			content: hoisted.buildReliveTurnDirectorNoteMessage('Keep me'),
		});
		expect(store.getReliveTurnDirectorNote()).toBe('');
		expect(store.getReliveTurns().at(-1)).toMatchObject({ role: 'narrator', text: 'Recovered.' });
	});

	it('injects a newly typed turn note on Turn 1 regeneration and clears it on success', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(true);
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Regenerated opening.', choices: ['E', 'F', 'G', 'H'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		store.setReliveTurnDirectorNote('Regenerate opening differently');

		await store.regenerateLastReliveTurn();

		const regenCall = hoisted.runReliveTurn.mock.calls[1]![0] as { messages: ModelMessage[] };
		expect(regenCall.messages.at(-1)).toEqual({
			role: 'user',
			content: hoisted.buildReliveTurnDirectorNoteMessage('Regenerate opening differently'),
		});
		expect(store.getReliveTurnDirectorNote()).toBe('');
		expect(store.getReliveTurns()).toHaveLength(1);
		expect(store.getReliveTurns()[0]).toMatchObject({ text: 'Regenerated opening.', modelMessageCountBeforeTurn: 2 });
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.modelMessages).toHaveLength(3);
		expect(messageContents(persisted!.modelMessages).join('\n')).not.toContain('TURN_NOTE:');
	});

	it('injects a newly typed turn note on Turn k regeneration, strips it, and keeps delete turn slicing exact', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(true);
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Second.', choices: ['E', 'F', 'G', 'H'] },
			{ kind: 'present', toolCallId: 'call-3', narrativeSegment: 'Regenerated second.', choices: ['I', 'J', 'K', 'L'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.submitReliveResponse('A');
		store.setReliveTurnDirectorNote('Regenerate second turn');

		await store.regenerateLastReliveTurn();

		const regenCall = hoisted.runReliveTurn.mock.calls[2]![0] as { messages: ModelMessage[] };
		expect(regenCall.messages.at(-1)).toEqual({
			role: 'user',
			content: hoisted.buildReliveTurnDirectorNoteMessage('Regenerate second turn'),
		});
		expect(store.getReliveTurnDirectorNote()).toBe('');
		expect(store.getReliveTurns()).toHaveLength(3);
		expect(store.getReliveTurns()[2]).toMatchObject({ text: 'Regenerated second.', modelMessageCountBeforeTurn: 4 });
		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted!.modelMessages).toHaveLength(5);
		expect(messageContents(persisted!.modelMessages).join('\n')).not.toContain('TURN_NOTE:');

		await store.deleteLastReliveTurn();
		expect(store.getReliveTurns()).toHaveLength(1);
		const persistedAfterDelete = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persistedAfterDelete!.modelMessages).toHaveLength(3);
	});

	it('does not inject or clear a stale turn note when Director Mode is disabled', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(false);
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'After A.', choices: ['E', 'F', 'G', 'H'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		store.setReliveTurnDirectorNote('Hidden direction');

		await store.submitReliveResponse('A');

		const submitCall = hoisted.runReliveTurn.mock.calls[1]![0] as { messages: ModelMessage[] };
		expect(submitCall.messages).toHaveLength(3);
		expect(messageContents(submitCall.messages).join('\n')).not.toContain('TURN_NOTE:');
		expect(store.getReliveTurnDirectorNote()).toBe('Hidden direction');
	});

	it('never injects the turn note into compilation', async () => {
		hoisted.isDirectorModeEnabled.mockReturnValue(true);
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		queueCompiles([{ narrativeBody: 'Compiled.', cg: 'cg-compiled' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		store.setReliveTurnDirectorNote('Do not compile this');

		await store.requestCompileRelive(true);

		const compileCall = hoisted.runReliveCompile.mock.calls[0]![0] as { messages: ModelMessage[] };
		expect(messageContents(compileCall.messages).join('\n')).not.toContain('TURN_NOTE:');
		expect(hoisted.buildReliveTurnDirectorNoteMessage).not.toHaveBeenCalled();
		expect(store.getReliveTurnDirectorNote()).toBe('Do not compile this');
	});
});

describe('relive store — concurrency and lifecycle guards', () => {
	it('discardReliveSession for another act line does not clear pausedSession for the current act line', async () => {
		await dbReliveSessions.upsertReliveSession(makeStoredSession({ actLineId: LINE }));
		await dbReliveSessions.upsertReliveSession(makeStoredSession({ actLineId: 'other-line' }));
		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()?.actLineId).toBe(LINE);

		await store.discardReliveSession('other-line');

		expect(store.getPausedReliveSession()?.actLineId).toBe(LINE);
		expect(await dbReliveSessions.getReliveSessionForActLine('other-line')).toBeNull();
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();
	});

	it('leaveReliveMode during in-flight persistSession prevents launching a background LLM stream', async () => {
		queueTurns([
			{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] },
			{ kind: 'present', toolCallId: 'call-2', narrativeSegment: 'Should not run.', choices: ['E', 'F', 'G', 'H'] },
		]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		expect(hoisted.runReliveTurn).toHaveBeenCalledTimes(1);

		let releasePersist!: () => void;
		const persistBlocker = new Promise<void>((resolve) => {
			releasePersist = resolve;
		});
		const upsertSpy = vi.spyOn(dbReliveSessions, 'upsertReliveSession').mockImplementationOnce(async () => {
			await persistBlocker;
		});

		const submitPromise = store.submitReliveResponse('A');
		store.leaveReliveMode();
		releasePersist();
		await submitPromise;
		upsertSpy.mockRestore();

		expect(store.getIsReliveActive()).toBe(false);
		expect(hoisted.runReliveTurn).toHaveBeenCalledTimes(1);
	});

	it('confirmApplyRelive guards against concurrent re-entrancy and stale generation reset', async () => {
		queueTurns([{ kind: 'present', toolCallId: 'call-1', narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] }]);
		queueCompiles([{ narrativeBody: 'Compiled.', cg: 'cg' }]);
		await store.startReliveSession({ actLineId: LINE, storyId: STORY_ID, message: targetMessage() });
		await store.requestCompileRelive(true);

		let releaseApply!: () => void;
		hoisted.applyReliveToLatestScene.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					releaseApply = resolve;
				})
		);

		const firstApply = store.confirmApplyRelive();
		const secondApply = store.confirmApplyRelive();
		releaseApply();
		await Promise.all([firstApply, secondApply]);

		expect(hoisted.applyReliveToLatestScene).toHaveBeenCalledTimes(1);
		expect(store.getIsReliveActive()).toBe(false);
	});

	it('stale resumeReliveSession does not clobber a newer startReliveSession', async () => {
		await dbReliveSessions.upsertReliveSession(
			makeStoredSession({
				quotedExcerpt: 'Stale paused excerpt',
				turns: [narratorTurn('n-old', 'Old turn.', ['1', '2', '3', '4'], 'call-old', 2)],
			})
		);
		queueTurns([{ kind: 'present', toolCallId: 'call-new', narrativeSegment: 'Fresh session.', choices: ['A', 'B', 'C', 'D'] }]);

		let releaseResumeRead!: () => void;
		const resumeBlocker = new Promise<void>((resolve) => {
			releaseResumeRead = resolve;
		});
		const originalGet = dbReliveSessions.getReliveSessionForActLine;
		const getSpy = vi.spyOn(dbReliveSessions, 'getReliveSessionForActLine').mockImplementationOnce(async (id) => {
			await resumeBlocker;
			return originalGet(id);
		});

		const resumePromise = store.resumeReliveSession(LINE);
		await store.startReliveSession({
			actLineId: LINE,
			storyId: STORY_ID,
			message: targetMessage(),
			quotedExcerpt: 'New session excerpt',
		});
		releaseResumeRead();
		const resumed = await resumePromise;
		getSpy.mockRestore();

		expect(resumed).toBe(false);
		expect(store.getIsReliveActive()).toBe(true);
		expect(store.getReliveQuotedExcerpt()).toBe('New session excerpt');
		expect(store.getReliveTurns()).toHaveLength(1);
		expect(store.getReliveTurns()[0].text).toBe('Fresh session.');
	});
});
