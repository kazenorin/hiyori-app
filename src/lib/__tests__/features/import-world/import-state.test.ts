import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportPreviewData } from '#lib/features/import-world/types.ts';

let store: ReturnType<typeof import('../../../../routes/import-world/import-state.svelte.ts').getImportWorldStore>;

const preview: ImportPreviewData = {
	storyId: 'story-1',
	storyFolder: 'story-folder',
	storyName: 'Imported Story',
	worldContent: '# World',
	acts: [{ actId: 'act-1', actLineId: 'line-1', actName: 'Act 1', actNumber: 1, messages: [] }],
	characterCards: [],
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

describe('import world form reset', () => {
	beforeEach(async () => {
		vi.resetModules();
		const { getImportWorldStore } = await import('../../../../routes/import-world/import-state.svelte.ts');
		store = getImportWorldStore();
		store.resetForm();
	});

	it('returns from a completed import to a blank form without stale preview state', () => {
		store.storyName = 'Imported Story';
		store.worldFile = new File(['# World'], 'world.md');
		store.addAct();
		store.addCharacter();
		store.setPreviewData(preview);
		store.setImportComplete();
		store.importPhase = 'saving';
		store.addProgressUpdate({ phase: 'complete', message: 'Imported', consoleOutput: 'Imported' });

		store.resetForm();

		expect(store.storyName).toBe('');
		expect(store.worldFile).toBeNull();
		expect(store.acts).toEqual([]);
		expect(store.characters).toEqual([]);
		expect(store.retryCount).toBe(5);
		expect(store.backoffIntervalSeconds).toBe(5);
		expect(store.importComplete).toBe(false);
		expect(store.isImporting).toBe(false);
		expect(store.previewData).toBeNull();
		expect(store.importPhase).toBe('form');
		expect(store.progressUpdates).toEqual([]);
		expect(store.consoleOutput).toBe('');
		expect(store.importError).toBeNull();
	});
});
