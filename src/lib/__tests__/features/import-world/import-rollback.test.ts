import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mocks, cleanupOrder } = vi.hoisted(() => {
	const cleanupOrder: string[] = [];
	const recordCleanup = (stage: string) =>
		vi.fn(async (_id: string) => {
			cleanupOrder.push(stage);
		});

	return {
		cleanupOrder,
		mocks: {
			createStory: vi.fn(async (_storyId: string, _storyName: string, _locale: string) => {}),
			deleteStory: recordCleanup('story'),
			createAct: vi.fn(
				async (_actId: string, _storyId: string, _name: string, _actNumber: number, _previousActLineId: string | null) => {}
			),
			deleteAct: recordCleanup('act'),
			addMessageToLine: vi.fn(),
			createActLine: vi.fn(async (_actLineId: string, _actId: string, _name: string, _isMainLine: boolean, _plotMode: string) => {}),
			getActLine: vi.fn(async () => ({
				id: 'line-1',
				actId: 'act-1',
				name: 'Main Line',
				isMainLine: true,
				createdAt: 0,
				plotMode: 'guidance' as const,
			})),
			getLastSceneNumber: vi.fn(async () => 3),
			seedCharacterProfiles: vi.fn(async () => {}),
			warn: vi.fn(async () => {}),
			deleteLineEntries: recordCleanup('line-entries'),
			deleteActLine: recordCleanup('act-line'),
			createMessage: vi.fn(),
			deleteMessage: recordCleanup('message'),
			deleteStoryFolder: recordCleanup('story-folder'),
			resolveStoryFolder: vi.fn(async (_storyId: string, _storyName: string) => 'story-folder'),
			writeTextFileEnsuringDir: vi.fn(async () => {}),
			loadStories: vi.fn(async () => {}),
			parseTranscriptFile: vi.fn(),
			runNarrativeFilling: vi.fn(),
			generateWorldFromCards: vi.fn(),
			loadLocaleStrings: vi.fn(async () => {}),
			setActiveLocale: vi.fn(),
			importWorldSeedingProfilesSkipped: vi.fn(() => 'skipped character profiles'),
		},
	};
});

vi.mock('#lib/db/stories.ts', () => ({ createStory: mocks.createStory, deleteStory: mocks.deleteStory }));
vi.mock('#lib/db/acts.ts', () => ({ createAct: mocks.createAct, deleteAct: mocks.deleteAct }));
vi.mock('#lib/db/act-lines.ts', () => ({
	addMessageToLine: mocks.addMessageToLine,
	createActLine: mocks.createActLine,
	getActLine: mocks.getActLine,
	getLastSceneNumber: mocks.getLastSceneNumber,
	deleteActLine: mocks.deleteActLine,
	deleteLineEntries: mocks.deleteLineEntries,
}));
vi.mock('#lib/db/messages.ts', () => ({ createMessage: mocks.createMessage, deleteMessage: mocks.deleteMessage }));
vi.mock('#lib/db/story-folders.ts', () => ({ deleteStoryFolder: mocks.deleteStoryFolder }));
vi.mock('#lib/fs/story-folders.ts', () => ({ resolveStoryFolder: mocks.resolveStoryFolder }));
vi.mock('#lib/fs/file-system.ts', () => ({ fs: { writeTextFileEnsuringDir: mocks.writeTextFileEnsuringDir } }));
vi.mock('#lib/stores/stories.svelte.ts', () => ({ loadStories: mocks.loadStories }));
vi.mock('#lib/stores/settings.svelte.ts', () => ({ settings: { locale: 'en' }, getDefaultPlotMode: () => 'normal' }));
vi.mock('#lib/features/import-world/transcript-parsers.ts', () => ({ parseTranscriptFile: mocks.parseTranscriptFile }));
vi.mock('#lib/features/import-world/narrative-filler.ts', () => ({ runNarrativeFilling: mocks.runNarrativeFilling }));
vi.mock('#lib/features/import-world/profile-seeder.ts', () => ({ seedCharacterProfiles: mocks.seedCharacterProfiles }));
vi.mock('#lib/ai/world-generator/index.ts', () => ({ generateWorldFromCards: mocks.generateWorldFromCards }));
vi.mock('#lib/localization/index.ts', () => ({ loadLocaleStrings: mocks.loadLocaleStrings, ls: (key: string) => key }));
vi.mock('#lib/definitions/feature-prompts.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/definitions/feature-prompts.ts')>()),
	importWorldSeedingProfileFailed: (name: string) => `failed ${name}`,
	importWorldSeedingProfilesSkipped: mocks.importWorldSeedingProfilesSkipped,
	importWorldCompleteWithInterview: () => 'starting interview',
	importWorldComplete: () => 'import complete',
	importWorldCompletedSuccessfully: () => 'completed successfully',
}));
vi.mock('#lib/fs/prompt-loader.ts', () => ({ setActiveLocale: mocks.setActiveLocale }));
vi.mock('#lib/logging/logger.ts', () => ({ log: { warn: mocks.warn } }));

