import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestDatabase } from '../../helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';

let testDb: ReturnType<typeof createTestDatabase>;

interface StartMainRunParams {
	actLineId?: string;
	message?: string;
	rewriteDirectorNote?: string;
	reliveReconciliation?: unknown;
}

const runManagerMocks = vi.hoisted(() => ({
	subscribeRuns: vi.fn(() => () => {}),
	getActiveSession: vi.fn(() => undefined),
	cleanupActLine: vi.fn(async () => {}),
	validateCanStartMainRun: vi.fn(async () => {}),
	startMainRun: vi.fn(async (_params: StartMainRunParams) => ({
		assistantMessage: { id: 'new-assistant', role: 'assistant' as const, content: '', sceneNumber: 1 },
	})),
}));

vi.mock('#lib/db/database.ts', () => ({
	initDatabase: vi.fn(async () => testDb),
	getDatabase: vi.fn(() => testDb),
}));

vi.mock('#lib/logging/logger.ts', () => ({
	log: { info: vi.fn(async () => {}), error: vi.fn(async () => {}), warn: vi.fn(async () => {}), debug: vi.fn(async () => {}) },
	fileLog: vi.fn(async () => {}),
	setLogLevel: vi.fn(),
}));

vi.mock('#lib/stores/settings.svelte.ts', () => ({
	settings: {
		locale: 'en',
		summarizationPointInterval: 5,
		characterProfileImportanceThreshold: 2,
		characterProfileMaxIncluded: 10,
		targetWordCount: 800,
	},
	getDefaultPlotMode: () => 'guidance',
	getSummarizerProviderConfig: () => undefined,
	isPhraseHighlightingEnabled: () => false,
	isDirectorModeEnabled: () => false,
	getMemoryProviderConfig: () => undefined,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
}));

vi.mock('#lib/features/memory/index.ts', () => ({ Memory: class {} }));
vi.mock('#lib/db/inventory.ts', () => ({ deleteInventoryByMessages: vi.fn(async () => {}) }));
vi.mock('#lib/ai/chat/run-manager.ts', () => ({
	subscribeRuns: runManagerMocks.subscribeRuns,
	getActiveSession: runManagerMocks.getActiveSession,
	cleanupActLine: runManagerMocks.cleanupActLine,
	validateCanStartMainRun: runManagerMocks.validateCanStartMainRun,
	startMainRun: runManagerMocks.startMainRun,
}));
vi.mock('#lib/fs/prompts.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/fs/prompts.ts')>();
	return {
		...actual,
		reliveCompilePromptLoader: {
			loadByStory: vi.fn(async () => 'COMPILE PROMPT'),
			loadDefault: vi.fn(async () => 'COMPILE PROMPT'),
		},
	};
});
vi.mock('#lib/fs/prompt-loader.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/fs/prompt-loader.ts')>();
	return { ...actual, setActiveLocale: vi.fn() };
});
vi.mock('#lib/ai/world-generator/ensure-world-file.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/ai/world-generator/ensure-world-file.ts')>();
	return { ...actual, ensureWorldFile: vi.fn(async () => 'WORLD CONTENT') };
});
vi.mock('#lib/ai/act-plot/index.ts', () => ({
	readActPlotIfExists: vi.fn(async () => ''),
}));
vi.mock('#lib/features/relive/relive-context.ts', () => ({
	buildReliveInitialMessages: vi.fn(async () => ({ systemPrompt: 'SYSTEM PROMPT', messages: [] })),
	buildReliveTurnDirectorNoteMessage: vi.fn((note: string) => note),
	resolveRelivePromptHeaders: vi.fn((text: string) => text),
}));
vi.mock('#lib/features/relive/relive-tools.ts', () => ({
	buildReliveActiveTools: vi.fn(async () => ({})),
	buildReliveCompileTools: vi.fn(async () => ({})),
}));
vi.mock('#lib/features/relive/relive-stream.ts', () => ({
	createToolResultMessage: vi.fn(),
	runReliveCompile: vi.fn(),
	runReliveTurn: vi.fn(),
}));

