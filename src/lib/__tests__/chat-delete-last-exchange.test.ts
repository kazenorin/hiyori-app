import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTestDatabase } from './helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';

let testDb: ReturnType<typeof createTestDatabase>;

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
	getMemoryProviderConfig: () => undefined,
	isMemoryAvailable: () => false,
	isInventoryAvailable: () => false,
}));

vi.mock('#lib/features/memory/index.ts', () => ({ Memory: class {} }));
vi.mock('#lib/db/inventory.ts', () => ({ deleteInventoryByMessages: vi.fn(async () => {}) }));

import * as dbStories from '#lib/db/stories.ts';
import * as dbActs from '#lib/db/acts.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbMessages from '#lib/db/messages.ts';
import * as dbReliveSessions from '#lib/db/relive-sessions.ts';
import { deleteLastExchange, getMessages, loadActLineMessages } from '#lib/ai/chat.svelte.ts';

const LINE = 'line-1';

/** A narrative message that already carries its background-phase metadata, so loading it triggers no backfill. */
function narrative(id: string, sceneNumber: number, content: string) {
	return {
		id,
		role: 'assistant' as const,
		content,
		sceneNumber,
		actSummary: `# Act Summary\n\nScene ${sceneNumber} happened.`,
		variables: {
			sceneTitle: `Scene ${sceneNumber}`,
			background: null,
			narrativeBody: content,
			turnOfEvents: null,
			cg: null,
			gameData: { activePlotThreads: [], decisionContext: null, decisions: ['Go left', 'Go right'] },
		},
	};
}

async function seedStory(): Promise<void> {
	const story = await dbStories.createStory('story-1', 'Test Story', 'en');
	const act = await dbActs.createAct('act-1', story.id, 'Act 1', 1);
	await dbActLines.createActLine(LINE, act.id, 'Main Line', true);
}

async function seedLine(entries: { id: string; role: 'user' | 'assistant'; content: string; sceneNumber?: number }[]): Promise<void> {
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		if (entry.role === 'assistant') {
			await dbMessages.createMessage(narrative(entry.id, entry.sceneNumber ?? i + 1, entry.content));
		} else {
			await dbMessages.createMessage({ id: entry.id, role: 'user', content: entry.content, sceneNumber: entry.sceneNumber ?? i });
		}
		await dbActLines.addMessageToLine(LINE, entry.id, i + 1);
	}
	await loadActLineMessages(LINE);
}

async function idsInDb(): Promise<string[]> {
	return (await dbActLines.getMessagesForLine(LINE)).map((m) => m.id);
}

describe('deleteLastExchange', () => {
	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
		await seedStory();
	});

	afterEach(() => {
		testDb.close();
	});

	it('deletes the opening narration when it is the only message on the act line', async () => {
		await seedLine([{ id: 'm1', role: 'assistant', content: 'The story begins.', sceneNumber: 1 }]);
		expect(getMessages()).toHaveLength(1);

		const deleted = await deleteLastExchange(LINE);

		expect(await idsInDb()).toEqual([]);
		expect(getMessages()).toHaveLength(0);
		expect(deleted).toBe(true);
	});

	it('deletes the trailing user turn and its response, keeping the opening narration', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'The story begins.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I go left', sceneNumber: 1 },
			{ id: 'm3', role: 'assistant', content: 'Second scene.', sceneNumber: 2 },
		]);

		const deleted = await deleteLastExchange(LINE);

		expect(await idsInDb()).toEqual(['m1']);
		expect(deleted).toBe(true);
	});

	it('deletes consecutive trailing user turns together with the response', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'The story begins.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I go left', sceneNumber: 1 },
			{ id: 'm3', role: 'user', content: 'Actually, right', sceneNumber: 1 },
			{ id: 'm4', role: 'assistant', content: 'Second scene.', sceneNumber: 2 },
		]);

		const deleted = await deleteLastExchange(LINE);

		expect(await idsInDb()).toEqual(['m1']);
		expect(deleted).toBe(true);
	});

	it('reports no deletion for an act line that has no messages', async () => {
		await loadActLineMessages(LINE);

		const deleted = await deleteLastExchange(LINE);

		expect(deleted).toBe(false);
		expect(await idsInDb()).toEqual([]);
	});

	it('invalidates the relive session when deleting the last exchange', async () => {
		await seedLine([
			{ id: 'm1', role: 'assistant', content: 'The story begins.', sceneNumber: 1 },
			{ id: 'm2', role: 'user', content: 'I go left', sceneNumber: 1 },
			{ id: 'm3', role: 'assistant', content: 'Second scene.', sceneNumber: 2 },
		]);
		await dbReliveSessions.upsertReliveSession({
			actLineId: LINE,
			storyId: 'story-1',
			targetMessageId: 'm3',
			quotedExcerpt: null,
			originalScene: { sceneTitle: 'Scene 2', background: 'bg', narrativeBody: 'Second scene.', cg: 'cg' },
			status: 'active',
			modelMessages: [],
			turns: [],
			compiledOutput: null,
			createdAt: 1,
			updatedAt: 1,
		});
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).not.toBeNull();

		const deleted = await deleteLastExchange(LINE);

		expect(deleted).toBe(true);
		expect(await dbReliveSessions.getReliveSessionForActLine(LINE)).toBeNull();
	});
});