import { confirmImport, prepareImport } from '#lib/features/import-world/import-orchestrator.ts';
import type { ImportFormData, ImportPreviewData } from '#lib/features/import-world/types.ts';

beforeEach(() => {
	vi.clearAllMocks();
	cleanupOrder.length = 0;
	// Parsing rejects only after the structure pass, before preparation can persist any messages.
	mocks.parseTranscriptFile.mockRejectedValue(new Error('transcript parse failed'));
});

function makePreview(): ImportPreviewData {
	return {
		storyId: 'story-1',
		storyFolder: 'story-folder',
		storyName: 'Imported Story',
		worldContent: null,
		acts: [{ actId: 'act-1', actLineId: 'line-1', actName: 'Act One', actNumber: 1, messages: [] }],
		characterCards: [{ name: 'Elena', content: '# Elena' }],
		actCards: [],
		interviewActCard: null,
		createdResources: {
			storyId: 'story-1',
			storyFolder: 'story-folder',
			actIds: ['act-1'],
			actLineIds: ['line-1'],
			messageIds: [],
		},
	};
}

describe('prepareImport rollback', () => {
	it('cleans up acts, lines, folder, and story when enrichment fails after structure creation', async () => {
		const transcript = new File(['# Transcript'], 'transcript.md', { type: 'text/markdown' });
		const formData: ImportFormData = {
			storyName: 'Rollback Story',
			worldFile: null,
			acts: [{ id: 'act-input-1', name: 'Act One', actFile: null, transcript }],
			characters: [],
			retryCount: 0,
			backoffIntervalSeconds: 0,
		};
		const onProgress = vi.fn();

		const result = await prepareImport(formData, onProgress);

		expect(result).toBeNull();
		expect(mocks.parseTranscriptFile).toHaveBeenCalledWith(transcript);
		expect(mocks.createActLine.mock.invocationCallOrder[0]).toBeLessThan(mocks.parseTranscriptFile.mock.invocationCallOrder[0]);

		const [storyId] = mocks.createStory.mock.calls[0];
		const [actId] = mocks.createAct.mock.calls[0];
		const [actLineId] = mocks.createActLine.mock.calls[0];

		expect(mocks.deleteLineEntries).toHaveBeenCalledExactlyOnceWith(actLineId);
		expect(mocks.deleteActLine).toHaveBeenCalledExactlyOnceWith(actLineId);
		expect(mocks.deleteAct).toHaveBeenCalledExactlyOnceWith(actId);
		expect(mocks.deleteStoryFolder).toHaveBeenCalledExactlyOnceWith(storyId);
		expect(mocks.deleteStory).toHaveBeenCalledExactlyOnceWith(storyId);
		expect(mocks.createMessage).not.toHaveBeenCalled();
		expect(mocks.deleteMessage).not.toHaveBeenCalled();
		expect(cleanupOrder).toEqual(['line-entries', 'act-line', 'act', 'story-folder', 'story']);
		expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'error', errorMessage: 'transcript parse failed' }));
	});
});

describe('prepareImport act cards', () => {
	it('ignores whitespace-only act files so they cannot generate a world document', async () => {
		mocks.generateWorldFromCards.mockResolvedValueOnce('# World');
		const actFile = new File([' \n\t'], 'empty-act.md', { type: 'text/markdown' });
		const formData: ImportFormData = {
			storyName: 'No World Story',
			worldFile: null,
			acts: [{ id: 'act-input-1', name: 'Act One', actFile, transcript: null }],
			characters: [],
			retryCount: 0,
			backoffIntervalSeconds: 0,
		};

		const result = await prepareImport(formData, vi.fn());

		expect(result).not.toBeNull();
		expect(result?.worldContent).toBeNull();
		expect(result?.actCards).toEqual([]);
		expect(mocks.generateWorldFromCards).not.toHaveBeenCalled();
		expect(mocks.writeTextFileEnsuringDir).not.toHaveBeenCalled();
	});
});