import * as dbStories from '#lib/db/stories.ts';
import * as dbActs from '#lib/db/acts.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbMessages from '#lib/db/messages.ts';
import * as dbReliveSessions from '#lib/db/relive-sessions.ts';
import * as dbMessagePhases from '#lib/db/message-phases.ts';
import { applyReliveToLatestScene, clearMessages, getMessages } from '#lib/ai/chat.svelte.ts';
import * as store from '#lib/features/relive/relive.svelte.ts';

const STORY_ID = 'story-1';
const ACT_ID = 'act-1';
const LINE = 'line-1';

const PAYLOAD = {
	sceneTitle: 'The Door',
	background: 'A dim hallway.',
	narrativeBody: 'She opened the door and stepped into the library.',
	cg: 'Close-up of an open door.',
};

const SCENE_VARS = {
	sceneTitle: 'The Door',
	background: 'A dim hallway.',
	narrativeBody: 'She opened the door.',
	turnOfEvents: null,
	cg: 'cg-door',
	gameData: null,
};

function makeStoredSession(targetMessageId: string) {
	return {
		actLineId: LINE,
		storyId: STORY_ID,
		targetMessageId,
		quotedExcerpt: null,
		originalScene: {
			sceneTitle: 'The Door',
			background: 'A dim hallway.',
			narrativeBody: 'She opened the door.',
			cg: 'cg-door',
		},
		status: 'preview' as const,
		modelMessages: [],
		turns: [],
		compiledOutput: { narrativeBody: 'Compiled body.', cg: 'cg-door' },
		createdAt: 1,
		updatedAt: 1,
	};
}

async function seedLine(entries: { id: string; role: 'user' | 'assistant'; content: string; sceneNumber: number }[]): Promise<void> {
	const story = await dbStories.createStory(STORY_ID, 'Test Story', 'en');
	const act = await dbActs.createAct(ACT_ID, story.id, 'Act 1', 1);
	await dbActLines.createActLine(LINE, act.id, 'Main Line', true);
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		await dbMessages.createMessage({
			id: entry.id,
			role: entry.role,
			content: entry.content,
			sceneNumber: entry.sceneNumber,
			...(entry.role === 'assistant' ? { variables: SCENE_VARS as never } : {}),
		});
		await dbActLines.addMessageToLine(LINE, entry.id, i + 1);
	}
}

async function lineMessageIds(): Promise<string[]> {
	return (await dbActLines.getMessagesForLine(LINE)).map((m) => m.id);
}

beforeEach(async () => {
	testDb = createTestDatabase();
	await runMigrations();
	vi.clearAllMocks();
	runManagerMocks.subscribeRuns.mockImplementation(() => () => {});
	runManagerMocks.getActiveSession.mockReset().mockReturnValue(undefined);
	runManagerMocks.cleanupActLine.mockReset().mockResolvedValue(undefined);
	runManagerMocks.validateCanStartMainRun.mockReset().mockResolvedValue(undefined);
	runManagerMocks.startMainRun.mockReset().mockImplementation(async (params: StartMainRunParams) => ({
		...(params?.message !== undefined
			? { userMessage: { id: 'new-user', role: 'user' as const, content: params.message, sceneNumber: 1 } }
			: {}),
		assistantMessage: { id: 'new-assistant', role: 'assistant' as const, content: '', sceneNumber: 1 },
	}));
	await clearMessages();
	await store.syncPausedReliveSession(null);
});

afterEach(() => {
	testDb.close();
});

