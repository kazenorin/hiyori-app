import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestDatabase } from '../../helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';
import type { ModelMessage } from 'ai';
import type { UIMessage } from '#lib/ai/chat/types.ts';
import type { ReliveSessionRecord, ReliveTurn } from '#lib/db/relive-sessions.ts';
import type { MessageMetadata } from '#lib/ai/chat-stream.ts';
import { ls } from '#lib/localization/index.ts';

let testDb: ReturnType<typeof createTestDatabase>;

const hoisted = vi.hoisted(() => {
	const applyReliveToLatestScene = vi.fn(async () => {});
	const runReliveTurn = vi.fn();
	const runReliveCompile = vi.fn();
	const createToolResultMessage = vi.fn((toolCallId: string, toolName: string, output: unknown) => ({
		role: 'tool',
		content: [
			{
				type: 'tool-result',
				toolCallId,
				toolName,
				output: typeof output === 'string' ? { type: 'text', value: output } : { type: 'json', value: output },
			},
		],
	}));
	const buildReliveActiveTools = vi.fn(async () => ({}));
	const buildReliveCompileTools = vi.fn(async () => ({}));
	const buildReliveInitialMessages = vi.fn(async () => ({
		systemPrompt: 'SYSTEM PROMPT',
		messages: [{ role: 'user', content: 'CONTEXT' }] as ModelMessage[],
	}));
	const ensureWorldFile = vi.fn(async () => 'WORLD CONTENT');
	return {
		applyReliveToLatestScene,
		runReliveTurn,
		runReliveCompile,
		createToolResultMessage,
		buildReliveActiveTools,
		buildReliveCompileTools,
		buildReliveInitialMessages,
		ensureWorldFile,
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
}));

vi.mock('#lib/fs/prompts.ts', () => ({
	reliveCompilePromptLoader: {
		loadByStory: vi.fn(async () => 'COMPILE PROMPT'),
		loadDefault: vi.fn(async () => 'COMPILE PROMPT'),
	},
}));

vi.mock('#lib/ai/world-generator/ensure-world-file.ts', () => ({
	ensureWorldFile: hoisted.ensureWorldFile,
}));

vi.mock('#lib/fs/prompt-loader.ts', () => ({
	setActiveLocale: vi.fn(),
}));