describe('prepareImport world-only imports', () => {
	it('creates one empty act so the supplied world can start the act plot interview', async () => {
		const worldFile = new File(['# Imported World'], 'world.md', { type: 'text/markdown' });
		const formData: ImportFormData = {
			storyName: 'World Only Story',
			worldFile,
			acts: [],
			characters: [],
			retryCount: 0,
			backoffIntervalSeconds: 0,
		};

		const preview = await prepareImport(formData, vi.fn());

		expect(preview).not.toBeNull();
		expect(preview?.worldContent).toBe('# Imported World');
		expect(preview?.acts).toHaveLength(1);
		expect(preview?.acts[0]).toMatchObject({ actNumber: 1, messages: [] });
		expect(preview?.acts[0].actName).toBeTruthy();
		expect(preview?.createdResources.actIds).toHaveLength(1);
		expect(preview?.createdResources.actLineIds).toHaveLength(1);
		expect(mocks.createAct).toHaveBeenCalledOnce();
		expect(mocks.createActLine).toHaveBeenCalledOnce();
		expect(mocks.parseTranscriptFile).not.toHaveBeenCalled();
		expect(mocks.generateWorldFromCards).not.toHaveBeenCalled();

		const result = await confirmImport(preview!, vi.fn());

		expect(result).toMatchObject({
			success: true,
			importComplete: true,
			storyId: preview!.storyId,
			lastActId: preview!.acts[0].actId,
			actLineId: preview!.acts[0].actLineId,
			needsInterview: true,
			worldContent: '# Imported World',
		});
	});
});

describe('confirmImport seeding failures', () => {
	it.each([
		{
			stage: 'act-line lookup',
			fail: () => mocks.getActLine.mockRejectedValueOnce(new Error('act line unavailable')),
			detail: 'act line unavailable',
		},
		{
			stage: 'final-scene lookup',
			fail: () => mocks.getLastSceneNumber.mockRejectedValueOnce(new Error('scene lookup unavailable')),
			detail: 'scene lookup unavailable',
		},
		{
			stage: 'profile seeding call',
			fail: () => mocks.seedCharacterProfiles.mockRejectedValueOnce(new Error('prompt load failed')),
			detail: 'prompt load failed',
		},
	])('completes without cleanup when $stage fails', async ({ fail, detail }) => {
		fail();
		const onProgress = vi.fn();

		const result = await confirmImport(makePreview(), onProgress);

		expect(result).toMatchObject({ success: true, importComplete: true, storyId: 'story-1' });
		expect(mocks.deleteStory).not.toHaveBeenCalled();
		expect(cleanupOrder).toEqual([]);
		expect(mocks.warn).toHaveBeenCalledExactlyOnceWith('import-world', `Character profile seeding skipped: ${detail}`);
		const finalSavingMessage = onProgress.mock.calls
			.map(([update]) => update)
			.filter((update) => update.phase === 'saving-messages')
			.at(-1)?.message;
		expect(finalSavingMessage).toBe('skipped character profiles');
		expect(finalSavingMessage).not.toContain('Imported Story');
		expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'complete' }));
	});
});

describe('confirmImport profile seeding', () => {
	it('seeds the last act line with its act number and final imported scene', async () => {
		const preview = makePreview();
		preview.acts.push({ actId: 'act-2', actLineId: 'line-2', actName: 'Act Two', actNumber: 2, messages: [] });
		const lastActLine = {
			id: 'line-2',
			actId: 'act-2',
			name: 'Main Line',
			isMainLine: true,
			createdAt: 0,
			plotMode: 'guidance' as const,
		};
		mocks.getActLine.mockResolvedValueOnce(lastActLine);
		mocks.getLastSceneNumber.mockResolvedValueOnce(37);

		await confirmImport(preview, vi.fn());

		expect(mocks.getActLine).toHaveBeenCalledExactlyOnceWith('line-2');
		expect(mocks.getLastSceneNumber).toHaveBeenCalledExactlyOnceWith('line-2');
		expect(mocks.seedCharacterProfiles).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				storyId: 'story-1',
				storyName: 'Imported Story',
				actLine: lastActLine,
				actNumber: 2,
				currentScene: 37,
				characterCards: preview.characterCards,
			})
		);
	});

	it('does not seed profiles when there are no character cards', async () => {
		const preview = makePreview();
		preview.characterCards = [];

		await confirmImport(preview, vi.fn());

		expect(mocks.seedCharacterProfiles).not.toHaveBeenCalled();
	});
});

describe('confirmImport completion message', () => {
	it.each([
		{ worldContent: '# World', expectedMessage: 'starting interview' },
		{ worldContent: null, expectedMessage: 'import complete' },
	])('uses "$expectedMessage" when world content is $worldContent', async ({ worldContent, expectedMessage }) => {
		const preview = makePreview();
		preview.worldContent = worldContent;
		const onProgress = vi.fn();

		await confirmImport(preview, onProgress);

		expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'complete', message: expectedMessage }));
	});
});