describe('applyReliveToLatestScene — rewinds', () => {
	it('rewinds Scene 1 via removeMessagesById and forwards reliveReconciliation without premature invalidation', async () => {
		await seedLine([{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 }]);
		await dbReliveSessions.upsertReliveSession(makeStoredSession('m1'));

		await applyReliveToLatestScene(LINE, 'm1', PAYLOAD);

		expect(runManagerMocks.cleanupActLine).toHaveBeenCalledWith(LINE, { preserveReliveSession: true });
		expect(runManagerMocks.startMainRun).toHaveBeenCalledTimes(1);
		expect(runManagerMocks.startMainRun.mock.calls[0]![0]).toMatchObject({
			actLineId: LINE,
			reliveReconciliation: PAYLOAD,
		});
		expect(runManagerMocks.startMainRun.mock.calls[0]![0]).not.toHaveProperty('message');
		expect(await lineMessageIds()).toEqual([]);
		expect(getMessages().map((m) => m.id)).toEqual(['new-assistant']);
		// sendInitialNarration must skip invalidateReliveSession while a reconciliation handoff is in flight.
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();
		expect(runManagerMocks.cleanupActLine.mock.invocationCallOrder[0]!).toBeLessThan(
			runManagerMocks.startMainRun.mock.invocationCallOrder[0]!
		);
	});

	it('rewinds a normal exchange from the preceding user message and forwards the original user content', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I step into the library.', sceneNumber: 1 },
			{ id: 'm3', role: 'assistant', content: 'Dust motes hang in the air.', sceneNumber: 2 },
		]);
		await dbMessagePhases.upsertMessagePhases('m1', [{ phaseName: 'WRITER', content: 'Earlier draft.' }]);
		await dbReliveSessions.upsertReliveSession(makeStoredSession('m3'));

		await applyReliveToLatestScene(LINE, 'm3', PAYLOAD);

		expect(runManagerMocks.cleanupActLine).toHaveBeenCalledWith(LINE, { preserveReliveSession: true });
		expect(runManagerMocks.startMainRun).toHaveBeenCalledTimes(1);
		expect(runManagerMocks.startMainRun.mock.calls[0]![0]).toMatchObject({
			actLineId: LINE,
			message: 'I step into the library.',
			reliveReconciliation: PAYLOAD,
		});
		expect(await lineMessageIds()).toEqual(['m1']);
		expect(getMessages().map((m) => m.id)).toEqual(['m1', 'new-user', 'new-assistant']);
		expect(getMessages()[0].phases).toEqual([{ phaseName: 'WRITER', content: 'Earlier draft.' }]);
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();
	});

	it('propagates a pre-persistence start failure so the relive preview can keep the session', async () => {
		await seedLine([{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 }]);
		await dbReliveSessions.upsertReliveSession(makeStoredSession('m1'));
		runManagerMocks.startMainRun.mockRejectedValueOnce(new Error('provider not configured'));

		await expect(applyReliveToLatestScene(LINE, 'm1', PAYLOAD)).rejects.toThrow('provider not configured');

		expect(runManagerMocks.cleanupActLine).toHaveBeenCalledWith(LINE, { preserveReliveSession: true });
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();
	});

	it('keeps original messages and session intact when a pre-start precondition fails, then allows retry and paused sync', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I step into the library.', sceneNumber: 1 },
			{ id: 'm3', role: 'assistant', content: 'Dust motes hang in the air.', sceneNumber: 2 },
		]);
		await dbReliveSessions.upsertReliveSession(makeStoredSession('m3'));
		runManagerMocks.validateCanStartMainRun.mockRejectedValueOnce(new Error('Please configure your AI API provider in Settings.'));

		await expect(applyReliveToLatestScene(LINE, 'm3', PAYLOAD)).rejects.toThrow('Please configure');

		expect(runManagerMocks.cleanupActLine).not.toHaveBeenCalled();
		expect(runManagerMocks.startMainRun).not.toHaveBeenCalled();
		expect(await lineMessageIds()).toEqual(['m1', 'm2', 'm3']);
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();

		await store.syncPausedReliveSession(LINE);
		expect(store.getPausedReliveSession()).not.toBeNull();
		expect(store.getPausedReliveSession()!.targetMessageId).toBe('m3');

		await applyReliveToLatestScene(LINE, 'm3', PAYLOAD);

		expect(runManagerMocks.cleanupActLine).toHaveBeenCalledWith(LINE, { preserveReliveSession: true });
		expect(runManagerMocks.startMainRun).toHaveBeenCalledTimes(1);
		expect(await lineMessageIds()).toEqual(['m1']);
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();
	});
});

