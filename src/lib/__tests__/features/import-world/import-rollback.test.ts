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
		},
	};
});

vi.mock('#lib/db/stories.ts', () => ({ createStory: mocks.createStory, deleteStory: mocks.deleteStory }));
vi.mock('#lib/db/acts.ts', () => ({ createAct: mocks.createAct, deleteAct: mocks.deleteAct }));
vi.mock('#lib/db/act-lines.ts', () => ({
	addMessageToLine: mocks.addMessageToLine,
	createActLine: mocks.createActLine,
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
vi.mock('#lib/ai/world-generator/index.ts', () => ({ generateWorldFromCards: mocks.generateWorldFromCards }));
vi.mock('#lib/localization/index.ts', () => ({ loadLocaleStrings: mocks.loadLocaleStrings, ls: (key: string) => key }));
vi.mock('#lib/fs/prompt-loader.ts', () => ({ setActiveLocale: mocks.setActiveLocale }));

import { prepareImport } from '#lib/features/import-world/import-orchestrator.ts';
import type { ImportFormData } from '#lib/features/import-world/types.ts';

beforeEach(() => {
	vi.clearAllMocks();
	cleanupOrder.length = 0;
	// Parsing rejects only after the structure pass, before preparation can persist any messages.
	mocks.parseTranscriptFile.mockRejectedValue(new Error('transcript parse failed'));
});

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