vi.mock('#lib/localization/index.ts', () => ({
	ls: (key: string) => key,
	loadLocaleStrings: vi.fn(async () => {}),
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

beforeEach(async () => {
	testDb = createTestDatabase();
	await runMigrations();
	await store.discardReliveSession();
	vi.clearAllMocks();
	hoisted.applyReliveToLatestScene.mockReset().mockResolvedValue(undefined);
	hoisted.runReliveTurn.mockReset();
	hoisted.runReliveCompile.mockReset();
	hoisted.createToolResultMessage.mockReset().mockImplementation((toolCallId: string, toolName: string, output: unknown) => ({
		role: 'tool',
		content: [
			{
				type: 'tool-result',
				toolCallId,
				toolName,
				output: typeof output === 'string' ? { type: 'text', value: output } : { type: 'json', value: output },
			},
		],
	}));
	hoisted.buildReliveActiveTools.mockReset().mockResolvedValue({});
	hoisted.buildReliveCompileTools.mockReset().mockResolvedValue({});
	hoisted.buildReliveInitialMessages.mockReset().mockResolvedValue({
		systemPrompt: 'SYSTEM PROMPT',
		messages: [{ role: 'user', content: 'CONTEXT' }],
	});
	hoisted.ensureWorldFile.mockReset().mockResolvedValue('WORLD CONTENT');
	await seedStoryLine();
	await addMessage('m1', 'assistant', 'She opened the door.', 1, SCENE_VARS);
});

afterEach(() => {
	testDb.close();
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
		});

		const persisted = await dbReliveSessions.getReliveSessionForActLine(LINE);
		expect(persisted).not.toBeNull();
		expect(persisted!.status).toBe('active');
		expect(persisted!.turns).toHaveLength(1);
		expect(persisted!.turns[0]).toMatchObject({ role: 'narrator', text: 'Opening prose.', choices: ['A', 'B', 'C', 'D'] });
		expect(persisted!.modelMessages).toHaveLength(3);
		expect(persisted!.modelMessages[0]).toEqual({ role: 'system', content: 'SYSTEM PROMPT' });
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
					output: { type: 'text', value: 'A' },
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
				expect.objectContaining({ toolName: 'present_turn', toolCallId: 'call-2', output: { type: 'text', value: 'I do something else' } }),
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

		// Simulate a cold restart by changing the persisted system prompt before resume.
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
		const input = { narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] };
		const parallelAssistant = {
			role: 'assistant',
			content: [
				{ type: 'tool-call', toolCallId: 'read-1', toolName: 'read-scene', input: { sceneNumber: 1 } },
				{ type: 'tool-call', toolCallId: 'call-p1', toolName: 'present_turn', input },
			],
		};
		const readResult = {
			role: 'tool',
			content: [{ type: 'tool-result', toolCallId: 'read-1', toolName: 'read-scene', output: { type: 'text', value: 'Scene text' } }],
		};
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
		const toolResultsFor = (toolCallId: string) =>
			compileMessages.flatMap((message) =>
				message.role === 'tool' && Array.isArray(message.content)
					? (message.content as unknown as Array<Record<string, unknown>>).filter(
							(part) => part?.type === 'tool-result' && part.toolCallId === toolCallId
						)
					: []
			);
		expect(toolResultsFor('read-1')).toHaveLength(1);
		expect(toolResultsFor('call-p1')).toHaveLength(1);
		expect(toolResultsFor('call-p1')[0]).toMatchObject({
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
		const input = { narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] };
		const parallelAssistant = {
			role: 'assistant',
			content: [
				{ type: 'tool-call', toolCallId: 'read-1', toolName: 'read-scene', input: { sceneNumber: 1 } },
				{ type: 'tool-call', toolCallId: 'call-p1', toolName: 'present_turn', input },
			],
		};
		const readResult = {
			role: 'tool',
			content: [{ type: 'tool-result', toolCallId: 'read-1', toolName: 'read-scene', output: { type: 'text', value: 'Scene text' } }],
		};
		const syntheticP1 = {
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-p1',
					toolName: 'present_turn',
					output: { type: 'text', value: 'relive.compile.toolResults.finishEarly' },
				},
			],
		};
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
		expect(
			(persisted!.modelMessages as ModelMessage[]).some((message) => message.role === 'user' && message.content === 'COMPILE INSTRUCTION')
		).toBe(false);

		queueTurns([{ kind: 'present', toolCallId: 'call-p2', narrativeSegment: 'Next.', choices: ['E', 'F', 'G', 'H'] }]);
		await store.submitReliveResponse('A');
		const nextCall = hoisted.runReliveTurn.mock.calls[0]![0] as { messages: ModelMessage[] };
		expect(nextCall.messages).toHaveLength(4);
		expect(nextCall.messages[3]).toEqual({
			role: 'tool',
			content: [{ type: 'tool-result', toolCallId: 'call-p1', toolName: 'present_turn', output: { type: 'text', value: 'A' } }],
		});
	});

	it('regenerates compilation from cold-restart preview without duplicating parallel read-only results', async () => {
		const input = { narrativeSegment: 'Opening.', choices: ['A', 'B', 'C', 'D'] };
		const parallelAssistant = {
			role: 'assistant',
			content: [
				{ type: 'tool-call', toolCallId: 'read-1', toolName: 'read-scene', input: { sceneNumber: 1 } },
				{ type: 'tool-call', toolCallId: 'call-p1', toolName: 'present_turn', input },
			],
		};
		const readResult = {
			role: 'tool',
			content: [{ type: 'tool-result', toolCallId: 'read-1', toolName: 'read-scene', output: { type: 'text', value: 'Scene text' } }],
		};
		const syntheticP1 = {
			role: 'tool',
			content: [
				{
					type: 'tool-result',
					toolCallId: 'call-p1',
					toolName: 'present_turn',
					output: { type: 'text', value: 'relive.compile.toolResults.finishEarly' },
				},
			],
		};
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
		const toolResultsFor = (toolCallId: string) =>
			compileMessages.flatMap((message) =>
				message.role === 'tool' && Array.isArray(message.content)
					? (message.content as unknown as Array<Record<string, unknown>>).filter(
							(part) => part?.type === 'tool-result' && part.toolCallId === toolCallId
						)
					: []
			);
		expect(toolResultsFor('read-1')).toHaveLength(1);
		expect(toolResultsFor('call-p1')).toHaveLength(1);
		expect(toolResultsFor('call-p1')[0]).toMatchObject({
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