describe('applyReliveToLatestScene — rejections', () => {
	it('rejects an ended act line before any mutation', async () => {
		await seedLine([{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 }]);
		await dbActLines.recordEnding(LINE, { messageId: 'm1', messageSequence: 1 }, 'good');

		await expect(applyReliveToLatestScene(LINE, 'm1', PAYLOAD)).rejects.toThrow(/ended/i);
		expect(runManagerMocks.cleanupActLine).not.toHaveBeenCalled();
		expect(runManagerMocks.startMainRun).not.toHaveBeenCalled();
		expect(await lineMessageIds()).toEqual(['m1']);
	});

	it('rejects an epilogue scene before any mutation', async () => {
		await seedLine([{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 }]);
		await dbActLines.recordEpilogueWritten(LINE, { messageId: 'm1', messageSequence: 1 });

		await expect(applyReliveToLatestScene(LINE, 'm1', PAYLOAD)).rejects.toThrow(/epilogue/i);
		expect(runManagerMocks.cleanupActLine).not.toHaveBeenCalled();
		expect(runManagerMocks.startMainRun).not.toHaveBeenCalled();
	});

	it('rejects a target that is not the latest assistant message', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I step inside.', sceneNumber: 1 },
			{ id: 'm3', role: 'assistant', content: 'The library waits.', sceneNumber: 2 },
		]);

		await expect(applyReliveToLatestScene(LINE, 'm1', PAYLOAD)).rejects.toThrow(/latest/i);
		expect(runManagerMocks.cleanupActLine).not.toHaveBeenCalled();
		expect(runManagerMocks.startMainRun).not.toHaveBeenCalled();
	});

	it('rejects a line with a trailing pending user message', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I step inside.', sceneNumber: 1 },
		]);

		await expect(applyReliveToLatestScene(LINE, 'm1', PAYLOAD)).rejects.toThrow(/latest/i);
		expect(runManagerMocks.cleanupActLine).not.toHaveBeenCalled();
		expect(runManagerMocks.startMainRun).not.toHaveBeenCalled();
	});

	it('rejects when the target message changes between eligibility check and reload before mutating', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I step inside.', sceneNumber: 1 },
			{ id: 'm3', role: 'assistant', content: 'The library waits.', sceneNumber: 2 },
		]);
		runManagerMocks.validateCanStartMainRun.mockImplementationOnce(async () => {
			await dbActLines.removeMessagesFromActLine(LINE, ['m3']);
		});

		await expect(applyReliveToLatestScene(LINE, 'm3', PAYLOAD)).rejects.toThrow(/message state changed/i);
		expect(runManagerMocks.cleanupActLine).not.toHaveBeenCalled();
		expect(runManagerMocks.startMainRun).not.toHaveBeenCalled();
		expect(await lineMessageIds()).toEqual(['m1', 'm2']);
	});

	it('rejects when the preceding player message is blank before mutating the exchange', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'She opened the door.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: '   \n\t  ', sceneNumber: 1 },
			{ id: 'm3', role: 'assistant', content: 'The library waits.', sceneNumber: 2 },
		]);

		await expect(applyReliveToLatestScene(LINE, 'm3', PAYLOAD)).rejects.toThrow(/empty/i);
		expect(runManagerMocks.cleanupActLine).not.toHaveBeenCalled();
		expect(runManagerMocks.startMainRun).not.toHaveBeenCalled();
		expect(await lineMessageIds()).toEqual(['m1', 'm2', 'm3']);
	});
});
