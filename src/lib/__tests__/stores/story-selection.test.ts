import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '../helpers/test-database';
import { runMigrations } from '#lib/db/migrations.ts';
import { InMemoryFileSystem } from '#lib/fs/file-system-in-memory.ts';
import * as dbStories from '#lib/db/stories.ts';
import * as dbActs from '#lib/db/acts.ts';
import * as dbActLines from '#lib/db/act-lines.ts';
import * as dbAppState from '#lib/db/app-state.ts';
import * as dbDirectorNotes from '#lib/db/director-notes.ts';
import { log } from '#lib/logging/logger.ts';

let testDb: ReturnType<typeof createTestDatabase>;
const { ensureWorldFile } = vi.hoisted(() => ({ ensureWorldFile: vi.fn(async () => '# World') }));

vi.mock('#lib/db/database.ts', () => ({
	initDatabase: vi.fn(async () => testDb),
	getDatabase: vi.fn(() => testDb),
}));

vi.mock('#lib/ai/world-generator/ensure-world-file.ts', () => ({ ensureWorldFile }));

vi.mock('#lib/logging/logger.ts', () => ({
	log: {
		info: vi.fn(async () => {}),
		error: vi.fn(async () => {}),
		warn: vi.fn(async () => {}),
		debug: vi.fn(async () => {}),
	},
	fileLog: vi.fn(async () => {}),
	setLogLevel: vi.fn(),
}));

describe('story selection world loading', () => {
	beforeEach(async () => {
		testDb = createTestDatabase();
		await runMigrations();
		vi.clearAllMocks();
		vi.resetModules();
		const fileSystemModule = await import('#lib/fs/file-system.ts');
		fileSystemModule.setFileSystem(new InMemoryFileSystem());
	});

	afterEach(() => {
		testDb.close();
	});

	it('can select a story without trying to generate a missing world document', async () => {
		const story = await dbStories.createStory('story-1', 'No World Story', 'en');
		const { loadStories, selectStory, getActiveStoryId } = await import('#lib/stores/stories.svelte.ts');
		await loadStories();

		await selectStory(story.id, { ensureWorldFile: false });

		expect(getActiveStoryId()).toBe(story.id);
		expect(ensureWorldFile).not.toHaveBeenCalled();
	});

	it('still loads the world document by default', async () => {
		const story = await dbStories.createStory('story-2', 'World Story', 'en');
		const { loadStories, selectStory } = await import('#lib/stores/stories.svelte.ts');
		await loadStories();

		await selectStory(story.id);

		expect(ensureWorldFile).toHaveBeenCalledExactlyOnceWith(story.id, story.name);
	});

	it('restores the active story and loads its world document', async () => {
		const story = await dbStories.createStory('story-3', 'Restored World Story', 'en');
		await dbAppState.setActiveStory(story.id);
		const { restoreState, getActiveStoryId } = await import('#lib/stores/stories.svelte.ts');

		await restoreState();

		expect(getActiveStoryId()).toBe(story.id);
		expect(ensureWorldFile).toHaveBeenCalledExactlyOnceWith(story.id, story.name);
	});

	it('finishes restoring when a missing world cannot be generated', async () => {
		const story = await dbStories.createStory('story-4', 'Restored No World Story', 'en');
		await dbAppState.setActiveStory(story.id);
		ensureWorldFile.mockRejectedValueOnce(new Error('No messages found in story to generate world from.'));
		const { restoreState, getActiveStoryId, getActiveStoryName, getIsLoading } = await import('#lib/stores/stories.svelte.ts');

		await expect(restoreState()).resolves.toBeUndefined();

		expect(getActiveStoryId()).toBe(story.id);
		expect(getActiveStoryName()).toBe(story.name);
		expect(getIsLoading()).toBe(false);
		expect(log.warn).toHaveBeenCalledWith(
			'restore-state',
			'World content unavailable for restored story: No messages found in story to generate world from.'
		);
	});

	it('restores the persisted active act line and its director notes when it belongs to the active act', async () => {
		const story = await dbStories.createStory('story-5', 'Restored Line Story', 'en');
		const act = await dbActs.createAct('act-5', story.id, 'Act 1', 1);
		const line = await dbActLines.createActLine('line-5', act.id, 'Main Line', true);
		await dbDirectorNotes.createDirectorNote('note-5', line.id, 'Keep the pace brisk');
		await dbAppState.setActiveStory(story.id);
		await dbAppState.setActiveAct(act.id);
		await dbAppState.setActiveActLine(line.id);
		const { restoreState, getActiveActId, getActiveActLineId, getActiveDirectorNotes } = await import('#lib/stores/stories.svelte.ts');

		await restoreState();

		expect(getActiveActId()).toBe(act.id);
		expect(getActiveActLineId()).toBe(line.id);
		expect(getActiveDirectorNotes().map((note) => note.text)).toEqual(['Keep the pace brisk']);
	});

	it('clears activeActLineId when the persisted line no longer exists', async () => {
		const story = await dbStories.createStory('story-6', 'Missing Line Story', 'en');
		const act = await dbActs.createAct('act-6', story.id, 'Act 1', 1);
		await dbActLines.createActLine('line-6', act.id, 'Main Line', true);
		await dbAppState.setActiveStory(story.id);
		await dbAppState.setActiveAct(act.id);
		await dbAppState.setActiveActLine('deleted-line');
		const { restoreState, getActiveActId, getActiveActLineId } = await import('#lib/stores/stories.svelte.ts');

		await restoreState();

		expect(getActiveActId()).toBe(act.id);
		expect(getActiveActLineId()).toBeNull();
		expect((await dbAppState.getAppState()).activeActLineId).toBeNull();
	});
});
